import type { Vec2 } from '@crashit/physics-core';
import { localToLonLat, lonLatToLocal, type Site } from '../map/geo';
import { type Box, centreOf, inBox } from './place';
import { type Arm, makeRoad, type Road, type RoadOpts, roundaboutDefaults, onStrip, polyLen } from './roads';

/**
 * Roads from OpenStreetMap: the road centre lines around the scene (Overpass API, or a file saved from it / exported
 * from openstreetmap.org) become roads of the scene — width from the tags or typical for the road class, kerbs by the
 * class and the surroundings, roundabouts as configurable roundabouts with their arms. A draft to check and correct.
 * Data © OpenStreetMap contributors, ODbL.
 */

export interface OsmWay {
  tags: Record<string, string>;
  /** Points (lat / lon). */
  pts: Array<{ lat: number; lon: number }>;
}

/** Road classes taken over, with typical carriageway width [m], corner radius [m] and kerbs in built-up areas. */
const CLASS: Record<string, { w: number; r: number; town: boolean; label: string }> = {
  motorway: { w: 7.5, r: 15, town: false, label: 'autostrada' },
  trunk: { w: 7, r: 12, town: false, label: 'droga ekspresowa / krajowa' },
  primary: { w: 7, r: 10, town: true, label: 'droga główna' },
  secondary: { w: 7, r: 10, town: true, label: 'droga drugorzędna' },
  tertiary: { w: 6.5, r: 8, town: true, label: 'droga lokalna' },
  unclassified: { w: 5.5, r: 6, town: true, label: 'droga lokalna' },
  road: { w: 5.5, r: 6, town: true, label: 'droga' },
  residential: { w: 5.5, r: 6, town: true, label: 'ulica osiedlowa' },
  living_street: { w: 5, r: 5, town: true, label: 'strefa zamieszkania' },
  service: { w: 4, r: 4, town: true, label: 'droga dojazdowa' },
  track: { w: 3, r: 3, town: false, label: 'droga gruntowa' },
  motorway_link: { w: 4.5, r: 12, town: false, label: 'łącznica' },
  trunk_link: { w: 4.5, r: 10, town: false, label: 'łącznica' },
  primary_link: { w: 4.5, r: 8, town: true, label: 'łącznica' },
  secondary_link: { w: 4.5, r: 8, town: true, label: 'łącznica' },
  tertiary_link: { w: 4.5, r: 8, town: true, label: 'łącznica' },
};
export const OSM_CLASSES = Object.keys(CLASS);
export const osmClassLabel = (k: string) => CLASS[k]?.label ?? k;

export type KerbMode = 'auto' | 'all' | 'none';

/** Overpass query: drivable roads within `radius` metres of the point, roundabouts a bit further. */
export function overpassQuery(lat: number, lon: number, radius: number): string {
  const p = `${lat.toFixed(6)},${lon.toFixed(6)}`;
  return roadQuery(`around:${Math.round(radius)},${p}`, `around:${Math.round(radius + 80)},${p}`);
}
/** Overpass filter of a rectangle in local metres: south, west, north, east. */
export function boxFilter(site: Site, b: Box): string {
  const [a, c] = [localToLonLat(site, b.x0, b.y0), localToLonLat(site, b.x1, b.y1)];
  return [a.lat, a.lon, c.lat, c.lon].map((v) => v.toFixed(6)).join(',');
}
function roadQuery(area: string, ringArea: string): string {
  return `[out:json][timeout:25];(way(${area})["highway"~"^(${OSM_CLASSES.join('|')})$"]["area"!="yes"];way(${ringArea})["junction"~"^(roundabout|circular)$"];);out geom;`;
}

const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
/** Link that runs the query in a browser tab (the answer can be saved and loaded as a file). */
export const overpassUrl = (q: string) => `${ENDPOINTS[0]}?data=${encodeURIComponent(q)}`;

/** Fetch the roads around a point from the Overpass API (tries a few public servers). */
export const fetchOsm = async (lat: number, lon: number, radius: number): Promise<OsmWay[]> => parseOsm(await overpass(overpassQuery(lat, lon, radius)));

/** Fetch the roads crossing a rectangle (local metres). */
export const fetchOsmBox = async (site: Site, b: Box): Promise<OsmWay[]> => {
  const f = boxFilter(site, b);
  return parseOsm(await overpass(roadQuery(f, f)));
};

