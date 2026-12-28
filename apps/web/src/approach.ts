import type { Pose, RigidState, Scenario, SimOutcome } from '@crashit/physics-core';

/**
 * How the vehicles reach the impact (replay only; the physics starts at the impact with the computed speed). The car
 * drives the drawn path, or straight on, as a car can: the rear axle follows the front, the braking that left the
 * marks before the impact is shown, and bends are taken no faster than the tyres allow.
 */

type P2 = { x: number; y: number };
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Smooth curve through the points (centripetal Catmull–Rom), sampled every ~`step` metres, with cumulative arc length. */
export function smoothPath(pts: P2[], step = 0.25): { p: P2[]; s: number[] } {
  const q = pts.filter((a, k) => k === 0 || Math.hypot(a.x - pts[k - 1].x, a.y - pts[k - 1].y) > 1e-3);
  const out: P2[] = [];
  if (q.length < 2) return { p: q, s: q.map(() => 0) };
  for (let k = 0; k < q.length - 1; k++) {
    const p0 = q[Math.max(0, k - 1)];
    const p1 = q[k];
    const p2 = q[k + 1];
    const p3 = q[Math.min(q.length - 1, k + 2)];
    // centripetal parametrisation: no cusps or loops on uneven spacing
    const d = (a: P2, b: P2) => Math.max(1e-4, Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y)));
    const t0 = 0;
    const t1 = t0 + (p0 === p1 ? d(p1, p2) : d(p0, p1));
    const t2 = t1 + d(p1, p2);
    const t3 = t2 + (p3 === p2 ? d(p1, p2) : d(p2, p3));
    const A0 = p0 === p1 ? { x: 2 * p1.x - p2.x, y: 2 * p1.y - p2.y } : p0;
    const A3 = p3 === p2 ? { x: 2 * p2.x - p1.x, y: 2 * p2.y - p1.y } : p3;
    const n = Math.max(2, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / step));
    for (let j = 0; j < n; j++) {
      const t = t1 + ((t2 - t1) * j) / n;
      const L = (a: P2, b: P2, ta: number, tb: number) => ({ x: ((tb - t) * a.x + (t - ta) * b.x) / (tb - ta), y: ((tb - t) * a.y + (t - ta) * b.y) / (tb - ta) });
      const a1 = L(A0, p1, t0, t1);
      const a2 = L(p1, p2, t1, t2);
      const a3 = L(p2, A3, t2, t3);
      const b1 = L(a1, a2, t0, t2);
      const b2 = L(a2, a3, t1, t3);
      out.push(L(b1, b2, t1, t2));
    }
  }
  out.push(q[q.length - 1]);
  const s = [0];
  for (let k = 1; k < out.length; k++) s.push(s[k - 1] + Math.hypot(out[k].x - out[k - 1].x, out[k].y - out[k - 1].y));
  return { p: out, s };
}

/** Points every `step` metres along a polyline (the last one is kept exactly). */
function resample(p: P2[], s: number[], step: number): P2[] {
  const total = s[s.length - 1];
  const n = Math.max(2, Math.round(total / step));
  const out: P2[] = [];
  let k = 0;
  for (let j = 0; j <= n; j++) {
    const at = (total * j) / n;
    while (k < s.length - 2 && s[k + 1] < at) k++;
    const f = (at - s[k]) / (s[k + 1] - s[k] || 1);
    out.push({ x: p[k].x + (p[k + 1].x - p[k].x) * f, y: p[k].y + (p[k + 1].y - p[k].y) * f });
  }
  return out;
}
/** Gaussian smoothing with fixed ends: a driver turns the wheel gradually, clicked points have corners. */
function relax(p: P2[], sigma: number): P2[] {
  const m = Math.ceil(2.5 * sigma);
  return p.map((q, i) => {
    const w = Math.min(m, i, p.length - 1 - i);
    if (!w) return q;
    const sg = (sigma * w) / m;
    let [x, y, t] = [0, 0, 0];
    for (let j = -w; j <= w; j++) {
      const g = Math.exp(-(j * j) / (2 * sg * sg));
      x += g * p[i + j].x;
      y += g * p[i + j].y;
      t += g;
    }
    return { x: x / t, y: y / t };
  });
}

