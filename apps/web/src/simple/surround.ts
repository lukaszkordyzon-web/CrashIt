import type { Vec2 } from '@crashit/physics-core';
import { lonLatToLocal, type Site } from '../map/geo';
import { fitPlane, gridHeight, type HeightGrid } from '../map/geoportal';
import { boxFilter, overpass } from './osm';
import type { Box } from './place';
import { inPolygon, onStrip, type Road, type RoadStrip } from './roads';

/** Real surroundings of the scene (picture only; the physics uses the kerbs, obstacles and slope of the case). */
export interface Surround {
  /** Place the coordinates below refer to. */
  site: Site;
  buildings: Building[];
  trees: Vec2[];
  lamps: Vec2[];
  terrain?: HeightGrid[];
}
export interface Building {
  pts: Vec2[];
  h: number;
  /** Height guessed from the kind of building. */
  guess?: boolean;
  house?: boolean;
}

/** `area`: an Overpass area filter (see boxFilter). */
export const surroundQuery = (area: string) => {
  const a = `(${area})`;
  return `[out:json][timeout:25];(way["building"]${a};relation["building"]${a};node["natural"="tree"]${a};node["highway"="street_lamp"]${a};);out geom;`;
};

const SMALL = /^(house|detached|semidetached_house|terrace|bungalow|farm|residential)$/;
const HEIGHT: Record<string, number> = { house: 7, detached: 7, semidetached_house: 7, terrace: 7, bungalow: 5, farm: 7, garage: 2.8, garages: 2.8, shed: 2.6, kiosk: 3, roof: 4, apartments: 15, church: 16, industrial: 8, warehouse: 8, retail: 6, commercial: 10, office: 15, school: 10, hospital: 14 };
const num = (s: string | undefined) => {
  const v = parseFloat((s ?? '').replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? v : null;
};

interface El {
  type: string;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  geometry?: Array<{ lat: number; lon: number }>;
  members?: Array<{ role: string; geometry?: Array<{ lat: number; lon: number }> }>;
}

export function parseSurround(text: string, site: Site): Surround {
  const els = (JSON.parse(text) as { elements?: El[] }).elements ?? [];
  const out: Surround = { site: { lat: site.lat, lon: site.lon }, buildings: [], trees: [], lamps: [] };
  const loc = (p: { lat: number; lon: number }) => {
    const q = lonLatToLocal(site, p.lon, p.lat);
    return { x: Math.round(q.x * 100) / 100, y: Math.round(q.y * 100) / 100 };
  };
  for (const e of els) {
    const t = e.tags ?? {};
    if (e.type === 'node' && e.lat !== undefined && e.lon !== undefined) {
      const p = loc({ lat: e.lat, lon: e.lon });
      if (t.natural === 'tree') out.trees.push(p);
      else if (t.highway === 'street_lamp') out.lamps.push(p);
      continue;
    }
    // canopies, skywalks and underground parts would stand on the road as solid blocks
    if (!t.building || t.building === 'no' || t.location === 'underground' || /^(roof|carport|bridge)$/.test(t.building) || t.bridge === 'yes' || /^-/.test(t.layer ?? '') || num(t.min_height) || num(t['building:min_level'])) continue;
    const rings = e.geometry ? [e.geometry] : (e.members ?? []).filter((m) => m.role === 'outer' && m.geometry).map((m) => m.geometry!);
    const levels = num(t['building:levels']);
    const given = num(t.height) ?? (levels ? 3 * levels + 1 : null);
    const kind = t.building;
    for (const ring of rings) {
      const pts = ring.map(loc);
      const [a, b] = [pts[0], pts[pts.length - 1]];
      if (pts.length < 4 || Math.hypot(a.x - b.x, a.y - b.y) > 0.05) continue; // open part of a multipolygon
      pts.pop();
      let area = 0;
      pts.forEach((p, i) => {
        const q = pts[(i + 1) % pts.length];
        area += (p.x * q.y - q.x * p.y) / 2;
      });
      if (Math.abs(area) < 3) continue;
      if (area < 0) pts.reverse();
      const h = Math.min(250, given ?? HEIGHT[kind] ?? (Math.abs(area) < 40 ? 3 : Math.abs(area) < 220 ? 7 : 10));
      out.buildings.push({ pts, h, ...(given ? {} : { guess: true }), ...((SMALL.test(kind) || (kind === 'yes' && Math.abs(area) < 220 && Math.abs(area) > 40)) && h < 10.5 ? { house: true } : {}) });
    }
  }
  return out;
}

/** How deep a tree or a lamp may stand in the drawn carriageway to be taken for an inaccuracy of the map [m]. */
const NUDGE = 2;

/**
 * Surroundings that agree with the roads: trees and lamps standing just inside a carriageway go to its edge (the map is
 * accurate to 1–2 m), those further in and buildings a road runs through are left out.
 */
export function tidySurround(s: Surround, roads: readonly Road[] | undefined): Surround {
  const strips = (roads ?? []).flatMap((r) => r.strips);
  if (!strips.length) return s;
  const place = (p: Vec2): Vec2 | null => {
    let q = p;
    for (let pass = 0; pass < 3; pass++) {
      let hit = false;
      for (const st of strips) {
        if (!onStrip(st, q, -0.3)) continue;
        hit = true;
        const c = closest(st, q);
        const d = Math.hypot(q.x - c.x, q.y - c.y);
        const need = st.width / 2 + 0.6;
        if (d < 0.05 || need - d > NUDGE + 0.6) return null;
        q = { x: Math.round((c.x + ((q.x - c.x) / d) * need) * 100) / 100, y: Math.round((c.y + ((q.y - c.y) / d) * need) * 100) / 100 };
      }
      if (!hit) return q;
    }
    return null;
  };
  const all = (l: Vec2[]) => l.map(place).filter((p): p is Vec2 => !!p);
  return { ...s, trees: all(s.trees), lamps: all(s.lamps), buildings: s.buildings.filter((b) => !through(b.pts, strips)) };
}
function closest(s: RoadStrip, p: Vec2): Vec2 {
  let best = s.pts[0];
  let bd = Infinity;
  const n = s.pts.length;
  for (let i = 0; i < (s.closed ? n : n - 1); i++) {
    const [a, b] = [s.pts[i], s.pts[(i + 1) % n]];
    const [ux, uy] = [b.x - a.x, b.y - a.y];
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ux + (p.y - a.y) * uy) / (ux * ux + uy * uy || 1)));
    const q = { x: a.x + t * ux, y: a.y + t * uy };
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bd) (bd = d), (best = q);
  }
  return best;
}
/** Does the middle of a road run through the outline for more than 3 m? */
function through(poly: Vec2[], strips: RoadStrip[]): boolean {
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  for (const s of strips) {
    let run = 0;
    for (let i = 0; i + 1 < s.pts.length; i++) {
      const [a, b] = [s.pts[i], s.pts[i + 1]];
      if (Math.max(a.x, b.x) < x0 || Math.min(a.x, b.x) > x1 || Math.max(a.y, b.y) < y0 || Math.min(a.y, b.y) > y1) continue;
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      const n = Math.max(1, Math.ceil(L));
      for (let k = 0; k < n; k++) if (inPolygon(poly, { x: a.x + ((b.x - a.x) * (k + 0.5)) / n, y: a.y + ((b.y - a.y) * (k + 0.5)) / n })) run += L / n;
    }
    if (run > 3) return true;
  }
  return false;
}