/** Run an Overpass query and return the answer as text. */
export async function overpass(q: string): Promise<string> {
  let last: unknown = null;
  for (const url of ENDPOINTS) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 30000);
    try {
      const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: q }), signal: ctl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      last = e;
    } finally {
      clearTimeout(t);
    }
  }
  throw last instanceof Error ? last : new Error('brak odpowiedzi');
}

/** Parse Overpass JSON (out geom, or nodes + ways) or OSM XML (.osm export) into ways. */
export function parseOsm(text: string): OsmWay[] {
  const s = text.trimStart();
  if (s.startsWith('{')) {
    const j = JSON.parse(s) as { elements?: Array<Record<string, unknown>> };
    const els = j.elements ?? [];
    const nodes = new Map<number, { lat: number; lon: number }>();
    for (const e of els) if (e.type === 'node') nodes.set(e.id as number, { lat: e.lat as number, lon: e.lon as number });
    const out: OsmWay[] = [];
    for (const e of els) {
      if (e.type !== 'way') continue;
      const geom = (e.geometry as Array<{ lat: number; lon: number } | null> | undefined)?.filter((p): p is { lat: number; lon: number } => !!p);
      const pts = geom?.length ? geom : ((e.nodes as number[] | undefined) ?? []).map((n) => nodes.get(n)).filter((p): p is { lat: number; lon: number } => !!p);
      if (pts.length >= 2) out.push({ tags: (e.tags as Record<string, string>) ?? {}, pts });
    }
    return out;
  }
  if (s.startsWith('<')) {
    const doc = new DOMParser().parseFromString(s, 'application/xml');
    const nodes = new Map<string, { lat: number; lon: number }>();
    for (const n of Array.from(doc.getElementsByTagName('node'))) nodes.set(n.getAttribute('id')!, { lat: +n.getAttribute('lat')!, lon: +n.getAttribute('lon')! });
    const out: OsmWay[] = [];
    for (const w of Array.from(doc.getElementsByTagName('way'))) {
      const tags: Record<string, string> = {};
      for (const t of Array.from(w.getElementsByTagName('tag'))) tags[t.getAttribute('k')!] = t.getAttribute('v')!;
      const pts = Array.from(w.getElementsByTagName('nd'))
        .map((n) => nodes.get(n.getAttribute('ref')!))
        .filter((p): p is { lat: number; lon: number } => !!p);
      if (pts.length >= 2) out.push({ tags, pts });
    }
    return out;
  }
  throw new Error('nieznany format pliku (oczekiwano JSON z Overpass albo .osm)');
}

const num = (v: string | undefined): number | null => {
  if (!v) return null;
  const m = /^\s*([0-9]+(?:[.,][0-9]+)?)\s*(m)?\s*$/.exec(v);
  return m ? parseFloat(m[1].replace(',', '.')) : null;
};
const oneway = (t: Record<string, string>) => t.oneway === 'yes' || t.oneway === '1' || t.oneway === '-1' || t.junction === 'roundabout' || t.highway === 'motorway';

/** Carriageway width of a way [m]: the width tag, else lanes, else typical for the class. */
export function wayWidth(t: Record<string, string>): number {
  const w = num(t.width) ?? num(t['width:carriageway']);
  if (w && w >= 2.5 && w <= 40) return w;
  const lanes = num(t.lanes);
  const c = CLASS[t.highway] ?? CLASS.road;
  if (lanes && lanes >= 1 && lanes <= 10) return Math.max(3, lanes * (c.w >= 6.5 ? 3.5 : 3) + (oneway(t) ? 0.5 : 0));
  if (oneway(t) && !t.highway?.endsWith('_link') && t.highway !== 'motorway') return t.highway === 'service' ? 3.5 : 4;
  if (t.highway === 'service' && t.service === 'parking_aisle') return 5.5;
  return c.w;
}

interface Line {
  pts: Vec2[];
  keys: string[];
  tags: Record<string, string>;
  w: number;
}

const key = (p: { lat: number; lon: number }) => `${p.lat.toFixed(7)},${p.lon.toFixed(7)}`;
const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

