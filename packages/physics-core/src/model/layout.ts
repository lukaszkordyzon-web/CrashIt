import { type Vec2 } from '../math/vec2';
import { cogToFront, cogToRear, type VehicleParams } from './vehicle';
import type { ParamValues, Pose } from './scenario';

export type Face = 'front' | 'rear' | 'left' | 'right';

/**
 * Damage zone on one face of the body. `center` is the along-face coordinate in the body frame:
 * body y (left +) for front/rear faces, body x (forward +) for left/right faces.
 */
export interface DamageSpec {
  face: Face;
  center: number;
  /** Width of the damaged zone [m]. */
  width: number;
  /** Representative crush depth [m]. */
  depth: number;
}

/**
 * "What the user sees" description of the impact: where (approximately) the vehicles met, where they were
 * heading and which parts are damaged. The impact configuration (POI) is derived from it, so the inverse
 * solver can vary impact point and headings within their uncertainty.
 */
export interface ImpactLayout {
  /** Centre of the impact region (global). */
  point: Vec2;
  /** Heading of each vehicle at impact [rad]. */
  heading: [number, number];
  damage: [DamageSpec, DamageSpec];
}

/** Inward unit normal of a face (body frame). */
export function faceInward(face: Face): Vec2 {
  switch (face) {
    case 'front':
      return { x: -1, y: 0 };
    case 'rear':
      return { x: 1, y: 0 };
    case 'left':
      return { x: 0, y: -1 };
    case 'right':
      return { x: 0, y: 1 };
  }
}

/** Body-frame point on the undeformed face at the damage centre. */
export function damagePoint(v: VehicleParams, d: DamageSpec): Vec2 {
  switch (d.face) {
    case 'front':
      return { x: cogToFront(v), y: d.center };
    case 'rear':
      return { x: -cogToRear(v), y: d.center };
    case 'left':
      return { x: d.center, y: v.width / 2 };
    case 'right':
      return { x: d.center, y: -v.width / 2 };
  }
}

/** Length of a face [m]. */
export const faceLength = (v: VehicleParams, f: Face): number => (f === 'front' || f === 'rear' ? v.width : v.length);

const rot = (p: Vec2, a: number): Vec2 => ({
  x: Math.cos(a) * p.x - Math.sin(a) * p.y,
  y: Math.sin(a) * p.x + Math.cos(a) * p.y,
});

export interface ImpactGeometry {
  poi: [Pose, Pose];
  point: Vec2;
  angle: number;
}

/**
 * Derive POI poses and the contact plane from the layout + parameters:
 * – impact point P = layout.point + (impactDx, impactDy) + contactShift·t,
 * – heading ψ_i = layout.heading_i + psiOff_i,
 * – each vehicle is placed so that its damage centre, moved inwards by half the crush depth (mid-engagement),
 *   lies at P,
 * – contact-plane normal bisects the outward normals of the two damaged faces; tangent ⟂ to it, + contactAngle.
 */
export function layoutGeometry(vehicles: [VehicleParams, VehicleParams], layout: ImpactLayout, pv: ParamValues): ImpactGeometry {
  const P0 = { x: layout.point.x + pv.impactDx, y: layout.point.y + pv.impactDy };
  const psi = [layout.heading[0] + pv.psi1Off, layout.heading[1] + pv.psi2Off];
  const outs: Vec2[] = [];
  const poi = [0, 1].map((i) => {
    const v = vehicles[i];
    const d = layout.damage[i];
    const inw = faceInward(d.face);
    const c = damagePoint(v, d);
    const cc = { x: c.x + (inw.x * d.depth) / 2, y: c.y + (inw.y * d.depth) / 2 };
    const w = rot(cc, psi[i]);
    const o = rot(inw, psi[i]);
    outs.push({ x: -o.x, y: -o.y });
    return { x: P0.x - w.x, y: P0.y - w.y, psi: psi[i] };
  }) as [Pose, Pose];

  let m = { x: outs[0].x - outs[1].x, y: outs[0].y - outs[1].y };
  if (Math.hypot(m.x, m.y) < 1e-6) m = { x: poi[1].x - poi[0].x, y: poi[1].y - poi[0].y };
  const angle = Math.atan2(m.y, m.x) + Math.PI / 2 + pv.contactAngle;
  return {
    poi,
    angle,
    point: { x: P0.x + pv.contactShift * Math.cos(angle), y: P0.y + pv.contactShift * Math.sin(angle) },
  };
}