export const fetchSurround = async (site: Site, box: Box): Promise<Surround> => parseSurround(await overpass(surroundQuery(boxFilter(site, box))), site);

/** Offset of the stored surroundings in the case's coordinates; null when they belong to another place. */
export function surroundOffset(s: Surround, site: Site): Vec2 | null {
  const o = lonLatToLocal(site, s.site.lon, s.site.lat);
  return Math.hypot(o.x, o.y) < 600 ? o : null;
}

/** Road gradient near the centre of the height data. */
export function terrainSlope(g: HeightGrid[]): { grade: number; dir: number; rms: number } {
  const p = fitPlane(g[0], 16);
  return { grade: Math.round(1000 * Math.hypot(p.sx, p.sy)) / 10, dir: Math.atan2(p.sy, p.sx), rms: p.rms };
}

/**
 * Relief for the picture. The cars move in the plane of the road (its gradient acts as a force), so that plane is
 * taken away: 0 within `flat` metres of the scene, further away the height above or below the road plane.
 */
export function relief(g: HeightGrid[] | undefined, off: Vec2, flat: number): (x: number, y: number) => number {
  if (!g?.length) return () => 0;
  const near = g[0];
  const far = g[g.length - 1];
  const p = fitPlane(near, 16);
  return (X, Y) => {
    const [x, y] = [X - off.x, Y - off.y];
    const [dx, dy] = [x - near.cx, y - near.cy];
    const r = Math.hypot(dx, dy);
    if (r <= flat) return 0;
    const t = Math.min(1, (r - flat) / 25);
    const inNear = Math.max(Math.abs(dx), Math.abs(dy)) <= near.n * near.step;
    // beyond the data the plane is not extrapolated any further
    const s = Math.min(1, (far.n * far.step) / Math.max(1e-6, Math.max(Math.abs(dx), Math.abs(dy))));
    return t * t * (3 - 2 * t) * (gridHeight(inNear ? near : far, x, y) - p.h0 - s * (p.sx * dx + p.sy * dy));
  };
}
