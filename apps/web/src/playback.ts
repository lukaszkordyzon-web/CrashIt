import { groundHeight, obstacleGround, type Pose, type RigidState, type Scenario, type SimOutcome, wheelPositions, type VehicleParams } from '@crashit/physics-core';

/** States at the start of the impact (first contact for the detailed model, the POI for the impulse model). */
const preStates = (o: SimOutcome): [RigidState, RigidState] => o.impact.pre;

type P2 = { x: number; y: number };

/**
 * Smooth curve through the points (centripetal Catmull–Rom), sampled every ~`step` metres, with cumulative arc length.
 */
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

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Approach of vehicle i along its drawn path, as a function of the distance d before the impact pose; null = none. */
type Approach = (d: number) => Pose;
const approachCache = new WeakMap<SimOutcome, Array<Approach | null>>();
function approaches(sc: Scenario, o: SimOutcome): Array<Approach | null> {
  let a = approachCache.get(o);
  if (a && a.length) return a;
  a = preStates(o).map((pre, i) => {
    const path = sc.approach?.[i];
    const v = Math.hypot(pre.vx, pre.vy);
    if (!path?.length || v < 0.3) return null;
    const ux = pre.vx / v;
    const uy = pre.vy / v;
    const E = { x: pre.x, y: pre.y };
    // the drawn path ends near the impact point; the curve joins it to the actual pre-impact pose with a straight
    // lead-in along the velocity, so position and direction are continuous at the impact
    const far = path.filter((p) => Math.hypot(p.x - E.x, p.y - E.y) > 3);
    if (!far.length) return null;
    const last = far[far.length - 1];
    const lead = Math.min(4, 0.4 * Math.hypot(last.x - E.x, last.y - E.y));
    const pts = [...far, { x: E.x - ux * lead, y: E.y - uy * lead }, E];
    const { p, s } = smoothPath(pts);
    const total = s[s.length - 1];
    const slip = wrap(pre.psi - Math.atan2(uy, ux));
    const first = Math.atan2(p[1].y - p[0].y, p[1].x - p[0].x);
    return (d: number): Pose => {
      const fade = slip * Math.exp(-d / 6);
      if (d >= total) {
        const e = d - total;
        return { x: p[0].x - Math.cos(first) * e, y: p[0].y - Math.sin(first) * e, psi: first + fade };
      }
      const target = total - d;
      let lo = 0;
      let hi = s.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (s[mid] <= target) lo = mid;
        else hi = mid;
      }
      const f = (target - s[lo]) / (s[hi] - s[lo] || 1);
      const dir = Math.atan2(p[hi].y - p[lo].y, p[hi].x - p[lo].x);
      // heading unwrapped next to the impact heading so the replay does not spin through ±π
      return { x: p[lo].x + (p[hi].x - p[lo].x) * f, y: p[lo].y + (p[hi].y - p[lo].y) * f, psi: pre.psi + wrap(dir + fade - pre.psi) };
    };
  });
  approachCache.set(o, a);
  return a;
}

