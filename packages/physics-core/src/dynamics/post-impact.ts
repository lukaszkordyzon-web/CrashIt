import { Rk4 } from '../math/rk4';
import type { VehicleParams } from '../model/vehicle';
import { type WheelConfig, staticNormalLoads, wheelPositions } from '../model/wheel';

/** Per-vehicle state layout: [x, y, ψ, u, v, r, W] — W = accumulated friction work [J]. */
export const STATE_DIM = 7;
export const IX = 0;
export const IY = 1;
export const IPSI = 2;
export const IU = 3;
export const IV = 4;
export const IR = 5;
export const IW = 6;

const MODE_ROLLING = 0;
const MODE_BRAKED = 1;
const MODE_LOCKED = 2;

export interface PostImpactOptions {
  dt: number;
  tMax: number;
  mu: number;
  /** Regularisation of sign functions [m/s]. */
  eps?: number;
  /** Low-speed floor for slip-angle computation [m/s]. */
  vEps?: number;
  vStop?: number;
  rStop?: number;
  holdSteps?: number;
  /** Record a trajectory sample every recordDt seconds (0/undefined = off). */
  recordDt?: number;
  g?: number;
}

export interface TrajectorySample {
  t: number;
  /** [x, y, ψ, u, v, r] for each vehicle. */
  s: [number[], number[]];
}

export type PostImpactStatus = 'OK' | 'NOT_STOPPED';

export interface PostImpactResult {
  status: PostImpactStatus;
  /** Final states [x, y, ψ, u, v, r, W] per vehicle. */
  final: [number[], number[]];
  tStop: [number, number];
  /** Kinetic energy at start [J]. */
  kinetic0: [number, number];
  /** Kinetic energy at end [J]. */
  kineticEnd: [number, number];
  steps: number;
  trajectory?: TrajectorySample[];
}

/** Pre-computed per-vehicle constants for the hot loop. */
interface VehCtx {
  m: number;
  I: number;
  a: Float64Array;
  b: Float64Array;
  N: Float64Array;
  muN: Float64Array;
  mode: Int8Array;
  kb: Float64Array;
  cd: Float64Array;
  sd: Float64Array;
  cAlpha: number;
  fr: number;
}

function makeCtx(v: VehicleParams, wheels: WheelConfig[], mu: number, g: number): VehCtx {
  const pos = wheelPositions(v);
  const N = staticNormalLoads(v, g);
  const ctx: VehCtx = {
    m: v.mass,
    I: v.Iz,
    a: new Float64Array(4),
    b: new Float64Array(4),
    N: new Float64Array(4),
    muN: new Float64Array(4),
    mode: new Int8Array(4),
    kb: new Float64Array(4),
    cd: new Float64Array(4),
    sd: new Float64Array(4),
    cAlpha: v.cAlpha,
    fr: v.rollingResistance,
  };
  for (let j = 0; j < 4; j++) {
    const w = wheels[j];
    ctx.a[j] = pos[j].a;
    ctx.b[j] = pos[j].b;
    ctx.N[j] = N[j];
    ctx.muN[j] = mu * w.muFactor * N[j];
    ctx.mode[j] = w.mode === 'locked' ? MODE_LOCKED : w.mode === 'braked' ? MODE_BRAKED : MODE_ROLLING;
    ctx.kb[j] = w.brakeFactor;
    ctx.cd[j] = Math.cos(w.steer);
    ctx.sd[j] = Math.sin(w.steer);
  }
  return ctx;
}

/**
 * 3-DOF vehicle right-hand side with tyre forces (linear + Kamm circle) per wheel.
 * See docs/02-specyfikacja-fazy-1.md §2.
 */
function vehicleRhs(c: VehCtx, s: Float64Array, o: number, out: Float64Array, eps: number, vEps: number): void {
  const psi = s[o + IPSI];
  const u = s[o + IU];
  const v = s[o + IV];
  const r = s[o + IR];
  const cp = Math.cos(psi);
  const sp = Math.sin(psi);
  let Fx = 0;
  let Fy = 0;
  let M = 0;
  let P = 0;
  const eps2 = eps * eps;
  for (let j = 0; j < 4; j++) {
    const aj = c.a[j];
    const bj = c.b[j];
    const wbx = u - r * bj;
    const wby = v + r * aj;
    const cd = c.cd[j];
    const sd = c.sd[j];
    const wx = cd * wbx + sd * wby;
    const wy = -sd * wbx + cd * wby;
    const muN = c.muN[j];
    let fx: number;
    let fy: number;
    if (c.mode[j] === MODE_LOCKED) {
      const den = Math.sqrt(wx * wx + wy * wy + eps2);
      fx = (-muN * wx) / den;
      fy = (-muN * wy) / den;
    } else {
      const sgn = wx / Math.sqrt(wx * wx + eps2);
      fx = c.mode[j] === MODE_BRAKED ? -c.kb[j] * muN * sgn : -c.fr * c.N[j] * sgn;
      const awx = Math.abs(wx);
      const alpha = Math.atan2(wy, awx > vEps ? awx : vEps);
      fy = -c.cAlpha * alpha;
      const rem = muN * muN - fx * fx;
      const lim = rem > 0 ? Math.sqrt(rem) : 0;
      if (fy > lim) fy = lim;
      else if (fy < -lim) fy = -lim;
    }
    const fbx = cd * fx - sd * fy;
    const fby = sd * fx + cd * fy;
    Fx += fbx;
    Fy += fby;
    M += aj * fby - bj * fbx;
    P += fx * wx + fy * wy;
  }
  out[o + IX] = u * cp - v * sp;
  out[o + IY] = u * sp + v * cp;
  out[o + IPSI] = r;
  out[o + IU] = Fx / c.m + v * r;
  out[o + IV] = Fy / c.m - u * r;
  out[o + IR] = M / c.I;
  out[o + IW] = -P;
}

