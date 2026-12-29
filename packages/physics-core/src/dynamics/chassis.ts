import type { VehicleParams } from '../model/vehicle';
import { cogHeightOf } from './post-impact';
import { staticNormalLoads, wheelPositions } from '../model/wheel';

/**
 * Springs, dampers and turning wheels of one car: the body heaves, pitches and rolls on four sprung corners, every wheel
 * has its own load (none when it is off the ground) and its own speed of rotation, so it can lock, spin or be held on
 * the edge by ABS, traction control and ESP. Used by the free run and by the solver of the app; without
 * it (`sim.full` off) a simple load transfer is taken. Springs and dampers are typical for passenger cars (body about 1.3–1.5 Hz, 4.5° of roll per g).
 */
export interface ChassisState {
  /** Heave of the centre of gravity [m], pitch [rad] (> 0: nose down), roll [rad] (> 0: left side up) and their rates. */
  z: number;
  vz: number;
  pitch: number;
  q: number;
  roll: number;
  p: number;
  /** Speed [rad/s] and angle [rad] of every wheel (FL, FR, RL, RR); null: rolling with the car. */
  w: number[] | null;
  angle: number[];
}

export const chassisAtRest = (): ChassisState => ({ z: 0, vz: 0, pitch: 0, q: 0, roll: 0, p: 0, w: null, angle: [0, 0, 0, 0] });

/** Longitudinal over lateral slip stiffness of a tyre. */
const SLIP_STIFF = 1.3;
/** Fall from peak to sliding friction, in equivalent slip angle [rad]. */
const FALL = 0.15;
/** Speed below which slip is taken against this speed [m/s]. */
const V_SLIP = 1;
/** Slip at which ABS lets go, and takes hold again. */
const ABS_OFF = 0.13;
const ABS_ON = 0.07;
/** Time for the brakes to build up [s]. */
const BRAKE_LAG = 0.07;

/** The state right after a blow that changed the speed by (du, dv) [m/s] in the car's axes, `at` metres above the road. */
export function struck(v: VehicleParams, st: ChassisState | null, du: number, dv: number, at: number): ChassisState {
  const c = new Chassis(v, st, 9.81);
  c.kick(du, dv, at);
  // wheels nobody turned yet roll with the car
  return { ...c.state, w: st?.w ?? null };
}

export interface TyreForce {
  fx: number;
  fy: number;
  /** How far past the peak the tyre is, in equivalent slip angle [rad]; > 0: it slides. */
  past: number;
}

/**
 * Force of a tyre from its slip along and across: linear up to the peak, falling to the sliding friction beyond it, where
 * the force points against the sliding.
 * @param wx, wy speed of the hub along and across the wheel [m/s], `rim` speed of the tread (ω·R)
 * @param cA cornering stiffness [N/rad], `muP` peak and `muN` sliding friction force [N]
 */
export function tyreForce(wx: number, wy: number, rim: number, cA: number, muP: number, muN: number, vEps: number, out: TyreForce): TyreForce {
  const awx = Math.abs(wx);
  const sx = rim - wx;
  const kap = sx / Math.max(awx, Math.abs(rim), V_SLIP);
  const alpha = Math.atan2(wy, Math.max(awx, vEps));
  const lx = SLIP_STIFF * cA * kap;
  const ly = -cA * alpha;
  const f = Math.sqrt(lx * lx + ly * ly);
  if (f <= muP || cA <= 0) {
    out.fx = cA > 0 ? lx : 0;
    out.fy = cA > 0 ? ly : 0;
    out.past = f > 0 ? (f - muP) / Math.max(cA, 1) : -1;
    return out;
  }
  const past = (f - muP) / cA;
  const e = Math.exp(-past / FALL);
  const grip = muN + (muP - muN) * e;
  // direction: from the linear one over to straight against the sliding
  const s = Math.sqrt(sx * sx + wy * wy) || 1;
  let dx = (lx / f) * e + (sx / s) * (1 - e);
  let dy = (ly / f) * e - (wy / s) * (1 - e);
  const d = Math.sqrt(dx * dx + dy * dy) || 1;
  dx /= d;
  dy /= d;
  out.fx = grip * dx;
  out.fy = grip * dy;
  out.past = past;
  return out;
}