export interface Approach {
  /** Longest time before the impact covered by the drawn path [s] (0 = no path). */
  pathTime: number;
  /** Time of braking before the impact [s]; whether the wheels were locked. */
  brakeTime: number;
  locked: boolean;
  /** Pose and speed at time t ≤ 0. */
  at(t: number): Pose & { v: number };
}

const G = 9.81;
/** Share of the grip used in bends before the braking, and the gentle changes of speed around them [m/s²]. */
const BEND_SHARE = 0.55;
const EASE_UP = 1.8;
const EASE_DOWN = 2.5;
/** Time the deceleration takes to build up [s]. */
const RAMP = 0.2;
const DS = 0.25;
/** Rolling start before the drawn path or the braking [m]. */
const LEAD = 30;

function build(sc: Scenario, pre: RigidState, i: number): Approach {
  const v0 = Math.hypot(pre.vx, pre.vy);
  const E = { x: pre.x, y: pre.y };
  if (v0 < 0.3) return { pathTime: 0, brakeTime: 0, locked: false, at: (t) => ({ x: E.x + pre.vx * t, y: E.y + pre.vy * t, psi: pre.psi + pre.omega * t, v: v0 }) };
  const [ux, uy] = [pre.vx / v0, pre.vy / v0];
  const mu = sc.values?.muRoad ?? 0.75;
  // ---- line from the impact backwards: q[0] = impact, every DS metres
  const drawn = !!sc.approach?.[i]?.length;
  const far = (sc.approach?.[i] ?? sc.guide?.[i] ?? []).filter((p) => Math.hypot(p.x - E.x, p.y - E.y) > 3);
  let q: P2[] = [E];
  let pathLen = 0;
  if (far.length) {
    // the drawn path ends near the impact point; a straight lead-in along the velocity makes position and direction
    // continuous at the impact
    const last = far[far.length - 1];
    const lead = Math.min(4, 0.4 * Math.hypot(last.x - E.x, last.y - E.y));
    const c = smoothPath([...far, { x: E.x - ux * lead, y: E.y - uy * lead }, E]);
    pathLen = c.s[c.s.length - 1];
    const line = resample(c.p, c.s, DS);
    q = relax(line, Math.max(2.2, Math.min(3.5, 0.22 * v0)) / DS).reverse();
  }
  const straightFrom = q.length - 1;
  const br = sc.approachBrake?.[i] ?? null;
  const brakeDist = br && br.dist > 0 ? br.dist : 0;
  const need = Math.max(pathLen, brakeDist) + LEAD + 3 * v0;
  const end = q[straightFrom];
  const [bx, by] = straightFrom > 0 ? [end.x - q[straightFrom - 1].x, end.y - q[straightFrom - 1].y] : [-ux, -uy];
  const bl = Math.hypot(bx, by) || 1;
  for (let k = 1; k * DS < need - straightFrom * DS; k++) q.push({ x: end.x + (bx / bl) * k * DS, y: end.y + (by / bl) * k * DS });
  const n = q.length;
  // ---- arc length back from the impact, direction of travel
  const s = new Float64Array(n);
  for (let k = 1; k < n; k++) s[k] = s[k - 1] + Math.hypot(q[k].x - q[k - 1].x, q[k].y - q[k - 1].y);
  const dir = new Float64Array(n);
  dir[0] = Math.atan2(uy, ux);
  for (let k = 1; k < n; k++) {
    const a = q[Math.min(n - 1, k + 1)];
    const b = q[k - 1];
    dir[k] = dir[k - 1] + wrap(Math.atan2(b.y - a.y, b.x - a.x) - dir[k - 1]);
  }
  // ---- heading: the rear axle rolls after the front (kinematic single-track model), driven forwards
  const lr = sc.vehicles?.[i]?.lr ?? 1.4;
  const psi = new Float64Array(n);
  psi[n - 1] = dir[n - 1];
  for (let k = n - 2; k >= 0; k--) psi[k] = psi[k + 1] + ((s[k + 1] - s[k]) * Math.sin(dir[k] - psi[k + 1])) / lr;
  // the slide angle at the impact fades in over the last metres
  const off = wrap(pre.psi - psi[0]);
  const base = pre.psi - off - psi[0];
  for (let k = 0; k < n; k++) psi[k] += base + off * Math.exp(-((s[k] / 5) ** 2));
  // ---- speed: back from the impact speed; braking first, then an even drive slowed down in bends
  const v = new Float64Array(n);
  const t = new Float64Array(n);
  v[0] = v0;
  const dec = br ? br.share * mu * G : 0;
  for (let k = 1; k < n; k++) {
    const ds = s[k] - s[k - 1];
    // the deceleration builds up over the first moments of the braking (its far end)
    const a = s[k] <= brakeDist ? dec * Math.min(1, (brakeDist - s[k] + ds) / Math.max(ds, RAMP * v[k - 1])) : 0;
    v[k] = Math.sqrt(v[k - 1] ** 2 + 2 * a * ds);
  }
  if (far.length) {
    const cruise = v[n - 1];
    const cap = new Float64Array(n).fill(Infinity);
    for (let k = 4; k < n - 4; k++) {
      const kap = Math.abs(dir[k + 4] - dir[k - 4]) / (s[k + 4] - s[k - 4]);
      cap[k] = Math.max(3, Math.sqrt((BEND_SHARE * mu * G) / Math.max(1e-5, kap)));
    }
    let k0 = 0;
    while (k0 < n - 1 && s[k0] < brakeDist) k0++;
    // the speed at the impact and during the braking is known; before it the car speeds up out of the bend
    for (let k = k0 + 1; k < n; k++) v[k] = Math.max(Math.min(cruise, cap[k]), Math.sqrt(Math.max(0, v[k - 1] ** 2 - 2 * EASE_UP * (s[k] - s[k - 1]))));
    // and slows down gently before it
    for (let k = k0 + 1; k < n; k++) v[k] = Math.min(v[k], Math.sqrt(v[k - 1] ** 2 + 2 * EASE_DOWN * (s[k] - s[k - 1])));
  }
  for (let k = 1; k < n; k++) t[k] = t[k - 1] - (2 * (s[k] - s[k - 1])) / Math.max(0.2, v[k] + v[k - 1]);
  const timeAt = (d: number) => {
    let k = 0;
    while (k < n - 1 && s[k] < d) k++;
    return -t[k];
  };
  return {
    pathTime: drawn && far.length ? timeAt(pathLen) : 0,
    brakeTime: brakeDist ? timeAt(brakeDist) : 0,
    locked: !!br?.locked,
    at: (time) => {
      if (time >= 0) return { x: E.x, y: E.y, psi: pre.psi, v: v0 };
      let lo = 0;
      let hi = n - 1;
      if (time <= t[hi]) {
        const e = (t[hi] - time) * v[hi];
        return { x: q[hi].x - Math.cos(dir[hi]) * e, y: q[hi].y - Math.sin(dir[hi]) * e, psi: psi[hi], v: v[hi] };
      }
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (t[mid] >= time) lo = mid;
        else hi = mid;
      }
      // even acceleration within the step: the share of the way from the speeds at its ends
      const h = t[lo] - t[hi];
      const u = (t[lo] - time) / h;
      const f = (u * (v[lo] + (u * (v[hi] - v[lo])) / 2)) / ((v[lo] + v[hi]) / 2);
      const mix = (a: number, b: number) => a + (b - a) * f;
      return { x: mix(q[lo].x, q[hi].x), y: mix(q[lo].y, q[hi].y), psi: mix(psi[lo], psi[hi]), v: v[lo] + (v[hi] - v[lo]) * u };
    },
  };
}

const cache = new WeakMap<SimOutcome, Approach[]>();
export function approaches(sc: Scenario, o: SimOutcome): Approach[] {
  let a = cache.get(o);
  // solved along the paths: the way really driven, up to where they met
  const s = o.rail ? { ...sc, approach: o.rail.approach } : sc;
  if (!a) cache.set(o, (a = o.impact.pre.map((p, i) => build(s, p, i))));
  return a;
}
