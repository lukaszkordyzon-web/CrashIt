import type { VehicleDamage } from '../damage/wheels';
import type { ImpactResult } from '../impact/kudlich-slibar';
import { toLocal } from '../math/vec2';
import type { Face } from '../model/layout';
import { cogToRear, type VehicleParams } from '../model/vehicle';

/**
 * Forces on the vehicles during the impact and what they mean for the occupants.
 *
 * The impulse model gives the exchanged impulse S, Δv, Δω and the deformation energy, but no duration. The crash
 * pulse is reconstructed from the structure: the contact behaves as a spring that is compressed by the combined
 * dynamic crush of both vehicles (compression phase, sine rise to the peak force) and unloads elastically
 * (restitution phase, duration e·t_c). Hence
 *   t_c = π·C/(2·u_n),  F_max = m_eff·u_n²/C,  t_r = e·t_c,
 * with u_n the closing speed at the contact point and m_eff the effective mass in the normal direction.
 * Occupant measures (EN 1317 / MASH style) are evaluated at the driver's seat from that pulse:
 *  - THIV — speed at which an unrestrained head hits the interior (0.6 m forward / 0.3 m sideways free flight),
 *  - PHD — 10 ms average acceleration after that moment,
 *  - ASI — 50 ms average acceleration index (12 g / 9 g limits),
 * the passenger-compartment intrusion from crush depth vs. the length of the crumple structure, and an indicative
 * risk of serious injury (MAIS 3+) from Δv by impact direction for a belted occupant.
 */

const G = 9.81;

export interface PulseSample {
  /** Time from first contact [s]. */
  t: number;
  /** Contact force magnitude [N]. */
  F: number;
  /** Acceleration magnitude at the CoG of each vehicle [m/s²]. */
  a: [number, number];
}

export interface CrashPulse {
  /** Compression / restitution / total duration [s]. */
  tc: number;
  tr: number;
  duration: number;
  /** Dynamic crush used for the pulse [m] (sum of both vehicles + elastic part). */
  crush: number;
  peakForce: number;
  meanForce: number;
  samples: PulseSample[];
}

export type IntrusionRating = 'none' | 'minor' | 'major' | 'severe';
export type ImpactKind = 'frontal' | 'near-side' | 'far-side' | 'rear';

export interface VehicleSafety {
  /** Δv magnitude [m/s] and in body axes (x forward, y left). */
  dv: number;
  dvBody: { x: number; y: number };
  /** Mean and peak acceleration of the CoG during the pulse [m/s²]. */
  meanAcc: number;
  peakAcc: number;
  /** Peak / mean contact force on this vehicle [N] (equal and opposite on both). */
  peakForce: number;
  meanForce: number;
  /** Direction the force comes from (body frame, 0 = from the front, + = from the left) [rad]. */
  pdof: number;
  kind: ImpactKind;
  /** Crush depth from energy [m], crumple length available before the compartment [m], use ratio. */
  crush: number;
  crumple: number;
  used: number;
  /** Compartment intrusion [m] and its rating. */
  intrusion: number;
  rating: IntrusionRating;
  /** Seat-point occupant measures. */
  thiv: number;
  phd: number;
  asi: number;
  /** Indicative probability of serious injury (MAIS 3+) of a belted driver [0..1]. */
  risk: number;
  /** Seat acceleration at the driver's seat over the pulse (body axes) [m/s²]. */
  seat: Array<{ t: number; ax: number; ay: number }>;
}

/** Shape of the pulse: compression sine rise over tc, cosine unloading over tr; integral normalised to 1. */
function pulseShape(tc: number, tr: number) {
  const area = (2 * tc) / Math.PI + (2 * tr) / Math.PI;
  const g = (t: number) => (t < 0 ? 0 : t <= tc ? Math.sin((Math.PI * t) / (2 * tc)) : t <= tc + tr ? Math.cos((Math.PI * (t - tc)) / (2 * Math.max(tr, 1e-9))) : 0) / area;
  return { g, peak: 1 / area };
}