export interface WheelInput {
  wx: number;
  wy: number;
  cA: number;
  muP: number;
  muN: number;
  /** Drive torque over the wheel radius [N] (negative: engine braking). */
  drive: number;
  /** Braking asked for: share of the grip (≥ 0.9: full braking, held by ABS); Infinity: locked. */
  brake: number;
  /** Rolling resistance [N]. */
  roll: number;
}

export class Chassis {
  readonly N: Float64Array;
  /** Speed of the tread of every wheel (ω·R) [m/s]. */
  readonly rim = new Float64Array(4);
  readonly angle = new Float64Array(4);
  /** Tyre slides (bit per wheel). */
  sliding = 0;
  z = 0;
  vz = 0;
  pitch = 0;
  q = 0;
  roll = 0;
  p = 0;
  /** ESP or traction control is at work. */
  helping = false;
  private readonly N0: number[];
  private readonly pos: Array<{ a: number; b: number }>;
  private readonly k: number[];
  private readonly c: number[];
  /** Anti-roll bars, front and rear [N·m/rad]. */
  private readonly bar: [number, number];
  private readonly h: number;
  private readonly m: number;
  private readonly Ix: number;
  private readonly Iy: number;
  private readonly R: number;
  /** Rotational inertia of a wheel over R² [kg]. */
  private readonly mw: number;
  private readonly ground = new Float64Array(4);
  private readonly hold = new Float64Array(4).fill(1);
  private readonly press = new Float64Array(4);
  private readonly f: TyreForce = { fx: 0, fy: 0, past: 0 };
  private started = false;

  constructor(v: VehicleParams, init: ChassisState | null, private g: number) {
    this.pos = wheelPositions(v);
    this.N0 = staticNormalLoads(v, g);
    this.N = Float64Array.from(this.N0);
    this.m = v.mass;
    this.h = cogHeightOf(v);
    this.R = v.wheelRadius ?? 0.31;
    this.mw = (1.1 * (this.R / 0.31) ** 3) / (this.R * this.R);
    this.Ix = (v.mass * (v.width ** 2 + v.height ** 2)) / 11;
    this.Iy = 0.92 * v.Iz;
    this.k = this.N0.map((n, j) => (n / g) * (2 * Math.PI * (j < 2 ? 1.3 : 1.45)) ** 2);
    this.c = this.N0.map((n, j) => 2 * 0.34 * Math.sqrt((this.k[j] * n) / g));
    const mgh = v.mass * g * this.h;
    // roll of 4.5° per g (tall bodies 5.5°), shared between the axles like the weight
    const total = mgh / ((v.height > 1.6 ? 5.5 : 4.5) * (Math.PI / 180)) + mgh;
    const b2 = (v.track / 2) ** 2;
    const front = v.lr / (v.lf + v.lr);
    this.bar = [Math.max(0, total * front - 2 * this.k[0] * b2), Math.max(0, total * (1 - front) - 2 * this.k[2] * b2)];
    if (init) {
      Object.assign(this, { z: init.z, vz: init.vz, pitch: init.pitch, q: init.q, roll: init.roll, p: init.p });
      this.angle.set(init.angle);
      if (init.w) {
        this.started = true;
        init.w.forEach((w, j) => (this.rim[j] = w * this.R));
      }
    }
  }

  get state(): ChassisState {
    return { z: this.z, vz: this.vz, pitch: this.pitch, q: this.q, roll: this.roll, p: this.p, w: Array.from(this.rim, (r) => r / this.R), angle: Array.from(this.angle) };
  }

  /** Both wheels of one side are off the ground and the body leans past the point of easy return: +1 left side up, −1 right. */
  get tipping(): number {
    if (this.roll > 0.2 && this.p > -0.1 && this.N[0] + this.N[2] <= 0) return 1;
    if (this.roll < -0.2 && this.p < 0.1 && this.N[1] + this.N[3] <= 0) return -1;
    return 0;
  }

