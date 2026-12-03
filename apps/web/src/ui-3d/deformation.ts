import { cogToFront, cogToRear, type DamageSpec, faceInward, type Pose, smoothstep, toLocal, uniformCrushFromEnergy, type Vec2, type VehicleParams } from '@crashit/physics-core';

export type Face = 'front' | 'rear' | 'left' | 'right';

/** Parametric crush field in the vehicle body frame (x forward, y left, z up). */
export interface CrushField {
  face: Face;
  /** Outward unit normal of the damaged face (body frame). */
  outward: Vec2;
  /** Face plane offset: depth(p) = offset − p·outward. */
  offset: number;
  /** Along-face coordinate of the impact point. */
  sCenter: number;
  /** Half width of the damaged zone [m]. */
  halfWidth: number;
  /** Peak crush depth [m]. */
  peak: number;
  /** Mean crush over the zone (CRASH3 inverse) [m]. */
  mean: number;
  /** Unit push direction (body frame): face normal blended with the force direction. */
  dir: Vec2;
  /** Angle between force and inward face normal [rad]. */
  alpha: number;
}

const FACES: Array<{ face: Face; outward: Vec2 }> = [
  { face: 'front', outward: { x: 1, y: 0 } },
  { face: 'rear', outward: { x: -1, y: 0 } },
  { face: 'left', outward: { x: 0, y: 1 } },
  { face: 'right', outward: { x: 0, y: -1 } },
];

const faceOffset = (v: VehicleParams, f: Face) =>
  f === 'front' ? cogToFront(v) : f === 'rear' ? cogToRear(v) : v.width / 2;

/** Profile shape: flat top over the central half, linear flanks (mean = 0.75·peak over the zone). */
export function crushDepthAt(field: CrushField, s: number): number {
  const u = Math.abs(s - field.sCenter) / field.halfWidth;
  if (u >= 1) return 0;
  return u <= 0.5 ? field.peak : field.peak * (1 - (u - 0.5) / 0.5);
}

/**
 * Build the crush field of one vehicle from the solver output: impact point, force on this vehicle
 * (PDOF) and its share of the deformation energy (CRASH3 inverse for the depth).
 */
export function crushFieldFor(v: VehicleParams, pose: Pose, P: Vec2, force: Vec2, energy: number): CrushField | null {
  const fm = Math.hypot(force.x, force.y);
  if (!(energy > 0) || !(fm > 0)) return null;
  const pb = toLocal({ x: P.x - pose.x, y: P.y - pose.y }, pose.psi);
  let best = FACES[0];
  let bestDist = Infinity;
  for (const f of FACES) {
    const dist = Math.abs(faceOffset(v, f.face) - (pb.x * f.outward.x + pb.y * f.outward.y));
    if (dist < bestDist) {
      bestDist = dist;
      best = f;
    }
  }
  const out = best.outward;
  const inward = { x: -out.x, y: -out.y };
  const tangent = { x: -out.y, y: out.x };
  const fb = toLocal(force, pose.psi);
  const fdir = { x: fb.x / fm, y: fb.y / fm };
  const cosA = Math.max(-1, Math.min(1, fdir.x * inward.x + fdir.y * inward.y));
  const alpha = Math.acos(cosA);
  const L = v.damageWidth;
  const mean = uniformCrushFromEnergy(energy, L, v.crushA, v.crushB, alpha);
  const depthLimit = 0.6 * (best.face === 'left' || best.face === 'right' ? v.width : v.length / 2);
  const peak = Math.min(mean / 0.75, depthLimit);
  // Push direction: biased towards the force, but always clearly inward.
  const k = cosA > 0 ? 0.35 : 0;
  let dir = { x: inward.x * (1 - k) + fdir.x * k, y: inward.y * (1 - k) + fdir.y * k };
  const dm = Math.hypot(dir.x, dir.y) || 1;
  dir = { x: dir.x / dm, y: dir.y / dm };
  return {
    face: best.face,
    outward: out,
    offset: faceOffset(v, best.face),
    sCenter: pb.x * tangent.x + pb.y * tangent.y,
    halfWidth: L / 2,
    peak,
    mean,
    dir,
    alpha,
  };
}

/** Vertical weighting: full crush in the bumper/sill band, less on the roof and near the ground. */
export function verticalFactor(z: number, height: number): number {
  const h = z / height;
  if (h < 0.2) return 0.6 + 0.4 * (h / 0.2);
  if (h <= 0.75) return 1;
  return 1 - 0.65 * Math.min(1, (h - 0.75) / 0.25);
}

const hashNoise = (x: number, y: number, z: number): number => {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return 2 * (s - Math.floor(s)) - 1;
};

/**
 * Per-vertex displacement (vertex displacement, no soft-body): vertices within the crush depth are pushed
 * so that the face ends at depth C(s); a smooth transition (width D ≥ C/2) behind it keeps the
 * mapping monotonic (no folding).
 */
export function computeDisplacements(field: CrushField, positions: ArrayLike<number>, height: number, noise = true): Float32Array {
  const n = positions.length / 3;
  const out = new Float32Array(positions.length);
  const tx = -field.outward.y;
  const ty = field.outward.x;
  const inward = { x: -field.outward.x, y: -field.outward.y };
  const dirIn = field.dir.x * inward.x + field.dir.y * inward.y;
  for (let i = 0; i < n; i++) {
    const px = positions[3 * i];
    const py = positions[3 * i + 1];
    const pz = positions[3 * i + 2];
    const s = px * tx + py * ty;
    const C = crushDepthAt(field, s);
    if (C <= 0) continue;
    const d = field.offset - (px * field.outward.x + py * field.outward.y);
    const D = Math.max(0.5 * C, 0.15);
    let amount = C * verticalFactor(pz, height) * (1 - smoothstep(0, C + D, d));
    if (amount <= 1e-5) continue;
    if (noise) amount *= 1 + 0.12 * hashNoise(px, py, pz);
    const k = amount / dirIn;
    out[3 * i] = field.dir.x * k;
    out[3 * i + 1] = field.dir.y * k;
    out[3 * i + 2] = -0.04 * amount * (pz / height);
  }
  return out;
}

/** Crush field directly from a user-marked damage zone (what the user sees on the wreck). */
export function fieldFromDamage(v: VehicleParams, d: DamageSpec): CrushField {
  const out = FACES.find((f) => f.face === d.face)!.outward;
  const tangent = { x: -out.y, y: out.x };
  // DamageSpec.center is body y for front/rear, body x for the sides; convert to s = p·tangent.
  const sCenter = d.face === 'front' || d.face === 'rear' ? d.center * tangent.y : d.center * tangent.x;
  const inw = faceInward(d.face);
  return {
    face: d.face,
    outward: out,
    offset: faceOffset(v, d.face),
    sCenter,
    halfWidth: d.width / 2,
    peak: d.depth / 0.75,
    mean: d.depth,
    dir: inw,
    alpha: 0,
  };
}
