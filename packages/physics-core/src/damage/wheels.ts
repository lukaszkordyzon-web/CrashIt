import { uniformCrushFromEnergy } from '../crush/crash3';
import { type Vec2, toLocal } from '../math/vec2';
import type { DamageSpec, Face } from '../model/layout';
import { cogToFront, cogToRear, type VehicleParams } from '../model/vehicle';
import { type WheelConfig, wheelPositions } from '../model/wheel';
import type { ElementCrush } from '../impact/deformable';

/**
 * Damage of the running gear caused by the crush zone. A crush that reaches a wheel bends it (toe change →
 * the car pulls to one side, the tyre scrubs and drags); a crush that drives it back to the hub / breaks the
 * suspension arm jams it (wheel blocked, rim gouging the road).
 */
export type WheelState = 'ok' | 'flat' | 'bent' | 'jammed' | 'broken';

export interface WheelDamage {
  state: WheelState;
  /** Toe change [rad] — added to the steering angle of the wheel (+ = points left). */
  toe: number;
  /** Camber change [rad] (visual; + = top tilted left). */
  camber: number;
  /** How deep the crush went into the wheel envelope [m]. */
  intrusion: number;
  /** Scrub drag of a bent wheel as a fraction of μN. */
  drag: number;
  /** The tyre lost its air: cut by torn metal, pinched against the kerb or pulled off the rim. */
  flat?: boolean;
  /** How far the edge of the rim is pushed in [m]. */
  rim?: number;
}

export interface VehicleDamage {
  /** Damage zone with the crush depth implied by the deformation energy of this vehicle (CRASH3 inverse). */
  zone: DamageSpec;
  /** Crush of every outline element (detailed structure model only). */
  profile?: ElementCrush[];
  /** Angle between the impact force and the face normal [rad] (CRASH3 PDOF correction). */
  alpha: number;
  wheels: WheelDamage[];
}

const TYRE_W = 0.2;
const DEG = Math.PI / 180;
const OK: WheelDamage = { state: 'ok', toe: 0, camber: 0, intrusion: 0, drag: 0 };

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/** Inward unit normal of a face in the body frame. */
const inward = (f: Face): Vec2 => (f === 'front' ? { x: -1, y: 0 } : f === 'rear' ? { x: 1, y: 0 } : f === 'left' ? { x: 0, y: -1 } : { x: 0, y: 1 });

/**
 * Crush near a wheel: the deepest permanent crush of a face between s0 and s1 (face coordinate), the share of that
 * range that is crushed and which end of the range is pushed in more (+1: the s1 end).
 */
export type CrushProbe = (face: Face, s0: number, s1: number) => { depth: number; frac: number; bias: number };

/** Wheel damage of each wheel (FL, FR, RL, RR) from the crush around it. */
export function wheelDamageFrom(v: VehicleParams, probe: CrushProbe): WheelDamage[] {
  const R = v.wheelRadius ?? 0.31;
  return wheelPositions(v).map(({ a, b }) => {
    const cands: Array<{ p: number; frac: number; jamAt: number; toeDir: number }> = [];
    const fb = a > 0 ? 'front' : 'rear';
    const c = probe(fb, b - TYRE_W / 2, b + TYRE_W / 2);
    if (c.depth > 0) {
      const p = fb === 'front' ? c.depth - (v.frontOverhang - R) : c.depth - (cogToRear(v) - v.lr - R);
      // pushed back: toe-out (front) / pushed forward: toe-in (rear)
      cands.push({ p, frac: c.frac, jamAt: R, toeDir: fb === 'front' ? Math.sign(b) : -Math.sign(b) });
    }
    const side: Face = b > 0 ? 'left' : 'right';
    const cs = probe(side, a - R, a + R);
    if (cs.depth > 0) {
      const push = side === 'left' ? -1 : 1; // inward y
      // the end of the wheel nearer the impact centre is pushed in more; jammed when driven ~18 cm inboard
      cands.push({ p: cs.depth - (v.width / 2 - (Math.abs(b) + TYRE_W / 2)), frac: cs.frac, jamAt: 0.18, toeDir: (cs.bias >= 0 ? 1 : -1) * push });
    }
    let best = OK;
    let worst = -Infinity;
    for (const k of cands) {
      if (k.frac < 0.15 || k.p <= 0.02) continue;
      const r = Math.min(1, k.p / k.jamAt);
      if (r <= worst) continue;
      worst = r;
      best =
        k.p >= k.jamAt
          ? { state: 'jammed', toe: k.toeDir * 20 * DEG, camber: -Math.sign(b) * 8 * DEG, intrusion: k.p, drag: 1, flat: true, rim: 0.07 }
          : { state: 'bent', toe: k.toeDir * r * 18 * DEG * Math.min(1, k.frac * 1.5), camber: -Math.sign(b) * r * 6 * DEG, intrusion: k.p, drag: 0.12 + 0.5 * r, flat: k.p > 0.05, rim: 0.05 * r };
    }
    return best;
  });
}

