import { approaches } from './approach';
import { groundHeight, obstacleGround, type Pose, type RigidState, type Scenario, type ObstacleEvent, type SimOutcome, type WheelDamage, wheelPositions, type VehicleParams } from '@crashit/physics-core';

/** States at the start of the impact (first contact for the detailed model, the POI for the impulse model). */
const preStates = (o: SimOutcome): [RigidState, RigidState] => o.impact.pre;

export { smoothPath } from './approach';

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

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

/** Springs and wheels of vehicle i at time t as computed (TrajectorySample.a); null: this run was made without them. */
function chassisAt(o: SimOutcome, t: number, i: number): number[] | null {
  const tr = t < 0 || !o.post?.trajectory?.length ? o.pre : o.post.trajectory;
  if (!tr?.length || !tr[0].a) return null;
  const at = Math.min(t, tr[tr.length - 1].t);
  let lo = 0;
  let hi = tr.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (tr[m].t <= at) lo = m;
    else hi = m;
  }
  const [a, b] = [tr[lo].a?.[i], tr[hi].a?.[i]];
  if (!a || !b) return a ?? b ?? null;
  const f = Math.max(0, Math.min(1, (at - tr[lo].t) / (tr[hi].t - tr[lo].t || 1)));
  return a.map((x, k) => (k === 7 ? x : x + (b[k] - x) * f));
}
/** Angle every wheel has turned by [rad], when the run has turning wheels. */
export const wheelAngles = (o: SimOutcome, t: number, i: number): number[] | null => chassisAt(o, t, i)?.slice(3, 7) ?? null;

/** Shortest approach shown [s]. */
const APPROACH_T = 2.5;
/** Replay start [s, negative]: long enough to see the approach, the braking and the whole drawn path (max 12 s). */
export function replayStart(sc: Scenario, o: SimOutcome): number {
  if (o.pre?.length) return Math.min(-0.5, o.pre[0].t);
  return -Math.min(12, Math.max(APPROACH_T, ...approaches(sc, o).map((a) => Math.max(a.pathTime, a.brakeTime + 1))));
}

/** Whether the driver of vehicle i has the brakes on at time t: before the impact while the marks were made, after it as described. */
export function brakingAt(sc: Scenario, o: SimOutcome, t: number, i: number): boolean {
  if (t >= 0) return sc.wheels[i].some((w) => w.mode !== 'rolling' && (w.mode === 'locked' || w.brakeFactor > 0.05));
  return !o.pre?.length && -t < approaches(sc, o)[i].brakeTime;
}
/** When the wheels of vehicle i locked before the impact [s, negative]; 0 = they did not. */
export const skidStart = (sc: Scenario, o: SimOutcome, i: number): number => (o.pre?.length || !approaches(sc, o)[i].locked ? 0 : -approaches(sc, o)[i].brakeTime);
/** Wheels locked by the braking before the impact. */
export const skidsBefore = (sc: Scenario, o: SimOutcome, t: number, i: number): boolean => t < 0 && approaches(sc, o)[i].locked && brakingAt(sc, o, t, i);

