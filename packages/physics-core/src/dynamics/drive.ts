import type { Vec2 } from '../math/vec2';
import type { VehicleParams } from '../model/vehicle';
import type { DriveCommand, DriveState } from './post-impact';

/**
 * Driving along a drawn path: the path geometry (a smooth curve through the drawn points, its curvature), what the
 * path demands from the tyres at a given speed, and a driver that steers the car along it within what a real car and
 * a real driver can do (steering lock, steering rate, traction and brakes limited by the tyres).
 */

export interface PathCurve {
  /** Points every ≈ 0.25 m and the arc length at each. */
  p: Vec2[];
  s: number[];
  /** Curvature [1/m] at each point (signed, + = left), averaged over about a car length. */
  k: number[];
  length: number;
}

/** Smooth curve through the drawn points (centripetal Catmull–Rom) with arc length and curvature. */
export function pathCurve(pts: readonly Vec2[], step = 0.25): PathCurve {
  const q = pts.filter((a, k) => k === 0 || Math.hypot(a.x - pts[k - 1].x, a.y - pts[k - 1].y) > 1e-3);
  const p: Vec2[] = [];
  if (q.length < 2) return { p: [...q], s: q.map(() => 0), k: q.map(() => 0), length: 0 };
  const d = (a: Vec2, b: Vec2) => Math.max(1e-4, Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y)));
  for (let k = 0; k < q.length - 1; k++) {
    const p1 = q[k];
    const p2 = q[k + 1];
    const p0 = k > 0 ? q[k - 1] : { x: 2 * p1.x - p2.x, y: 2 * p1.y - p2.y };
    const p3 = k + 2 < q.length ? q[k + 2] : { x: 2 * p2.x - p1.x, y: 2 * p2.y - p1.y };
    const t0 = 0;
    const t1 = t0 + d(p0, p1);
    const t2 = t1 + d(p1, p2);
    const t3 = t2 + d(p2, p3);
    const n = Math.max(2, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / step));
    for (let j = 0; j < n; j++) {
      const t = t1 + ((t2 - t1) * j) / n;
      const L = (a: Vec2, b: Vec2, ta: number, tb: number) => ({ x: ((tb - t) * a.x + (t - ta) * b.x) / (tb - ta), y: ((tb - t) * a.y + (t - ta) * b.y) / (tb - ta) });
      const a1 = L(p0, p1, t0, t1);
      const a2 = L(p1, p2, t1, t2);
      const a3 = L(p2, p3, t2, t3);
      p.push(L(L(a1, a2, t0, t2), L(a2, a3, t1, t3), t1, t2));
    }
  }
  p.push(q[q.length - 1]);
  const s = [0];
  for (let k = 1; k < p.length; k++) s.push(s[k - 1] + Math.hypot(p[k].x - p[k - 1].x, p[k].y - p[k - 1].y));
  // curvature from the heading change over ±1.5 m (a car cannot follow kinks shorter than itself)
  const head = p.map((_, k) => {
    const a = p[Math.max(0, k - 1)];
    const b = p[Math.min(p.length - 1, k + 1)];
    return Math.atan2(b.y - a.y, b.x - a.x);
  });
  const W = 1.5;
  const k: number[] = p.map((_, i) => {
    let lo = i;
    let hi = i;
    while (lo > 0 && s[i] - s[lo] < W) lo--;
    while (hi < p.length - 1 && s[hi] - s[i] < W) hi++;
    const ds = s[hi] - s[lo];
    if (ds < 0.2) return 0;
    const dh = Math.atan2(Math.sin(head[hi] - head[lo]), Math.cos(head[hi] - head[lo]));
    return dh / ds;
  });
  return { p, s, k, length: s[s.length - 1] };
}

/**
 * Radius of the rear axle centre at full lock [m], from the turning circle (kerb to kerb: the path of the outer front
 * tyre, ≈ 3.9 × wheelbase when the car does not give it).
 */