/** Wheel damage of each wheel (FL, FR, RL, RR) for a crush zone with uniform depth `zone.depth`. */
export function wheelDamage(v: VehicleParams, zone: DamageSpec): WheelDamage[] {
  const C = Math.max(0, zone.depth);
  const z0 = zone.center - zone.width / 2;
  const z1 = zone.center + zone.width / 2;
  return wheelDamageFrom(v, (face, s0, s1) => {
    if (face !== zone.face) return { depth: 0, frac: 0, bias: 0 };
    const frac = overlap(z0, z1, s0, s1) / (s1 - s0);
    return { depth: frac > 0 ? C : 0, frac, bias: zone.center - (s0 + s1) / 2 };
  });
}

/** Sideways speed of a wheel into a kerb from which its arms and rim bend, and from which they break [m/s]. */
export const KERB_BENDS = 3;
export const KERB_BREAKS = 5.5;

/**
 * Wheel that slid sideways into a kerb face. The kerb holds the bottom of the wheel while the car goes on: the control
 * arm and the rim bend from about 11 km/h, from about 20 km/h they break and the wheel folds under the car. (Order of
 * magnitude for passenger cars and full-height kerbs; `grip` = the share of the tyre a low kerb catches.)
 * @param speed sideways speed of the wheel into the face [m/s]
 * @param push which way the kerb pushes the bottom of the wheel in the car's axes (+1 = to the left)
 */
export function kerbWheelDamage(speed: number, grip: number, push: number, front: boolean): WheelDamage {
  const q = speed * grip;
  if (q < KERB_BENDS) return OK;
  const r = Math.min(1, (q - KERB_BENDS) / (KERB_BREAKS - KERB_BENDS));
  const toe = push * (front ? 1 : -1);
  if (r >= 1) return { state: 'broken', toe: toe * 22 * DEG, camber: push * 62 * DEG, intrusion: 0.2, drag: 1, flat: true, rim: 0.06 };
  return { state: 'bent', toe: toe * (3 + 9 * r) * DEG, camber: push * (4 + 14 * r) * DEG, intrusion: 0.05 * r, drag: 0.1 + 0.4 * r, flat: r > 0.2, rim: 0.01 + 0.03 * r };
}

/** Speed square onto a 15 cm kerb from which the tyre is pinched through between the kerb and the rim [m/s]. */
export const KERB_PINCH = 11;
/**
 * Wheel that ran onto a kerb rolling: the tyre is pressed flat against the edge. From about 40 km/h at a 15 cm kerb (faster
 * at a lower one) it is cut through and goes flat, faster still the rim is dented. Order of magnitude for passenger cars.
 * @param speed speed of the wheel square to the kerb [m/s], `height` of the kerb face [m]
 */
export function kerbPinch(speed: number, height: number): WheelDamage {
  if (height < 0.05) return OK;
  const q = speed / (KERB_PINCH * Math.pow(0.15 / height, 0.8));
  if (q < 1) return OK;
  return { state: 'flat', toe: 0, camber: 0, intrusion: 0, drag: 0.05, flat: true, rim: Math.min(0.055, 0.012 + 0.09 * (q - 1)) };
}

/** Wheel configs after the impact: bent wheels steer off and drag, jammed wheels lock. */
export function applyWheelDamage(wheels: WheelConfig[], dmg: WheelDamage[]): WheelConfig[] {
  return wheels.map((w, j) => {
    const d = dmg[j];
    if (!d || d.state === 'ok') return w;
    if (d.state === 'jammed') return { mode: 'locked', brakeFactor: 1, steer: w.steer + d.toe, muFactor: Math.max(w.muFactor, 1.2) };
    // lies flat under the sill and is dragged along: rubber, steel and aluminium on the road
    if (d.state === 'broken') return { mode: 'locked', brakeFactor: 1, steer: w.steer, muFactor: Math.min(w.muFactor, 0.9) };
    if (w.mode === 'locked') return { ...w, steer: w.steer + d.toe };
    const kb = Math.max(w.mode === 'braked' ? w.brakeFactor : 0, d.drag);
    return { mode: 'braked', brakeFactor: Math.min(1, kb), steer: w.steer + d.toe, muFactor: w.muFactor };
  });
}

