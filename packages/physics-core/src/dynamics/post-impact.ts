import { Rk4 } from '../math/rk4';
import { solveImpact } from '../impact/kudlich-slibar';
import { bodyCorners, type VehicleParams } from '../model/vehicle';
import { polygonPenetration } from './contact';
import { type WheelConfig, staticNormalLoads, wheelPositions } from '../model/wheel';
import { type Curb, crossedCurb, groundHeight } from '../model/curb';

/**
 * Per-vehicle state layout: [x, y, ψ, u, v, r, W, aₓ, a_y] — W = accumulated friction work [J]; aₓ, a_y = body-frame
 * acceleration seen by the suspension (first-order lag τ of the tyre-force acceleration), driving the load transfer.
 */
export const STATE_DIM = 9;
export const IX = 0;
export const IY = 1;
export const IPSI = 2;
export const IU = 3;
export const IV = 4;
export const IR = 5;
export const IW = 6;
export const IAX = 7;
export const IAY = 8;
/** Suspension lag of the load transfer [s]. */
const TAU_LT = 0.1;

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
  /**
   * Secondary vehicle–vehicle contacts: when the body outlines penetrate deeper than at the start (the overlap at
   * t = 0 is the crush of the primary impact) while closing, a further Kudlich–Slibar impulse is applied.
   * The allowed overlap relaxes at `relax` [m/s] (default 1): once the bodies slide off the crushed zone, undeformed
   * parts may not interpenetrate. Omit to integrate both vehicles independently.
   */
  contact?: { e: number; muC: number; tolerance?: number; maxImpulses?: number; relax?: number };
  /**
   * Kerbs. A wheel reaching a kerb face from the low side either climbs it (losing the normal-velocity energy needed
   * to lift the wheel over the face) or, below the climbing speed, is stopped by it (impulse at the wheel, small rebound).
   */
  curbs?: readonly Curb[];
  /** Dynamic (quasi-static) load transfer from longitudinal/lateral acceleration. Default true. */
  loadTransfer?: boolean;
}

export interface CurbEvent {
  t: number;
  vehicle: number;
  wheel: number;
  point: { x: number; y: number };
  /** 'climb' = wheel went up the kerb, 'blocked' = kerb stopped the wheel. */
  kind: 'climb' | 'blocked';
  /** Energy dissipated [J]. */
  energy: number;
}

export interface SecondaryImpact {
  t: number;
  point: { x: number; y: number };
  /** Impulse on vehicle 2 [N·s]. */
  S: { x: number; y: number };
  /** Energy dissipated [J]. */
  energy: number;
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
  /** Secondary contacts after the primary impact (only with options.contact). */
  secondary: SecondaryImpact[];
  /** Kerb strikes (only with options.curbs). */
  curbEvents: CurbEvent[];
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
  /** Static loads and per-wheel load-transfer coefficients [N per m/s²]. */
  N0: Float64Array;
  kx: Float64Array;
  ky: Float64Array;
  /** μ·muFactor per wheel. */
  muW: Float64Array;
  transfer: boolean;
}

/** CoG height used when the vehicle does not give one [m]. */
export const cogHeightOf = (v: VehicleParams): number => v.cogHeight ?? 0.37 * v.height;

