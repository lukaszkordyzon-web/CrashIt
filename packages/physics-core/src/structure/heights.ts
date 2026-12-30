import type { Face } from '../model/layout';
import type { VehicleParams } from '../model/vehicle';

/**
 * Heights of the parts that take the load of an impact, and what becomes of the stiffness when they do not meet.
 * Bumper beams and rails of cars lie at 0.41–0.51 m (the height rule for bumpers of cars), of SUVs and vans some 10 cm
 * higher; the sides are held by the sill and the door beams. Orders of magnitude for a body type, not data of a model.
 */
export interface Band {
  lo: number;
  hi: number;
}

/** Height of the bumper beam and rails (front / rear) or of the sill and door beams (sides) above the road [m]. */
export function structureBand(v: VehicleParams, face: Face): Band {
  const given = v.bands?.[face === 'left' || face === 'right' ? 'side' : face];
  if (given) return given;
  // taller cars carry their structure higher: 1.45 m → 0.46 m, 1.67 m → 0.55 m, van 1.97 m → 0.57 m
  const up = Math.max(0, Math.min(0.11, 0.41 * (v.height - 1.45)));
  if (face === 'left' || face === 'right') return { lo: 0.2 + 0.7 * up, hi: 0.56 + up };
  const mid = 0.46 + up + (face === 'rear' ? 0.02 : 0);
  return { lo: mid - 0.08, hi: mid + 0.08 };
}

/** What meets what, as seen from vehicle 1 (index 0) and vehicle 2. */
export interface HeightMatch {
  /** Share of the lower of the two structures that meets the other one (1 = they meet fully). */
  share: number;
  /** Middle of vehicle 1's structure above that of vehicle 2 [m] (> 0: it rides over). */
  over: number;
  /** Height above the road at which they press on each other [m]. */
  at: number;
}

/** `nose`: how much the struck face of each car is lowered (braking dive) or raised [m]. */
export function heightMatch(a: Band, b: Band, da = 0, db = 0): HeightMatch {
  const lo = Math.max(a.lo + da, b.lo + db);
  const hi = Math.min(a.hi + da, b.hi + db);
  const share = Math.max(0, Math.min(1, (hi - lo) / Math.min(a.hi - a.lo, b.hi - b.lo)));
  const [ma, mb] = [(a.lo + a.hi) / 2 + da, (b.lo + b.hi) / 2 + db];
  return { share, over: ma - mb, at: (ma + mb) / 2 };
}

/**
 * Stiffness left when the structures miss each other. The lower car is met above its rails (radiator, bonnet, wings), the
 * higher one still pushes with its frame but unevenly; above a sill there are only the door and the B-pillar.
 * [gain of vehicle 1, gain of vehicle 2]
 */
export function heightGains(m: HeightMatch): [number, number] {
  // the first two thirds of the overlap are enough for the beams to lock onto each other
  const miss = 1 - Math.min(1, m.share / 0.67);
  const lower = 1 - 0.5 * miss;
  const upper = 1 - 0.2 * miss;
  return m.over > 0 ? [upper, lower] : [lower, upper];
}

/** Extra force the bumper beam brings in from the far rail when only one of the two rails is hit. */
export const BEAM_TIE = 0.25;

/**
 * Offset impact: the beam ties the two rails together, so a hit on one of them is held by part of the other as well (a
 * partial overlap is stiffer per metre of its width than a full one). `lo`…`hi`: the part of the face that is hit [m].
 */
export function beamGain(v: VehicleParams, face: Face, lo: number, hi: number): number {
  if (v.barrier || face === 'left' || face === 'right') return 1;
  const r = 0.3 * v.width;
  const has = (y: number) => lo < y + 0.05 && hi > y - 0.05;
  // both rails hit: nothing to share; none (a pole in the middle, a scrape along the wing): only in the middle does the beam pull
  if (has(r) && has(-r)) return 1;
  if (has(r) || has(-r)) return 1 + BEAM_TIE;
  return lo < 0.15 && hi > -0.15 ? 1 + BEAM_TIE / 2 : 1;
}

/**
 * Sill, roof rail and door beams carry a load on the side past the edges of whatever hits it: this much width of the
 * side works besides the part that is hit [m]. From the pole and trolley tests of docs/walidacja/testy-nhtsa.json.
 */
export const SIDE_SPREAD = 0.6;

/** Stiffness per metre of a side hit over `width` [m], against a hit over a trolley's or a car's front. */
export function spreadGain(width: number): number {
  const w = Math.max(0.2, Math.min(1.7, width));
  return ((w + SIDE_SPREAD) / w) * (1.7 / (1.7 + SIDE_SPREAD));
}
