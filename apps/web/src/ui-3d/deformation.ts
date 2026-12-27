import { cogToFront, cogToRear, type DamageSpec, faceInward, type Pose, smoothstep, toLocal, uniformCrushFromEnergy, type Vec2, type VehicleDamage, type VehicleParams } from '@crashit/physics-core';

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
  /** Crush along the face from the detailed structure model (s ascending); replaces the flat-top shape. */
  profile?: { s: number[]; depth: number[] };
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
  const p = field.profile;
  if (p) {
    const n = p.s.length;
    if (!n || s <= p.s[0] - 0.06 || s >= p.s[n - 1] + 0.06) return 0;
    if (s <= p.s[0]) return p.depth[0];
    if (s >= p.s[n - 1]) return p.depth[n - 1];
    let k = 0;
    while (k < n - 2 && p.s[k + 1] < s) k++;
    const f = (s - p.s[k]) / (p.s[k + 1] - p.s[k] || 1);
    return p.depth[k] + (p.depth[k + 1] - p.depth[k]) * f;
  }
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

/** Crush field from the element crush of the detailed structure model (the most crushed face). */
export function fieldFromProfile(v: VehicleParams, dmg: VehicleDamage): CrushField | null {
  if (!dmg.profile) return null;
  const face = dmg.zone.face;
  const out = FACES.find((f) => f.face === face)!.outward;
  const tangent = { x: -out.y, y: out.x };
  const els = dmg.profile
    .filter((e) => e.face === face)
    .map((e) => ({ s: e.x * tangent.x + e.y * tangent.y, c: e.crush }))
    .sort((a, b) => a.s - b.s);
  const peak = Math.max(0, ...els.map((e) => e.c));
  if (peak < 0.005) return null;
  const hit = els.filter((e) => e.c > 0.005);
  const lo = hit[0].s;
  const hi = hit[hit.length - 1].s;
  return {
    face,
    outward: out,
    offset: faceOffset(v, face),
    sCenter: (lo + hi) / 2,
    halfWidth: Math.max(0.1, (hi - lo) / 2),
    peak,
    mean: dmg.zone.depth,
    dir: faceInward(face),
    alpha: dmg.alpha,
    profile: { s: els.map((e) => e.s), depth: els.map((e) => e.c) },
  };
}

/* ---------------------------- detailed sheet metal ---------------------------- */

/** Smooth 3-D value noise in [−1, 1]. */
function vnoise(x: number, y: number, z: number): number {
  const X = Math.floor(x);
  const Y = Math.floor(y);
  const Z = Math.floor(z);
  const f = (t: number) => t * t * (3 - 2 * t);
  const u = f(x - X);
  const v = f(y - Y);
  const w = f(z - Z);
  let r = 0;
  for (let c = 0; c < 8; c++) {
    const i = c & 1;
    const j = (c >> 1) & 1;
    const k = c >> 2;
    r += (i ? u : 1 - u) * (j ? v : 1 - v) * (k ? w : 1 - w) * hashNoise(X + i, Y + j, Z + k);
  }
  return r;
}
const ridge = (x: number, y: number, z: number) => 1 - 2 * Math.abs(vnoise(x, y, z));

/** Amplitude limit of the decorative folds [m]; the crush depth itself comes only from the crush field. */
export const FOLD_MAX = 0.045;

/**
 * Displacement of one body point: the measured / computed crush (as in computeDisplacements) plus folds of the sheet
 * metal and the buckled bonnet or boot lid. The folds are illustrative: they are bounded by FOLD_MAX and do not change
 * the depth of the damage.
 */
export function crushAtPoint(field: CrushField, x: number, y: number, z: number, height: number, out: [number, number, number]): boolean {
  out[0] = out[1] = out[2] = 0;
  const o = field.outward;
  const s = -x * o.y + y * o.x;
  // the element profile of the detailed model ends abruptly: the panels within 20 cm of its ends are pulled along
  let C = crushDepthAt(field, s);
  for (let k = 1; field.profile && k <= 5; k++) {
    const w = (1 - k / 6) ** 1.5;
    C = Math.max(C, w * crushDepthAt(field, s - 0.04 * k), w * crushDepthAt(field, s + 0.04 * k));
  }
  if (C <= 0) return false;
  const d = field.offset - (x * o.x + y * o.y);
  const D = Math.max(0.5 * C, 0.15);
  const reach = C + D + 0.3;
  if (d > reach) return false;
  const vf = verticalFactor(z, height);
  const amount = C * vf * (1 - smoothstep(0, C + D, d));
  const dirIn = -(field.dir.x * o.x + field.dir.y * o.y);
  const k = amount / dirIn;
  const env = Math.min(1, C / 0.12) * (1 - smoothstep(0.45 * reach, reach, d));
  const A = Math.min(FOLD_MAX, 0.2 * C) * env;
  // long folds across the push direction, broken up by finer creases
  const f1 = ridge((d * 5.5) + 0.35 * vnoise(x * 3, y * 3, z * 3), s * 1.7, z * 2.6);
  const f2 = ridge(x * 13 + 7, y * 13, z * 12);
  const f3 = vnoise(x * 5 + 31, y * 5, z * 5);
  const n = A * (0.55 * f1 + 0.25 * f2 - 0.2);
  out[0] = field.dir.x * k - o.x * Math.max(0, -n) + o.x * Math.max(0, n) * 0.5;
  out[1] = field.dir.y * k - o.y * Math.max(0, -n) + o.y * Math.max(0, n) * 0.5;
  out[2] = -0.04 * amount * (z / height) + A * (0.7 * f3 + 0.35 * f2);
  // bonnet / boot lid folds upwards behind the crushed zone
  if ((field.face === 'front' || field.face === 'rear') && z > 0.5 * height && z < 0.8 * height) {
    const t = (d - C - 0.22) / 0.2;
    out[2] += Math.min(0.14, 0.4 * C) * Math.exp(-t * t) * smoothstep(0.5 * height, 0.56 * height, z) * (1 - smoothstep(0.72 * height, 0.8 * height, z)) * (0.75 + 0.35 * vnoise(s * 2.2, 3, 5));
  }
  return true;
}