/** Least-squares circle through points (Kåsa). */
function fitCircle(p: Vec2[]): { c: Vec2; r: number } {
  const mx = p.reduce((s, q) => s + q.x, 0) / p.length;
  const my = p.reduce((s, q) => s + q.y, 0) / p.length;
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const q of p) {
    const u = q.x - mx;
    const v = q.y - my;
    suu += u * u;
    svv += v * v;
    suv += u * v;
    suuu += u * u * u;
    svvv += v * v * v;
    suvv += u * v * v;
    svuu += v * u * u;
  }
  const b1 = (suuu + suvv) / 2;
  const b2 = (svvv + svuu) / 2;
  const det = suu * svv - suv * suv;
  const uc = Math.abs(det) > 1e-9 ? (b1 * svv - b2 * suv) / det : 0;
  const vc = Math.abs(det) > 1e-9 ? (suu * b2 - suv * b1) / det : 0;
  const c = { x: mx + uc, y: my + vc };
  const r = p.reduce((s, q) => s + dist(q, c), 0) / p.length;
  return { c, r };
}

/** Point where a polyline (walked from its start) first gets `d` away from c, and the rest of the line after it. */
function cutAt(pts: Vec2[], c: Vec2, d: number): { at: Vec2; rest: Vec2[] } | null {
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const da = dist(a, c);
    const db = dist(b, c);
    if (da < d && db >= d) {
      // solve |a + t (b − a) − c| = d
      const ux = b.x - a.x;
      const uy = b.y - a.y;
      const fx = a.x - c.x;
      const fy = a.y - c.y;
      const A = ux * ux + uy * uy;
      const B = 2 * (fx * ux + fy * uy);
      const C = fx * fx + fy * fy - d * d;
      const t = (-B + Math.sqrt(Math.max(0, B * B - 4 * A * C))) / (2 * A);
      const at = { x: a.x + ux * t, y: a.y + uy * t };
      return { at, rest: [at, ...pts.slice(i + 1).filter((q) => dist(q, at) > 0.05)] };
    }
  }
  return null;
}

/** Parts of a line inside a rectangle (also of segments that cross it with both ends outside). */
export function clipToBox(pts: Vec2[], b: Box): Vec2[][] {
  const out: Vec2[][] = [];
  let cur: Vec2[] = [];
  const end = () => {
    if (cur.length > 1) out.push(cur);
    cur = [];
  };
  for (let i = 1; i < pts.length; i++) {
    const [p, q] = [pts[i - 1], pts[i]];
    const [dx, dy] = [q.x - p.x, q.y - p.y];
    let [t0, t1] = [0, 1];
    for (const [d, lo, hi] of [
      [dx, b.x0 - p.x, b.x1 - p.x],
      [dy, b.y0 - p.y, b.y1 - p.y],
    ]) {
      if (Math.abs(d) < 1e-9) {
        if (lo > 0 || hi < 0) t1 = -1;
      } else {
        t0 = Math.max(t0, Math.min(lo / d, hi / d));
        t1 = Math.min(t1, Math.max(lo / d, hi / d));
      }
    }
    if (t1 < t0) {
      end();
      continue;
    }
    const at = (t: number) => ({ x: p.x + t * dx, y: p.y + t * dy });
    if (!cur.length || t0 > 0) {
      end();
      cur = [at(t0)];
    }
    cur.push(at(t1));
    if (t1 < 1) end();
  }
  end();
  return out;
}

/** Small roads that only clutter the scene unless it happens on them. */
const MINOR = /^(parking_aisle|driveway|drive-through|emergency_access|slipway)$/;
/** How close to the middle of the map a minor road counts as part of the scene [m]. */
const MINOR_NEAR = 30;

/**
 * Ways that make up the road at the scene: no tunnels, garages and passages under buildings, no parking aisles and
 * driveways away from the middle of the map, and where roads cross on two levels only the level of the road closest to
 * the middle (a viaduct drawn at grade would look like a junction).
 */
