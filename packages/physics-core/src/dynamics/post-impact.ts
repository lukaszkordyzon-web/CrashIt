import type { Vec2 } from '../math/vec2';
import { Chassis, type ChassisState, esp, type TyreForce, tyreForce } from './chassis';
import type { RigidState } from '../impact/kudlich-slibar';
import { Rk4 } from '../math/rk4';
import { solveImpact } from '../impact/kudlich-slibar';
import { bodyCorners, type VehicleParams } from '../model/vehicle';
import { damageFromProfile, kerbPinch, kerbWheelDamage, type WheelDamage } from '../damage/wheels';
import { ObjectContact, type ObjectDent } from './object-crush';
import { type Penetration, polygonPenetration } from './contact';
import { DentedShape, dentedPenetration } from '../structure/shape';
import { type WheelConfig, staticNormalLoads, wheelPositions } from '../model/wheel';
import { type Curb, crossedCurb, groundHeight, offRoad } from '../model/curb';
import { type Obstacle, type ObstacleEvent, OBSTACLE_PROPS, ditchDepthAt, obstacleOutline, restOrientation, rollSection } from '../model/obstacle';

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
  contact?: { e: number; muC: number; tolerance?: number; maxImpulses?: number; relax?: number;
    /** Crushed outlines after the primary impact: then the bodies may fill the dents, but not overlap beyond them. */
    shapes?: [DentedShape, DentedShape];
    /** A further blow of some weight worked out with the deformable structures, crushed as they are by now; null: a mere touch. */
    detailed?: (states: [RigidState, RigidState], crushed: [Float64Array, Float64Array], pitch: [number, number]) => FurtherImpact | null };
  /**
   * Kerbs. A wheel reaching a kerb face from the low side either climbs it (losing the normal-velocity energy needed
   * to lift the wheel over the face) or, below the climbing speed, is stopped by it (impulse at the wheel, small rebound).
   */
  curbs?: readonly Curb[];
  /** Wheels bend or break when they slide sideways into a kerb. Default true. */
  wheelBreaks?: boolean;
  /** Dynamic (quasi-static) load transfer from longitudinal/lateral acceleration. Default true. */
  loadTransfer?: boolean;
  /**
   * Roadside objects: posts, trees, shelters (yielding / breaking obstacles), steel and concrete barriers, ditches
   * (lower ground, soft soil, trip the car when it slides into them).
   */
  obstacles?: readonly Obstacle[];
  /** Outlines of the cars: objects then press dents into them. With `contact.shapes` those are used. */
  shapes?: [DentedShape, DentedShape];
  /** Objects that lie broken already. */
  brokenObstacles?: readonly number[];
  /** Roll-over (tripping on kerbs, ditches and barriers, rolling on the body). Default true. */
  rollover?: boolean;
  /**
   * Peak friction of a rolling tyre over the sliding friction `mu` (μ_peak / μ_slide, dry asphalt ≈ 1.2, ice ≈ 1).
   * A tyre gives μ_peak at small slip (cornering, ABS braking) and falls to μ_slide when it slides (locked wheels,
   * a spinning car). Default 1 (one friction value).
   */
  peak?: number;
  /** Road gradient as a plane z = x·slope.x + y·slope.y (e.g. 0.05 = 5 % rising along +x). */
  slope?: { x: number; y: number };
  /**
   * Driver of vehicle i, called once per step: front-wheel steering angle and longitudinal force demand per wheel
   * [N] (+ traction, − braking; the tyre's friction circle limits it and what is left of it the side force).
   * Null: the wheels as configured (no driver, e.g. after the impact). `hold` keeps a driven car from being taken
   * as stopped.
   */
  control?: (t: number, i: number, st: DriveState) => DriveCommand | null;
  /** Springs, dampers and turning wheels of both cars (see Chassis) and what they start from; absent: simple load transfer. */
  chassis?: [ChassisState | null, ChassisState | null];
  /** Angle [rad] every wheel of each car stands off by (bent), on top of what its driver steers. */
  toe?: [readonly number[], readonly number[]];
  /** ESP and traction control, per vehicle (only with `chassis` and a driver). */
  esp?: [boolean, boolean];
  /** End the run early (e.g. when the two vehicles meet). Called after every step. */
  stopWhen?: (t: number, st: [DriveState, DriveState]) => boolean;
}

/** A later impact of the same two cars, from the deformable structures. */
export interface FurtherImpact {
  duration: number;
  post: [RigidState, RigidState];
  crushed: [Float64Array, Float64Array];
  /** Poses during the contact [x, y, ψ, u, v, r]. */
  trajectory: Array<{ t: number; s: [number[], number[]] }>;
  point: Vec2;
  S: Vec2;
  energy: number;
  /** Height above the road at which they met [m]. */
  height: number;
  /** Wheels as they are after it. */
  wheels?: [WheelDamage[], WheelDamage[]];
}

/** What a driver does in one step. */
export interface DriveCommand {
  /** Steering angle of the (single-track equivalent) front wheel [rad]; the two wheels follow Ackermann geometry. */
  steer: number;
  /** Traction force per wheel [N] (≥ 0; the friction circle limits it). */
  fx: readonly number[];
  /** Keeps a driven car from being taken as stopped. */
  hold: boolean;
  /**
   * Braking as a share of the grip (0–1). ABS: each wheel brakes with up to ≈ 93 % of its peak grip at its current
   * (dynamic) load, keeping the rest of the friction circle for the side force.
   */
  brake?: number;
  /** Locked wheels (no ABS): every wheel slides at μ_slide and the car does not steer. */
  lock?: boolean;
}

/** Closing speed from which a further contact is worked out with the deformable structures [m/s]. */
const BLOW = 1.5;
/** Share of the peak grip an ABS uses for braking (the rest keeps the car steerable). */
export const ABS_SHARE = 0.93;
/** Slip-angle scale of the fall from peak to sliding friction past the peak [rad]. */
const PEAK_FALL = 0.15;
/** Load sensitivity of the cornering stiffness and of the friction. */
const CA_DEGRESSION = 0.2;
const MU_DEGRESSION = 0.1;

/** State handed to a driver: position, heading, body-frame velocities and yaw rate. */
export interface DriveState {
  x: number;
  y: number;
  psi: number;
  u: number;
  v: number;
  r: number;
  /** A wheel is broken off: the car cannot be driven any more. */
  broken?: boolean;
}