  /** Blow on the body at height `at` above the road: change of speed [m/s] in the car's axes. */
  kick(du: number, dv: number, at: number): void {
    const arm = this.h - at;
    this.q += (this.m * du * -arm) / this.Iy;
    this.p += (0.5 * this.m * dv * arm) / this.Ix;
  }

  /** The body is on its side or roof, or just back on its wheels: no springs at work. */
  reset(): void {
    this.z = this.vz = this.pitch = this.q = this.roll = this.p = 0;
    this.N.set(this.N0);
  }

  /** One step of the springs. fx, fy: sum of the tyre forces in the car's axes [N]; `road`: height of the ground under the wheels [m]. */
  springs(h: number, fx: number, fy: number, speed: number, road: ArrayLike<number>): void {
    let [F, Mp, Mr] = [0, 0, 0];
    const lag = Math.min(1, (h * Math.max(speed, 1.5)) / 0.25);
    const lean = [0, 2].map((j) => this.roll - (this.ground[j] - this.ground[j + 1]) / (2 * this.pos[j].b));
    for (let j = 0; j < 4; j++) {
      const { a, b } = this.pos[j];
      // the tyre rolls over an edge within about its contact length
      const dg = (road[j] - this.ground[j]) * lag;
      this.ground[j] += dg;
      const d = this.ground[j] - (this.z - a * this.pitch + b * this.roll);
      const dv = Math.max(-2.5, Math.min(2.5, dg / h)) - (this.vz - a * this.q + b * this.p);
      let n = this.N0[j] + this.k[j] * d + this.c[j] * dv - (this.bar[j < 2 ? 0 : 1] * lean[j < 2 ? 0 : 1]) / (2 * b);
      // bump stop
      if (d > 0.07) n += 6 * this.k[j] * (d - 0.07);
      n = Math.max(0, Math.min(6 * this.N0[j], n));
      this.N[j] = n;
      F += n;
      Mp -= n * a;
      Mr += n * b;
    }
    this.vz += (F / this.m - this.g) * h;
    this.q += ((Mp - fx * this.h) / this.Iy) * h;
    this.p += ((Mr + fy * this.h + this.m * this.g * this.h * this.roll) / this.Ix) * h;
    this.z += this.vz * h;
    this.pitch = Math.max(-0.3, Math.min(0.3, this.pitch + this.q * h));
    this.roll += this.p * h;
  }

  /** Speed of a wheel after a step h; its force at that speed is what the car gets. */
  turn(j: number, h: number, w: WheelInput): void {
    if (!this.started) for (let k = 0; k < 4; k++) this.rim[k] = NaN;
    this.started = true;
    if (Number.isNaN(this.rim[j])) this.rim[j] = w.wx;
    const { wx, wy, cA, muP, muN } = w;
    let r = this.rim[j];
    if (w.brake === Infinity) {
      // blocked: the pads take a moment to stop it
      r = Math.abs(r) < 1 ? 0 : r * Math.max(0, 1 - h / 0.04) - Math.sign(r) * 20 * h;
      if (r * this.rim[j] <= 0) r = 0;
    } else {
      this.press[j] += (Math.max(0, w.brake) - this.press[j]) * Math.min(1, h / BRAKE_LAG);
      let want = this.press[j];
      if (w.brake >= 0.9) {
        // full braking: more than the road holds; ABS lets the wheel go whenever it is about to lock
        const slip = (wx - r) / Math.max(Math.abs(wx), V_SLIP);
        const s = Math.sign(wx) * slip;
        if (s > ABS_OFF && Math.abs(wx) > 1.5) this.hold[j] = Math.max(0.35, this.hold[j] - 9 * h);
        else if (s < ABS_ON) this.hold[j] = Math.min(1, this.hold[j] + 5 * h);
        want *= 1.12 * this.hold[j];
      } else this.hold[j] = 1;
      const T = w.drive;
      const B = want * muP + w.roll + (T < 0 ? -T : 0);
      const D = Math.max(0, T);
      const I = this.mw / h;
      const fx = (rim: number) => tyreForce(wx, wy, rim, cA, muP, muN, 0.5, this.f).fx;
      // torque left at the wheel standing still: when the brake holds it, it is locked
      const r0 = I * r + D - fx(0);
      if (Math.abs(r0) <= B) r = 0;
      else {
        const sgn = Math.sign(r0);
        const G = (x: number) => I * (x - r) + fx(x) - D + sgn * B;
        // rising in x: the tyre falls off more slowly than the wheel's inertia grows
        let [lo, hi] = sgn > 0 ? [0, Math.max(r, wx, 1) + 2 + (D * h) / this.mw] : [Math.min(r, wx, -1) - 2, 0];
        // false position with halved ends (Illinois): a few steps where halving the range takes twenty
        let [gl, gh] = [G(lo), G(hi)];
        let side = 0;
        let x = 0.5 * (lo + hi);
        for (let k = 0; k < 24 && hi - lo > 1e-4; k++) {
          const was = x;
          x = gh > gl ? (lo * gh - hi * gl) / (gh - gl) : 0.5 * (lo + hi);
          if (!(x > lo && x < hi)) x = 0.5 * (lo + hi);
          const g = G(x);
          if (g > 0) {
            [hi, gh] = [x, g];
            if (side > 0) gl /= 2;
            side = 1;
          } else {
            [lo, gl] = [x, g];
            if (side < 0) gh /= 2;
            side = -1;
          }
          if (Math.abs(x - was) < 1e-5) break;
        }
        r = x;
      }
    }
    this.rim[j] = r;
    this.angle[j] += (r / this.R) * h;
    tyreForce(wx, wy, r, cA, muP, muN, 0.5, this.f);
    const on = this.f.past > 0.03 && Math.hypot(r - wx, wy) > 1 && this.N[j] > 200;
    this.sliding = on ? this.sliding | (1 << j) : this.sliding & ~(1 << j);
  }
}