export function selectWays(ways: OsmWay[], site: Site, centre: Vec2): { keep: OsmWay[]; skipped: { hidden: number; minor: number; level: number } } {
  const skipped = { hidden: 0, minor: 0, level: 0 };
  const isRing = (t: Record<string, string>) => /^(roundabout|circular)$/.test(t.junction ?? '');
  const level = (t: Record<string, string>) => num(t.layer?.replace(/^\+/, '')) ?? (/^-/.test(t.layer ?? '') ? -1 : t.bridge && t.bridge !== 'no' ? 1 : 0);
  const loc = new Map<OsmWay, Vec2[]>();
  const away = (w: OsmWay) => {
    const p = loc.get(w)!;
    let d = Infinity;
    for (let i = 0; i + 1 < p.length; i++) {
      const [ux, uy] = [p[i + 1].x - p[i].x, p[i + 1].y - p[i].y];
      const t = Math.max(0, Math.min(1, ((centre.x - p[i].x) * ux + (centre.y - p[i].y) * uy) / (ux * ux + uy * uy || 1)));
      d = Math.min(d, Math.hypot(p[i].x + t * ux - centre.x, p[i].y + t * uy - centre.y));
    }
    return d;
  };
  let keep = ways.filter((w) => {
    const t = w.tags;
    if (!(CLASS[t.highway] || isRing(t)) || t.area === 'yes') return false;
    if ((t.tunnel && t.tunnel !== 'no') || t.covered === 'yes' || t.indoor === 'yes' || (t.location ?? '') === 'underground' || level(t) < 0) return skipped.hidden++, false;
    loc.set(w, w.pts.map((p) => lonLatToLocal(site, p.lon, p.lat)));
    if (t.highway === 'service' && MINOR.test(t.service ?? '') && away(w) > MINOR_NEAR) return skipped.minor++, false;
    return true;
  });
  const main = keep.reduce<{ w: OsmWay | null; d: number }>((b, w) => {
    const d = away(w);
    return d < b.d ? { w, d } : b;
  }, { w: null, d: Infinity }).w;
  if (main && keep.some((w) => level(w.tags) !== level(main.tags))) {
    const at = level(main.tags);
    const boxes = new Map(keep.map((w) => [w, loc.get(w)!.reduce((b, p) => [Math.min(b[0], p.x), Math.min(b[1], p.y), Math.max(b[2], p.x), Math.max(b[3], p.y)], [9e9, 9e9, -9e9, -9e9])]));
    const drop = new Set<OsmWay>();
    for (const w of keep)
      for (const o of keep) {
        if (drop.has(w) || drop.has(o) || level(w.tags) <= level(o.tags)) continue;
        const [a, b] = [boxes.get(w)!, boxes.get(o)!];
        if (a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3] || !crossing(loc.get(w)!, loc.get(o)!)) continue;
        // the level of the scene stays; elsewhere the ground
        drop.add(level(w.tags) === at && at > 0 ? o : w);
      }
    skipped.level = drop.size;
    keep = keep.filter((w) => !drop.has(w));
  }
  return { keep, skipped };
}

/** Do two lines properly cross (not just share a point)? */
function crossing(p: Vec2[], q: Vec2[]): boolean {
  const s = (a: Vec2, b: Vec2, c: Vec2) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  for (let i = 0; i + 1 < p.length; i++)
    for (let j = 0; j + 1 < q.length; j++) if (s(p[i], p[i + 1], q[j]) * s(p[i], p[i + 1], q[j + 1]) < -1e-6 && s(q[j], q[j + 1], p[i]) * s(q[j], q[j + 1], p[i + 1]) < -1e-6) return true;
  return false;
}

/** Drops points that only add wobble (within 15 cm of the line, or closer than 1 m to the last one); junctions stay. */
function tidy(pts: Vec2[], keys: string[], shared: (k: string) => boolean): { pts: Vec2[]; keys: string[] } {
  const n = pts.length;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const off = (p: Vec2, a: Vec2, b: Vec2) => {
    const l = dist(a, b);
    return l < 1e-6 ? dist(p, a) : Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / l;
  };
  const cut = (i: number, j: number) => {
    let m = -1;
    let d = 0.15;
    for (let k = i + 1; k < j; k++) {
      const q = off(pts[k], pts[i], pts[j]);
      if (q > d) (d = q), (m = k);
    }
    if (m < 0) return;
    keep[m] = 1;
    cut(i, m);
    cut(m, j);
  };
  const fixed = pts.map((_, i) => i).filter((i) => i === 0 || i === n - 1 || shared(keys[i]));
  for (let k = 0; k + 1 < fixed.length; k++) (keep[fixed[k + 1]] = 1), cut(fixed[k], fixed[k + 1]);
  let last = 0;
  for (let i = 1; i < n - 1; i++) {
    if (!keep[i]) continue;
    if (!shared(keys[i]) && (dist(pts[i], pts[last]) < 1 || dist(pts[i], pts[n - 1]) < 1)) keep[i] = 0;
    else last = i;
  }
  return { pts: pts.filter((_, i) => keep[i]), keys: keys.filter((_, i) => keep[i]) };
}