/**
 * Damage zone from the impact itself (when the scenario does not describe it): the face is chosen by the direction
 * of the force on the vehicle (PDOF sectors), the centre by the contact point, the width from the vehicle data.
 */
export function zoneFromImpact(v: VehicleParams, pose: { x: number; y: number; psi: number }, P: Vec2, force: Vec2): { face: Face; center: number; width: number } {
  const f = toLocal(force, pose.psi);
  const p = toLocal({ x: P.x - pose.x, y: P.y - pose.y }, pose.psi);
  // force points inward: from the front ⇒ f.x < 0
  const face: Face = Math.abs(f.x) >= Math.abs(f.y) ? (f.x < 0 ? 'front' : 'rear') : f.y < 0 ? 'left' : 'right';
  const hw = v.width / 2;
  const center = face === 'front' || face === 'rear' ? Math.max(-hw, Math.min(hw, p.y)) : Math.max(-cogToRear(v), Math.min(cogToFront(v), p.x));
  return { face, center, width: v.damageWidth };
}

/** Crush depth from the deformation energy of the vehicle and the resulting wheel damage. */
export function vehicleDamage(v: VehicleParams, zone: { face: Face; center: number; width: number }, energy: number, force: Vec2, psi: number): VehicleDamage {
  const f = toLocal(force, psi);
  const n = inward(zone.face);
  const fl = Math.hypot(f.x, f.y) || 1;
  const alpha = Math.acos(Math.max(-1, Math.min(1, (f.x * n.x + f.y * n.y) / fl)));
  const depth = uniformCrushFromEnergy(energy, zone.width, v.crushA, v.crushB, alpha);
  const full: DamageSpec = { ...zone, depth };
  return { zone: full, alpha, wheels: wheelDamage(v, full) };
}

/**
 * Damage from the crush of every outline element (detailed model): the zone is the most crushed face (centre and
 * width of the crushed part, depth = mean crush over it); wheels from the actual crush next to each wheel.
 */
export function damageFromProfile(v: VehicleParams, profile: ElementCrush[], force: Vec2, psi: number): VehicleDamage {
  const faces: Face[] = ['front', 'rear', 'left', 'right'];
  const area = faces.map((f) => profile.reduce((s, e) => s + (e.face === f ? e.crush * e.w : 0), 0));
  const face = faces[area.indexOf(Math.max(...area))];
  const hit = profile.filter((e) => e.face === face && e.crush > 0.02);
  let zone: DamageSpec;
  if (!hit.length) zone = { face, center: 0, width: 0.2, depth: 0 };
  else {
    const lo = Math.min(...hit.map((e) => e.s - e.w / 2));
    const hi = Math.max(...hit.map((e) => e.s + e.w / 2));
    const a = hit.reduce((s, e) => s + e.crush * e.w, 0);
    const center = hit.reduce((s, e) => s + e.s * e.crush * e.w, 0) / a;
    const width = Math.max(0.2, hi - lo);
    zone = { face, center, width, depth: a / width };
  }
  const f = toLocal(force, psi);
  const n = inward(face);
  const fl = Math.hypot(f.x, f.y) || 1;
  const alpha = Math.acos(Math.max(-1, Math.min(1, (f.x * n.x + f.y * n.y) / fl)));
  const wheels = wheelDamageFrom(v, (fc, s0, s1) => {
    const els = profile.filter((e) => e.face === fc && e.s + e.w / 2 > s0 && e.s - e.w / 2 < s1);
    if (!els.length) return { depth: 0, frac: 0, bias: 0 };
    const depth = Math.max(...els.map((e) => e.crush));
    const frac = els.filter((e) => e.crush > 0.02).length / els.length;
    const mid = (s0 + s1) / 2;
    const bias = els.reduce((s, e) => s + (e.s - mid) * e.crush, 0);
    return { depth, frac, bias };
  });
  return { zone, alpha, wheels, profile };
}