export function rearAxleRadius(v: VehicleParams): number {
  const L = v.lf + v.lr;
  const D = v.turnCircle ?? 3.9 * L;
  const Ro = D / 2 - 0.1; // centre of the outer front tyre
  return Math.max(2, Math.sqrt(Math.max(0, Ro * Ro - L * L)) - v.track / 2);
}
/** Smallest radius of the CoG path at full lock [m]. */
export const minTurnRadius = (v: VehicleParams): number => Math.hypot(rearAxleRadius(v), v.lr);
/** Largest steering angle of the single-track front wheel [rad] (the inner wheel turns more: Ackermann). */
export const maxSteer = (v: VehicleParams): number => Math.atan((v.lf + v.lr) / rearAxleRadius(v));

/** Share of the peak grip a car reaches in a steady turn (the outer tyres saturate first). */
export const LATERAL_REACH = 0.87;
/** Lateral acceleration a car can hold on a road with sliding friction mu and peak ratio `peak` [m/s²]. */
export const gripAccel = (mu: number, peak = 1, g = 9.81): number => LATERAL_REACH * mu * peak * g;

export interface PathDemand {
  /** Worst ratio of the needed tyre force to what the road gives (≤ 1: the car can follow the path). */
  ratio: number;
  /** Where (arc length from the path start) and the radius there [m]. */
  at: number;
  radius: number;
  /** Speed there [m/s] and the highest speed the curve allows there [m/s]. */
  speed: number;
  vmax: number;
  /** Lateral acceleration needed there [m/s²]. */
  ay: number;
  /** A curve tighter than the car can turn at all. */
  tooTight: boolean;
}

/**
 * What the drawn path asks of the tyres when the car arrives at its end with speed vEnd, having braked over the last
 * `brakeDist` metres at `brakeDecel` [m/s²] (ABS: the braking takes its share of the friction circle). The worst point.
 */
export function pathDemand(c: PathCurve, vEnd: number, mu: number, veh: VehicleParams, brakeDist = 0, brakeDecel = 0, g = 9.81, peak = 1): PathDemand {
  const muG = gripAccel(mu, peak, g);
  const Rmin = minTurnRadius(veh);
  let worst: PathDemand = { ratio: 0, at: 0, radius: Infinity, speed: vEnd, vmax: Infinity, ay: 0, tooTight: false };
  // the last metres join the drawn path to the impact pose: not judged
  const L = c.length;
  for (let i = 0; i < c.p.length; i++) {
    const toEnd = L - c.s[i];
    if (toEnd < 2) continue;
    const kk = Math.abs(c.k[i]);
    const braking = toEnd <= brakeDist;
    const v = Math.sqrt(vEnd * vEnd + 2 * brakeDecel * Math.min(toEnd, brakeDist));
    const ay = v * v * kk;
    const ax = braking ? brakeDecel : 0;
    const ratio = Math.hypot(ax, ay) / muG;
    const R = kk > 1e-6 ? 1 / kk : Infinity;
    const tight = R < Rmin * 0.98;
    const vmax = kk > 1e-6 ? Math.sqrt(Math.sqrt(Math.max(0, muG * muG - ax * ax)) / kk) : Infinity;
    const score = tight ? Math.max(ratio, 2 + (Rmin - R)) : ratio;
    const wscore = worst.tooTight ? Math.max(worst.ratio, 2 + (Rmin - worst.radius)) : worst.ratio;
    if (score > wscore) worst = { ratio, at: c.s[i], radius: R, speed: v, vmax, ay, tooTight: tight };
  }
  return worst;
}

/** Cross-track correction gain of the driver [m/s per m]. */
const STANLEY = 1.5;
/** Off the path by more than this (about half a lane less half a car) the car has not followed it [m]. */
const OFF_LIMIT = 1.2;

/** After an impact: no reaction; stands on the brake; counter-steers, gets back to his line and brakes gently. */
export type AfterImpact = 'none' | 'brake' | 'recover';

