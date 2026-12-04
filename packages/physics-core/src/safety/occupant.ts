import type { VehicleDamage } from '../damage/wheels';
import type { ImpactResult } from '../impact/kudlich-slibar';
import type { ContactSample, DeformableResult } from '../impact/deformable';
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
  /** 'structure': force history of the detailed structure model; 'estimate': pulse shape from crush and speed. */
  source: 'structure' | 'estimate';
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
  /** Belted driver (with airbag) loaded by the seat pulse. */
  occupant: OccupantLoads;
}

export interface OccupantLoads {
  /** Chest resultant acceleration, highest 3 ms mean [m/s²] (frontal / rear: from belt + airbag). */
  chest3ms: number;
  /** Peak belt + airbag force on the torso [N]. */
  restraintForce: number;
  /** Largest forward (+) / rearward (−) torso travel relative to the seat [m]. */
  excursion: number;
  /** Torso went through the airbag to the steering wheel. */
  wheelContact: boolean;
  /** Near-side: speed at which the door panel meets the shoulder [m/s] and when [s]; null when no contact. */
  doorSpeed: number | null;
  doorTime: number | null;
  /** Largest dynamic door intrusion next to the seat [m]. */
  doorIntrusion: number;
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
  return { tc, tr, duration, crush, peakForce, meanForce, samples, source: 'estimate' };
}