export function crashPulse(impact: ImpactResult, damage: [VehicleDamage, VehicleDamage], masses: [number, number], e: number): CrashPulse {
  const un = Math.max(0.3, Math.abs(impact.un));
  // residual crush + elastic spring-back (≈ 3 cm for the bumper systems)
  const crush = Math.max(0.05, damage[0].zone.depth + damage[1].zone.depth + 0.03);
  const tc = Math.min(0.2, Math.max(0.015, (Math.PI * crush) / (2 * un)));
  const tr = Math.max(0, Math.min(1, e)) * tc;
  const duration = tc + tr;
  const Sm = Math.hypot(impact.S.x, impact.S.y);
  const { g, peak } = pulseShape(tc, tr);
  const peakForce = Sm * peak;
  const meanForce = Sm / duration;
  const samples: PulseSample[] = [];
  const n = 120;
  for (let k = 0; k <= n; k++) {
    const t = (k / n) * duration * 1.15;
    const F = Sm * g(t);
    samples.push({ t, F, a: [F / masses[0], F / masses[1]] });
  }
  return { tc, tr, duration, crush, peakForce, meanForce, samples };
}

/** Length of crushable structure in front of the passenger compartment for a damage zone [m]. */
export function crumpleLength(v: VehicleParams, face: Face, center: number, width: number): number {
  const rearOverhang = cogToRear(v) - v.lr;
  if (face === 'front') return v.crumpleFront ?? v.frontOverhang * 0.85;
  if (face === 'rear') return v.crumpleRear ?? rearOverhang + 0.25;
  // side: door + B-pillar in front of the occupants, fender / quarter panel elsewhere
  const x0 = v.lf - 0.35; // firewall / A-pillar base
  const x1 = -v.lr + 0.25; // rear seat back
  const ov = Math.max(0, Math.min(center + width / 2, x0) - Math.max(center - width / 2, x1));
  return ov > 0.2 ? (v.crumpleSide ?? 0.2) : 0.6;
}

const rate = (intrusion: number): IntrusionRating => (intrusion <= 0.03 ? 'none' : intrusion <= 0.1 ? 'minor' : intrusion <= 0.25 ? 'major' : 'severe');

/**
 * Indicative risk curves P(MAIS3+) = 1/(1+exp(−(b0 + b1·Δv[km/h]))) for a belted front-seat occupant, by impact
 * direction. Shapes follow the field-data trend (risk doubles roughly every 7–10 km/h; side impacts on the occupant's
 * side are the most dangerous at the same Δv); coefficients are rounded, for orientation only.
 */
const RISK: Record<ImpactKind, [number, number]> = {
  frontal: [-6.0, 0.11], // 10 % ≈ 35 km/h, 50 % ≈ 55 km/h
  'near-side': [-5.5, 0.16], // 10 % ≈ 21 km/h, 50 % ≈ 34 km/h
  'far-side': [-6.0, 0.12], // 50 % ≈ 50 km/h
  rear: [-7.5, 0.11], // 50 % ≈ 68 km/h (serious injury; neck strain far more likely)
};
export const injuryRisk = (kind: ImpactKind, dvKmh: number): number => {
  const [b0, b1] = RISK[kind];
  return 1 / (1 + Math.exp(-(b0 + b1 * dvKmh)));
};

/** Driver seat (H-point) in the body frame: left-hand drive. */
export const driverSeat = (v: VehicleParams) => ({ x: v.lf - 1.15, y: 0.37 * (v.width / 1.8) });

/**
 * Occupant measures at the driver's seat. The vehicle follows the pulse (Δv, Δω); the head is a free point that keeps
 * the seat velocity it had before the impact until it has moved 0.6 m forward/backward or 0.3 m sideways
 * relative to the car (THIV = relative speed then, PHD = max 10 ms mean seat acceleration afterwards).
 */