/** Final displacement and normals of a surface under the crush field; null when the surface is untouched. */
export function crushSurface(field: CrushField, pos: Float32Array, nrm: Float32Array, height: number, rigid = 0): { delta: Float32Array; normal: Float32Array } | null {
  const n = pos.length / 3;
  const delta = new Float32Array(pos.length);
  const normal = Float32Array.from(nrm);
  const a: [number, number, number] = [0, 0, 0];
  const b: [number, number, number] = [0, 0, 0];
  const c: [number, number, number] = [0, 0, 0];
  const e = 0.012;
  let any = false;
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
    if (!crushAtPoint(field, x, y, z, height, a)) continue;
    any = true;
    delta.set(a, 3 * i);
    // the normal follows the deformed tangent plane
    const [nx, ny, nz] = [nrm[3 * i], nrm[3 * i + 1], nrm[3 * i + 2]];
    let tx: number;
    let ty: number;
    let tz: number;
    if (Math.abs(nz) < 0.9) {
      const l = Math.hypot(nx, ny) || 1;
      [tx, ty, tz] = [-ny / l, nx / l, 0];
    } else {
      const l = Math.hypot(nx, nz) || 1;
      [tx, ty, tz] = [nz / l, 0, -nx / l];
    }
    const [ux, uy, uz] = [ny * tz - nz * ty, nz * tx - nx * tz, nx * ty - ny * tx];
    crushAtPoint(field, x + e * tx, y + e * ty, z + e * tz, height, b);
    crushAtPoint(field, x + e * ux, y + e * uy, z + e * uz, height, c);
    const p = [e * tx + b[0] - a[0], e * ty + b[1] - a[1], e * tz + b[2] - a[2]];
    const q = [e * ux + c[0] - a[0], e * uy + c[1] - a[1], e * uz + c[2] - a[2]];
    const m = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const l = Math.hypot(m[0], m[1], m[2]);
    if (l > 1e-9) normal.set([m[0] / l, m[1] / l, m[2] / l], 3 * i);
  }
  // number plates: each block of `rigid` vertices moves as one, resting on the outermost point of the bent panel
  for (let k = 0; rigid && k < n; k += rigid) {
    let m = 0;
    for (let i = k; i < k + rigid; i++) if (delta[3 * i] * field.outward.x + delta[3 * i + 1] * field.outward.y > delta[3 * (k + m)] * field.outward.x + delta[3 * (k + m) + 1] * field.outward.y) m = i - k;
    const q = [0, 1, 2].map((c) => delta[3 * (k + m) + c]);
    for (let i = k; i < k + rigid; i++) {
      delta.set(q, 3 * i);
      normal.set(nrm.subarray(3 * i, 3 * i + 3), 3 * i);
    }
  }
  return any ? { delta, normal } : null;
}

/**
 * Glass and lamps do not bend, they break: connected pieces (a window, a lens) whose displacement exceeds `limit`
 * disappear. Returns the index buffer without them, and the pieces kept / broken by centroid test.
 */
export function shatter(pos: Float32Array, index: ArrayLike<number>, delta: Float32Array, limit: number, keep?: (cx: number, cy: number, cz: number) => boolean): { index: number[]; broken: number; laminated: number[] } {
  const n = pos.length / 3;
  const up = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i: number) => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  for (let t = 0; t < index.length; t += 3) {
    const a = find(index[t]);
    up[find(index[t + 1])] = a;
    up[find(index[t + 2])] = a;
  }
  const mx = new Float32Array(n);
  const sum = new Float32Array(4 * n);
  for (let i = 0; i < n; i++) {
    const r = find(i);
    mx[r] = Math.max(mx[r], Math.hypot(delta[3 * i], delta[3 * i + 1], delta[3 * i + 2]));
    for (let c = 0; c < 3; c++) sum[4 * r + c] += pos[3 * i + c];
    sum[4 * r + 3]++;
  }
  const out: number[] = [];
  const laminated: number[] = [];
  let broken = 0;
  for (let t = 0; t < index.length; t += 3) {
    const r = find(index[t]);
    const tri = [index[t], index[t + 1], index[t + 2]];
    if (mx[r] <= limit) out.push(...tri);
    else if (keep?.(sum[4 * r] / sum[4 * r + 3], sum[4 * r + 1] / sum[4 * r + 3], sum[4 * r + 2] / sum[4 * r + 3])) {
      out.push(...tri);
      laminated.push(...tri);
    } else broken++;
  }
  return { index: out, broken, laminated };
}