/** What the driver is asked to do on a path. */
export interface DrivePlan {
  path: readonly Vec2[];
  /** Speed held (cruise) [m/s]. */
  speed: number;
  /** The driver slows down for the bends as an ordinary driver does (default: holds the speed whatever comes). */
  easeBends?: boolean;
  /** Start braking this far along the path [m] (null = no braking). */
  brakeAt?: number | null;
  /** Braking: share of the grip with ABS (1 = full ABS braking, ≈ 0.93 of the peak grip). */
  brake?: number;
  /** Braking with locked wheels (no ABS): the car slides at μ_slide and does not steer. */
  lockBrake?: boolean;
  /** What the driver does once the car slides: lifts off (default), stamps on the brake, or keeps his foot down. */
  inSkid?: 'lift' | 'brake' | 'gas';
  /** Driver's steering: road-wheel steering rate [rad/s] (≈ 0.4 normal, 0.8 evasive). */
  steerRate?: number;
  /** Driven axle; the vehicle's own when absent (front by default). */
  rearDrive?: boolean;
  /** What the driver does after an impact (default: nothing, the wheels and pedals stay as they were). */
  after?: AfterImpact;
  /** ESP and traction control. */
  esp?: boolean;
  /** Driver's lag behind the path (perception and neuromuscular) [s]. */
  lag?: number;
}

/**
 * Speed along the path of a driver who sets out at `speed` and slows down for the bends: sideways no more than 0.45 of
 * the grip, braking at 3 m/s² before them and picking up at 1.8 m/s² after.
 */
export function bendSpeeds(c: PathCurve, speed: number, mu: number, g = 9.81): number[] {
  const v = c.k.map((k) => Math.min(speed, Math.max(Math.min(speed, 2.5), Math.sqrt((0.45 * mu * g) / Math.max(1e-4, Math.abs(k))))));
  for (let i = v.length - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * 3 * (c.s[i + 1] - c.s[i])));
  for (let i = 1; i < v.length; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * 1.8 * (c.s[i] - c.s[i - 1])));
  return v;
}

/** Arc length of the point of the path closest to p, searched around the previous index. */
function project(c: PathCurve, p: Vec2, from: number): { i: number; d: number; side: number } {
  let best = from;
  let bd = Infinity;
  const lo = Math.max(0, from - 40);
  const hi = Math.min(c.p.length - 1, from + 200);
  for (let i = lo; i <= hi; i++) {
    const d = (c.p[i].x - p.x) ** 2 + (c.p[i].y - p.y) ** 2;
    if (d < bd) (bd = d), (best = i);
  }
  const a = c.p[Math.max(0, best - 1)];
  const b = c.p[Math.min(c.p.length - 1, best + 1)];
  const side = Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
  return { i: best, d: Math.sqrt(bd), side };
}

const nearest = (c: PathCurve, p: Vec2): number => {
  let best = 0;
  c.p.forEach((q, i) => Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(c.p[best].x - p.x, c.p[best].y - p.y) && (best = i));
  return best;
};

/** Point at arc length s (beyond the end: straight on along the last direction). */
function pointAt(c: PathCurve, s: number): Vec2 {
  const n = c.p.length;
  if (s >= c.length) {
    const a = c.p[n - 2];
    const b = c.p[n - 1];
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const e = s - c.length;
    return { x: b.x + ((b.x - a.x) / l) * e, y: b.y + ((b.y - a.y) / l) * e };
  }
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (c.s[m] <= s) lo = m;
    else hi = m;
  }
  const f = (s - c.s[lo]) / (c.s[hi] - c.s[lo] || 1);
  return { x: c.p[lo].x + (c.p[hi].x - c.p[lo].x) * f, y: c.p[lo].y + (c.p[hi].y - c.p[lo].y) * f };
}

/** Which axle let go: the front one (understeer: runs wide) or the rear one (oversteer: the tail comes round). */
export type SkidKind = 'under' | 'over';

