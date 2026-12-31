import type { Vec2 } from '@crashit/physics-core';
import { localToLonLat, lonLatToLocal, type Site } from '../map/geo';
import type { CaseVehicle, SimpleCase } from './case';
import { cornerKey } from './roads';

/** The part of the map on the screen: local metres and pixels per metre. */
export interface MapView {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  k: number;
}
export interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Smallest and largest side of the area loaded at once [m]. */
export const AREA_MIN = 150;
export const AREA_MAX = 1200;
/** Farther from the place than this, things on the map belong to somewhere else [m]. */
export const FAR = 800;

export const centreOf = (b: Box): Vec2 => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
/** What a loading of the surroundings covers: the visible map, at least 150 m across. */
export function areaOf(v: Box): { box: Box; w: number; h: number; tooBig: boolean; widened: boolean } {
  const c = centreOf(v);
  const [vw, vh] = [v.x1 - v.x0, v.y1 - v.y0];
  const w = Math.max(AREA_MIN, vw);
  const h = Math.max(AREA_MIN, vh);
  return { box: { x0: c.x - w / 2, x1: c.x + w / 2, y0: c.y - h / 2, y1: c.y + h / 2 }, w, h, tooBig: Math.max(w, h) > AREA_MAX, widened: w > vw || h > vh };
}
export const inBox = (b: Box, p: Vec2, pad = 0) => p.x >= b.x0 - pad && p.x <= b.x1 + pad && p.y >= b.y0 - pad && p.y <= b.y1 + pad;
export const moveBox = (b: Box, d: Vec2): Box => ({ x0: b.x0 + d.x, x1: b.x1 + d.x, y0: b.y0 + d.y, y1: b.y1 + d.y });

export const coordLabel = (s: Site) => `${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}`;

/* ------------------------------ moving things ------------------------------ */

const shiftVehicle = (v: CaseVehicle, sh: (p: Vec2) => Vec2) => {
  if (v.rest) v.rest = { ...v.rest, ...sh(v.rest) };
  if (v.path) v.path = v.path.map(sh);
  if (v.rollStart) v.rollStart = sh(v.rollStart);
  if (v.skids) v.skids = v.skids.map((k) => ({ ...k, pts: k.pts.map(sh) }));
};
/** Moves the things on the map by d (multiples of 0.5 m keep the hand-set corner radii attached to their corners). */
export function shiftCase(c: SimpleCase, d: Vec2, only: (p: Vec2) => boolean = () => true) {
  const sh = (p: Vec2): Vec2 => ({ x: p.x + d.x, y: p.y + d.y });
  c.vehicles.forEach((v) => {
    const p = carPoint(v);
    if (p && only(p)) shiftVehicle(v, sh);
  });
  c.pedestrians?.forEach((p) => p.path[0] && only(p.path[0]) && (p.path = p.path.map(sh)));
  if (c.impact && only(c.impact)) c.impact = sh(c.impact);
  c.curbs = c.curbs?.map((k) => (only(k.a) ? { ...k, a: sh(k.a), b: sh(k.b) } : k));
  c.obstacles = c.obstacles?.map((o) => (only(o.a) ? { ...o, a: sh(o.a), ...(o.b ? { b: sh(o.b) } : {}) } : o));
  c.roads = c.roads?.map((r) =>
    r.ctrl.every(only)
      ? {
          ...r,
          ctrl: r.ctrl.map(sh),
          strips: r.strips.map((s) => ({ ...s, pts: s.pts.map(sh) })),
          ...(r.islands ? { islands: r.islands.map((s) => ({ ...s, pts: s.pts.map(sh) })) } : {}),
        }
      : r,
  );
  if (c.survey && only({ x: c.survey.x0, y: c.survey.y0 })) c.survey = { ...c.survey, x0: c.survey.x0 + d.x, y0: c.survey.y0 + d.y };
  if (c.corners)
    c.corners = Object.fromEntries(
      Object.entries(c.corners).map(([k, R]) => {
        const [x, y] = k.split(',').map(Number);
        return [only({ x, y }) ? cornerKey(sh({ x, y })) : k, R];
      }),
    );
}
const half = (v: number) => Math.round(v * 2) / 2;
/** Makes local point p the place of the case; everything stays where it was on the ground. Returns the shift. */
export function anchorAt(c: SimpleCase, p: Vec2, label: string): Vec2 {
  const d = { x: -half(p.x), y: -half(p.y) };
  const ll = localToLonLat(c.site, -d.x, -d.y);
  shiftCase(c, d);
  c.site = { lat: ll.lat, lon: ll.lon, label };
  return d;
}
/** Another address: what was drawn stays on the ground where it was drawn, it does not travel along. */
export const moveTo = (c: SimpleCase, to: Site, label: string): Vec2 => anchorAt(c, lonLatToLocal(c.site, to.lon, to.lat), label);