function seatMeasures(v: VehicleParams, dvB: { x: number; y: number }, dOmega: number, omega0: number, pulse: CrashPulse) {
  const seat = driverSeat(v);
  const { g } = pulseShape(pulse.tc, pulse.tr);
  const dt = 1e-4;
  const T = 2;
  // Galilean frame moving with the vehicle's pre-impact CoG velocity, body axes at t = 0
  let X = 0;
  let Y = 0;
  let VX = 0;
  let VY = 0;
  let psi = 0;
  let w = omega0;
  const hx0 = seat.x;
  const hy0 = seat.y;
  const hvx = -omega0 * seat.y;
  const hvy = omega0 * seat.x;
  let thiv = -1;
  let tHit = T;
  const acc: Array<{ t: number; ax: number; ay: number }> = [];
  let asi = 0;
  const win50: Array<[number, number]> = [];
  let sx50 = 0;
  let sy50 = 0;
  const n50 = Math.round(0.05 / dt);
  for (let k = 0; k * dt < T; k++) {
    const t = k * dt;
    const gk = g(t);
    // CoG acceleration (ground frame, initial body axes rotated by psi only through Δv direction fixed in ground)
    const ax = dvB.x * gk;
    const ay = dvB.y * gk;
    const alpha = dOmega * gk;
    // seat acceleration in current body axes: a_cog (rotated) + α×r − ω² r
    const c = Math.cos(psi);
    const s = Math.sin(psi);
    const axb = c * ax + s * ay - alpha * seat.y - w * w * seat.x;
    const ayb = -s * ax + c * ay + alpha * seat.x - w * w * seat.y;
    if (t <= pulse.duration * 1.2 && k % 10 === 0) acc.push({ t, ax: axb, ay: ayb });
    win50.push([axb, ayb]);
    sx50 += axb;
    sy50 += ayb;
    if (win50.length > n50) {
      const [ox, oy] = win50.shift()!;
      sx50 -= ox;
      sy50 -= oy;
    }
    if (t <= pulse.duration + 0.05) asi = Math.max(asi, Math.hypot(sx50 / win50.length / (12 * G), sy50 / win50.length / (9 * G)));
    // integrate vehicle
    VX += ax * dt;
    VY += ay * dt;
    X += VX * dt;
    Y += VY * dt;
    w += alpha * dt;
    psi += w * dt;
    if (thiv < 0) {
      // head in ground frame, relative to the seat in body axes
      const hx = hx0 + hvx * (t + dt);
      const hy = hy0 + hvy * (t + dt);
      const cc = Math.cos(psi);
      const ss = Math.sin(psi);
      const rx = hx - X;
      const ry = hy - Y;
      const dx = cc * rx + ss * ry - seat.x;
      const dy = -ss * rx + cc * ry - seat.y;
      if (Math.abs(dx) >= 0.6 || Math.abs(dy) >= 0.3) {
        // head velocity relative to the interior point it reaches
        const pvx = VX - w * (hy - Y);
        const pvy = VY + w * (hx - X);
        thiv = Math.hypot(hvx - pvx, hvy - pvy);
        tHit = t;
      }
    }
    if (thiv >= 0 && t > pulse.duration + 0.05) break;
  }
  if (thiv < 0) thiv = Math.hypot(dvB.x, dvB.y);
  // PHD: max 10 ms mean seat acceleration after the head contact
  let phd = 0;
  for (let i = 0; i < acc.length; i++) {
    if (acc[i].t < tHit) continue;
    let sx = 0;
    let sy = 0;
    let m = 0;
    for (let j = i; j < acc.length && acc[j].t < acc[i].t + 0.01; j++, m++) {
      sx += acc[j].ax;
      sy += acc[j].ay;
    }
    if (m) phd = Math.max(phd, Math.hypot(sx / m, sy / m));
  }
  return { thiv, phd, asi, seat: acc };
}

/** Forces, compartment integrity and occupant measures for both vehicles of a simulated impact. */
export function assessSafety(
  vehicles: [VehicleParams, VehicleParams],
  impact: ImpactResult,
  damage: [VehicleDamage, VehicleDamage],
  e: number,
): { pulse: CrashPulse; vehicles: [VehicleSafety, VehicleSafety] } {
  const pulse = crashPulse(impact, damage, [vehicles[0].mass, vehicles[1].mass], e);
  const out = [0, 1].map((i): VehicleSafety => {
    const v = vehicles[i];
    const pre = impact.pre[i];
    const dvB = toLocal(impact.dv[i], pre.psi);
    const dv = Math.hypot(dvB.x, dvB.y);
    const pdof = impact.pdof[i];
    const seat = driverSeat(v);
    const deg = (pdof * 180) / Math.PI;
    const kind: ImpactKind =
      Math.abs(deg) <= 45 ? 'frontal' : Math.abs(deg) >= 135 ? 'rear' : (deg > 0) === seat.y > 0 ? 'near-side' : 'far-side';
    const z = damage[i].zone;
    const crumple = crumpleLength(v, z.face, z.center, z.width);
    const intrusion = Math.max(0, z.depth - crumple);
    const m = seatMeasures(v, dvB, impact.dOmega[i], pre.omega, pulse);
    return {
      dv,
      dvBody: dvB,
      meanAcc: dv / pulse.duration,
      peakAcc: pulse.peakForce / v.mass,
      peakForce: pulse.peakForce,
      meanForce: pulse.meanForce,
      pdof,
      kind,
      crush: z.depth,
      crumple,
      used: z.depth / crumple,
      intrusion,
      rating: rate(intrusion),
      thiv: m.thiv,
      phd: m.phd,
      asi: m.asi,
      risk: injuryRisk(kind, dv * 3.6),
      seat: m.seat,
    };
  }) as [VehicleSafety, VehicleSafety];
  return { pulse, vehicles: out };
}