/** Time until an ordinary driver reacts to a skid with the pedals [s]. */
const SKID_REACTION = 0.5;
/** So far off the line the driver stops driving as before: he slows down to get back onto it [m]. */
const GIVE_UP = 4;
/** Back on the line: this close to it [m], and heading along it [rad]. */
const BACK_AT = 0.6;
const BACK_HEADING = 0.2;
/** After a spin: with the nose further than this from the way on, the car stays where it stopped [rad]. */
const TURNED = 1.9;

export interface DriverLog {
  /** Largest distance of the car from the path while it was on it [m] and where (arc length). */
  maxOff: number;
  maxOffAt: number;
  /** Arc length reached. */
  s: number;
  /**
   * The car could not follow the path: it ran off it (more than ≈ half a lane), slid (body slip angle over 8°) or the
   * steering stayed at full lock.
   */
  lost: boolean;
  /** Where it was lost (arc length) and the speed then [m/s]. */
  lostAt: number;
  lostSpeed: number;
  /** Why: 'off' (ran off the path), 'slide' (skidding), 'lock' (steering at full lock). */
  lostWhy: 'off' | 'slide' | 'lock' | null;
  /** Largest body slip angle reached [rad]. */
  maxBeta: number;
  /** Skids in the order they began (each kind once): which axle let go, where and how fast; and the axles sliding now. */
  skids: Array<{ kind: SkidKind; t: number; s: number; speed: number; x: number; y: number }>;
  slidingFront: boolean;
  slidingRear: boolean;
  /** The rear came right round: the largest angle between the nose and the way of travel was over 60°. */
  spun: boolean;
  /** Got back onto the path after leaving it: where (arc length) and when, each time. */
  returns: Array<{ s: number; t: number }>;
  /** On the way back to the path right now. */
  returning: boolean;
  /** Stopped for good off the path (turned round by a spin, or a wheel broken off). */
  halted: boolean;
  /** A kerb broke a wheel off: nothing left to drive with. */
  crippled: boolean;
  /** Steering angle (single-track) at the last step [rad] — handed to the impact. */
  steer: number;
}

/**
 * Pure-pursuit driver: aims the rear axle at a point a speed-dependent distance ahead on the path, steers there within
 * the steering lock, at a limited rate and with a short lag, holds the set speed (traction up to the drive wheels'
 * grip and the engine power, the throttle eased off when the car starts to slide) and brakes from the set point
 * (ABS, or locked wheels). It does not slow down for curves: a curve too sharp for the speed makes the car run wide
 * (or spin), as it would. Once the skid is over he slows down, steers back onto the path and drives on.
 */