/* ------------------------------ what is left from another place ------------------------------ */

const away = (p: Vec2) => Math.hypot(p.x, p.y) > FAR;
const carPoint = (v: CaseVehicle): Vec2 | null => v.rest ?? v.path?.[0] ?? v.skids?.[0]?.pts[0] ?? v.rollStart ?? null;

export function farThings(c: SimpleCase): { text: string; km: number; centre: Vec2 } | null {
  const cars = c.vehicles.map(carPoint).filter((p): p is Vec2 => !!p && away(p));
  const roads = (c.roads ?? []).filter((r) => r.ctrl.every(away));
  const curbs = (c.curbs ?? []).filter((k) => away(k.a));
  const objs = (c.obstacles ?? []).filter((o) => away(o.a));
  const impact = c.impact && away(c.impact) ? c.impact : null;
  const p = impact ?? cars[0] ?? roads[0]?.ctrl[0] ?? curbs[0]?.a ?? objs[0]?.a;
  if (!p) return null;
  const text = [cars.length && `auta: ${cars.length}`, impact && 'miejsce zderzenia', roads.length && `drogi: ${roads.length}`, curbs.length && `krawężniki: ${curbs.length}`, objs.length && `obiekty: ${objs.length}`].filter(Boolean).join(', ');
  return { text, km: Math.hypot(p.x, p.y) / 1000, centre: p };
}

/** Brings what lies at another place here, in the same arrangement. */
export function bringFar(c: SimpleCase) {
  const f = farThings(c);
  if (f) shiftCase(c, { x: -Math.round(f.centre.x), y: -Math.round(f.centre.y) }, away);
}


/** Removes what lies at another place; the chosen models and their damage stay, the cars wait at the new place. */
export function dropFar(c: SimpleCase) {
  if (c.impact && away(c.impact)) {
    c.impact = null;
    c.vehicles.forEach((v) => (v.heading = null));
  }
  c.vehicles.forEach((v, i) => {
    if (v.rest && away(v.rest)) v.rest = null;
    if (v.path?.some(away)) delete v.path;
    if (v.rollStart && away(v.rollStart)) delete v.rollStart;
    if (v.skids) v.skids = v.skids.filter((k) => !k.pts.some(away));
  });
  if (c.pedestrians) c.pedestrians = c.pedestrians.filter((p) => !p.path.some(away));
  if (c.roads) c.roads = c.roads.filter((r) => !r.ctrl.every(away));
  if (c.curbs) c.curbs = c.curbs.filter((k) => !away(k.a));
  if (c.obstacles) {
    const keep = c.obstacles.map((o) => !away(o.a));
    // contacts point at obstacles by index
    if (c.contacts) c.contacts = c.contacts.filter((k) => keep[k.obstacle]).map((k) => ({ ...k, obstacle: keep.slice(0, k.obstacle).filter(Boolean).length }));
    c.obstacles = c.obstacles.filter((_, i) => keep[i]);
  }
  if (c.survey && away({ x: c.survey.x0, y: c.survey.y0 })) delete c.survey;
}

/** What the case already holds, in words; empty = nothing to clear. */
export function contents(c: SimpleCase): string {
  const cars = c.vehicles.filter((v) => v.modelId || v.rest).length;
  const n = (k: number | undefined, name: string) => k && `${name}: ${k}`;
  return [
    n(cars, 'auta'),
    n(c.pedestrians?.length, 'piesi'),
    c.impact && 'miejsce zderzenia',
    n(c.roads?.length, 'drogi'),
    n(c.curbs?.length, 'krawężniki'),
    n(c.obstacles?.length, 'obiekty'),
    c.surround && 'otoczenie',
    (c.weather || c.surface !== 'dry' || c.slope || c.muMeasured) && 'warunki',
  ]
    .filter(Boolean)
    .join(', ');
}

/** Brings the drawn paths to `to` in the same arrangement. */
export function pathsTo(c: SimpleCase, to: Vec2) {
  const pts = [...c.vehicles, ...(c.pedestrians ?? [])].flatMap((v) => v.path ?? []);
  if (!pts.length) return;
  const mid = (k: 'x' | 'y') => (Math.min(...pts.map((p) => p[k])) + Math.max(...pts.map((p) => p[k]))) / 2;
  const d = { x: Math.round(to.x - mid('x')), y: Math.round(to.y - mid('y')) };
  c.vehicles.forEach((v) => (v.path = v.path?.map((p) => ({ x: p.x + d.x, y: p.y + d.y }))));
  c.pedestrians?.forEach((v) => (v.path = v.path.map((p) => ({ x: p.x + d.x, y: p.y + d.y }))));
}