/** Crash pulse straight from the force history of the detailed structure model. */
export function pulseFromDetail(impact: ImpactResult, detail: Pick<DeformableResult, 'samples' | 'duration' | 'profile'>, masses: [number, number]): CrashPulse {
  const smp = detail.samples;
  const samples: PulseSample[] = smp.map((q) => {
    const F = Math.hypot(q.F.x, q.F.y);
    return { t: q.t, F, a: [F / masses[0], F / masses[1]] };
  });
  // compression ends when the kinetic-energy loss peaks (closing speed zero); the rest is spring-back
  let kc = 0;
  smp.forEach((q, k) => {
    if (q.E > smp[kc].E) kc = k;
  });
  const duration = Math.max(detail.duration, 1e-3);
  const tc = smp[kc]?.t ?? duration;
  const crush = Math.max(...detail.profile[0].map((e) => e.dynamic)) + Math.max(...detail.profile[1].map((e) => e.dynamic));
  return {
    tc,
    tr: Math.max(0, duration - tc),
    duration,
    crush,
    peakForce: Math.max(...samples.map((q) => q.F)),
    meanForce: Math.hypot(impact.S.x, impact.S.y) / duration,
    samples,
    source: 'structure',
  };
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

/** CoG acceleration of the vehicle at time t: body axes at that instant (x forward, y left) and yaw acceleration. */
type AccFn = (t: number, psi: number) => { ax: number; ay: number; alpha: number };

/**
 * Occupant measures at the driver's seat. The vehicle follows the pulse; the head is a free point that keeps
 * the seat velocity it had before the impact until it has moved 0.6 m forward/backward or 0.3 m sideways
 * relative to the car (THIV = relative speed then, PHD = max 10 ms mean seat acceleration afterwards).
 */
function seatMeasures(v: VehicleParams, acc: AccFn, omega0: number, duration: number) {
  const seat = driverSeat(v);
  const dt = 1e-4;
  const T = 2;
  // Galilean frame moving with the vehicle's pre-impact CoG velocity, axes = body axes at t = 0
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
  const out: Array<{ t: number; ax: number; ay: number }> = [];
  let asi = 0;
  const win50: Array<[number, number]> = [];
  let sx50 = 0;
  let sy50 = 0;
  const n50 = Math.round(0.05 / dt);
  for (let k = 0; k * dt < T; k++) {
    const t = k * dt;
    const a = t <= duration ? acc(t, psi) : { ax: 0, ay: 0, alpha: 0 };
    // seat acceleration in current body axes: a_cog + α×r − ω² r
    const axb = a.ax - a.alpha * seat.y - w * w * seat.x;
    const ayb = a.ay + a.alpha * seat.x - w * w * seat.y;
    if (t <= duration * 1.2 && k % 10 === 0) out.push({ t, ax: axb, ay: ayb });
    win50.push([axb, ayb]);
    sx50 += axb;
    sy50 += ayb;
    if (win50.length > n50) {
      const [ox, oy] = win50.shift()!;
      sx50 -= ox;
      sy50 -= oy;
    }
    if (t <= duration + 0.05) asi = Math.max(asi, Math.hypot(sx50 / win50.length / (12 * G), sy50 / win50.length / (9 * G)));
    // integrate the vehicle (CoG acceleration rotated to the initial axes)
    const c = Math.cos(psi);
    const s = Math.sin(psi);
    VX += (c * a.ax - s * a.ay) * dt;
    VY += (s * a.ax + c * a.ay) * dt;
    X += VX * dt;
    Y += VY * dt;
    w += a.alpha * dt;
    psi += w * dt;
    if (thiv < 0) {
      // head in the Galilean frame, relative to the seat in body axes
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
    if (thiv >= 0 && t > duration + 0.05) break;
  }
  if (thiv < 0) thiv = Math.hypot(VX, VY);
  // PHD: max 10 ms mean seat acceleration after the head contact
  let phd = 0;
  for (let i = 0; i < out.length; i++) {
    if (out[i].t < tHit) continue;
    let sx = 0;
    let sy = 0;
    let m = 0;
    for (let j = i; j < out.length && out[j].t < out[i].t + 0.01; j++, m++) {
      sx += out[j].ax;
      sy += out[j].ay;
    }
    if (m) phd = Math.max(phd, Math.hypot(sx / m, sy / m));
  }
  return { thiv, phd, asi, seat: out };
}

/** Restraint system of a typical modern car (50th-percentile driver, upper body). */
const OCC = {
  /** Upper-body mass carried by the shoulder belt and the airbag [kg]. */
  mass: 45,
  /** Belt slack left after the pretensioner [m], belt stiffness [N/m], load limiter [N]. */
  slack: 0.015,
  kBelt: 80_000,
  limiter: 4_500,
  /** Airbag: torso travel at contact [m], stiffness [N/m], venting force [N], damping [N·s/m]. */
  bagAt: 0.12,
  kBag: 30_000,
  vent: 4_000,
  cBag: 600,
  /** Travel at which the airbag bottoms out on the steering wheel [m]. */
  wheelAt: 0.4,
  /** Shoulder–door trim gap [m] and door skin + trim thickness that crushes before the trim moves [m]. */
  doorGap: 0.14,
  doorSkin: 0.1,
};

/**
 * Belted driver with frontal airbag, loaded by the seat acceleration (1-D along the car), and the shoulder vs the
 * intruding door (1-D across the car). Indicative: typical restraint values, no dummy model.
 */
export function occupantLoads(seat: Array<{ t: number; ax: number; ay: number }>, door: (t: number) => number, duration: number): OccupantLoads {
  const dt = 1e-4;
  const at = (t: number, key: 'ax' | 'ay') => {
    if (!seat.length || t > seat[seat.length - 1].t) return 0;
    let k = Math.min(seat.length - 2, Math.floor((t / (seat[seat.length - 1].t || 1)) * (seat.length - 1)));
    while (k > 0 && seat[k].t > t) k--;
    while (k < seat.length - 2 && seat[k + 1].t < t) k++;
    const a = seat[k];
    const b = seat[k + 1] ?? a;
    const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
    return a[key] + (b[key] - a[key]) * Math.max(0, Math.min(1, f));
  };
  // longitudinal: x forward relative to the seat
  let x = 0;
  let vx = 0;
  let payout = 0;
  let excursion = 0;
  let restraintForce = 0;
  let wheelContact = false;
  const chest: number[] = [];
  // lateral (driver's door on the left): y towards the door
  let y = 0;
  let vy = 0;
  let doorSpeed: number | null = null;
  let doorTime: number | null = null;
  let doorIntrusion = 0;
  const T = duration + 0.08;
  for (let t = 0; t < T; t += dt) {
    // belt (with load limiter: pays out instead of exceeding it) + airbag + steering wheel
    const sx = Math.sign(x);
    const ext = Math.abs(x) - OCC.slack - payout;
    let fb = ext > 0 ? OCC.kBelt * ext : 0;
    if (x > 0 && fb > OCC.limiter) {
      payout += (fb - OCC.limiter) / OCC.kBelt;
      fb = OCC.limiter;
    }
    let fa = 0;
    if (x > OCC.bagAt) fa = Math.min(OCC.vent, OCC.kBag * (x - OCC.bagAt)) + (vx > 0 ? OCC.cBag * vx : 0);
    if (x > OCC.wheelAt) {
      wheelContact = true;
      fa += 400_000 * (x - OCC.wheelAt);
    }
    // rearward the seat back holds the torso (stiff, padded)
    const fs = x < 0 ? 60_000 * -x + 800 * Math.max(0, -vx) : 0;
    const F = x >= 0 ? fb + fa : fs;
    restraintForce = Math.max(restraintForce, F);
    const acc = -at(t, 'ax') - (sx >= 0 ? F : -F) / OCC.mass;
    chest.push(F / OCC.mass);
    vx += acc * dt;
    x += vx * dt;
    excursion = Math.abs(x) > Math.abs(excursion) ? x : excursion;
    // shoulder vs door trim
    const intr = Math.max(0, door(t) - OCC.doorSkin);
    doorIntrusion = Math.max(doorIntrusion, door(t));
    if (doorSpeed === null) {
      vy += -at(t, 'ay') * dt;
      y += vy * dt;
      if (y >= OCC.doorGap - intr) {
        // trim speed over the last 2 ms
        const vIntr = (intr - Math.max(0, door(Math.max(0, t - 0.002)) - OCC.doorSkin)) / 0.002;
        doorSpeed = Math.max(0, vy + vIntr);
        doorTime = t;
      }
    }
  }
  // highest 3 ms mean of the chest acceleration
  const n3 = Math.round(0.003 / dt);
  let chest3ms = 0;
  let acc3 = 0;
  for (let k = 0; k < chest.length; k++) {
    acc3 += chest[k] - (k >= n3 ? chest[k - n3] : 0);
    if (k >= n3 - 1) chest3ms = Math.max(chest3ms, acc3 / n3);
  }
  return { chest3ms, restraintForce, excursion, wheelContact, doorSpeed, doorTime, doorIntrusion };
}

/** Crumple length behind an outline point of the structure (face, face coordinate) [m]. */
function crumpleAt(v: VehicleParams, face: Face, s: number): number {
  if (face === 'front' || face === 'rear') return crumpleLength(v, face, 0, v.width);
  return crumpleLength(v, face, s, 0.21);
}

/** Forces, compartment integrity and occupant measures for both vehicles of a simulated impact. */
export function assessSafety(
  vehicles: [VehicleParams, VehicleParams],
  impact: ImpactResult,
  damage: [VehicleDamage, VehicleDamage],
  e: number,
  detail?: Pick<DeformableResult, 'samples' | 'sampleDt' | 'duration' | 'profile'>,
): { pulse: CrashPulse; vehicles: [VehicleSafety, VehicleSafety] } {
  const masses: [number, number] = [vehicles[0].mass, vehicles[1].mass];
  const pulse = detail ? pulseFromDetail(impact, detail, masses) : crashPulse(impact, damage, masses, e);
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
    let crush = z.depth;
    let crumple = crumpleLength(v, z.face, z.center, z.width);
    let intrusion = Math.max(0, z.depth - crumple);
    let acc: AccFn;
    let door: (t: number) => number;
    if (detail) {
      // detailed model: deepest crush and the compartment intrusion element by element
      const prof = detail.profile[i];
      crush = Math.max(...prof.map((q) => q.crush));
      intrusion = Math.max(0, ...prof.map((q) => q.crush - crumpleAt(v, q.face, q.s)));
      const deepest = prof.reduce((b, q) => (q.crush > b.crush ? q : b), prof[0]);
      crumple = crumpleAt(v, deepest.face, deepest.s);
      const smp = detail.samples;
      const look = (t: number): ContactSample['veh'][number] => {
        const k = Math.min(smp.length - 1, Math.max(0, Math.round(t / detail.sampleDt)));
        return smp[k].veh[i];
      };
      acc = (t) => {
        const q = look(t);
        return { ax: q.ax, ay: q.ay, alpha: q.alpha };
      };
      door = (t) => {
        const u = Math.min(t, detail.duration) / detail.sampleDt;
        const k = Math.min(smp.length - 1, Math.floor(u));
        const k2 = Math.min(smp.length - 1, k + 1);
        return smp[k].veh[i].door + (smp[k2].veh[i].door - smp[k].veh[i].door) * (u - k);
      };
    } else {
      const { g } = pulseShape(pulse.tc, pulse.tr);
      acc = (t, psi) => {
        const gk = g(t);
        const c = Math.cos(psi);
        const s = Math.sin(psi);
        // Δv fixed in the ground: rotate into the current body axes
        return { ax: (c * dvB.x + s * dvB.y) * gk, ay: (-s * dvB.x + c * dvB.y) * gk, alpha: impact.dOmega[i] * gk };
      };
      // door crush grows over the compression phase when the zone covers the driver's door
      const nearSeat = z.face === 'left' && Math.abs(z.center - seat.x) < z.width / 2 + 0.4;
      const dyn = nearSeat ? z.depth + 0.03 : 0;
      door = (t) => dyn * (1 - Math.cos((Math.PI * Math.min(t, pulse.tc)) / Math.max(pulse.tc, 1e-6))) * 0.5;
    }
    const m = seatMeasures(v, acc, pre.omega, pulse.duration);
    return {
      dv,
      dvBody: dvB,
      meanAcc: dv / pulse.duration,
      peakAcc: detail ? Math.max(...detail.samples.map((q) => Math.hypot(q.veh[i].ax, q.veh[i].ay))) : pulse.peakForce / v.mass,
      peakForce: pulse.peakForce,
      meanForce: pulse.meanForce,
      pdof,
      kind,
      crush,
      crumple,
      used: crush / crumple,
      intrusion,
      rating: rate(intrusion),
      thiv: m.thiv,
      phd: m.phd,
      asi: m.asi,
      risk: injuryRisk(kind, dv * 3.6),
      seat: m.seat,
      occupant: occupantLoads(m.seat, door, pulse.duration),
    };
  }) as [VehicleSafety, VehicleSafety];
  return { pulse, vehicles: out };
}