export function pathDriver(veh: VehicleParams, plan: DrivePlan, mu: number, g = 9.81, peak = 1, start?: { at: Vec2; steer: number }): { control: (t: number, st: DriveState) => DriveCommand; curve: PathCurve; log: DriverLog; v0: number } {
  const c = pathCurve(plan.path);
  const L = veh.lf + veh.lr;
  const dMax = maxSteer(veh);
  const rate = plan.steerRate ?? 0.4;
  const lag = plan.lag ?? 0.15;
  const aEngine = 3; // [m/s²] what an ordinary car's engine gives at low speed
  const power = veh.power ?? 65 * veh.mass;
  const drv = plan.rearDrive ? 'RWD' : (veh.drive ?? 'FWD');
  const driven = drv === 'RWD' ? [2, 3] : drv === 'AWD' ? [0, 1, 2, 3] : [0, 1];
  const vb = plan.easeBends ? bendSpeeds(c, plan.speed, mu, g) : null;
  const v0 = vb?.[0] ?? plan.speed;
  const end = c.p[c.p.length - 1];
  const before = c.p[Math.max(0, c.p.length - 2)];
  const el = Math.hypot(end.x - before.x, end.y - before.y) || 1;
  const [ex, ey] = [(end.x - before.x) / el, (end.y - before.y) / el];
  let delta = start?.steer ?? 0;
  let want = delta;
  let idx = start ? nearest(c, start.at) : 0;
  let tPrev: number | null = null;
  let sat = 0;
  let slid = 0;
  const log: DriverLog = { maxOff: 0, maxOffAt: 0, s: 0, lost: false, lostAt: 0, lostSpeed: 0, lostWhy: null, maxBeta: 0, skids: [], slidingFront: false, slidingRear: false, spun: false, returns: [], returning: false, halted: false, crippled: false, steer: 0 };
  const vEase = bendSpeeds(c, plan.speed, mu, g);
  // slip angle at which an axle has no more to give (static load)
  const peakSlip = (rear: boolean) => (mu * peak * veh.mass * g * (rear ? veh.lf : veh.lr)) / (2 * L) / ((rear ? veh.cAlphaRear : veh.cAlphaFront) ?? veh.cAlpha);
  const peakF = peakSlip(false);
  const peakR = peakSlip(true);
  let under = 0;
  let over_ = 0;
  let skidT: number | null = null;
  let calm = 0;
  let turned = false;
  const control = (t: number, st: DriveState): DriveCommand => {
    const dt = Math.max(0, t - (tPrev ?? (start ? t : 0)));
    tPrev = t;
    const cp = Math.cos(st.psi);
    const sp = Math.sin(st.psi);
    const rear = { x: st.x - cp * veh.lr, y: st.y - sp * veh.lr };
    const pr = project(c, { x: st.x, y: st.y }, idx);
    idx = pr.i;
    // past the end of the line it goes straight on, and is brought to a stop
    const over = idx >= c.p.length - 1 ? Math.max(0, (st.x - end.x) * ex + (st.y - end.y) * ey) : 0;
    if (over > 0) {
      const across = ex * (st.y - end.y) - ey * (st.x - end.x);
      pr.d = Math.abs(across);
      pr.side = Math.sign(across);
    }
    const sNow = c.s[idx] + over;
    log.s = Math.max(log.s, Math.min(sNow, c.length));
    const onPath = sNow < c.length - 0.5;
    if (onPath && pr.d > log.maxOff) (log.maxOff = pr.d), (log.maxOffAt = sNow);
    const speed = Math.hypot(st.u, st.v);
    const beta = speed > 3 ? Math.abs(Math.atan2(st.v, Math.abs(st.u))) : 0;
    if (onPath) log.maxBeta = Math.max(log.maxBeta, beta);
    // a tight turn alone puts the body at an angle to its way: only what goes beyond it is a slide
    const slide = beta - Math.abs(Math.atan((veh.lr * Math.tan(delta)) / L));
    const Ld = Math.max(4, Math.min(25, 2.5 + 0.35 * speed), log.returning ? Math.min(20, 6 + 0.8 * pr.d) : 0);
    const tgt = pointAt(c, sNow + Ld);
    const dx = tgt.x - rear.x;
    const dy = tgt.y - rear.y;
    const alpha = Math.atan2(dy, dx) - st.psi;
    const sa = Math.sin(Math.atan2(Math.sin(alpha), Math.cos(alpha)));
    const ld = Math.max(1, Math.hypot(dx, dy));
    // pure pursuit plus a cross-track correction (what a driver does when he sees the car drifting off the line)
    let aim = Math.atan2(2 * L * sa, ld) - (log.returning ? 0 : Math.atan((STANLEY * pr.side * pr.d) / (1 + speed)));
    const ahead = Math.abs(Math.atan2(Math.sin(alpha), Math.cos(alpha)));
    if (log.returning) {
      // the target lies behind: full lock; and never more slip than the front tyres can use (that is also what counter-steers)
      if (ahead > Math.PI / 2) aim = Math.sign(sa || 1) * dMax;
      if (speed > 3 && st.u > 0) {
        const way = Math.atan2(st.v + veh.lf * st.r, st.u);
        aim = Math.max(way - 1.1 * peakF, Math.min(way + 1.1 * peakF, aim));
      }
    }
    if (aim > dMax) aim = dMax;
    else if (aim < -dMax) aim = -dMax;
    // the driver lags behind what he sees (first order), and turns the wheel at a limited rate
    want += (aim - want) * Math.min(1, dt / Math.max(1e-3, lag));
    const step = rate * dt;
    delta += Math.max(-step, Math.min(step, want - delta));
    log.steer = delta;
    // which axle slides: its slip angle is well past the peak of the grip
    const af = speed > 3 ? Math.abs(Math.atan2(st.v + veh.lf * st.r, Math.abs(st.u)) - (st.u >= 0 ? delta : -delta)) : 0;
    const ar = speed > 3 ? Math.abs(Math.atan2(st.v - veh.lr * st.r, Math.abs(st.u))) : 0;
    log.slidingFront = af > 1.3 * peakF;
    log.slidingRear = ar > 1.3 * peakR;
    if (beta > Math.PI / 3 || st.u < -3) log.spun = true;
    under = log.slidingFront && !log.slidingRear ? under + dt : 0;
    over_ = log.slidingRear && beta > 0.09 ? over_ + dt : 0;
    const kind: SkidKind | null = over_ > 0.15 ? 'over' : under > 0.15 ? 'under' : null;
    if (kind && !log.skids.some((k) => k.kind === kind)) log.skids.push({ kind, t, s: sNow, speed, x: st.x, y: st.y });
    if (kind && skidT === null) skidT = t;
    // the skid is over: he drives normally again
    calm = log.slidingFront || log.slidingRear || slide > 0.1 || pr.d > OFF_LIMIT ? 0 : calm + dt;
    if (calm > 0.5) skidT = null;
    // lost: ran off the path by more than half a lane, slid, or held at full lock
    if (Math.abs(delta) > 0.97 * dMax && speed > 1.5) sat += dt;
    else sat = Math.max(0, sat - dt);
    if (slide > 0.1) slid += dt;
    else slid = Math.max(0, slid - dt);
    if (!log.lost && sNow < c.length - 1) {
      const why = pr.d > OFF_LIMIT ? 'off' : slid > 0.2 ? 'slide' : sat > 0.5 ? 'lock' : null;
      if (why) {
        log.lost = true;
        log.lostAt = sNow;
        log.lostSpeed = speed;
        log.lostWhy = why;
      }
    }
    const fx = [0, 0, 0, 0];
    const braking = plan.brakeAt !== null && plan.brakeAt !== undefined && sNow >= plan.brakeAt;
    if (braking) {
      if (plan.lockBrake) return { steer: delta, fx, hold: speed > 0.3, lock: true };
      return { steer: delta, fx, hold: speed > 0.3, brake: Math.max(0, Math.min(1, plan.brake ?? 1)) };
    }
    // far off the line, or turned round: he brakes until he has the car in hand again, then goes back to the line
    if (st.broken) log.halted = log.crippled = true;
    if (log.crippled) return { steer: delta, fx, hold: speed > 0.3, lock: true };
    if (log.halted) return { steer: delta, fx, hold: false, brake: 1 };
    const spinning = beta > Math.PI / 3 || st.u < -1;
    if (spinning) turned = true;
    if (onPath && log.lost && (pr.d > GIVE_UP || spinning)) log.returning = true;
    if (log.returning && over > 0) log.returning = false;
    if (log.returning) {
      if (turned) {
        if (speed > 0.5) return { steer: delta, fx, hold: true, brake: 1 };
        turned = false;
        if (ahead > TURNED) {
          log.halted = true;
          log.returning = false;
          return { steer: delta, fx, hold: false, brake: 1 };
        }
      }
      const i = Math.min(c.p.length - 2, idx);
      const way = Math.atan2(c.p[i + 1].y - c.p[i].y, c.p[i + 1].x - c.p[i].x) - st.psi;
      if (pr.d < BACK_AT && Math.abs(Math.atan2(Math.sin(way), Math.cos(way))) < BACK_HEADING && slide < 0.05) {
        log.returning = false;
        log.returns.push({ s: sNow, t });
      } else {
        // as fast as the arc back to the line (and the bends after it) can be driven calmly
        const arc = ahead > Math.PI / 2 ? minTurnRadius(veh) : ld / Math.max(0.02, 2 * Math.abs(sa));
        const vBack = Math.max(3, Math.min(plan.speed, vEase[idx], Math.sqrt(0.35 * mu * g * arc)));
        const e = vBack - st.u;
        if (e < -0.5) return { steer: delta, fx, hold: true, brake: Math.min(0.75, (-1.5 * e) / (mu * peak * g)) };
        const F = veh.mass * Math.max(0, Math.min(2, 1.5 * e, power / (veh.mass * Math.max(1, speed))));
        for (const j of driven) fx[j] = F / driven.length;
        return { steer: delta, fx, hold: true };
      }
    }
    const reacting = skidT !== null && t - skidT > SKID_REACTION;
    if (reacting && plan.inSkid === 'brake') return { steer: delta, fx, hold: speed > 0.3, brake: 1 };
    if (over > 0) return { steer: delta, fx, hold: speed > 0.3, brake: 3 / (mu * peak * g) };
    // cruise: hold the set speed (engine up to aEngine and its power, engine braking about 1 m/s²);
    // a sliding car gets no throttle
    const vWant = vb ? vb[Math.min(vb.length - 1, idx)] : plan.speed;
    const err = vWant - st.u;
    let a = Math.max(vb ? -4 : -1, Math.min(aEngine, 1.5 * err, power / (veh.mass * Math.max(1, speed))));
    // the foot comes off the pedal once he feels the slide
    if (reacting && plan.inSkid === 'gas') a = Math.min(4.5, power / (veh.mass * Math.max(1, speed)));
    else if (reacting && (log.slidingFront || log.slidingRear || pr.d > OFF_LIMIT)) a = -1.2;
    if (a >= 0) {
      const F = veh.mass * a;
      for (const j of driven) fx[j] = F / driven.length;
      return { steer: delta, fx, hold: true };
    }
    // engine braking acts on the driven wheels alone (that is what unsettles the rear of a rear-wheel drive car)
    if (a >= -1.2) {
      for (const j of driven) fx[j] = (veh.mass * a) / driven.length;
      return { steer: delta, fx, hold: true };
    }
    return { steer: delta, fx, hold: true, brake: -a / (mu * peak * g) };
  };
  return { control, curve: c, log, v0 };
}