/** Poses of both vehicles at replay time t (t < 0: the approach, see approach.ts). */
export function posesAt(sc: Scenario, o: SimOutcome, t: number): [Pose, Pose] {
  // free run: the driven motion before the contact (and the end of the run when the cars did not meet)
  if (o.pre?.length && (t < 0 || !o.post?.trajectory?.length)) return [0, 1].map((i) => sampleToPose(sampleAt(o.pre!, Math.min(t, 0), i))) as [Pose, Pose];
  if (t < 0 || !o.post?.trajectory?.length) {
    return approaches(sc, o).map((a) => {
      const { x, y, psi } = a.at(Math.min(t, 0));
      return { x, y, psi };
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

/**
 * Steering angle of the front wheels [rad, + = left]: the driver's own in a free run, otherwise where the front axle is
 * going. After the impact nobody steers: the wheels stay as they were.
 */
export function steerAt(sc: Scenario, o: SimOutcome, t: number, i: number): number {
  const tb = Math.min(t, 0);
  if (o.pre?.length) return sampleAt(o.pre, tb, i)[7] ?? 0;
  const ap = approaches(sc, o)[i];
  const h = 0.05;
  const a = ap.at(tb - h);
  const b = ap.at(tb);
  const psi = (a.psi + b.psi) / 2;
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const u = Math.cos(psi) * dx + Math.sin(psi) * dy;
  if (u < 0.02) return 0;
  return Math.max(-0.6, Math.min(0.6, Math.atan2(Math.cos(psi) * dy - Math.sin(psi) * dx + wrap(b.psi - a.psi) * sc.vehicles[i].lf, u)));
}

/** Speed (m/s) of vehicle i at time t. */
export function speedAt(sc: Scenario, o: SimOutcome, t: number, i: number): number {
  if (o.pre?.length && (t < 0 || !o.post?.trajectory?.length)) {
    const q = sampleAt(o.pre, Math.min(t, 0), i);
    return Math.hypot(q[3], q[4]);
  }
  if (t < 0 || !o.post?.trajectory?.length) {
    return approaches(sc, o)[i].at(Math.min(t, 0)).v;
  }
  const tr = o.post.trajectory;
  let k = tr.findIndex((q) => q.t >= t);
  if (k < 0) k = tr.length - 1;
  return Math.hypot(tr[k].s[i][3], tr[k].s[i][4]);
}

/** Tyre marks of the skids before the impact (or of the whole run): stretches where an axle slid, per wheel. */
export function skidMarks(v: VehicleParams, o: SimOutcome, i: number): Array<{ path: Array<{ x: number; y: number }>; times: number[] }> {
  const pre = o.pre ?? [];
  const out: Array<{ path: Array<{ x: number; y: number }>; times: number[] }> = [];
  wheelPositions(v).forEach((w, j) => {
    let run: (typeof out)[number] | null = null;
    for (const q of pre) {
      const s = q.s[i];
      const a = q.a?.[i];
      // each wheel on its own where they turn, otherwise the whole axle
      if ((a ? (a[7] >> j) & 1 : ((s[8] ?? 0) >> (j < 2 ? 0 : 1)) & 1) === 0) {
        run = null;
        continue;
      }
      if (!run) out.push((run = { path: [], times: [] }));
      run.path.push(toWorld({ x: s[0], y: s[1], psi: s[2] }, w.a, w.b));
      run.times.push(q.t);
    }
  });
  return out.filter((r) => r.path.length > 2);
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

/** One blow that crushed a car: the first impact of the two cars (`main`), a further one, or a roadside object. */
export interface Blow {
  t: number;
  duration: number;
  energy: number;
  crush: Float64Array;
  wheels: WheelDamage[];
  main?: boolean;
}
const blowCache = new WeakMap<SimOutcome, [Blow[], Blow[]]>();
/** Everything that crushed car i, in the order it came. */
export function blowsOf(o: SimOutcome, i: number): Blow[] {
  let b = blowCache.get(o);
  if (!b) {
    b = [0, 1].map((k) =>
      [
        ...(o.stages ?? []).map((s, n): Blow => ({ t: s.t, duration: s.duration, energy: s.energy[k], crush: s.crush[k], wheels: s.wheels[k], main: n === 0 })),
        ...(o.dents ?? []).filter((d) => d.vehicle === k).map((d): Blow => ({ t: d.t, duration: d.duration, energy: d.energy, crush: d.crush, wheels: d.wheels })),
      ].sort((x, y) => x.t - y.t),
    ) as [Blow[], Blow[]];
    blowCache.set(o, b);
  }
  return b[i];
}
/** Share of a blow's crush that is there at time t; most of the work is done in the first half of the contact. */
const grown = (b: Blow, t: number, o: SimOutcome): number => (b.main ? firstCrush(t, o) : Math.max(0, Math.min(1, (t - b.t) / Math.max(0.02, Math.min(0.12, 0.6 * b.duration)))));

/** Roadside objects hit, before the cars met as well. */
export const objectHits = (o: SimOutcome): ObstacleEvent[] => [...(o.hitBefore ?? []), ...(o.post?.obstacleEvents ?? [])];
export function crushProgress(t: number, o?: SimOutcome | null, i?: number): number {
  if (o?.dents?.length && i !== undefined) {
    const b = blowsOf(o, i);
    const E = b.map((q) => q.energy + 1);
    return b.length ? b.reduce((a, q, k) => a + E[k] * grown(q, t, o), 0) / E.reduce((a, e) => a + e, 0) : 1;
  }
  const st = o?.stages;
  if (!st || st.length < 2) return firstCrush(t, o);
  const E = st.map((s) => s.energy[0] + s.energy[1]);
  const all = E.reduce((a, b) => a + b, 0);
  return all > 0 ? (E[0] * firstCrush(t, o) + (all - E[0]) * laterCrush(t, o)) / all : 1;
}
/** Share of the crush of the impacts after the first one that is there at time t. */
export function laterCrush(t: number, o?: SimOutcome | null, i?: number): number {
  if (o?.dents?.length && i !== undefined) {
    const b = blowsOf(o, i).slice(1);
    const E = b.map((q) => q.energy + 1);
    return b.length ? b.reduce((a, q, k) => a + E[k] * grown(q, t, o), 0) / E.reduce((a, e) => a + e, 0) : 0;
  }
  const st = o?.stages?.slice(1) ?? [];
  const E = st.map((s) => s.energy[0] + s.energy[1] + 1);
  const all = E.reduce((a, b) => a + b, 0);
  // most of the work is done in the first half of the contact
  return all > 0 ? st.reduce((a, s, k) => a + E[k] * Math.max(0, Math.min(1, (t - s.t) / Math.max(0.02, Math.min(0.12, 0.6 * s.duration)))), 0) / all : 0;
}
/** Share of the crush of the first impact that is there at time t. */
export function firstCrush(t: number, o?: SimOutcome | null, i?: number): number {
  if (o?.dents?.length && i !== undefined) {
    const b = blowsOf(o, i)[0];
    if (b && !b.main) return grown(b, t, o);
  }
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
/** Travel of a wheel down from its place at rest [m]. */
const DROOP = 0.11;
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
  if (chassisAt(o, 0, i)) {
    // computed with springs and dampers: shown as it is; after the end the body settles
    const end = o.post?.trajectory?.at(-1)?.t ?? 0;
    return (t) => {
      const pose = posesAt(sc, o, t)[i];
      const gz = wp.map((w) => {
        const q = toWorld(pose, w.a, w.b);
        return groundHeight(sc.curbs, q) + obstacleGround(sc.obstacles, q);
      });
      let [z, pitch, roll] = chassisAt(o, t, i)!;
      if (t > end) {
        const k = 1 - Math.exp(-5 * (t - end)) * Math.cos(7 * (t - end));
        z += ((gz[0] + gz[1] + gz[2] + gz[3]) / 4 - z) * k;
        pitch += (Math.atan2((gz[2] + gz[3] - gz[0] - gz[1]) / 2, v.lf + v.lr) - pitch) * k;
        roll += (Math.atan2((gz[0] + gz[2] - gz[1] - gz[3]) / 2, v.track) - roll) * k;
      }
      // a wheel hangs on its arm: when the body lifts further than the spring reaches, it leaves the ground
      const wheelZ = wp.map((w, j) => Math.max(gz[j], z - w.a * pitch + w.b * roll - DROOP)) as BodyAttitude['wheelZ'];
      return { z, pitch, roll, wheelZ };
    };
  }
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
      if (t < -0.02) {
        // velocity and yaw rate from the poses (braking pitches the body, cornering rolls it)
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
