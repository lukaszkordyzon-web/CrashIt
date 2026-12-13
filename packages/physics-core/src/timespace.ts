import type { Pose } from './model/scenario';

/**
 * Time–space analysis of one vehicle's approach (the classic avoidability check of an accident reconstruction):
 * reaction time t_R at constant speed, deceleration build-up over t_B (linear rise), then full deceleration a.
 */
export interface BrakeProgram {
  /** Reaction time from the recognisable danger to the brake pedal [s] (typ. 0.8–1.4 s). */
  tReact: number;
  /** Deceleration build-up time [s] (typ. 0.15–0.3 s). */
  tBuild: number;
  /** Full deceleration [m/s²]. */
  decel: number;
}

/** State of a vehicle braking by the program, t seconds after the danger appeared (speed v at that moment). */
export function programState(v: number, t: number, p: BrakeProgram): { s: number; v: number } {
  const { tReact: tr, tBuild: tb, decel: a } = p;
  if (t <= tr) return { s: v * t, v };
  const sR = v * tr;
  const u = t - tr;
  // build-up: a(u) = a·u/t_B
  const vEndB = v - (a * tb) / 2;
  if (vEndB <= 0) {
    // stops during the build-up: v − a u²/(2 t_B) = 0
    const uStop = Math.sqrt((2 * v * tb) / a);
    const uu = Math.min(u, uStop);
    return { s: sR + v * uu - (a * uu ** 3) / (6 * tb), v: Math.max(0, v - (a * uu * uu) / (2 * tb)) };
  }
  if (u <= tb) return { s: sR + v * u - (a * u ** 3) / (6 * tb), v: v - (a * u * u) / (2 * tb) };
  const sB = sR + v * tb - (a * tb * tb) / 6;
  const w = Math.min(u - tb, vEndB / a);
  return { s: sB + vEndB * w - 0.5 * a * w * w, v: vEndB - a * w };
}

/** Time from the danger to standstill [s]. */
export function programStopTime(v: number, p: BrakeProgram): number {
  const vEndB = v - (p.decel * p.tBuild) / 2;
  if (vEndB <= 0) return p.tReact + Math.sqrt((2 * v * p.tBuild) / p.decel);
  return p.tReact + p.tBuild + vEndB / p.decel;
}

/** Stopping distance from the danger (reaction + build-up + braking) [m]. */
export const stoppingDistance = (v: number, p: BrakeProgram): number => programState(v, programStopTime(v, p), p).s;

/** Where the vehicle is when it has covered distance s (or stops short of it). */
export function programAt(v: number, s: number, p: BrakeProgram): { reached: boolean; t: number; v: number; stopShort: number } {
  const tStop = programStopTime(v, p);
  const sStop = programState(v, tStop, p).s;
  if (sStop < s) return { reached: false, t: tStop, v: 0, stopShort: s - sStop };
  let lo = 0;
  let hi = tStop;
  for (let k = 0; k < 60; k++) {
    const mid = 0.5 * (lo + hi);
    if (programState(v, mid, p).s < s) lo = mid;
    else hi = mid;
  }
  return { reached: true, t: hi, v: programState(v, hi, p).v, stopShort: 0 };
}