/** Roll-over summary of one vehicle. */
export interface RollSummary {
  /** Largest |roll| reached [rad]. */
  maxRoll: number;
  /** Number of quarter turns completed (0 = stayed on its wheels). */
  quarterTurns: number;
  /** Orientation at rest. */
  rest: 'wheels' | 'side' | 'roof';
  /** Roll angle at rest [rad]. */
  phi: number;
  /** CoG position where the car tipped past ~35° (start of the roll-over); null when it did not. */
  start: Vec2 | null;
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

/** A wheel bent or broken by sliding sideways into a kerb. */
export interface WheelBreak {
  t: number;
  vehicle: number;
  wheel: number;
  /** Sideways speed of the wheel into the kerb [m/s]. */
  speed: number;
  point: { x: number; y: number };
  damage: WheelDamage;
}

export interface SecondaryImpact {
  t: number;
  point: { x: number; y: number };
  /** Impulse on vehicle 2 [N·s]. */
  S: { x: number; y: number };
  /** Energy dissipated [J]. */
  energy: number;
  /** Worked out with the deformable structures: how long it lasted [s]. */
  duration?: number;
}

export interface TrajectorySample {
  t: number;
  /** [x, y, ψ, u, v, r] for each vehicle. */
  s: [number[], number[]];
  /** Tyre forces of each vehicle, wheel by wheel (FL, FR, RL, RR): forward and to the left in the car's axes, and the load [N]. */
  w?: [number[], number[]];
  /**
   * With springs and turning wheels: heave [m], pitch (> 0 nose down), roll (> 0 left side up) [rad], angle of every
   * wheel [rad], and the wheels that slide (one bit each).
   */
  a?: [number[], number[]];
}

/** One edge of the roof came down on the ground. */
export interface RoofHit {
  t: number;
  vehicle: number;
  /** The left edge of the roof (+y), or the right one. */
  side: 'left' | 'right';
  /** Energy of the blow [J] and how far the edge is pushed in after it, all blows together [m]. */
  energy: number;
  crush: number;
}

/**
 * Strength of a roof over the weight of the car, and the crush at which it is reached [m]. Regulations ask for 3 (US, since
 * 2009) within 127 mm; today's cars reach 4–5. The energy is that of
 * the downward motion stopped by the strike. Orders of magnitude, not data of a model.
 */
export const ROOF_STRENGTH = 4.5;
const ROOF_YIELD = 0.06;
/** Pillars folded this far carry the car on the bonnet and the boot as well: hardly anything goes further [m]. */
const ROOF_MOST = 0.35;
/** Crush of a roof edge after ground strikes with the energy E in all [m]. */
export function roofCrush(E: number, mass: number, g = 9.81): number {
  const F = ROOF_STRENGTH * mass * g;
  const E0 = 0.5 * F * ROOF_YIELD;
  // only what goes beyond the elastic part stays
  return E <= 0.3 * E0 ? 0 : E < E0 ? 0.5 * ROOF_YIELD * (E / E0) ** 2 : Math.min(ROOF_MOST, 0.5 * ROOF_YIELD + (E - E0) / F);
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
  /** Wheels damaged by the kerbs. */
  wheelBreaks: WheelBreak[];
  /** Impacts with roadside objects (only with options.obstacles). */
  obstacleEvents: ObstacleEvent[];
  /** Dents left by them (only with the outlines of the cars). */
  dents: ObjectDent[];
  /** Closest approach of each vehicle's CoG to each object [m], [vehicle][obstacle]. */
  obstacleNear: number[][];
  /** Roll-over of each vehicle. */
  roll: [RollSummary, RollSummary];
  /** Blows of the roof edges on the ground during the roll-over. */
  roofHits: RoofHit[];
  /** Springs and wheels at the end (only with options.chassis). */
  chassis?: [ChassisState, ChassisState];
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
  /** Tyre-force scale (0 while the car is on its side / roof) and body sliding friction (μ·g) then. */
  tyre: number;
  slide: number;
  /** Where it lies on the ground then: front and rear distance from the CoG [m], and sideways speed of the lying edge due to the rolling. */
  xf: number;
  xr: number;
  edge: number;
  /** Height of the CoG over the ground then [m], and how far beside it the friction acts, times μ [m]. */
  up: number;
  aside: number;
  /** Downhill pull of gravity on a sloped road, global frame [m/s²]. */
  gsx: number;
  gsy: number;
  /** Extra rolling resistance per wheel (soft soil in a ditch). */
  soil: Float64Array;
  /** Driver's longitudinal force demand per wheel [N] (used while `driven`). */
  drive: Float64Array;
  driven: boolean;
  /** Driver braking (share of the grip, ABS) and locked wheels. */
  brake: number;
  lock: boolean;
  /** Cornering stiffness per wheel at the static load [N/rad]. */
  cA0: Float64Array;
  /** μ_peak / μ_slide. */
  peak: number;
  /** Wheelbase and half track (Ackermann steering). */
  L: number;
  ht: number;
  /** Where the tyre forces are written while a sample is recorded. */
  tap: number[] | null;
  /** Springs and turning wheels, when they are modelled. */
  ch: Chassis | null;
  /** Steering angle a damaged wheel stands off by [rad]. */
  toe: Float64Array;
  /** Tyre forces of the last look, body axes [N]. */
  Fx: number;
  Fy: number;
}

/** CoG height used when the vehicle does not give one [m]. */
export const cogHeightOf = (v: VehicleParams): number => v.cogHeight ?? 0.37 * v.height;

function makeCtx(v: VehicleParams, wheels: WheelConfig[], mu: number, g: number, transfer: boolean, peak = 1): VehCtx {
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
    tyre: 1,
    slide: 0,
    xf: v.lf + 0.3,
    xr: v.lr + 0.2,
    edge: 0,
    up: 0,
    aside: 0,
    gsx: 0,
    gsy: 0,
    soil: new Float64Array(4),
    drive: new Float64Array(4),
    driven: false,
    brake: 0,
    lock: false,
    cA0: new Float64Array(4),
    peak,
    L,
    ht: v.track / 2,
    tap: null,
    ch: null,
    toe: new Float64Array(4),
    Fx: 0,
    Fy: 0,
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
    ctx.cA0[j] = (front ? v.cAlphaFront : v.cAlphaRear) ?? v.cAlpha;
    ctx.cd[j] = Math.cos(w.steer);
    ctx.sd[j] = Math.sin(w.steer);
  }
  return ctx;
}