/** What was left out, for the message to the user. */
export function skippedText(s: { hidden: number; minor: number; level: number }): string {
  const t = [s.hidden && `tunele i przejazdy pod budynkami: ${s.hidden}`, s.minor && `podjazdy i alejki parkingowe: ${s.minor}`, s.level && `drogi na innym poziomie: ${s.level}`].filter(Boolean);
  return t.length ? ` Pominięto: ${t.join(', ')}.` : '';
}

/** Roads of the scene from OSM ways. Coordinates relative to the site; only what lies within `area`: a circle or a rectangle. */
export const osmToRoads = (ways: OsmWay[], site: Site, centre: Vec2, radius: number, kerbMode: KerbMode = 'auto') => toRoads(ways, site, centre, radius, kerbMode, null);
export const osmToRoadsBox = (ways: OsmWay[], site: Site, box: Box, kerbMode: KerbMode = 'auto') => toRoads(ways, site, centreOf(box), 0, kerbMode, box);

function toRoads(ways: OsmWay[], site: Site, centre: Vec2, radius: number, kerbMode: KerbMode, box: Box | null): Road[] {
  const toL = (p: { lat: number; lon: number }) => {
    const q = lonLatToLocal(site, p.lon, p.lat);
    return { x: Math.round(q.x * 100) / 100, y: Math.round(q.y * 100) / 100 };
  };
  const usable = selectWays(ways, site, centre).keep;
  // built-up area: most of the roads around are streets
  const streets = usable.filter((w) => ['residential', 'living_street', 'service'].includes(w.tags.highway)).length;
  const town = usable.length > 0 && streets / usable.length >= 0.3;
  const kerbOf = (t: Record<string, string>): number => {
    if (kerbMode === 'none') return 0;
    if (t.highway === 'track') return 0;
    if (kerbMode === 'all') return 0.12;
    const speed = num(t.maxspeed);
    if (speed !== null) return speed <= 60 ? 0.12 : 0;
    const c = CLASS[t.highway];
    return c && c.town && (town || ['residential', 'living_street'].includes(t.highway)) ? 0.12 : 0;
  };

  const uses = new Map<string, number>();
  for (const w of usable) for (const k of new Set(w.pts.map(key))) uses.set(k, (uses.get(k) ?? 0) + 1);
  const shared = (k: string) => (uses.get(k) ?? 0) > 1;

  const lines: Line[] = usable.map((w) => {
    let { pts, keys } = tidy(w.pts.map(toL), w.pts.map(key), shared);
    if (w.tags.oneway === '-1') (pts = pts.reverse()), (keys = keys.reverse());
    return { pts, keys, tags: w.tags, w: wayWidth(w.tags) };
  });
  // how many ways use each node (anywhere along them)
  const use = new Map<string, number>();
  for (const l of lines) for (const k of new Set(l.keys)) use.set(k, (use.get(k) ?? 0) + 1);

  const isRing = (l: Line) => /^(roundabout|circular)$/.test(l.tags.junction ?? '');
  // ---- join ways that simply continue each other (a node used by just these two ways)
  let merged: Line[] = lines.filter((l) => !isRing(l)).map((l) => ({ ...l }));
  const sameKind = (a: Line, b: Line) => Math.abs(a.w - b.w) <= 1 && oneway(a.tags) === oneway(b.tags) && kerbOf(a.tags) === kerbOf(b.tags);
  for (let changed = true; changed; ) {
    changed = false;
    outer: for (const a of merged) {
      const ka = a.keys[a.keys.length - 1];
      if (!ka || use.get(ka) !== 2) continue;
      for (const b of merged) {
        if (b === a || !sameKind(a, b)) continue;
        let bk = b.keys;
        let bp = b.pts;
        if (bk[0] !== ka) {
          if (bk[bk.length - 1] !== ka || oneway(b.tags)) continue;
          bk = [...bk].reverse();
          bp = [...bp].reverse();
        }
        a.pts = [...a.pts, ...bp.slice(1)];
        a.keys = [...a.keys, ...bk.slice(1)];
        a.w = Math.max(a.w, b.w);
        if (!a.tags.name && b.tags.name) a.tags = { ...a.tags, name: b.tags.name };
        merged = merged.filter((x) => x !== b);
        changed = true;
        break outer;
      }
    }
  }
  // ---- roundabouts: rings of junction=roundabout ways joined by shared nodes
  const ringLines = lines.filter(isRing);
  const groups: Line[][] = [];
  for (const l of ringLines) {
    const g = groups.filter((gr) => gr.some((m) => m.keys.some((k) => l.keys.includes(k))));
    const joined = [l, ...g.flat()];
    for (const x of g) groups.splice(groups.indexOf(x), 1);
    groups.push(joined);
  }
  const roads: Road[] = [];
  const consumed = new Set<Line>(ringLines);
  const trimmed = new Map<Line, Vec2[]>();
  for (const g of groups) {
    const pts = g.flatMap((l) => l.pts);
    const { c, r: rc } = fitCircle(pts);
    if (!(rc > 5 && rc < 80)) continue;
    if (box ? !inBox(box, c, 20) : dist(c, centre) > radius + 60) continue;
    const ringKeys = new Set(g.flatMap((l) => l.keys));
    const t = g[0].tags;
    const lanes = num(t.lanes);
    const ring = num(t.width) ?? (lanes && lanes >= 2 ? 9 : rc < 10 ? 5.5 : rc < 16 ? 7 : 8);
    const R = Math.round((rc + ring / 2) * 2) / 2;
    const ARM_LEN = 14;
    // arms: the other ways that touch the ring, cut where they leave the arm zone
    const found: Array<{ ang: number; w: number; line: Line; skew: number; at: Vec2; rest: Vec2[] }> = [];
    for (const l of merged) {
      if (consumed.has(l) && !trimmed.has(l)) continue;
      const iS = ringKeys.has(l.keys[0]);
      const iE = ringKeys.has(l.keys[l.keys.length - 1]);
      if (!iS && !iE) continue;
      const from = iS ? l.pts : [...l.pts].reverse();
      const cut = cutAt(from, c, R + ARM_LEN);
      if (!cut) {
        consumed.add(l); // short stub inside the arm zone
        continue;
      }
      const ang = (Math.atan2(cut.at.y - c.y, cut.at.x - c.x) * 180) / Math.PI;
      // how far the way turns away from the radius: an arm of the template would not meet it
      const on = cut.rest[1] ?? cut.at;
      const skew = Math.abs((((Math.atan2(on.y - from[0].y, on.x - from[0].x) * 180) / Math.PI - ang + 540) % 360) - 180);
      // the rest of the way continues from the end of the arm (in its own direction of travel)
      found.push({ ang, w: l.w, line: l, skew, at: cut.at, rest: iS ? cut.rest : [...cut.rest].reverse() });
    }
    // one arm per direction: a dual carriageway (two one-way ways) becomes one arm with a splitter island
    found.sort((a, b) => a.ang - b.ang);
    const arms: Arm[] = [];
    const def = roundaboutDefaults(R, kerbOf(t) || 0.12);
    const used = new Set<number>();
    found.forEach((f, i) => {
      if (used.has(i)) return;
      used.add(i);
      const pair = found.findIndex((o, j) => !used.has(j) && Math.abs(((o.ang - f.ang + 540) % 360) - 180) < 25 && dist(o.at, f.at) < (o.w + f.w) / 2 + 4);
      const base = def.arms![0];
      if (pair >= 0) {
        used.add(pair);
        const o = found[pair];
        trimmed.set(f.line, f.rest);
        trimmed.set(o.line, o.rest);
        const d = ((o.ang - f.ang + 540) % 360) - 180;
        arms.push({ ...base, angle: Math.round(f.ang + d / 2), width: Math.max(8, f.w + o.w + 1.5), length: ARM_LEN, splitter: true });
      } else if (!oneway(f.line.tags) && f.w >= 8 && f.skew < 8) {
        trimmed.set(f.line, f.rest);
        arms.push({ ...base, angle: Math.round(f.ang), width: f.w, length: ARM_LEN, splitter: true });
      }
      // any other street runs its own way right up to the ring
    });
    const opts: RoadOpts = { ...def, kerb: kerbOf(t) || (town ? 0.12 : 0), ring, radius: R, arms, width: arms[0]?.width ?? def.width };
    const road = makeRoad('roundabout', [c, { x: c.x + 10, y: c.y }], opts);
    if (road) roads.push({ ...road, src: 'osm', name: t.name, osmClass: t.highway ?? 'roundabout' });
  }

  // ---- ordinary ways: one road per chain, clipped to the area
  const chains: Line[] = merged.filter((l) => !consumed.has(l) || trimmed.has(l)).map((l) => ({ ...l, pts: trimmed.get(l) ?? l.pts }));
  // clip to the area (a way leaving and re-entering it becomes two roads)
  const inside = (p: Vec2) => dist(p, centre) <= radius;
  for (const l of chains) {
    let cur: Vec2[] = [];
    const flush = () => {
      const pts = cur.filter((p, i) => i === 0 || dist(p, cur[i - 1]) > 0.05);
      if (pts.length >= 2 && pts.reduce((s, p, i) => (i ? s + dist(p, pts[i - 1]) : 0), 0) > 3) {
        const t = l.tags;
        const r = makeRoad('free', pts, { width: Math.round(l.w * 10) / 10, kerb: kerbOf(t), cornerR: CLASS[t.highway]?.r ?? 6 });
        if (r) roads.push({ ...r, src: 'osm', name: t.name ?? t.ref, osmClass: t.highway });
      }
      cur = [];
    };
    if (box) {
      for (const part of clipToBox(l.pts, box)) {
        cur = part;
        flush();
      }
      continue;
    }
    // a long straight piece may cross the area with both its ends outside
    const line = l.pts.flatMap((p, i) => {
      const a = l.pts[i - 1];
      if (!a || inside(a) || inside(p)) return [p];
      const [ux, uy] = [p.x - a.x, p.y - a.y];
      const t = ((centre.x - a.x) * ux + (centre.y - a.y) * uy) / (ux * ux + uy * uy || 1);
      const q = { x: a.x + t * ux, y: a.y + t * uy };
      return t > 0 && t < 1 && inside(q) ? [q, p] : [p];
    });
    line.forEach((p, i) => {
      const prev = line[i - 1];
      if (inside(p)) {
        // entering: start at the boundary
        if (prev && !inside(prev) && !cur.length) {
          const c = cutAt([p, prev], centre, radius);
          cur.push(c ? c.at : prev);
        }
        cur.push(p);
      } else if (prev && inside(prev)) {
        const c = cutAt([prev, p], centre, radius);
        cur.push(c ? c.at : p);
        flush();
      }
    });
    flush();
  }
  return prune(roads, centre);
}

