import { polygonPenetration } from '../dynamics/contact';
import { type PathCurve, pathCurve } from '../dynamics/drive';
import type { Vec2 } from '../math/vec2';
import type { ParamValues, Pose, Scenario } from './scenario';
import { bodyCorners, type VehicleParams } from './vehicle';

/**
 * Impact found by driving: both vehicles move along their paths ("rails") at their speeds until the bodies first touch.
 * Where, at what angle and with which parts they meet follows from the paths, the speeds and who is there first
 * (pv.meet); it is never chosen. Small deviations: pv.off1 / off2 beside the path (+ = left) and pv.psi1Off / psi2Off.
 */
export interface Rails {
  /** Drawn path of each vehicle, in the direction of travel, through the place where they met. */
  paths: [Vec2[], Vec2[]];
}

export interface RailImpact {
  met: boolean;
  poi: [Pose, Pose];
  omega: [number, number];
  /** Angle of the velocity from the heading (a car in a bend stands at an angle to its path) [rad]. */
  beta: [number, number];
  /** Way along each path up to the impact [m]. */
  s: [number, number];
  /** Closest distance when they did not touch [m]. */
  gap: number;
  point: Vec2;
  angle: number;
}

interface Track {
  c: PathCurve;
  /** Direction of travel at each point, unwrapped. */
  dir: number[];
}
interface Prepared {
  tracks: [Track, Track];
  /** Pairs of ways (s1, s2) at which the bodies overlap: only the outer ones matter for the arrival times. */
  touch: Array<[number, number]>;
}

const GRID = 0.75;
const cache = new WeakMap<Rails, Prepared>();

function track(pts: readonly Vec2[]): Track {
  const c = pathCurve(pts);
  const dir: number[] = [];
  c.p.forEach((_, k) => {
    const a = c.p[Math.max(0, k - 1)];
    const b = c.p[Math.min(c.p.length - 1, k + 1)];
    const d = Math.atan2(b.y - a.y, b.x - a.x);
    const last = dir[k - 1] ?? d;
    dir.push(last + Math.atan2(Math.sin(d - last), Math.cos(d - last)));
  });
  return { c, dir };
}

/** Pose at the way s along the track (straight on beyond its ends), `off` to the left of it; k = curvature there. */
export function railPose(t: Track, s: number, off = 0, turn = 0): Pose & { k: number } {
  const { c, dir } = t;
  const n = c.p.length;
  let a: Vec2;
  let psi: number;
  let k = 0;
  if (s <= 0 || s >= c.length) {
    const e = s <= 0 ? 0 : n - 1;
    const d = s <= 0 ? s : s - c.length;
    psi = dir[e];
    a = { x: c.p[e].x + d * Math.cos(psi), y: c.p[e].y + d * Math.sin(psi) };
  } else {
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (c.s[m] <= s) lo = m;
      else hi = m;
    }
    const f = (s - c.s[lo]) / (c.s[hi] - c.s[lo] || 1);
    psi = dir[lo] + f * (dir[hi] - dir[lo]);
    k = c.k[lo] + f * (c.k[hi] - c.k[lo]);
    a = { x: c.p[lo].x + f * (c.p[hi].x - c.p[lo].x), y: c.p[lo].y + f * (c.p[hi].y - c.p[lo].y) };
  }
  return { x: a.x - off * Math.sin(psi), y: a.y + off * Math.cos(psi), psi: psi + turn, k };
}

const outline = (corners: Vec2[], p: Pose): Vec2[] => {
  const c = Math.cos(p.psi);
  const s = Math.sin(p.psi);
  return corners.map((q) => ({ x: p.x + c * q.x - s * q.y, y: p.y + s * q.x + c * q.y }));
};
const radius = (corners: Vec2[]) => Math.max(...corners.map((q) => Math.hypot(q.x, q.y)));

function prepare(r: Rails, vehicles: [VehicleParams, VehicleParams]): Prepared {
  let p = cache.get(r);
  if (p) return p;
  const tracks = r.paths.map(track) as [Track, Track];
  const corners = vehicles.map(bodyCorners);
  const reach = radius(corners[0]) + radius(corners[1]);
  const poses = tracks.map((t) => {
    const n = Math.max(1, Math.ceil(t.c.length / GRID));
    return Array.from({ length: n + 1 }, (_, k) => {
      const s = (t.c.length * k) / n;
      return { s, q: railPose(t, s) };
    });
  });
  const touch: Array<[number, number]> = [];
  for (const a of poses[0]) {
    let A: Vec2[] | null = null;
    const row: number[] = [];
    for (const b of poses[1]) {
      if (Math.hypot(a.q.x - b.q.x, a.q.y - b.q.y) > reach) continue;
      A ??= outline(corners[0], a.q);
      if (polygonPenetration(A, outline(corners[1], b.q)).depth > 0) row.push(b.s);
    }
    // the ends of each row are the extremes of the arrival times
    if (row.length) touch.push([a.s, Math.min(...row)], [a.s, Math.max(...row)]);
  }
  p = { tracks, touch };
  cache.set(r, p);
  return p;
}