const kineticOf = (c: VehCtx, s: ArrayLike<number>, o: number): number =>
  0.5 * c.m * (s[o + IU] * s[o + IU] + s[o + IV] * s[o + IV]) + 0.5 * c.I * s[o + IR] * s[o + IR];

/** Global-frame velocity → body-frame (u, v). */
export function globalToBodyVelocity(vx: number, vy: number, psi: number): [number, number] {
  const c = Math.cos(psi);
  const s = Math.sin(psi);
  return [c * vx + s * vy, -s * vx + c * vy];
}

/**
 * Integrate both vehicles from their post-impact states until rest (RK4, fixed step).
 * @param init per vehicle [x, y, ψ, u, v, r]
 */
export function simulatePostImpact(
  vehicles: [VehicleParams, VehicleParams],
  wheels: [WheelConfig[], WheelConfig[]],
  init: [number[], number[]],
  opts: PostImpactOptions,
): PostImpactResult {
  const g = opts.g ?? 9.81;
  const eps = opts.eps ?? 0.05;
  const vEps = opts.vEps ?? 0.5;
  const vStop = opts.vStop ?? 0.05;
  const rStop = opts.rStop ?? 0.02;
  const hold = opts.holdSteps ?? 10;
  const h = opts.dt;
  const ctx = [makeCtx(vehicles[0], wheels[0], opts.mu, g), makeCtx(vehicles[1], wheels[1], opts.mu, g)];
  const dim = 2 * STATE_DIM;
  const s = new Float64Array(dim);
  for (let i = 0; i < 2; i++) {
    for (let k = 0; k < 6; k++) s[i * STATE_DIM + k] = init[i][k];
    s[i * STATE_DIM + IW] = 0;
  }
  const kinetic0: [number, number] = [kineticOf(ctx[0], s, 0), kineticOf(ctx[1], s, STATE_DIM)];
  const frozen = [false, false];
  const quiet = [0, 0];
  const tStop = [0, 0];

  const f = (_t: number, st: Float64Array, out: Float64Array): void => {
    for (let i = 0; i < 2; i++) {
      const o = i * STATE_DIM;
      if (frozen[i]) {
        for (let k = 0; k < STATE_DIM; k++) out[o + k] = 0;
      } else {
        vehicleRhs(ctx[i], st, o, out, eps, vEps);
      }
    }
  };

  const recordDt = opts.recordDt ?? 0;
  const traj: TrajectorySample[] | undefined = recordDt > 0 ? [] : undefined;
  const record = (t: number): void => {
    traj?.push({
      t,
      s: [Array.from(s.subarray(0, 6)), Array.from(s.subarray(STATE_DIM, STATE_DIM + 6))],
    });
  };
  let nextRecord = 0;
  if (traj) {
    record(0);
    nextRecord = recordDt;
  }

  // Detect vehicles already at rest at t = 0.
  for (let i = 0; i < 2; i++) {
    const o = i * STATE_DIM;
    if (Math.hypot(s[o + IU], s[o + IV]) < vStop && Math.abs(s[o + IR]) < rStop) {
      frozen[i] = true;
      s[o + IU] = s[o + IV] = s[o + IR] = 0;
    }
  }

  const rk = new Rk4(dim);
  let t = 0;
  let steps = 0;
  const maxSteps = Math.ceil(opts.tMax / h - 1e-9);
  while (!(frozen[0] && frozen[1]) && steps < maxSteps) {
    rk.step(f, t, s, h);
    t += h;
    steps++;
    for (let i = 0; i < 2; i++) {
      if (frozen[i]) continue;
      const o = i * STATE_DIM;
      if (Math.hypot(s[o + IU], s[o + IV]) < vStop && Math.abs(s[o + IR]) < rStop) {
        if (++quiet[i] >= hold) {
          frozen[i] = true;
          tStop[i] = t;
          // Remaining (tiny) kinetic energy is booked as friction work to keep the balance exact.
          s[o + IW] += kineticOf(ctx[i], s, o);
          s[o + IU] = s[o + IV] = s[o + IR] = 0;
        }
      } else {
        quiet[i] = 0;
      }
    }
    if (traj && t >= nextRecord - 1e-12) {
      record(t);
      nextRecord += recordDt;
    }
  }
  if (traj && traj[traj.length - 1].t < t) record(t);
  for (let i = 0; i < 2; i++) if (!frozen[i]) tStop[i] = t;

  return {
    status: frozen[0] && frozen[1] ? 'OK' : 'NOT_STOPPED',
    final: [Array.from(s.subarray(0, STATE_DIM)), Array.from(s.subarray(STATE_DIM, dim))],
    tStop: [tStop[0], tStop[1]],
    kinetic0,
    kineticEnd: [kineticOf(ctx[0], s, 0), kineticOf(ctx[1], s, STATE_DIM)],
    steps,
    trajectory: traj,
  };
}