/** Yaw rate past what the steering asks for at which ESP steps in [rad/s]. */
const ESP_DEAD = 0.08;

/**
 * ESP: compares the yaw rate with what the steering asks for (within the grip of the road) and brakes one wheel: the outer
 * front one when the tail comes round, the inner rear one when the car runs wide. Adds to `brake` (share of the grip per
 * wheel); returns how much of the engine's force is left.
 */
export function esp(v: VehicleParams, u: number, vy: number, r: number, steer: number, grip: number, brake: number[]): number {
  if (u < 4) return 1;
  const L = v.lf + v.lr;
  const [cf, cr] = [v.cAlphaFront ?? v.cAlpha, v.cAlphaRear ?? v.cAlpha];
  // steady yaw rate of the single-track model
  const K = (v.mass * (v.lr * cr - v.lf * cf)) / (2 * L * L * cf * cr);
  const lim = (0.9 * grip) / u;
  const want = Math.max(-lim, Math.min(lim, (u * Math.tan(steer)) / (L * (1 + Math.max(0, K) * u * u))));
  const beta = Math.atan2(vy, u);
  const over = Math.abs(r) - Math.abs(want);
  // turning the other way than the steering asks for (counter-steering in a slide) is all too much
  const wrong = r * want < 0 ? Math.abs(r) + Math.abs(want) : over;
  const slide = Math.abs(beta) > 0.09 && beta * r < 0 ? 4 * (Math.abs(beta) - 0.09) : 0;
  const tail = Math.min(1, Math.max(0, 3 * (wrong - ESP_DEAD)) + slide);
  if (tail > 0) {
    const outer = r > 0 ? 1 : 0;
    brake[outer] = Math.max(brake[outer], 0.89 * tail);
    if (tail > 0.6) brake[outer + 2] = Math.max(brake[outer + 2], 0.4 * tail);
    return 1 - tail;
  }
  const wide = Math.min(1, Math.max(0, 3 * (-over - ESP_DEAD)));
  if (wide > 0 && Math.abs(steer) > 0.02) {
    const inner = want > 0 ? 2 : 3;
    // and takes speed off with the other ones: the front tyres have nothing left to turn it with
    const share = [0.25, 0.25, 0.4, 0.4];
    share[inner] = 0.75;
    share.forEach((b, j) => (brake[j] = Math.max(brake[j], b * wide)));
    return 1 - wide;
  }
  return 1;
}