const TF: TyreForce = { fx: 0, fy: 0, past: 0 };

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
  if (c.ch) {
    for (let j = 0; j < 4; j++) {
      c.N[j] = c.ch.N[j];
      c.muN[j] = c.muW[j] * c.N[j];
    }
  } else if (c.transfer) {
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
    // load sensitivity: a more loaded tyre grips a little less per newton
    const nj = c.N[j];
    const q = c.N0[j] > 0 ? nj / c.N0[j] : 1;
    const ls = c.transfer ? Math.max(0.6, 1 - MU_DEGRESSION * (q - 1)) : 1;
    const muN = c.muN[j] * ls; // sliding friction
    let fx: number;
    let fy: number;
    if (c.ch) {
      const cA = Math.max(0, c.cA0[j] * q * (1 - CA_DEGRESSION * (q - 1)));
      tyreForce(wx, wy, c.ch.rim[j], cA, muN * c.peak, muN, vEps, TF);
      ({ fx, fy } = TF);
    } else if ((c.mode[j] === MODE_LOCKED && !c.driven) || (c.driven && c.lock)) {
      const den = Math.sqrt(wx * wx + wy * wy + eps2);
      fx = (-muN * wx) / den;
      fy = (-muN * wy) / den;
    } else {
      const sgn = wx / Math.sqrt(wx * wx + eps2);
      const awx = Math.abs(wx);
      const alpha = Math.atan2(wy, awx > vEps ? awx : vEps);
      // cornering stiffness grows less than in proportion to the load
      const cA = c.transfer ? Math.max(0, c.cA0[j] * q * (1 - CA_DEGRESSION * (q - 1))) : c.cA0[j];
      // grip: μ_peak up to the slip angle where the linear force reaches it, then falling towards μ_slide
      const muP = muN * c.peak;
      const aP = cA > 0 ? muP / cA : 0;
      const ex = Math.abs(alpha) - aP;
      const grip = c.peak > 1 && ex > 0 ? muN + (muP - muN) * Math.exp(-ex / PEAK_FALL) : muP;
      if (c.driven && c.brake > 0) {
        // ABS: braking up to a share of the grip at the wheel's own (dynamic) load
        fx = -Math.min(c.brake, ABS_SHARE) * grip * sgn - (c.fr + c.soil[j]) * nj * sgn;
      } else if (c.driven) {
        fx = c.drive[j] - (c.fr + c.soil[j]) * nj * sgn;
      } else fx = c.mode[j] === MODE_BRAKED ? -Math.min(c.kb[j], 1) * grip * sgn : -(c.fr + c.soil[j]) * nj * sgn;
      if (fx > grip) fx = grip;
      else if (fx < -grip) fx = -grip;
      if (c.soil[j] > 0 && fx * fx > muN * muN) fx = -muN * sgn;
      fy = -cA * alpha;
      const rem = grip * grip - fx * fx;
      const lim = rem > 0 ? Math.sqrt(rem) : 0;
      if (fy > lim) fy = lim;
      else if (fy < -lim) fy = -lim;
    }
    const fbx = c.tyre * (cd * fx - sd * fy);
    const fby = c.tyre * (sd * fx + cd * fy);
    if (c.tap) c.tap.push(fbx, fby, nj);
    Fx += fbx;
    Fy += fby;
    M += aj * fby - bj * fbx;
    P += c.tyre * (fx * wx + fy * wy);
  }
  c.Fx = Fx;
  c.Fy = Fy;
  if (c.slide > 0) {
    // on its side / roof: the body slides on the ground (sideways: with the rolling, at the edge it lies on, in stepRoll)
    // each end by its own slip: a car that slides fast keeps turning, as friction acts against the way it slides
    const F = c.slide * c.m;
    const l = c.xf + c.xr;
    const ahead = u / Math.sqrt(u * u + v * v + eps2);
    // slowed down at the ground, it leans on the end that goes first
    const onto = Math.min(0.4, (F * c.up) / (c.m * 9.81 * l)) * ahead;
    const M0 = c.m * 9.81 * c.aside * ahead;
    M += M0;
    P += M0 * r;
    for (let k = 0; k < 2; k++) {
      const x = k ? -c.xr : c.xf;
      const share = k ? c.xf / l - onto : c.xr / l + onto;
      const w = v + c.edge + r * x;
      const sp2 = Math.sqrt(u * u + w * w + eps2);
      const fx = (-F * share * u) / sp2;
      const Mz = (-F * share * w * x) / sp2;
      Fx += fx;
      M += Mz;
      // power of the sliding friction (negative: dissipated)
      P += fx * u + Mz * r;
    }
  }
  // slope: the downhill component of gravity (not a tyre force: no load transfer, no dissipation)
  const gu = c.gsx * cp + c.gsy * sp;
  const gv = -c.gsx * sp + c.gsy * cp;
  out[o + IX] = u * cp - v * sp;
  out[o + IY] = u * sp + v * cp;
  out[o + IPSI] = r;
  out[o + IU] = Fx / c.m + gu + v * r;
  out[o + IV] = Fy / c.m + gv - u * r;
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
  const pk = opts.peak ?? 1;
  const ctx = [makeCtx(vehicles[0], wheels[0], opts.mu, g, lt, pk), makeCtx(vehicles[1], wheels[1], opts.mu, g, lt, pk)];
  if (opts.slope) {
    // plane z = sx·x + sy·y: the pull runs down the gradient
    const k = g / Math.sqrt(1 + opts.slope.x ** 2 + opts.slope.y ** 2);
    for (const c of ctx) {
      c.gsx = -k * opts.slope.x;
      c.gsy = -k * opts.slope.y;
    }
  }
  if (opts.toe) ctx.forEach((c, i) => c.toe.set(opts.toe![i]));
  if (opts.chassis) ctx.forEach((c, i) => (c.ch = new Chassis(vehicles[i], opts.chassis![i], g)));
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
  // roll state per vehicle (outside the RK state: it is driven by trip impulses and the rolling cross-section)
  const rollOn = opts.rollover ?? true;
  const roll = vehicles.map((v) => {
    const h = cogHeightOf(v);
    const g0 = rollSection(v, h);
    const Ic = (v.mass * (v.width * v.width + v.height * v.height)) / 12;
    return { g: g0, Ic, phi: 0, p: 0, active: false, max: 0, settled: true, start: null as Vec2 | null };
  });
  const scrap = new Float64Array(dim);
  const tyres = (i: number): number[] => {
    if (frozen[i]) return ctx[i].N0.reduce<number[]>((a, n) => (a.push(0, 0, n), a), []);
    ctx[i].tap = [];
    vehicleRhs(ctx[i], s, i * STATE_DIM, scrap, eps, vEps);
    const w = ctx[i].tap!;
    ctx[i].tap = null;
    return w;
  };
  const record = (t: number): void => {
    traj?.push({
      t,
      w: [tyres(0), tyres(1)],
      ...(ctx[0].ch ? { a: ctx.map((c) => [c.ch!.z, c.ch!.pitch, c.ch!.roll, ...c.ch!.angle, c.ch!.sliding]) as [number[], number[]] } : {}),
      s: [[...Array.from(s.subarray(0, 6)), roll[0].phi], [...Array.from(s.subarray(STATE_DIM, STATE_DIM + 6)), roll[1].phi]],
    });
  };
  let nextRecord = 0;
  if (traj) {
    record(0);
    nextRecord = recordDt;
  }

  // ---- drivers ----
  /** Wheels hurt by kerbs: 1 flat tyre, 2 bent, 3 broken. */
  const hurt = [new Float64Array(4), new Float64Array(4)];
  const driveState = (i: number): DriveState => {
    const o = i * STATE_DIM;
    return { x: s[o + IX], y: s[o + IY], psi: s[o + IPSI], u: s[o + IU], v: s[o + IV], r: s[o + IR], broken: hurt[i].includes(3) };
  };
  const held = [false, false];
  const steer = [0, 0];
  const drive = (time: number): void => {
    if (!opts.control) return;
    for (let i = 0; i < 2; i++) {
      const c = ctx[i];
      const cmd = roll[i].active ? null : opts.control(time, i, driveState(i));
      held[i] = !!cmd?.hold;
      c.driven = !!cmd;
      if (!cmd) continue;
      if (held[i] && frozen[i]) frozen[i] = false;
      for (let j = 0; j < 4; j++) c.drive[j] = cmd.fx[j] ?? 0;
      c.brake = cmd.brake ?? 0;
      c.lock = !!cmd.lock;
      // Ackermann: the inner wheel turns more than the outer one (both aim at the rear axle's turning centre)
      const t = Math.tan(cmd.steer);
      const dl = Math.atan((c.L * t) / (c.L - c.ht * t));
      const dr = Math.atan((c.L * t) / (c.L + c.ht * t));
      c.cd[0] = Math.cos(dl + c.toe[0]);
      c.sd[0] = Math.sin(dl + c.toe[0]);
      c.cd[1] = Math.cos(dr + c.toe[1]);
      c.sd[1] = Math.sin(dr + c.toe[1]);
      steer[i] = cmd.steer;
    }
  };
  drive(0);

  // Detect vehicles already at rest at t = 0.
  for (let i = 0; i < 2; i++) {
    if (held[i]) continue;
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
  const at = (i: number) => ({ x: s[i * STATE_DIM + IX], y: s[i * STATE_DIM + IY], psi: s[i * STATE_DIM + IPSI] });
  const overlap = () => polygonPenetration(outline(0), outline(1));
  let allowed = cc && !cc.shapes ? Math.max(0, overlap().depth) : 0;
  const tol = cc?.tolerance ?? 0.03;
  const maxImp = cc?.maxImpulses ?? (cc?.shapes ? 5000 : 60);
  const relax = (cc?.relax ?? 1) * h;
  let nextLook = 0;
  /** Time taken by further impacts in this step [s]. */
  let jump = 0;
  const checkContact = (time: number): void => {
    if (!cc || secondary.length >= maxImp) return;
    if (cc.shapes) {
      if (frozen[0] && frozen[1]) return;
      if (time < nextLook) return;
      const gap = -polygonPenetration(outline(0), outline(1)).depth;
      if (gap >= -tol) {
        // apart: nothing can touch before the gap is closed
        const [a, b] = [0, STATE_DIM];
        const [ca, sa, cb, sb] = [Math.cos(s[a + IPSI]), Math.sin(s[a + IPSI]), Math.cos(s[b + IPSI]), Math.sin(s[b + IPSI])];
        const fast = Math.hypot(ca * s[a + IU] - sa * s[a + IV] - cb * s[b + IU] + sb * s[b + IV], sa * s[a + IU] + ca * s[a + IV] - sb * s[b + IU] - cb * s[b + IV]) + Math.abs(s[a + IR]) * cc.shapes[0].st.radius + Math.abs(s[b + IR]) * cc.shapes[1].st.radius;
        nextLook = time + Math.min(0.2, Math.max(0, gap) / (fast + 2));
        return;
      }
      const [A, B] = cc.shapes;
      const all = dentedPenetration(A, at(0), B, at(1));
      if (!all || all.depth <= tol) return;
      if (cc.detailed && !roll[0].active && !roll[1].active && time >= nextBlow && furtherImpact(time, all)) return;
      // what is still too deep is pressed apart slowly, the lighter car more
      const share = Math.min(all.depth - tol, 1.5 * h) / (ctx[0].m + ctx[1].m);
      for (const [i, g] of [[0, -ctx[1].m], [1, ctx[0].m]]) {
        s[i * STATE_DIM + IX] += g * share * all.n.x;
        s[i * STATE_DIM + IY] += g * share * all.n.y;
      }
      // every point that still closes gets its impulse, the deepest first
      for (let k = 0; k < 4; k++) {
        const v = [0, 1].map((i) => {
          const o = i * STATE_DIM;
          const [c, sn] = [Math.cos(s[o + IPSI]), Math.sin(s[o + IPSI])];
          return { x: s[o + IX], y: s[o + IY], vx: c * s[o + IU] - sn * s[o + IV], vy: sn * s[o + IU] + c * s[o + IV], w: s[o + IR] };
        });
        const closing = (p: Vec2, n: Vec2) => (v[0].vx - v[0].w * (p.y - v[0].y) - v[1].vx + v[1].w * (p.y - v[1].y)) * n.x + (v[0].vy + v[0].w * (p.x - v[0].x) - v[1].vy - v[1].w * (p.x - v[1].x)) * n.y > 0.01;
        const pen = dentedPenetration(A, at(0), B, at(1), closing);
        if (!pen || pen.depth <= tol || !strike(time, pen)) return;
      }
      return;
    }
    allowed = Math.max(0, allowed - relax);
    const pen = overlap();
    if (pen.depth <= allowed + tol) {
      allowed = Math.min(allowed, Math.max(0, pen.depth));
      return;
    }
    strike(time, pen);
  };
  let nextBlow = 0;
  const world = (i: number): RigidState => {
    const o = i * STATE_DIM;
    const [c, sn] = [Math.cos(s[o + IPSI]), Math.sin(s[o + IPSI])];
    return { x: s[o + IX], y: s[o + IY], psi: s[o + IPSI], vx: c * s[o + IU] - sn * s[o + IV], vy: sn * s[o + IU] + c * s[o + IV], omega: s[o + IR] };
  };
  /** The cars run into each other again with some weight: the structures give way further. */
  const furtherImpact = (time: number, pen: Penetration): boolean => {
    const st: [RigidState, RigidState] = [world(0), world(1)];
    const vel = (k: number) => ({ x: st[k].vx - st[k].omega * (pen.point.y - st[k].y), y: st[k].vy + st[k].omega * (pen.point.x - st[k].x) });
    const [p, q] = [vel(0), vel(1)];
    if ((p.x - q.x) * pen.n.x + (p.y - q.y) * pen.n.y < BLOW) return false;
    // whatever comes of it, not again within a moment
    nextBlow = time + 0.05;
    for (const key of [...touches.keys()]) letGo(key);
    const r = cc!.detailed!(st, [cc!.shapes![0].C, cc!.shapes![1].C], [ctx[0].ch?.pitch ?? 0, ctx[1].ch?.pitch ?? 0]);
    if (!r) return false;
    for (let i = 0; i < 2; i++) {
      const o = i * STATE_DIM;
      const T0 = kineticOf(ctx[i], s, o);
      const b = r.post[i];
      const [u, v] = globalToBodyVelocity(b.vx, b.vy, b.psi);
      const [c, sn] = [Math.cos(b.psi), Math.sin(b.psi)];
      const [dx, dy] = [b.vx - st[i].vx, b.vy - st[i].vy];
      ctx[i].ch?.kick(c * dx + sn * dy, -sn * dx + c * dy, r.height);
      s[o + IX] = b.x;
      s[o + IY] = b.y;
      s[o + IPSI] = b.psi;
      s[o + IU] = u;
      s[o + IV] = v;
      s[o + IR] = b.omega;
      s[o + IW] += T0 - kineticOf(ctx[i], s, o);
      frozen[i] = false;
      quiet[i] = 0;
      r.wheels?.[i].forEach((d, j) => wheelDamage(i, j, d));
    }
    cc!.shapes = cc!.shapes!.map((d, i) => new DentedShape(d.st, vehicles[i], r.crushed[i])) as [DentedShape, DentedShape];
    secondary.push({ t: time, point: r.point, S: r.S, energy: r.energy, duration: r.duration });
    if (traj) {
      const [w, a] = [traj[traj.length - 1]?.w, traj[traj.length - 1]?.a];
      for (const k of r.trajectory) traj.push({ t: time + k.t, w: w?.map((x) => x.map((f, n) => (n % 3 < 2 ? 0 : f))) as TrajectorySample['w'], ...(a ? { a } : {}), s: k.s.map((x, i) => [...x, roll[i].phi]) as TrajectorySample['s'] });
      nextRecord = time + r.duration + recordDt;
    }
    jump += r.duration;
    nextBlow = time + r.duration + 0.02;
    return true;
  };
  /** Impulse at an overlap that is still closing; false when it is not. */
  const strike = (time: number, pen: Penetration): boolean => {
    if (!cc) return false;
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
    if (closing <= 1e-3) return false;
    const res = solveImpact(
      { mass: ctx[0].m, Iz: ctx[0].I, state: states[0] },
      { mass: ctx[1].m, Iz: ctx[1].I, state: states[1] },
      { point: pen.point, angle: Math.atan2(pen.n.x, -pen.n.y), e: cc.e, muC: cc.muC },
    );
    if (res.status !== 'OK') return false;
    const T0s = [kineticOf(ctx[0], s, 0), kineticOf(ctx[1], s, STATE_DIM)];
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
    // each vehicle books its own change of kinetic energy (T + W stays per vehicle; the sum is the contact loss)
    const dT = res.kineticBefore - res.kineticAfter;
    s[IW] += T0s[0] - kineticOf(ctx[0], s, 0);
    s[STATE_DIM + IW] += T0s[1] - kineticOf(ctx[1], s, STATE_DIM);
    secondary.push({ t: time, point: pen.point, S: res.S, energy: dT });
    return true;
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
  const wheelBreaks: WheelBreak[] = [];
  /** The wheel's own damage from the kerb: from now on it scrubs, or is dragged along broken. */
  const wheelDamage = (i: number, j: number, d: WheelDamage): void => {
    const rank = d.state === 'broken' || d.state === 'jammed' ? 3 : d.state === 'bent' ? 2 : d.state === 'flat' ? 1 : 0;
    if (rank <= hurt[i][j]) return;
    hurt[i][j] = rank;
    applyHurt(i, j, d, rank);
  };
  const kerbStrike = (time: number, i: number, j: number, point: { x: number; y: number }, speed: number, d: WheelDamage): void => {
    const rank = d.state === 'broken' ? 3 : d.state === 'bent' ? 2 : d.state === 'flat' ? 1 : 0;
    if (rank <= hurt[i][j]) return;
    hurt[i][j] = rank;
    wheelBreaks.push({ t: time, vehicle: i, wheel: j, speed, point, damage: d });
    applyHurt(i, j, d, rank);
  };
  const applyHurt = (i: number, j: number, d: WheelDamage, rank: number): void => {
    const c = ctx[i];
    if (rank === 1) {
      // without air it rolls heavily and steers and grips worse
      if (c.mode[j] === MODE_ROLLING) {
        c.mode[j] = MODE_BRAKED;
        c.kb[j] = d.drag;
      }
      c.cA0[j] *= 0.5;
      c.muW[j] *= 0.85;
    } else if (rank === 3) {
      c.mode[j] = MODE_LOCKED;
      c.muW[j] = Math.min(c.muW[j], 0.9 * opts.mu);
    } else {
      if (c.mode[j] !== MODE_LOCKED) {
        c.mode[j] = MODE_BRAKED;
        c.kb[j] = Math.max(c.kb[j], d.drag);
      }
      const a = Math.atan2(c.sd[j], c.cd[j]) + d.toe;
      c.toe[j] += d.toe;
      c.cd[j] = Math.cos(a);
      c.sd[j] = Math.sin(a);
    }
  };
  const checkCurbs = (time: number): void => {
    if (!curbs) return;
    for (let i = 0; i < 2; i++) {
      if (frozen[i]) continue;
      if (roll[i].active) {
        // rolling over the kerb: it comes down on its wheels where it is, not back at the face it tripped on
        for (let j = 0; j < 4; j++) prevH[i][j] = groundHeight(curbs, (prevW[i][j] = wheelWorld(i, j)));
        continue;
      }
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
            const { n } = hit;
            // a wheel sliding sideways into the face cannot roll up it: the sidewall / rim is stopped (trip).
            // Sliding sideways, both wheels of that side strike together: the impulse acts abreast of the CoG.
            const along = Math.abs(c * n.x + sn * n.y);
            const sideways = along < 0.6 && dh > 0.08 && Math.abs(v) > 1.5;
            const bj = wpos[i][j].b;
            const rx = sideways ? -sn * bj : p1.x - s[o + IX];
            const ry = sideways ? c * bj : p1.y - s[o + IY];
            const vn = (vx - w * ry) * n.x + (vy + w * rx) * n.y;
            const rn = rx * n.y - ry * n.x;
            const mEff = 1 / (1 / ctx[i].m + (rn * rn) / ctx[i].I);
            // normal speed needed to lift the wheel over the face (grows as the kerb approaches the wheel radius)
            const vc = Math.sqrt(2 * g * dh) * (1 + (2 * dh) / R);
            let vn2: number;
            let kind: CurbEvent['kind'];
            // a low kerb (against the wheel radius) catches a sliding tyre only partly: the rest of it rides up
            const catchShare = sideways ? Math.min(1, dh / (0.4 * R)) : 1;
            if (vn > vc && !sideways) {
              vn2 = Math.sqrt(vn * vn - vc * vc);
              kind = 'climb';
            } else if (catchShare < 1 && vn > vc) {
              vn2 = (1 - catchShare) * Math.sqrt(vn * vn - vc * vc) - catchShare * 0.1 * vn;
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
            if (sideways && opts.wheelBreaks !== false) {
              // the wheel itself, and the other one of that side when it is at the kerb too
              for (const k of [j, j < 2 ? j + 2 : j - 2]) {
                const q = k === j ? p1 : wheelWorld(i, k);
                if (k !== j && groundHeight(curbs, { x: q.x + 0.3 * n.x, y: q.y + 0.3 * n.y }) - prevH[i][k] < 0.08) continue;
                const into = (vx - w * (q.y - s[o + IY])) * n.x + (vy + w * (q.x - s[o + IX])) * n.y;
                const lat = -sn * n.x + c * n.y;
                kerbStrike(time, i, k, q, into * Math.abs(lat), kerbWheelDamage(into * Math.abs(lat), catchShare, -Math.sign(lat), k < 2));
              }
            }
            else if (opts.wheelBreaks !== false && vn > 0) kerbStrike(time, i, j, p1, vn, kerbPinch(vn, dh));
            // the kerb pushes at the ground: roll moment about the CoG
            // lever: from where the kerb face pushes on the tyre sidewall / rim (about half its height) up to the CoG
            rollKick(i, J * n.x, J * n.y, cogHeightOf(vehicles[i]) - 0.5 * Math.min(dh, 0.3));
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

  // ---- roll-over ----
  /**
   * Angular impulse about the roll axis from a horizontal impulse J (world) applied `lever` below the CoG. `pushed`: by
   * something that goes on pressing, so the car slides on instead of tipping about the struck edge.
   */
  const rollKick = (i: number, Jx: number, Jy: number, lever: number, pushed = false): void => {
    if (!rollOn || lever <= 0) return;
    const o = i * STATE_DIM;
    const R = roll[i];
    const c = Math.cos(s[o + IPSI]);
    const sn = Math.sin(s[o + IPSI]);
    const Jlat = -sn * Jx + c * Jy; // body-lateral component
    // about the edge it tips on: I_edge = I_c + m (b² + h²)
    const Ie = R.Ic + ctx[i].m * (R.g.b * R.g.b + R.g.h * R.g.h);
    const dp = (lever * Jlat) / Ie;
    if (Math.abs(dp) < 0.05) return;
    R.p += dp;
    // tipping about the struck edge: the CoG moves with the rotation (no slip at the edge)
    if (!R.active && !pushed) {
      const T0 = kineticOf(ctx[i], s, o);
      s[o + IV] = -R.p * R.g.h;
      s[o + IW] += T0 - kineticOf(ctx[i], s, o);
    }
    R.active = true;
    R.settled = false;
    frozen[i] = false;
    quiet[i] = 0;
  };
  const roofHits: RoofHit[] = [];
  const roofE = [[0, 0], [0, 0]];
  let rollT = 0;
  /** Friction of the body on the road, and on a verge, where its edges dig in: typical values. */
  const MU_BODY = 0.5;
  const MU_SOIL = 0.75;
  /** Half width of the dent on which a car lies on its panels [m]. */
  const GIVE = 0.05;
  // corners of the section at the present angle and after the step (every step of every car that rolls: no garbage)
  const at0 = { y: new Float64Array(16), z: new Float64Array(16), low: 0 };
  const at1 = { y: new Float64Array(16), z: new Float64Array(16), low: 0 };
  const turnTo = (R: (typeof roll)[number], phi: number, to: typeof at0): void => {
    const co = Math.cos(phi);
    const si = Math.sin(phi);
    const { pts, h: up } = R.g;
    to.low = 0;
    for (let k = 0; k < pts.length; k++) {
      const z = pts[k].z - up;
      to.y[k] = co * pts[k].y - si * z;
      to.z[k] = si * pts[k].y + co * z;
      if (to.z[k] < to.z[to.low]) to.low = k;
    }
  };
  const stepRoll = (i: number): void => {
    const R = roll[i];
    const c = ctx[i];
    if (!R.active && c.ch && rollOn && c.ch.tipping) {
      // tipped by the tyres alone: from here on it turns about its lower wheels
      Object.assign(R, { active: true, settled: false, phi: c.ch.roll, p: c.ch.p });
      c.ch.reset();
    }
    if (!R.active) {
      c.tyre = 1;
      c.slide = 0;
      return;
    }
    c.ch?.reset();
    const o = i * STATE_DIM;
    const m = c.m;
    const parts = R.g.pts;
    const last = parts.length - 1;
    const broken = (k: number) => hurt[i][k ? 1 : 0] === 3 && hurt[i][k ? 3 : 2] === 3;
    // rubber grips more than sheet metal does
    const body = offRoad(curbs ?? undefined, { x: s[o + IX], y: s[o + IY] }) ? MU_SOIL : MU_BODY;
    const mu = (k: number) => (parts[k].part === 'tyre' && !broken(k) ? Math.max(body, opts.mu) : body);
    const n = parts.length;
    turnTo(R, R.phi, at0);
    const { y: Y, z: Z } = at0;
    const zmin = Z[at0.low];
    const T0 = kineticOf(c, s, o);
    const v0 = s[o + IV];
    const rz = s[o + IR];
    /** Share of the friction that acts sideways, front and rear end taken together. */
    const across = (slip: number) => {
      const at = (x: number) => (slip + rz * x) / (Math.hypot(slip + rz * x, s[o + IU]) || 1);
      return Math.abs((c.xr * at(c.xf) + c.xf * at(-c.xr)) / (c.xf + c.xr));
    };
    c.aside = 0;
    let phiNew = R.phi;
    let flat = false;
    let lead = -1;
    if (R.p === 0) {
      // lying on a face: friction shifts the weight to the leading edge, and once all of it is there the car tips over
      let [a, b] = [at0.low, at0.low];
      for (let k = 0; k < n; k++)
        if (Z[k] < zmin + 1e-3) {
          if (v0 < 0 ? Y[k] < Y[a] : Y[k] > Y[a]) a = k;
          if (v0 < 0 ? Y[k] > Y[b] : Y[k] < Y[b]) b = k;
        }
      if (Y[a] * Y[b] < 0) {
        const d = v0 < 0 ? -1 : 1;
        const f = across(v0);
        const [m1, m2] = [f * mu(a), f * mu(b)];
        const den = d * (Y[a] - Y[b]) + zmin * (m1 - m2);
        const share = den > 1e-6 ? (-zmin * m2 - d * Y[b]) / den : 1;
        if (share < 1 || Math.abs(v0) < 0.3) {
          const k = Math.max(0, Math.min(1, share));
          s[o + IV] -= d * Math.min(Math.abs(v0), (k * m1 + (1 - k) * m2) * g * h);
          c.aside = k * mu(a) * Y[a] + (1 - k) * mu(b) * Y[b];
          flat = true;
        } else lead = a;
      }
    }
    if (!flat) {
      // pivot: lowest corner; on a tie the one the rotation turns about (positive roll lifts the +y side)
      let piv = lead;
      if (piv < 0) {
        let best = -Infinity;
        for (let k = 0; k < n; k++) {
          if (Z[k] > zmin + 1e-4) continue;
          const key = (R.p || -v0) >= 0 ? -Y[k] : Y[k];
          if (key > best) (best = key), (piv = k);
        }
      }
      const qy = Y[piv];
      // the edge stays on the ground: weight and centrifugal force turn the car about it, a little air/structure damping
      const zc = -Z[piv];
      c.aside = mu(piv) * qy;
      const Iy = R.Ic + m * qy * qy;
      const turn = (qy * m * (g - R.p * R.p * zc)) / Iy;
      const N = Math.max(0, m * (g - turn * qy - R.p * R.p * zc));
      R.p += turn * h;
      R.p *= 1 - 0.4 * h;
      /** Friction at a contact, against its own sliding: rolling carries the car along, an edge that holds lets it tip over. */
      const rub = (y: number, z: number, most: number) => {
        const slip = s[o + IV] + R.p * z;
        const I = R.Ic + m * y * y;
        const lim = most * across(slip);
        const J = Math.max(-lim, Math.min(lim, -slip / (1 / m + (z * z) / I)));
        s[o + IV] += J / m;
        R.p += (z * J) / I;
      };
      rub(qy, zc, mu(piv) * N * h * (Math.abs(R.phi) > 0.25 ? 1 : 0.3));
      if (parts[piv].part !== 'tyre') {
        // panels give way under the car: it does not rock on them like a barrel
        const most = (GIVE * N * h) / Iy;
        // a dent holds it only when the next panel is about to touch as well: no balancing on an edge
        let next = false;
        for (let k = 0; k < n; k++) if (k !== piv && Z[k] < zmin + 0.04 && Y[k] * qy < 0) next = true;
        if (Math.abs(R.p) > Math.max(most, next ? 0 : 0.2)) R.p -= Math.sign(R.p) * most;
        else if (next && Math.abs(v0) < 1) (R.p = 0), (flat = true);
      }
      phiNew = R.phi + R.p * h;
      // a new corner touching down: impact with the ground
      turnTo(R, phiNew, at1);
      const k2 = at1.z[at1.low] < at1.z[piv] - 1e-6 ? at1.low : piv;
      if (k2 !== piv) {
        const y1 = at1.y[piv];
        const y2 = at1.y[k2];
        // plastic blow at the new corner: angular momentum about it is kept, less what the panels take
        const before = R.p;
        const J2 = R.Ic + m * y2 * y2;
        R.p = Math.max(0, (R.Ic + m * y1 * y2) / J2) * before * (parts[k2].part === 'tyre' ? 1 : 0.9);
        const blow = Math.abs(m * (before * y1 - R.p * y2));
        if (parts[k2].part === 'roof') {
          const e = 0.5 * (R.Ic + m * y1 * y1) * before * before - 0.5 * J2 * R.p * R.p;
          const side = k2 <= last / 2 ? 'left' : 'right';
          const at = side === 'left' ? 0 : 1;
          roofE[i][at] += e;
          // rocking on the edge at the end is no blow
          if (e > 300) roofHits.push({ t: rollT, vehicle: i, side, energy: e, crush: roofCrush(roofE[i][at], m, g) });
        }
        // the tyres or the edge grip while the blow lasts
        if (blow > 0.02 * m) rub(y2, -at1.z[k2], mu(k2) * blow);
        if (y1 * y2 < 0 && Math.abs(R.p) < 0.12) {
          // too slow to go on: it lies on this face
          for (let it = 0; it < 3; it++) {
            turnTo(R, phiNew, at1);
            phiNew -= Math.atan((at1.z[k2] - at1.z[piv]) / (at1.y[k2] - at1.y[piv]));
          }
          R.p = 0;
          flat = true;
        }
      }
    }
    R.phi = phiNew;
    R.max = Math.max(R.max, Math.abs(R.phi));
    if (!R.start && R.max > 0.6) R.start = { x: s[o + IX], y: s[o + IY] };
    const dT = T0 - kineticOf(c, s, o);
    s[o + IW] += dT;
    // on the wheels and nearly level again: back to the tyre model
    const wrapped = Math.atan2(Math.sin(R.phi), Math.cos(R.phi));
    if (Math.abs(wrapped) < 0.02 && Math.abs(R.p) < 0.3) {
      R.phi = R.phi - wrapped;
      R.p = 0;
      R.active = false;
      R.settled = true;
    } else R.settled = flat;
    const onWheels = Math.abs(wrapped) < 0.25;
    c.tyre = onWheels ? Math.max(0, 1 - Math.abs(wrapped) / 0.25) : 0;
    c.slide = onWheels ? 0 : body * g;
    turnTo(R, R.phi, at0);
    c.up = -at0.z[at0.low];
    c.edge = R.p * c.up;
  };

  // ---- roadside objects ----
  const obstacles = opts.obstacles && opts.obstacles.length ? opts.obstacles : null;
  const obsPoly = obstacles ? obstacles.map((o) => obstacleOutline(o)) : [];
  const obsState = obstacles ? obstacles.map((_, k) => ({ energy: 0, broken: !!opts.brokenObstacles?.includes(k) })) : [];
  const dents: ObjectDent[] = [];
  const touches = new Map<string, ObjectContact>();
  /** Face each object has gone into, as long as it is there. */
  const into = new Map<string, number>();
  /** The car has let go of the object, or stopped against it: what is left, and the wheels it reached. */
  const letGo = (key: string): void => {
    const q = touches.get(key)!;
    touches.delete(key);
    const [i, k] = key.split(':').map(Number);
    const depth = q.close();
    if (depth < 0.01) return;
    const st = q.shape.st.elements;
    const of = (C: ArrayLike<number>) => damageFromProfile(vehicles[i], st.map((e, n) => ({ x: e.x, y: e.y, nx: e.nx, ny: e.ny, face: e.face, s: e.s, w: e.w, part: e.part, crush: C[n], dynamic: C[n] })), q.J, s[i * STATE_DIM + IPSI]).wheels;
    const [was, now] = [of(q.before), of(q.shape.C)];
    if (opts.wheelBreaks !== false) now.forEach((d, j) => d.state !== was[j].state && wheelDamage(i, j, { ...d, toe: d.toe - was[j].toe }));
    // pressed on by the same object a moment later: still the same dent
    const prev = dents.filter((d) => d.vehicle === i).at(-1);
    if (prev && prev.obstacle === k && q.t0 - prev.t - prev.duration < 1.5) {
      Object.assign(prev, { duration: Math.max(prev.duration, q.last - prev.t), crush: Float64Array.from(q.shape.C), depth: Math.max(prev.depth, depth), energy: prev.energy + q.energy, wheels: now });
      return;
    }
    dents.push({ t: q.t0, duration: Math.max(0.02, q.last - q.t0), vehicle: i, obstacle: k, crush: Float64Array.from(q.shape.C), depth, energy: q.energy, dv: Math.hypot(q.J.x, q.J.y) / ctx[i].m, wheels: now });
  };
  const obstacleEvents: ObstacleEvent[] = [];
  /** Closest approach of each vehicle's CoG to each object [m] (for contacts stated at the scene). */
  const obstacleNear: number[][] = [0, 1].map(() => (obstacles ?? []).map(() => Infinity));
  const evOf = new Map<string, ObstacleEvent>();
  const ditches = obstacles ? obstacles.filter((o) => o.kind === 'ditch') : [];
  const prevDitch = [0, 1].map(() => [0, 0, 0, 0]);
  const localOut = vehicles.map((v) => bodyCorners(v));
  const outlineOf = (i: number) => {
    const o = i * STATE_DIM;
    const c = Math.cos(s[o + IPSI]);
    const sn = Math.sin(s[o + IPSI]);
    return localOut[i].map((p) => ({ x: s[o + IX] + c * p.x - sn * p.y, y: s[o + IY] + sn * p.x + c * p.y }));
  };
  const checkObstacles = (time: number): void => {
    if (!obstacles) return;
    for (let i = 0; i < 2; i++) {
      if (frozen[i]) continue;
      const o = i * STATE_DIM;
      const v = vehicles[i];
      const out = outlineOf(i);
      const cx = s[o + IX];
      const cy = s[o + IY];
      for (let k = 0; k < obstacles.length; k++) {
        const poly = obsPoly[k];
        {
          const ob = obstacles[k];
          let d: number;
          if (ob.b && ob.kind !== 'shelter') {
            const ex = ob.b.x - ob.a.x;
            const ey = ob.b.y - ob.a.y;
            const l2 = ex * ex + ey * ey || 1;
            const t = Math.max(0, Math.min(1, ((cx - ob.a.x) * ex + (cy - ob.a.y) * ey) / l2));
            d = Math.hypot(cx - ob.a.x - ex * t, cy - ob.a.y - ey * t);
          } else d = Math.hypot(cx - ob.a.x, cy - ob.a.y);
          if (d < obstacleNear[i][k]) obstacleNear[i][k] = d;
        }
        if (!poly || obsState[k].broken) continue;
        // quick reject on distance
        const P = OBSTACLE_PROPS[obstacles[k].kind];
        const q0 = poly[0];
        const reach = v.length + (P.line ? Infinity : 4);
        if (!P.line && Math.hypot(q0.x - cx, q0.y - cy) > reach) continue;
        const key = `${i}:${k}`;
        const shape = (cc?.shapes ?? opts.shapes)?.[i];
        let touch = shape && touches.get(key);
        const gave = touch?.give;
        const pen = polygonPenetration(out, gave ? poly.map((q) => ({ x: q.x + gave.x, y: q.y + gave.y })) : poly);
        if (touch && (pen.depth <= 0 || time - touch.last > 0.06)) {
          letGo(key);
          touch = undefined;
        }
        if (pen.depth <= 0) into.delete(key);
        if (pen.depth <= 0) continue;
        const c = Math.cos(s[o + IPSI]);
        const sn = Math.sin(s[o + IPSI]);
        let press: ReturnType<ObjectContact['press']> = null;
        if (shape) {
          if (!touch) touches.set(key, (touch = new ObjectContact(time, shape, vehicles[i], into.get(key))));
          const ob = obstacles[k];
          if (P.line && ob.b) {
            // not the shortest way out of the overlap: with a corner deep in it that is past the car's own front
            const [ex, ey] = [ob.b.x - ob.a.x, ob.b.y - ob.a.y];
            const l = Math.hypot(ex, ey) || 1;
            const along = ((cx - ob.a.x) * ex + (cy - ob.a.y) * ey) / l;
            const side = Math.sign((cx - ob.a.x) * ey - (cy - ob.a.y) * ex) || 1;
            // (beside the end of the barrier the end itself is hit)
            if (along > 0 && along < l) pen.n = { x: (-side * ey) / l, y: (side * ex) / l };
          }
          // a barrier always pushes square to its line, anything else against the face it has gone into
          if (P.line || touch.face < 0) touch.aim({ x: c * pen.n.x + sn * pen.n.y, y: -sn * pen.n.x + c * pen.n.y });
          into.set(key, touch.face);
          press = touch.press({ x: cx, y: cy, psi: s[o + IPSI] }, poly, P.fMax, P.room);
          if (!press) continue;
          pen.point = press.point;
          if (!P.line) {
            const [fx, fy] = [touch.face === 0 ? 1 : touch.face === 1 ? -1 : 0, touch.face === 2 ? 1 : touch.face === 3 ? -1 : 0];
            pen.n = { x: c * fx - sn * fy, y: sn * fx + c * fy };
          }
        }
        const u = s[o + IU];
        const vv = s[o + IV];
        const w = s[o + IR];
        const vx = c * u - sn * vv;
        const vy = sn * u + c * vv;
        const rx = pen.point.x - cx;
        const ry = pen.point.y - cy;
        const pvx = vx - w * ry;
        const pvy = vy + w * rx;
        const n = pen.n; // vehicle → obstacle
        const vn = pvx * n.x + pvy * n.y;
        let ev = evOf.get(key);
        if (!ev) {
          ev = { t: time, vehicle: i, obstacle: k, point: pen.point, energy: 0, broken: false, deflection: 0 };
          evOf.set(key, ev);
          obstacleEvents.push(ev);
        }
        ev.deflection = Math.max(ev.deflection, press ? press.depth + touch!.given : pen.depth);
        const rn = rx * n.y - ry * n.x;
        const mEff = 1 / (1 / ctx[i].m + (rn * rn) / ctx[i].I);
        let J = 0;
        if (vn > 0 && press) J = Math.min(mEff * vn * (1 + P.e), press.F * h);
        else if (vn > 0) {
          const Jstop = mEff * vn * (1 + P.e);
          // force carried: the object's yield force or the car's local crush force, whichever is smaller
          const wEff = P.line || obstacles[k].kind === 'shelter' ? Math.min(1.2, 0.4 + pen.depth) : 0.35;
          const fCar = (v.crushA + v.crushB * pen.depth) * wEff;
          const F = Math.min(P.fMax, fCar);
          J = pen.depth > P.dMax ? Jstop : Math.min(Jstop, F * h);
        }
        if (!press && pen.depth > P.dMax + 0.02) {
          // bottomed out: no further intrusion
          const back = pen.depth - P.dMax;
          s[o + IX] -= back * n.x;
          s[o + IY] -= back * n.y;
        }
        const hold = press && !P.line ? press.hold * h : 0;
        if (J <= 0 && hold <= 0) continue;
        // friction along the face
        const tx = pvx - vn * n.x;
        const ty = pvy - vn * n.y;
        const vt = Math.hypot(tx, ty);
        let Jtx = 0;
        let Jty = 0;
        if (vt > 1e-6) {
          const rt = (rx * ty - ry * tx) / vt;
          const mT = 1 / (1 / ctx[i].m + (rt * rt) / ctx[i].I);
          const Jt = Math.min(P.mu * J + hold, mT * vt);
          Jtx = (-Jt * tx) / vt;
          Jty = (-Jt * ty) / vt;
        }
        const Jx = -J * n.x + Jtx;
        const Jy = -J * n.y + Jty;
        const T0 = kineticOf(ctx[i], s, o);
        const nvx = vx + Jx / ctx[i].m;
        const nvy = vy + Jy / ctx[i].m;
        s[o + IU] = c * nvx + sn * nvy;
        s[o + IV] = -sn * nvx + c * nvy;
        s[o + IR] = w + (rx * Jy - ry * Jx) / ctx[i].I;
        const dT = Math.max(0, T0 - kineticOf(ctx[i], s, o));
        s[o + IW] += dT;
        quiet[i] = 0;
        ev.energy += dT;
        if (press) {
          if (vn > 0.1 || vt > 0.5) touch!.last = time;
          touch!.J = { x: touch!.J.x + Jx, y: touch!.J.y + Jy };
          if (press.crushing) touch!.energy += dT;
        }
        obsState[k].energy += dT;
        if (obsState[k].energy > P.eBreak) {
          obsState[k].broken = true;
          ev.broken = true;
        }
        // a barrier pushes low on the body: it tips the car (a concrete profile lifts the wheel)
        if (P.line) {
          const lever = cogHeightOf(v) - (obstacles[k].kind === 'concrete' ? 0.25 : 0.5);
          if (press) {
            // pressed for a tenth of a second, not struck: the weight holds against it all the while
            const lat = -sn * Jx + c * Jy;
            const net = Math.max(0, Math.abs(lat) * lever - ctx[i].m * g * roll[i].g.b * h) / Math.max(lever, 1e-6);
            touch!.tip += Math.sign(lat) * net;
            if (Math.abs(touch!.tip) * lever > 0.06 * (roll[i].Ic + ctx[i].m * (roll[i].g.b ** 2 + roll[i].g.h ** 2))) {
              rollKick(i, -sn * touch!.tip, c * touch!.tip, lever, true);
              touch!.tip = 0;
            }
          } else rollKick(i, Jx, Jy, lever);
        }
        if (press && obsState[k].broken) letGo(key);
      }
    }
  };
  /** Wheels in a ditch: soft soil, and a car sliding sideways into it digs in and trips. */
  const checkDitches = (): void => {
    if (!ditches.length) return;
    for (let i = 0; i < 2; i++) {
      if (frozen[i]) continue;
      const o = i * STATE_DIM;
      for (let j = 0; j < 4; j++) {
        const p = wheelWorld(i, j);
        let d = 0;
        let full = 0;
        for (const dc of ditches) {
          const dd = ditchDepthAt(dc, p);
          if (dd > d) (d = dd), (full = dc.depth ?? 0.8);
        }
        ctx[i].soil[j] = d > 0 ? 0.25 : 0;
        if (d > 0.05 && prevDitch[i][j] <= 0.05) {
          const vLat = s[o + IV];
          const c = Math.cos(s[o + IPSI]);
          const sn = Math.sin(s[o + IPSI]);
          // the leading side (the one sliding towards the ditch) digs in
          const side = j % 2 === 0 ? 1 : -1;
          if (vLat * side > 2) {
            // the deeper the ditch, the harder the leading wheels dig into its far slope
            const Jl = -0.6 * ctx[i].m * vLat * Math.min(1, full / 0.5);
            const T0 = kineticOf(ctx[i], s, o);
            s[o + IV] += Jl / ctx[i].m;
            s[o + IW] += Math.max(0, T0 - kineticOf(ctx[i], s, o));
            rollKick(i, -sn * Jl, c * Jl, cogHeightOf(vehicles[i]) + 0.5 * full);
          }
        }
        prevDitch[i][j] = d;
      }
    }
  };

  // ---- springs and wheels ----
  const road = new Float64Array(4);
  const brakes = [0, 0, 0, 0];
  const chassisStep = (i: number): void => {
    const c = ctx[i];
    const ch = c.ch!;
    const o = i * STATE_DIM;
    const [u, v, r] = [s[o + IU], s[o + IV], s[o + IR]];
    if (!roll[i].active) {
      for (let j = 0; j < 4; j++) {
        const p = wheelWorld(i, j);
        road[j] = groundHeight(curbs ?? undefined, p);
        for (const d of ditches) road[j] -= ditchDepthAt(d, p);
      }
      ch.springs(h, c.Fx, c.Fy, Math.hypot(u, v), road);
    }
    // what is asked of every wheel: the driver's pedals, the damage, ESP
    let engine = 1;
    for (let j = 0; j < 4; j++) brakes[j] = c.driven ? c.brake : 0;
    ch.helping = false;
    if (c.driven && opts.esp?.[i] && !c.lock && !roll[i].active) {
      engine = esp(vehicles[i], u, v, r, steer[i], opts.mu * c.peak * g, brakes);
      ch.helping = engine < 1;
    }
    for (let j = 0; j < 4; j++) {
      const wbx = u - r * c.b[j];
      const wby = v + r * c.a[j];
      const wx = c.cd[j] * wbx + c.sd[j] * wby;
      const wy = -c.sd[j] * wbx + c.cd[j] * wby;
      const nj = ch.N[j];
      const q = nj / c.N0[j];
      const muN = c.muW[j] * nj * Math.max(0.6, 1 - MU_DEGRESSION * (q - 1));
      const cA = Math.max(0, c.cA0[j] * q * (1 - CA_DEGRESSION * (q - 1)));
      let drv = c.driven ? c.drive[j] * engine : 0;
      // traction control: no more than the tyre can turn into a push
      if (c.driven && opts.esp?.[i] && drv > 0) drv = Math.min(drv, 0.85 * muN * c.peak);
      const locked = c.mode[j] === MODE_LOCKED || (c.driven && c.lock);
      const drag = c.mode[j] === MODE_BRAKED ? Math.min(c.kb[j], 1) : 0;
      ch.turn(j, h, { wx, wy, cA, muP: muN * c.peak, muN, drive: drv, brake: locked ? Infinity : Math.max(brakes[j], drag), roll: (c.fr + c.soil[j]) * nj });
    }
  };

  const rk = new Rk4(dim);
  let t = 0;
  let steps = 0;
  const maxSteps = Math.ceil(opts.tMax / h - 1e-9);
  while (!(frozen[0] && frozen[1]) && steps < maxSteps) {
    drive(t);
    if (ctx[0].ch) for (let i = 0; i < 2; i++) if (!frozen[i]) chassisStep(i);
    rk.step(f, t, s, h);
    t += h;
    steps++;
    rollT = t;
    checkContact(t);
    t += jump;
    jump = 0;
    checkCurbs(t);
    checkObstacles(t);
    checkDitches();
    for (let i = 0; i < 2; i++) if (!frozen[i]) stepRoll(i);
    for (let i = 0; i < 2; i++) {
      if (frozen[i]) continue;
      const o = i * STATE_DIM;
      if (!held[i] && Math.hypot(s[o + IU], s[o + IV]) < vStop && Math.abs(s[o + IR]) < rStop && (!roll[i].active || roll[i].settled)) {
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
    if (opts.stopWhen?.(t, [driveState(0), driveState(1)])) break;
  }
  if (traj && traj[traj.length - 1].t < t) record(t);
  for (const key of [...touches.keys()]) letGo(key);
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
    wheelBreaks,
    obstacleEvents,
    dents,
    obstacleNear,
    roofHits,
    ...(ctx[0].ch ? { chassis: ctx.map((c) => c.ch!.state) as [ChassisState, ChassisState] } : {}),
    roll: roll.map((R) => ({ maxRoll: R.max, quarterTurns: Math.floor(R.max / (Math.PI / 2) + 0.15), rest: restOrientation(R.phi), phi: R.phi, start: R.start })) as [RollSummary, RollSummary],
  };
}