/** Time from an impact until the driver does anything on purpose [s]. */
export const SHOCK = 0.8;

/**
 * Driver after an impact. `held`: steering and braking at the moment of the impact, kept until the shock is over (and for
 * good by one who does not react). Engine: cut off, as after an airbag has gone off.
 */
export function afterImpactDriver(veh: VehicleParams, plan: DrivePlan, how: AfterImpact, held: { steer: number; brake: number; lock: boolean }, mu: number, g = 9.81, peak = 1): (t: number, st: DriveState) => DriveCommand {
  const none = [0, 0, 0, 0];
  let back: ReturnType<typeof pathDriver> | null = null;
  return (t, st) => {
    const speed = Math.hypot(st.u, st.v);
    const keep: DriveCommand = { steer: held.steer, fx: none, hold: false, brake: held.brake, lock: held.lock };
    if (how === 'none' || t < SHOCK || st.broken) return keep;
    const full: DriveCommand = plan.lockBrake ? { steer: held.steer, fx: none, hold: false, lock: true } : { steer: held.steer, fx: none, hold: false, brake: 1 };
    if (how === 'brake' || plan.path.length < 2) return full;
    if (!back) {
      back = pathDriver(veh, { ...plan, brakeAt: null, easeBends: true, inSkid: 'lift', steerRate: 0.8 }, mu, g, peak, { at: st, steer: held.steer });
      // off his line from the start: he looks for the way back to it and counter-steers
      back.log.lost = back.log.returning = true;
    }
    const c = back.control(t, st);
    const sliding = Math.abs(Math.atan2(st.v, Math.abs(st.u))) > 0.35 || st.u < -1;
    // thrown round: nothing to steer any more, only the brake; else gently to a stop on his line
    return speed > 3 && sliding ? { ...full, steer: c.steer } : { steer: c.steer, fx: none, hold: false, brake: 0.35 };
  };
}
