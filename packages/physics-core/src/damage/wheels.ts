import { uniformCrushFromEnergy } from '../crush/crash3';
import { type Vec2, toLocal } from '../math/vec2';
import type { DamageSpec, Face } from '../model/layout';
import { cogToFront, cogToRear, type VehicleParams } from '../model/vehicle';
import { type WheelConfig, wheelPositions } from '../model/wheel';

/**
 * Damage of the running gear caused by the crush zone. A crush that reaches a wheel bends it (toe change →
 * the car pulls to one side, the tyre scrubs and drags); a crush that drives it back to the hub / breaks the
 * suspension arm jams it (wheel blocked, rim gouging the road).
 */
export type WheelState = 'ok' | 'bent' | 'jammed';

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
}

export interface VehicleDamage {
  /** Damage zone with the crush depth implied by the deformation energy of this vehicle (CRASH3 inverse). */
  zone: DamageSpec;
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

/** Wheel damage of each wheel (FL, FR, RL, RR) for a crush zone with depth `zone.depth`. */
export function wheelDamage(v: VehicleParams, zone: DamageSpec): WheelDamage[] {
  const R = v.wheelRadius ?? 0.31;
  const C = Math.max(0, zone.depth);
  const z0 = zone.center - zone.width / 2;
  const z1 = zone.center + zone.width / 2;
  return wheelPositions(v).map(({ a, b }) => {
    let p = 0;
    let frac = 0;
    let jamAt = R;
    let toeDir = 0;
    if (zone.face === 'front' && a > 0) {
      frac = overlap(z0, z1, b - TYRE_W / 2, b + TYRE_W / 2) / TYRE_W;
      p = C - (v.frontOverhang - R);
      toeDir = Math.sign(b); // wheel pushed back: toe-out
    } else if (zone.face === 'rear' && a < 0) {
      frac = overlap(z0, z1, b - TYRE_W / 2, b + TYRE_W / 2) / TYRE_W;
      p = C - (cogToRear(v) - v.lr - R);
      toeDir = -Math.sign(b); // pushed forward: toe-in
    } else if ((zone.face === 'left' && b > 0) || (zone.face === 'right' && b < 0)) {
      frac = overlap(z0, z1, a - R, a + R) / (2 * R);
      p = C - (v.width / 2 - (Math.abs(b) + TYRE_W / 2));
      jamAt = 0.18; // wheel driven ~18 cm inboard: control arm / knuckle broken
      // the side of the wheel nearer the impact centre is pushed in more
      const push = zone.face === 'left' ? -1 : 1; // inward y
      toeDir = (zone.center > a ? 1 : -1) * push;
    }
    if (frac < 0.15 || p <= 0.02) return OK;
    const r = Math.min(1, p / jamAt);
    if (p >= jamAt) return { state: 'jammed', toe: toeDir * 20 * DEG, camber: -Math.sign(b) * 8 * DEG, intrusion: p, drag: 1 };
    return { state: 'bent', toe: toeDir * r * 18 * DEG * Math.min(1, frac * 1.5), camber: -Math.sign(b) * r * 6 * DEG, intrusion: p, drag: 0.12 + 0.5 * r };
  });
}

/** Wheel configs after the impact: bent wheels steer off and drag, jammed wheels lock. */
export function applyWheelDamage(wheels: WheelConfig[], dmg: WheelDamage[]): WheelConfig[] {
  return wheels.map((w, j) => {
    const d = dmg[j];
    if (!d || d.state === 'ok') return w;
    if (d.state === 'jammed') return { mode: 'locked', brakeFactor: 1, steer: w.steer + d.toe, muFactor: Math.max(w.muFactor, 1.2) };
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