/** Highest initial speed at which the vehicle stops within distance s [m/s]. */
export function speedToStopWithin(s: number, p: BrakeProgram): number {
  let lo = 0;
  let hi = 100;
  for (let k = 0; k < 60; k++) {
    const mid = 0.5 * (lo + hi);
    if (stoppingDistance(mid, p) <= s) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * The actual approach reconstructed from the impact speed and the braking marks: speed before the braking v0, and
 * time / distance from the start of the reaction to the impact (no marks: no reaction, v0 = vImpact, zero length).
 */
export function actualApproach(vImpact: number, skid: number, p: BrakeProgram): { v0: number; tReactToImpact: number; sReactToImpact: number } {
  if (skid <= 0) return { v0: vImpact, tReactToImpact: 0, sReactToImpact: 0 };
  const a = p.decel;
  const vs = Math.sqrt(vImpact * vImpact + 2 * a * skid); // speed where the marks begin (full deceleration)
  const v0 = vs + (a * p.tBuild) / 2;
  const sBuild = v0 * p.tBuild - (a * p.tBuild ** 2) / 6;
  return {
    v0,
    tReactToImpact: p.tReact + p.tBuild + (vs - vImpact) / a,
    sReactToImpact: v0 * p.tReact + sBuild + skid,
  };
}

export interface AvoidCase {
  /** Initial speed of the variant [m/s]. */
  v: number;
  /** Stopping distance from the danger [m]. */
  stop: number;
  /** Stops before the collision point. */
  stops: boolean;
  /** Margin when it stops [m], else the speed at which it would still reach the collision point [m/s]. */
  margin: number;
  vAtCollision: number;
  /** Time from the danger to the collision point (Infinity when it stops) [s]. */
  tArrive: number;
}

export interface TimeSpaceResult {
  program: BrakeProgram;
  /** Speed before the braking (= at the danger) [m/s]. */
  v0: number;
  /** Distance from the danger to the collision point [m] and the time it actually took [s]. */
  sDanger: number;
  tDanger: number;
  /** Prompt reaction at the actual speed. */
  actualSpeed: AvoidCase;
  /** Same danger at the permitted speed (when given), with the arrival delay compared with the actual run [s]. */
  atLimit?: AvoidCase & { delay: number };
  /** Highest speed at which the vehicle would have stopped before the collision point [m/s]. */
  vAvoid: number;
}

/**
 * Avoidability: did the vehicle have room to stop from the moment the danger was recognisable?
 * tDanger: seconds before the impact the danger became recognisable; when absent, the start of the reaction implied
 * by the braking marks (no marks and no tDanger: the analysis is not determined, null).
 */
export function timeSpace(input: { vImpact: number; skid: number; program: BrakeProgram; tDanger?: number; vLimit?: number }): TimeSpaceResult | null {
  const { vImpact, skid, program: p } = input;
  const act = actualApproach(vImpact, skid, p);
  let sDanger: number;
  let tDanger: number;
  if (input.tDanger !== undefined && input.tDanger > 0) {
    tDanger = input.tDanger;
    // before the reaction the vehicle ran at v0; within the reaction-to-impact span follow the actual braking program
    if (tDanger >= act.tReactToImpact) sDanger = act.sReactToImpact + act.v0 * (tDanger - act.tReactToImpact);
    else {
      const t0 = act.tReactToImpact - tDanger;
      sDanger = act.sReactToImpact - programState(act.v0, t0, p).s;
    }
  } else if (skid > 0) {
    tDanger = act.tReactToImpact;
    sDanger = act.sReactToImpact;
  } else return null;

  const variant = (v: number): AvoidCase => {
    const stop = stoppingDistance(v, p);
    const at = programAt(v, sDanger, p);
    return { v, stop, stops: !at.reached, margin: at.reached ? 0 : at.stopShort, vAtCollision: at.reached ? at.v : 0, tArrive: at.reached ? at.t : Infinity };
  };
  const res: TimeSpaceResult = { program: p, v0: act.v0, sDanger, tDanger, actualSpeed: variant(act.v0), vAvoid: speedToStopWithin(sDanger, p) };
  if (input.vLimit !== undefined && input.vLimit > 0) {
    const lim = variant(input.vLimit);
    res.atLimit = { ...lim, delay: lim.tArrive - tDanger };
  }
  return res;
}

/**
 * Distance another vehicle must still travel along its heading to clear the lane swept by vehicle `self`
 * (a strip of the self's width along its heading through its POI pose) [m]. null when it runs nearly parallel.
 */
export function clearDistance(self: Pose, selfWidth: number, other: Pose, otherLength: number, otherWidth: number): number | null {
  const nx = -Math.sin(self.psi);
  const ny = Math.cos(self.psi);
  const c = Math.cos(other.psi) * nx + Math.sin(other.psi) * ny;
  if (Math.abs(c) < 0.2) return null;
  const sgn = Math.sign(c);
  const d0 = sgn * ((other.x - self.x) * nx + (other.y - self.y) * ny);
  const extent = 0.5 * otherLength * Math.abs(c) + 0.5 * otherWidth * Math.sqrt(1 - c * c);
  return Math.max(0, (selfWidth / 2 + extent - d0) / Math.abs(c));
}

/** Distance-to-collision-point curve of a variant for a chart: samples (t from the danger, remaining distance). */
export function approachCurve(v: number, sDanger: number, p: BrakeProgram, n = 60): Array<{ t: number; d: number }> {
  const at = programAt(v, sDanger, p);
  const tEnd = at.t;
  const res: Array<{ t: number; d: number }> = [];
  for (let k = 0; k <= n; k++) {
    const t = (tEnd * k) / n;
    res.push({ t, d: sDanger - programState(v, t, p).s });
  }
  return res;
}