/** Sample of a recorded trajectory at time t (clamped to its ends), linear between the samples. */
function sampleAt(tr: Array<{ t: number; s: number[][] }>, t: number, i: number): number[] {
  if (t <= tr[0].t) return tr[0].s[i];
  if (t >= tr[tr.length - 1].t) return tr[tr.length - 1].s[i];
  let lo = 0;
  let hi = tr.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (tr[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = tr[lo].s[i];
  const b = tr[hi].s[i];
  const f = (t - tr[lo].t) / (tr[hi].t - tr[lo].t || 1);
  return a.map((x, k) => x + ((b[k] ?? x) - x) * f);
}

/** Replay start [s, negative]: 1 s before the impact, or long enough to drive the whole drawn path (max 12 s). */
export function replayStart(sc: Scenario, o: SimOutcome): number {
  if (o.pre?.length) return Math.min(-0.5, o.pre[0].t);
  let T = 1;
  preStates(o).forEach((pre, i) => {
    const path = sc.approach?.[i];
    const v = Math.hypot(pre.vx, pre.vy);
    if (!path?.length || v < 0.3) return;
    let L = 0;
    const pts = [...path, { x: pre.x, y: pre.y }];
    for (let k = 1; k < pts.length; k++) L += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y);
    T = Math.max(T, Math.min(12, L / v));
  });
  return -T;
}

/** Poses of both vehicles at replay time t (t < 0: approach along the drawn path, else straight with the pre-impact velocity). */
export function posesAt(sc: Scenario, o: SimOutcome, t: number): [Pose, Pose] {
  // free run: the driven motion before the contact (and the end of the run when the cars did not meet)
  if (o.pre?.length && (t < 0 || !o.post?.trajectory?.length)) return [0, 1].map((i) => sampleToPose(sampleAt(o.pre!, Math.min(t, 0), i))) as [Pose, Pose];
  if (t < 0 || !o.post?.trajectory?.length) {
    const pre = preStates(o);
    const tt = Math.min(t, 0);
    const ap = sc.approach ? approaches(sc, o) : [null, null];
    return pre.map((s, i) => {
      const f = ap[i];
      if (f) return f(-tt * Math.hypot(s.vx, s.vy));
      return { x: s.x + s.vx * tt, y: s.y + s.vy * tt, psi: s.psi + s.omega * tt };
    }) as [Pose, Pose];
  }
  const tr = o.post.trajectory;
  if (t >= tr[tr.length - 1].t) return [0, 1].map((i) => sampleToPose(tr[tr.length - 1].s[i])) as [Pose, Pose];
  let lo = 0;
  let hi = tr.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (tr[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = tr[lo];
  const b = tr[hi];
  const f = (t - a.t) / (b.t - a.t || 1);
  return [0, 1].map((i) => {
    const p = a.s[i];
    const q = b.s[i];
    return { x: p[0] + (q[0] - p[0]) * f, y: p[1] + (q[1] - p[1]) * f, psi: p[2] + (q[2] - p[2]) * f };
  }) as [Pose, Pose];
}

const sampleToPose = (s: number[]): Pose => ({ x: s[0], y: s[1], psi: s[2] });

/** Roll angle [rad] of vehicle i at replay time t (0 = on its wheels; roll-over from the physics). */
export function rollAt(o: SimOutcome, t: number, i: number): number {
  const tr = o.post?.trajectory;
  if (!tr?.length || t <= 0) return 0;
  if (t >= tr[tr.length - 1].t) return tr[tr.length - 1].s[i][6] ?? 0;
  let lo = 0;
  let hi = tr.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (tr[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = tr[lo].s[i][6] ?? 0;
  const b = tr[hi].s[i][6] ?? 0;
  return a + ((b - a) * (t - tr[lo].t)) / (tr[hi].t - tr[lo].t || 1);
}

/** Speed (m/s) of vehicle i at time t. */
export function speedAt(sc: Scenario, o: SimOutcome, t: number, i: number): number {
  if (o.pre?.length && (t < 0 || !o.post?.trajectory?.length)) {
    const q = sampleAt(o.pre, Math.min(t, 0), i);
    return Math.hypot(q[3], q[4]);
  }
  if (t < 0 || !o.post?.trajectory?.length) {
    const s = preStates(o)[i];
    return Math.hypot(s.vx, s.vy);
  }
  const tr = o.post.trajectory;
  let k = tr.findIndex((q) => q.t >= t);
  if (k < 0) k = tr.length - 1;
  return Math.hypot(tr[k].s[i][3], tr[k].s[i][4]);
}

/** World-frame wheel contact paths (for tyre marks). */
export function wheelPaths(v: VehicleParams, o: SimOutcome, i: number): Array<Array<{ x: number; y: number }>> {
  const tr = o.post?.trajectory ?? [];
  return wheelPositions(v).map((w) =>
    tr.map((q) => {
      const [x, y, psi] = q.s[i];
      const c = Math.cos(psi);
      const s = Math.sin(psi);
      return { x: x + c * w.a - s * w.b, y: y + s * w.a + c * w.b };
    }),
  );
}

export const toWorld = (p: Pose, lx: number, ly: number) => {
  const c = Math.cos(p.psi);
  const s = Math.sin(p.psi);
  return { x: p.x + c * lx - s * ly, y: p.y + s * lx + c * ly };
};

/**
 * Visual crush progress at replay time t. Detailed model: the share of the deformation energy absorbed by then
 * (the crush grows during the contact phase, t = 0 is the first contact). Impulse model: it has no duration, so the
 * deformation is grown during the last instants of approach and is complete at the moment of impact.
 */
export const CRUSH_ENGAGE = 0.05;
export function crushProgress(t: number, o?: SimOutcome | null): number {
  const d = o?.detail;
  if (d && d.samples.length) {
    if (t <= 0) return 0;
    if (t >= d.duration) return 1;
    const smp = d.samples;
    const k = Math.min(smp.length - 1, Math.floor(t / d.sampleDt));
    let emax = 0;
    for (const q of smp) emax = Math.max(emax, q.E);
    let e = 0;
    for (let j = 0; j <= k; j++) e = Math.max(e, smp[j].E);
    return emax > 0 ? e / emax : 1;
  }
  return Math.max(0, Math.min(1, (t + CRUSH_ENGAGE) / CRUSH_ENGAGE));
}

/* ------------------------------ suspension ------------------------------ */

export interface BodyAttitude {
  /** Body heave [m] (relative to static ride height, includes kerb lift). */
  z: number;
  /** Pitch [rad], positive = nose down (rotation about body +y). */
  pitch: number;
  /** Roll [rad], positive = left side up (rotation about body +x). */
  roll: number;
  /** Ground height under each wheel FL, FR, RL, RR [m]. */
  wheelZ: [number, number, number, number];
}

const PITCH_PER_G = (2.2 * Math.PI) / 180;
const ROLL_PER_G = (4.5 * Math.PI) / 180;
const KICK_PITCH = 0.075; // rad/s per m/s of Δu at impact
const KICK_ROLL = 0.06;
const KICK_HEAVE = 0.012; // m/s per m/s of |Δv|

/**
 * Visual body motion on the suspension: pitch/roll follow the tyre-force accelerations of the replay through a
 * spring–damper (~1.4 Hz, ζ ≈ 0.35), wheels follow the ground (kerbs), the body follows the wheel plane, and the
 * impact gives the body a kick. Pre-computed once per outcome, sampled at any replay time.
 */
export function suspensionTrack(sc: Scenario, o: SimOutcome, i: number, tStart: number): (t: number) => BodyAttitude {
  const v = sc.vehicles[i];
  const wp = wheelPositions(v);
  const L = v.lf + v.lr;
  const dt = 1 / 240;
  const tr = o.post?.trajectory ?? [];
  const tEnd = (tr.length ? tr[tr.length - 1].t : 0) + 2.5;
  const n = Math.max(2, Math.ceil((tEnd - tStart) / dt) + 1);
  const out = { z: new Float32Array(n), pitch: new Float32Array(n), roll: new Float32Array(n), w: new Float32Array(4 * n) };
  const g = 9.81;
  const pre = preStates(o)[i];
  const post = o.impact.post?.[i];
  // body-frame velocity change at impact
  let du = 0;
  let dv = 0;
  if (post && o.status !== 'NO_CONTACT') {
    const c = Math.cos(pre.psi);
    const s = Math.sin(pre.psi);
    const dx = post.vx - pre.vx;
    const dy = post.vy - pre.vy;
    du = c * dx + s * dy;
    dv = -s * dx + c * dy;
  }
  const bodyVel = (t: number) => {
    // body-frame (u, v, r) from the trajectory (pre-impact: constant)
    if (t < 0 || !tr.length) {
      if (o.pre?.length) {
        // free run: the recorded body-frame velocities
        const q = sampleAt(o.pre, Math.min(t, 0), i);
        return [q[3], q[4], q[5]];
      }
      if (sc.approach?.[i] && t < -0.02) {
        // along a drawn path: velocity and yaw rate from the poses (cornering rolls the body)
        const h = 0.01;
        const a = posesAt(sc, o, t - h)[i];
        const b = posesAt(sc, o, t + h)[i];
        const vx = (b.x - a.x) / (2 * h);
        const vy = (b.y - a.y) / (2 * h);
        const ps = posesAt(sc, o, t)[i].psi;
        return [Math.cos(ps) * vx + Math.sin(ps) * vy, -Math.sin(ps) * vx + Math.cos(ps) * vy, wrap(b.psi - a.psi) / (2 * h)];
      }
      const c = Math.cos(pre.psi);
      const s = Math.sin(pre.psi);
      return [c * pre.vx + s * pre.vy, -s * pre.vx + c * pre.vy, pre.omega];
    }
    let lo = 0;
    let hi = tr.length - 1;
    if (t >= tr[hi].t) return [0, 0, 0];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (tr[mid].t <= t) lo = mid;
      else hi = mid;
    }
    const a = tr[lo].s[i];
    const b = tr[hi].s[i];
    const f = (t - tr[lo].t) / (tr[hi].t - tr[lo].t || 1);
    return [a[3] + (b[3] - a[3]) * f, a[4] + (b[4] - a[4]) * f, a[5] + (b[5] - a[5]) * f];
  };
  // state: [x, ẋ] for heave, pitch, roll
  const st = [0, 0, 0, 0, 0, 0];
  const wH = 2 * Math.PI * 1.45;
  const wR = 2 * Math.PI * 1.25;
  const zeta = 0.35;
  let prev = bodyVel(tStart);
  let kicked = false;
  for (let k = 0; k < n; k++) {
    const t = tStart + k * dt;
    const pose = posesAt(sc, o, t)[i];
    const c = Math.cos(pose.psi);
    const s = Math.sin(pose.psi);
    const gz = wp.map((w) => {
      const q = { x: pose.x + c * w.a - s * w.b, y: pose.y + s * w.a + c * w.b };
      return groundHeight(sc.curbs, q) + obstacleGround(sc.obstacles, q);
    });
    for (let j = 0; j < 4; j++) out.w[4 * k + j] = gz[j];
    const cur = bodyVel(t);
    let ax = 0;
    let ay = 0;
    if (k > 0 && (t < -1e-9 || t - dt > 0)) {
      ax = (cur[0] - prev[0]) / dt - cur[1] * cur[2];
      ay = (cur[1] - prev[1]) / dt + cur[0] * cur[2];
    }
    prev = cur;
    if (!kicked && t >= 0) {
      kicked = true;
      st[1] += KICK_HEAVE * Math.hypot(du, dv);
      st[3] += -KICK_PITCH * du;
      st[5] += -KICK_ROLL * dv;
    }
    // targets: wheel plane (kerbs) + inertial attitude
    const zT = (gz[0] + gz[1] + gz[2] + gz[3]) / 4;
    const pT = Math.atan2((gz[2] + gz[3]) / 2 - (gz[0] + gz[1]) / 2, L) + -Math.max(-1.2, Math.min(1.2, ax / g)) * PITCH_PER_G;
    const rT = Math.atan2((gz[0] + gz[2]) / 2 - (gz[1] + gz[3]) / 2, v.track) + Math.max(-1.2, Math.min(1.2, ay / g)) * ROLL_PER_G;
    const targ = [zT, pT, rT];
    const om = [wH, wH, wR];
    for (let d = 0; d < 3; d++) {
      const x = st[2 * d];
      const xd = st[2 * d + 1];
      const acc = om[d] * om[d] * (targ[d] - x) - 2 * zeta * om[d] * xd;
      st[2 * d + 1] = xd + acc * dt;
      st[2 * d] = x + st[2 * d + 1] * dt;
    }
    out.z[k] = st[0];
    out.pitch[k] = st[2];
    out.roll[k] = st[4];
  }
  return (t: number) => {
    const f = Math.max(0, Math.min(n - 1, (t - tStart) / dt));
    const k = Math.min(n - 2, Math.floor(f));
    const r = f - k;
    const L2 = (arr: Float32Array) => arr[k] + (arr[k + 1] - arr[k]) * r;
    const wz = [0, 1, 2, 3].map((j) => out.w[4 * k + j] + (out.w[4 * (k + 1) + j] - out.w[4 * k + j]) * r) as BodyAttitude['wheelZ'];
    return { z: L2(out.z), pitch: L2(out.pitch), roll: L2(out.roll), wheelZ: wz };
  };
}

/** Attitude of a parked vehicle (wreck view): static, on the kerbs. */
export function staticAttitude(v: VehicleParams, pose: Pose, curbs: Scenario['curbs']): BodyAttitude {
  const wp = wheelPositions(v);
  const c = Math.cos(pose.psi);
  const s = Math.sin(pose.psi);
  const gz = wp.map((w) => groundHeight(curbs, { x: pose.x + c * w.a - s * w.b, y: pose.y + s * w.a + c * w.b })) as BodyAttitude['wheelZ'];
  return {
    z: (gz[0] + gz[1] + gz[2] + gz[3]) / 4,
    pitch: Math.atan2((gz[2] + gz[3]) / 2 - (gz[0] + gz[1]) / 2, v.lf + v.lr),
    roll: Math.atan2((gz[0] + gz[2]) / 2 - (gz[1] + gz[3]) / 2, v.track),
    wheelZ: gz,
  };
}