function makeCtx(v: VehicleParams, wheels: WheelConfig[], mu: number, g: number, transfer: boolean): VehCtx {
  const pos = wheelPositions(v);
  const N = staticNormalLoads(v, g);
  const L = v.lf + v.lr;
  const hc = transfer ? cogHeightOf(v) : 0;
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
    N0: new Float64Array(4),
    kx: new Float64Array(4),
    ky: new Float64Array(4),
    muW: new Float64Array(4),
    transfer,
  };
  for (let j = 0; j < 4; j++) {
    const w = wheels[j];
    ctx.a[j] = pos[j].a;
    ctx.b[j] = pos[j].b;
    ctx.N[j] = N[j];
    ctx.N0[j] = N[j];
    ctx.muW[j] = mu * w.muFactor;
    ctx.muN[j] = mu * w.muFactor * N[j];
    // braking (ax < 0) loads the front axle; a left turn (ay > 0) loads the right wheels — split by static axle share
    const front = j < 2;
    const left = j % 2 === 0;
    ctx.kx[j] = ((front ? -1 : 1) * v.mass * hc) / (2 * L);
    ctx.ky[j] = ((left ? -1 : 1) * v.mass * hc * (front ? v.lr : v.lf)) / (L * v.track);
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
  const ax = s[o + IAX];
  const ay = s[o + IAY];
  if (c.transfer) {
    for (let j = 0; j < 4; j++) {
      const n = c.N0[j] + c.kx[j] * ax + c.ky[j] * ay;
      const nj = n > 0 ? n : 0;
      c.N[j] = nj;
      c.muN[j] = c.muW[j] * nj;
    }
  }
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
  if (c.transfer) {
    out[o + IAX] = (Fx / c.m - ax) / TAU_LT;
    out[o + IAY] = (Fy / c.m - ay) / TAU_LT;
  } else {
    out[o + IAX] = 0;
    out[o + IAY] = 0;
  }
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
  const lt = opts.loadTransfer ?? true;
  const ctx = [makeCtx(vehicles[0], wheels[0], opts.mu, g, lt), makeCtx(vehicles[1], wheels[1], opts.mu, g, lt)];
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

  // ---- secondary contacts ----
  const cc = opts.contact;
  const local = cc ? vehicles.map((v) => bodyCorners(v)) : null;
  const outline = (i: number) => {
    const o = i * STATE_DIM;
    const c = Math.cos(s[o + IPSI]);
    const sn = Math.sin(s[o + IPSI]);
    return local![i].map((p) => ({ x: s[o + IX] + c * p.x - sn * p.y, y: s[o + IY] + sn * p.x + c * p.y }));
  };
  const secondary: SecondaryImpact[] = [];
  let allowed = cc ? Math.max(0, polygonPenetration(outline(0), outline(1)).depth) : 0;
  const tol = cc?.tolerance ?? 0.03;
  const maxImp = cc?.maxImpulses ?? 60;
  const relax = (cc?.relax ?? 1) * h;
  const checkContact = (time: number): void => {
    if (!cc || secondary.length >= maxImp) return;
    allowed = Math.max(0, allowed - relax);
    const pen = polygonPenetration(outline(0), outline(1));
    if (pen.depth <= allowed + tol) {
      allowed = Math.min(allowed, Math.max(0, pen.depth));
      return;
    }
    const states = [0, 1].map((i) => {
      const o = i * STATE_DIM;
      const c = Math.cos(s[o + IPSI]);
      const sn = Math.sin(s[o + IPSI]);
      return { x: s[o + IX], y: s[o + IY], psi: s[o + IPSI], vx: c * s[o + IU] - sn * s[o + IV], vy: sn * s[o + IU] + c * s[o + IV], omega: s[o + IR] };
    });
    // relative velocity of the contact point along n (A→B): closing when the material point of B moves towards A
    const pv = (k: number) => ({ x: states[k].vx - states[k].omega * (pen.point.y - states[k].y), y: states[k].vy + states[k].omega * (pen.point.x - states[k].x) });
    const p0 = pv(0);
    const p1 = pv(1);
    const closing = (p0.x - p1.x) * pen.n.x + (p0.y - p1.y) * pen.n.y;
    allowed = pen.depth;
    if (closing <= 1e-3) return;
    const res = solveImpact(
      { mass: ctx[0].m, Iz: ctx[0].I, state: states[0] },
      { mass: ctx[1].m, Iz: ctx[1].I, state: states[1] },
      { point: pen.point, angle: Math.atan2(pen.n.x, -pen.n.y), e: cc.e, muC: cc.muC },
    );
    if (res.status !== 'OK') return;
    for (let i = 0; i < 2; i++) {
      const o = i * STATE_DIM;
      const st = res.post[i];
      const [u, v] = globalToBodyVelocity(st.vx, st.vy, st.psi);
      s[o + IU] = u;
      s[o + IV] = v;
      s[o + IR] = st.omega;
      // energy lost in the contact is booked as work, keeping T + W = T0 per vehicle in total
      frozen[i] = false;
      quiet[i] = 0;
    }
    const dT = res.kineticBefore - res.kineticAfter;
    s[IW] += dT / 2;
    s[STATE_DIM + IW] += dT / 2;
    secondary.push({ t: time, point: pen.point, S: res.S, energy: dT });
  };

  // ---- kerbs ----
  const curbs = opts.curbs && opts.curbs.length ? opts.curbs : null;
  const wpos = vehicles.map((v) => wheelPositions(v));
  const wheelWorld = (i: number, j: number) => {
    const o = i * STATE_DIM;
    const c = Math.cos(s[o + IPSI]);
    const sn = Math.sin(s[o + IPSI]);
    const p = wpos[i][j];
    return { x: s[o + IX] + c * p.a - sn * p.b, y: s[o + IY] + sn * p.a + c * p.b };
  };
  const prevW = [0, 1].map((i) => [0, 1, 2, 3].map((j) => wheelWorld(i, j)));
  const prevH = prevW.map((ws) => ws.map((p) => groundHeight(curbs ?? undefined, p)));
  const curbEvents: CurbEvent[] = [];
  const checkCurbs = (time: number): void => {
    if (!curbs) return;
    for (let i = 0; i < 2; i++) {
      if (frozen[i]) continue;
      const o = i * STATE_DIM;
      const R = vehicles[i].wheelRadius ?? 0.31;
      for (let j = 0; j < 4; j++) {
        const p1 = wheelWorld(i, j);
        const h1 = groundHeight(curbs, p1);
        const h0 = prevH[i][j];
        if (h1 > h0 + 1e-6) {
          const hit = crossedCurb(curbs, prevW[i][j], p1, h1);
          if (hit) {
            const dh = h1 - h0;
            const c = Math.cos(s[o + IPSI]);
            const sn = Math.sin(s[o + IPSI]);
            const u = s[o + IU];
            const v = s[o + IV];
            const w = s[o + IR];
            const vx = c * u - sn * v;
            const vy = sn * u + c * v;
            const rx = p1.x - s[o + IX];
            const ry = p1.y - s[o + IY];
            const { n } = hit;
            const vn = (vx - w * ry) * n.x + (vy + w * rx) * n.y;
            const rn = rx * n.y - ry * n.x;
            const mEff = 1 / (1 / ctx[i].m + (rn * rn) / ctx[i].I);
            // normal speed needed to lift the wheel over the face (grows as the kerb approaches the wheel radius)
            const vc = Math.sqrt(2 * g * dh) * (1 + (2 * dh) / R);
            let vn2: number;
            let kind: CurbEvent['kind'];
            if (vn > vc) {
              vn2 = Math.sqrt(vn * vn - vc * vc);
              kind = 'climb';
            } else {
              vn2 = -0.1 * Math.max(0, vn);
              kind = 'blocked';
              // put the wheel back on the low side of the face
              const back = hit.depth + 1e-3;
              s[o + IX] -= back * n.x;
              s[o + IY] -= back * n.y;
            }
            const J = mEff * (vn2 - Math.max(0, vn));
            const T0 = kineticOf(ctx[i], s, o);
            const nvx = vx + (J * n.x) / ctx[i].m;
            const nvy = vy + (J * n.y) / ctx[i].m;
            const nw = w + (rn * J) / ctx[i].I;
            s[o + IU] = c * nvx + sn * nvy;
            s[o + IV] = -sn * nvx + c * nvy;
            s[o + IR] = nw;
            const dT = T0 - kineticOf(ctx[i], s, o);
            s[o + IW] += dT;
            quiet[i] = 0;
            curbEvents.push({ t: time, vehicle: i, wheel: j, point: p1, kind, energy: dT });
            if (kind === 'blocked') {
              for (let k = 0; k < 4; k++) {
                prevW[i][k] = wheelWorld(i, k);
                prevH[i][k] = groundHeight(curbs, prevW[i][k]);
              }
              break;
            }
          }
        }
        prevW[i][j] = p1;
        prevH[i][j] = h1;
      }
    }
  };

  const rk = new Rk4(dim);
  let t = 0;
  let steps = 0;
  const maxSteps = Math.ceil(opts.tMax / h - 1e-9);
  while (!(frozen[0] && frozen[1]) && steps < maxSteps) {
    rk.step(f, t, s, h);
    t += h;
    steps++;
    checkContact(t);
    checkCurbs(t);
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
          s[o + IAX] = s[o + IAY] = 0;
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
    secondary,
    curbEvents,
  };
}
