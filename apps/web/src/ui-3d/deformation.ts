import { type HeightMatch, cogToFront, cogToRear, type DamageSpec, faceInward, type Pose, smoothstep, toLocal, uniformCrushFromEnergy, type Vec2, type VehicleDamage, type VehicleParams } from '@crashit/physics-core';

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
  /**
   * The structures did not meet in height: how much (0–1), the height of the other car's structure [m] and whether the
   * damage lies above it (this car was ridden over) or below.
   */
  ride?: { miss: number; z: number; above: boolean };
  /** The other faces that were pushed in too (a corner hit goes into the front and the side). */
  more?: CrushField[];
}
/** The crushed faces, the most crushed one first. */
export const fieldsOf = (f: CrushField): CrushField[] => (f.more ? [f, ...f.more] : [f]);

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
export function verticalFactor(z: number, height: number, ride?: CrushField['ride']): number {
  if (ride) {
    const off = ride.above ? smoothstep(0, 0.16, ride.z - 0.04 - z) : smoothstep(0, 0.2, z - ride.z - 0.12);
    return verticalFactor(z, height) * (1 - 0.5 * ride.miss * off);
  }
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
  if (field.more) {
    const all = fieldsOf(field).map((f) => computeDisplacements({ ...f, more: undefined }, positions, height, noise));
    return all[0].map((_, i) => all.reduce((s, d) => s + d[i], 0));
  }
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

/** Crush field from the element crush of the detailed structure model: the most crushed face, the others in `more`. */
export function fieldFromProfile(v: VehicleParams, dmg: VehicleDamage, met?: { match: HeightMatch; car: number }): CrushField | null {
  const f = facesFromProfile(v, dmg);
  if (!f || !met) return f;
  const miss = 1 - Math.min(1, met.match.share / 0.67);
  if (miss < 0.05) return f;
  // `over` is told from vehicle 1
  const over = met.car ? -met.match.over : met.match.over;
  const ride = { miss, z: met.match.at - over / 2, above: over < 0 };
  return { ...f, ride, more: f.more?.map((m) => ({ ...m, ride })) };
}
function facesFromProfile(v: VehicleParams, dmg: VehicleDamage): CrushField | null {
  const main = faceField(v, dmg, dmg.zone.face);
  if (!main) return null;
  const more = FACES.filter((f) => f.face !== dmg.zone.face)
    .map((f) => faceField(v, dmg, f.face))
    .filter((f): f is CrushField => !!f && f.peak > 0.03);
  return more.length ? { ...main, more } : main;
}
function faceField(v: VehicleParams, dmg: VehicleDamage, face: Face): CrushField | null {
  if (!dmg.profile) return null;
  const out = FACES.find((f) => f.face === face)!.outward;
  const tangent = { x: -out.y, y: out.x };
  const els = dmg.profile
    .filter((e) => e.face === face)
    .map((e) => ({ s: e.x * tangent.x + e.y * tangent.y, c: e.crush }))
    .sort((a, b) => a.s - b.s);
  const peak = Math.max(0, ...els.map((e) => e.c));
  if (peak < 0.005) return null;
  if (face === 'front' || face === 'rear') {
    // the rounded corners meet the other car obliquely and get a shallower column than the panel next to them, but the
    // skin is one piece: a corner that was hit goes back with its neighbour, and the damage reaches the flank
    for (let side = 0; side < 2; side++) {
      const edge = v.width / 2 - 0.3;
      for (let q = 1; q < els.length; q++) if (els[q].s > edge && els[q].c > 0.03) els[q].c = Math.max(els[q].c, 0.88 * els[q - 1].c);
      const last = els[els.length - 1];
      els.push({ s: v.width / 2 + 0.02, c: 0.9 * last.c });
      // the same for the other side
      els.reverse();
      for (const e of els) e.s = -e.s;
    }
  }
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
export const FOLD_MAX = 0.1;

/**
 * Displacement of one body point: the measured / computed crush (as in computeDisplacements) plus folds of the sheet
 * metal, the bonnet or boot lid folded up and the wings bulging out, all growing with the crush depth. The folds are illustrative: they are bounded by FOLD_MAX and do not change
 * the depth of the damage.
 */
export function crushAtPoint(field: CrushField, x: number, y: number, z: number, height: number, out: [number, number, number]): boolean {
  if (!field.more) return crushByFace(field, x, y, z, height, out);
  let any = false;
  const sum = [0, 0, 0];
  for (const f of [field, ...field.more])
    if (crushByFace(f, x, y, z, height, out)) {
      any = true;
      sum[0] += out[0];
      sum[1] += out[1];
      if (Math.abs(out[2]) > Math.abs(sum[2])) sum[2] = out[2];
    }
  [out[0], out[1], out[2]] = sum;
  return any;
}
function crushByFace(field: CrushField, x: number, y: number, z: number, height: number, out: [number, number, number]): boolean {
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
  const vf = verticalFactor(z, height, field.ride);
  // 0 = a dent, 1 = the whole front (rear) structure is used up
  const q = smoothstep(0.35, 0.85, C);
  // heavy damage is uneven: some of the skin stays ahead of the crushed structure (never deeper than it)
  const lag = 1 - 0.3 * q * Math.max(0, vnoise(s * 1.9 + 5, z * 2.6, 3));
  const amount = C * vf * lag * (1 - smoothstep(0, C + D, d));
  const dirIn = -(field.dir.x * o.x + field.dir.y * o.y);
  const k = amount / dirIn;
  const env = Math.min(1, C / 0.12) * (1 - smoothstep(0.45 * reach, reach, d));
  const A = Math.min(0.045 + 0.055 * q, 0.2 * C) * env;
  // long folds across the push direction, broken up by finer creases
  const f1 = ridge((d * 5.5) + 0.35 * vnoise(x * 3, y * 3, z * 3), s * 1.7, z * 2.6);
  const f2 = ridge(x * 13 + 7, y * 13, z * 12);
  const f3 = vnoise(x * 5 + 31, y * 5, z * 5);
  const n = A * (0.55 * f1 + 0.25 * f2 - 0.2 + 0.6 * q * vnoise(x * 2.1 + 11, y * 2.7, z * 3.1));
  out[0] = field.dir.x * k - o.x * Math.max(0, -n) + o.x * Math.max(0, n) * 0.5;
  out[1] = field.dir.y * k - o.y * Math.max(0, -n) + o.y * Math.max(0, n) * 0.5;
  out[2] = -0.04 * amount * (z / height) + A * (0.7 * f3 + 0.35 * f2);
  // bonnet / boot lid folds upwards behind the crushed zone
  if ((field.face === 'front' || field.face === 'rear') && z > 0.5 * height && z < 0.8 * height) {
    // light damage: a wave behind the crushed zone; heavy: the whole lid is folded into a tent
    const t = (d - (C + 0.22) * (1 - q) - 0.62 * q) / (0.2 + 0.12 * q);
    const lift = Math.min(0.14 + 0.24 * q, 0.4 * C) * Math.exp(-(Math.abs(t) ** (2 - 0.7 * q))) * smoothstep(0.5 * height, 0.56 * height, z) * (1 - smoothstep(0.72 * height, 0.8 * height, z)) * (0.75 + 0.35 * vnoise(s * 2.2, 3, 5));
    out[2] += lift;
    // the folded lid leans back towards the windscreen
    out[0] -= o.x * 0.7 * q * lift;
  }
  // the bumper skin comes off its brackets and hangs down
  if (z > 0.1) out[2] -= Math.min(z - 0.05, 0.14 * q * (1 - smoothstep(0.05, 0.4, d)) * (1 - smoothstep(0.3 * height, 0.48 * height, z)) * Math.max(0, 0.45 + vnoise(s * 1.3, 9, 2)));
  // the wings are squeezed out sideways, the more the shorter the front gets
  if (field.face === 'front' || field.face === 'rear') {
    const t = (d - 0.75 * C - 0.1) / 0.3;
    out[1] += Math.sign(y) * 0.1 * q * Math.exp(-t * t) * smoothstep(0.5, 0.8, Math.abs(s) / Math.max(0.5, field.halfWidth)) * (1 - smoothstep(0.55 * height, 0.75 * height, z)) * (0.7 + 0.5 * f3);
  }
  return true;
}

/** How far the crush drives back a wheel of radius r at (x, y) [m]. */
export function wheelPush(field: CrushField, x: number, y: number, r: number): number {
  const o = field.outward;
  const reach = field.offset - (x * o.x + y * o.y) - (o.x ? r : 0.1);
  return Math.max(0, Math.min(o.x ? 0.45 : 0.22, crushDepthAt(field, -x * o.y + y * o.x) - reach));
}

/** Is the skin torn away here (heavy frontal / rear damage: bumper, grille, lamps)? Above 0.5: gone. */
export function tornAt(field: CrushField, x: number, y: number, z: number, height: number): number {
  if (field.face !== 'front' && field.face !== 'rear') return 0;
  const q = smoothstep(0.45, 0.95, crushDepthAt(field, -x * field.outward.y + y * field.outward.x));
  if (q <= 0) return 0;
  const d = field.offset - (x * field.outward.x + y * field.outward.y);
  const edge = Math.max(smoothstep(0.3, 0.5, d), smoothstep(0.46 * height, 0.56 * height, z));
  return Math.max(0, Math.min(1, 0.5 + 0.8 * (vnoise(x * 2.4 + 17, y * 2.6, z * 3.4) + 0.35 * vnoise(x * 11, y * 11, z * 11) - 0.75 + 0.85 * q - 2 * edge)));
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

/**
 * Roof pushed in from one of its edges after a roll-over: the edge goes down and in by about `crush`, the pillars fold
 * with it; less and less towards the other edge and the bonnet and boot. Displacement of every vertex per metre of crush.
 * @param x0, x1 rear and front end of the cabin at roof level
 */
export function roofShape(pos: ArrayLike<number>, height: number, width: number, side: 'left' | 'right', x0: number, x1: number): Float32Array {
  const out = new Float32Array(pos.length);
  const s = side === 'left' ? 1 : -1;
  for (let k = 0; k < pos.length; k += 3) {
    const [x, y, z] = [pos[k], pos[k + 1], pos[k + 2]];
    const up = smoothstep(0.55 * height, 0.93 * height, z);
    if (up <= 0) continue;
    const across = smoothstep(-0.45 * width, 0.36 * width, s * y);
    const along = smoothstep(x0 - 0.5, x0 + 0.25, x) * (1 - smoothstep(x1 - 0.3, x1 + 0.45, x));
    const q = up * across * along * (1 + 0.18 * vnoise(x * 2.3, y * 2.3, z * 2.3 + 4));
    // the roof comes down on its edge at about 45°
    out[k + 1] = -s * 0.55 * q;
    out[k + 2] = -0.85 * q + 0.12 * up * along * vnoise(x * 4.1 + 9, y * 4.1, 2) * across;
  }
  return out;
}