/** Leaves out scraps: stubs under 15 m that end nowhere and service roads connected to nothing, unless at the scene. */
function prune(roads: Road[], centre: Vec2): Road[] {
  const near = (r: Road) => r.strips[0].pts.some((p) => dist(p, centre) < MINOR_NEAR / 2);
  let list = roads;
  for (let pass = 0; pass < 3; pass++) {
    const next = list.filter((r) => {
      if (r.kind !== 'free' || near(r)) return true;
      const p = r.strips[0].pts;
      const long = polyLen(p) >= 15;
      if (long && r.osmClass !== 'service') return true;
      const loose = [p[0], p[p.length - 1]].filter((e) => !list.some((o) => o !== r && o.strips.some((q) => onStrip(q, e, -1)))).length;
      return long ? loose < 2 : loose === 0;
    });
    if (next.length === list.length) break;
    list = next;
  }
  return list;
}

/** Shift roads (e.g. to line OSM up with the aerial photo): rebuild from moved control points. */
export function shiftRoads(roads: Road[], dx: number, dy: number, only: (r: Road) => boolean): Road[] {
  return roads.map((r) => {
    if (!only(r)) return r;
    const ctrl = r.ctrl.map((p) => ({ x: Math.round((p.x + dx) * 100) / 100, y: Math.round((p.y + dy) * 100) / 100 }));
    const n = makeRoad(r.kind, ctrl, r.opts ?? { width: r.strips[0]?.width ?? 7, kerb: r.kerb });
    return n ? { ...r, ...n } : r;
  });
}