/** Do the drawn paths lead the two bodies together at all? */
export const railsMeet = (r: Rails, vehicles: [VehicleParams, VehicleParams]): boolean => prepare(r, vehicles).touch.length > 0;

/** Range of the lag (P2 reaches the start of its path that much later than P1 [s]) at which the bodies touch. */
export function lagRange(r: Rails, vehicles: [VehicleParams, VehicleParams], v1: number, v2: number): [number, number] | null {
  const { touch } = prepare(r, vehicles);
  let lo = Infinity;
  let hi = -Infinity;
  for (const [a, b] of touch) {
    const d = a / v1 - b / v2;
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  return touch.length ? [lo, hi] : null;
}

export function railImpact(sc: Scenario, pv: ParamValues): RailImpact {
  const r = sc.rails!;
  const { tracks, touch } = prepare(r, sc.vehicles);
  const v = [Math.max(0.5, pv.v1), Math.max(0.5, pv.v2)];
  const off = [pv.off1 ?? 0, pv.off2 ?? 0];
  const turn = [pv.psi1Off, pv.psi2Off];
  const corners = sc.vehicles.map(bodyCorners);
  const R = radius(corners[0]) + radius(corners[1]);
  const lags = lagRange(r, sc.vehicles, v[0], v[1]) ?? [0, 0];
  const lag = lags[0] + (pv.meet ?? 0.5) * (lags[1] - lags[0]);
  const ways = (t: number): [number, number] => [v[0] * t, v[1] * (t - lag)];
  // steady cornering: the rear axle runs inside the bend at low speed and outside at high speed
  const slip = v.map((q, i) => {
    const c = sc.vehicles[i];
    return c.lr - (c.mass * c.lf * q * q) / (2 * (c.cAlphaRear ?? c.cAlpha) * (c.lf + c.lr));
  });
  const at = (t: number) =>
    ways(t).map((s, i) => {
      const q = railPose(tracks[i], s, off[i], turn[i]);
      const beta = Math.atan(slip[i] * q.k);
      return { ...q, psi: q.psi - beta, beta };
    });
  const test = (t: number) => {
    const q = at(t);
    const dc = Math.hypot(q[0].x - q[1].x, q[0].y - q[1].y) - R;
    if (dc > 0.2) return { gap: dc, pen: null };
    const pen = polygonPenetration(outline(corners[0], q[0]), outline(corners[1], q[1]));
    return { gap: -pen.depth, pen };
  };
  let t0 = Infinity;
  let t1 = -Infinity;
  for (const [a, b] of touch) {
    t0 = Math.min(t0, a / v[0], b / v[1] + lag);
    t1 = Math.max(t1, a / v[0], b / v[1] + lag);
  }
  const vs = v[0] + v[1];
  let gap = Infinity;
  let met = false;
  let t = 0;
  if (touch.length) {
    // start from where they are still apart
    t = t0 - 4 / vs;
    for (let k = 0; k < 40 && test(t).gap <= 0.05; k++) t -= 6 / vs;
    let free = t;
    while (t < t1 + 6 / vs) {
      const g = test(t).gap;
      if (g <= 0) {
        // back to the first touch, a centimetre deep at most
        let hi = t;
        for (let k = 0; k < 14 && (hi - free) * vs > 0.01; k++) {
          const m = (hi + free) / 2;
          if (test(m).gap > 0) free = m;
          else hi = m;
        }
        t = hi;
        met = free < hi;
        gap = 0;
        break;
      }
      gap = Math.min(gap, g);
      free = t;
      t += Math.max(0.04, 0.9 * g) / vs;
    }
  }
  const q = at(t);
  const pen = polygonPenetration(outline(corners[0], q[0]), outline(corners[1], q[1]));
  return {
    met,
    poi: q.map(({ x, y, psi }) => ({ x, y, psi })) as [Pose, Pose],
    omega: [v[0] * q[0].k, v[1] * q[1].k],
    beta: [q[0].beta, q[1].beta],
    s: ways(t),
    gap: Number.isFinite(gap) ? gap : 50,
    point: pen.point,
    angle: Math.atan2(pen.n.x, -pen.n.y),
  };
}

/** The way driven up to the impact, beside the drawn line by the found deviation (for the replay and the grip check). */
export function railApproach(sc: Scenario, pv: ParamValues, im: RailImpact, i: 0 | 1, step = 1): Vec2[] {
  const t = prepare(sc.rails!, sc.vehicles).tracks[i];
  const off = (i ? pv.off2 : pv.off1) ?? 0;
  const n = Math.max(1, Math.round(Math.max(step, im.s[i]) / step));
  return Array.from({ length: n }, (_, k) => {
    const { x, y } = railPose(t, (im.s[i] * k) / n, off);
    return { x, y };
  });
}
