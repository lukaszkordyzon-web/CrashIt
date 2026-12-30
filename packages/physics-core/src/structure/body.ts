import type { Face } from '../model/layout';
import { cogToFront, cogToRear, type VehicleParams } from '../model/vehicle';

/**
 * Deformable structure of a vehicle in plan view: the body outline split into crush elements (≈ 12 cm of perimeter
 * each). Every element is a column of structure behind that piece of the outline with its own force–crush law
 *   f(c) = A·c/cₑ                       (elastic, c < cₑ)
 *   f(c) = A + B·(c − cₑ) + Σ kⱼ·(c − dⱼ)₊   (plastic, per metre of width)
 * where A, B are the CRASH3 coefficients of the face, scaled locally by what is behind the skin (longitudinal rails,
 * bumper only, fender, pillars, doors, wheels), and the knees dⱼ add the stiffness of parts met deeper in (engine
 * block, wheel and suspension, firewall / seat cross-members). Local factors are normalised so that a full-width
 * uniform crush still has the CRASH3 energy of the face. The force does not grow without end: see COLLAPSE.
 */

export type StructurePart = 'bumper' | 'rail' | 'fender' | 'corner' | 'door' | 'pillar' | 'wheel' | 'quarter';

export interface CrushElement {
  /** Rest position on the outline (body frame) [m]. */
  x: number;
  y: number;
  /** Outward unit normal. */
  nx: number;
  ny: number;
  /** Tributary width along the outline [m]. */
  w: number;
  face: Face;
  /** Coordinate along the face: y for front/rear, x for the sides [m]. */
  s: number;
  part: StructurePart;
  /** Force per width at the end of the elastic range [N/m] and plastic slope [N/m²]. */
  A: number;
  B: number;
  /** Knees: extra slope k [N/m²] from crush depth d [m]. */
  knees: Array<[number, number]>;
  /** Collapse: from crush depth cs [m] on the structure yields at fs [N/m] and hardens only by ks [N/m²]. */
  cs: number;
  fs: number;
  ks: number;
}

export interface HullEdge {
  /** Outward unit normal and offset: inside ⇔ n·p ≤ h. */
  nx: number;
  ny: number;
  h: number;
}

export interface Structure {
  elements: CrushElement[];
  /** Convex hull of the undeformed outline (for contact tests). */
  hull: HullEdge[];
  /** Hull vertices (body frame). */
  hullPts: Array<{ x: number; y: number }>;
  /** Bounding radius about the CoG [m]. */
  radius: number;
  /** Element indices closest to each hull edge (contact look-up). */
  buckets: number[][];
}

/** Elastic range of the outer skin / bumper system before permanent crush [m]. */
export const ELASTIC_RANGE = 0.02;

/**
 * Load the structure can carry: that of the plain CRASH3 line at this depth [m]. The parts met deeper in (engine,
 * compartment) reach it earlier and then collapse instead of getting ever stiffer: ≈ 1 MN, i.e. ≈ 80 g, for the
 * full front of a mid-size car.
 */
const COLLAPSE: Record<Face, number> = { front: 1.4, rear: 1.4, left: 2, right: 2 };
/** The stiff fronts and sides of cars of the last fifteen years or so reach about the same load much earlier. */
const collapseDepth = (face: Face, B: number): number =>
  face === 'front' ? Math.max(0.75, 1.4 - (0.65 * Math.max(0, B - 450e3)) / 250e3) : face === 'rear' ? COLLAPSE.rear : Math.max(0.7, 2 - (1.3 * Math.max(0, B - 170e3)) / 160e3);
/** Slope left after the collapse, as a share of B. */
const COLLAPSE_SLOPE = 1;

export function faceStiffness(v: VehicleParams, face: Face): { A: number; B: number } {
  const key = face === 'left' || face === 'right' ? 'side' : face;
  return v.stiffness?.[key] ?? { A: v.crushA, B: v.crushB };
}

const rearOverhangOf = (v: VehicleParams) => cogToRear(v) - v.lr;

/** Local stiffness factor, part and knees of an element at coordinate s on a face. */
function localLaw(v: VehicleParams, face: Face, s: number, corner: boolean): { k: number; part: StructurePart; knees: Array<[number, number]> } {
  const W = v.width;
  const R = v.wheelRadius ?? 0.31;
  const B = faceStiffness(v, face).B;
  const ht = v.track / 2;
  if (face === 'front' || face === 'rear') {
    const front = face === 'front';
    const over = front ? v.frontOverhang : rearOverhangOf(v);
    const yr = 0.3 * W; // longitudinal rails
    const a = Math.abs(s);
    const knees: Array<[number, number]> = [];
    // wheel + suspension behind the outer part of the face
    if (Math.abs(a - ht) < 0.16) knees.push([Math.max(0.1, over - R), 2.5 * B]);
    // engine block (front) / spare-wheel well & rear cross-member (rear) between the rails
    if (front && a < yr) knees.push([Math.max(0.25, 0.5 * over), 3 * B]);
    // firewall / rear seat cross-member: the compartment
    const comp = front ? (v.crumpleFront ?? 0.85 * over) : (v.crumpleRear ?? over + 0.25);
    knees.push([comp, 3 * B]);
    if (corner) return { k: 0.5, part: 'corner', knees };
    // a rail folded up to its root tears there and carries on with half of its stiffness; the engine takes over
    if (front && Math.abs(a - yr) < 0.09) knees.push([0.45, -0.95 * B]);
    if (Math.abs(a - yr) < 0.09) return { k: front ? 1.9 : 1.6, part: 'rail', knees };
    if (a < yr) return { k: front ? 0.95 : 0.9, part: 'bumper', knees };
    return { k: 0.55, part: 'fender', knees };
  }
  // sides: s = body x
  const x = s;
  const knees: Array<[number, number]> = [];
  const nearAxle = Math.abs(x - v.lf) < R + 0.05 || Math.abs(x + v.lr) < R + 0.05;
  const inCabin = x < v.lf - 0.35 && x > -v.lr + 0.25;
  const side = v.crumpleSide ?? 0.2;
  if (nearAxle) knees.push([Math.max(0.05, W / 2 - ht - 0.05), 2.5 * B]);
  // seats / tunnel / floor cross-members once the door is through
  if (inCabin) knees.push([side + 0.05, 2 * B]);
  else knees.push([0.45, 2 * B]);
  if (corner) return { k: 0.6, part: 'corner', knees };
  const pillars: Array<[number, number]> = [
    [v.lf - 0.5, 2.2], // A-pillar / door hinges
    [v.lf - 1.35, 2.6], // B-pillar
    [-v.lr + 0.15, 1.8], // C-pillar
  ];
  for (const [px, k] of pillars) if (Math.abs(x - px) < 0.09) return { k, part: 'pillar', knees };
  if (nearAxle) return { k: 1.6, part: 'wheel', knees };
  if (inCabin) return { k: 0.8, part: 'door', knees };
  return { k: 0.7, part: 'quarter', knees };
}

/**
 * Rounding of the front corners in plan view: over 0.6 m of the width on either side the front runs back by 0.5 m. In the
 * wall tests of NHTSA the ends of the bumper (some 0.65 m off the middle) are pushed in 13 cm less than the middle: that far
 * they stand back from the wall at first.
 */
const NOSE = { across: 0.33, back: 0.27 };

/** Plan-view outline: rounded rectangle with larger front corners. */
function outlinePoints(v: VehicleParams, spacing: number) {
  const xf = cogToFront(v);
  const xr = -cogToRear(v);
  const hw = v.width / 2;
  const rf = v.barrier ? (v.barrier.round ?? 0.02) : NOSE.back * v.width;
  const ra = v.barrier ? rf : NOSE.across * v.width;
  const rr = v.barrier ? rf : Math.min(0.26, 0.14 * v.width);
  type Seg = { kind: 'line'; a: [number, number]; b: [number, number]; n: [number, number] } | { kind: 'arc'; c: [number, number]; r: number; ry?: number; t0: number; t1: number };
  // counter-clockwise starting at the front centre
  const segs: Seg[] = [
    { kind: 'line', a: [xf, 0], b: [xf, hw - ra], n: [1, 0] },
    { kind: 'arc', c: [xf - rf, hw - ra], r: rf, ry: ra, t0: 0, t1: Math.PI / 2 },
    { kind: 'line', a: [xf - rf, hw], b: [xr + rr, hw], n: [0, 1] },
    { kind: 'arc', c: [xr + rr, hw - rr], r: rr, t0: Math.PI / 2, t1: Math.PI },
    { kind: 'line', a: [xr, hw - rr], b: [xr, -hw + rr], n: [-1, 0] },
    { kind: 'arc', c: [xr + rr, -hw + rr], r: rr, t0: Math.PI, t1: 1.5 * Math.PI },
    { kind: 'line', a: [xr + rr, -hw], b: [xf - rf, -hw], n: [0, -1] },
    { kind: 'arc', c: [xf - rf, -hw + ra], r: rf, ry: ra, t0: 1.5 * Math.PI, t1: 2 * Math.PI },
    { kind: 'line', a: [xf, -hw + ra], b: [xf, 0], n: [1, 0] },
  ];
  const pts: Array<{ x: number; y: number; nx: number; ny: number; w: number; corner: boolean }> = [];
  for (const s of segs) {
    // (quarter of an ellipse: Ramanujan)
    const ry = s.kind === 'arc' ? (s.ry ?? s.r) : 0;
    const len = s.kind === 'line' ? Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) : (Math.PI / 4) * (3 * (s.r + ry) - Math.sqrt((3 * s.r + ry) * (s.r + 3 * ry)));
    const n = Math.max(1, Math.round(len / spacing));
    const w = len / n;
    for (let k = 0; k < n; k++) {
      const f = (k + 0.5) / n;
      if (s.kind === 'line') pts.push({ x: s.a[0] + (s.b[0] - s.a[0]) * f, y: s.a[1] + (s.b[1] - s.a[1]) * f, nx: s.n[0], ny: s.n[1], w, corner: false });
      else {
        const t = s.t0 + (s.t1 - s.t0) * f;
        const [nx, ny] = [Math.cos(t) * ry, Math.sin(t) * s.r];
        const l = Math.hypot(nx, ny);
        const y = s.c[1] + ry * Math.sin(t);
        // the outermost part has no beam or rail behind it
        pts.push({ x: s.c[0] + s.r * Math.cos(t), y, nx: nx / l, ny: ny / l, w, corner: !s.ry || hw - Math.abs(y) < 0.19 * v.width });
      }
    }
  }
  // hull: the rectangle with each corner arc replaced by 3 or 5 chords (≤ 1.2 cm inside the arc)
  const hullPts: Array<{ x: number; y: number }> = [];
  for (const s of segs) {
    if (s.kind !== 'arc') continue;
    const m = s.ry && !v.barrier ? 5 : 3;
    for (let k = 0; k <= m; k++) {
      const t = s.t0 + ((s.t1 - s.t0) * k) / m;
      hullPts.push({ x: s.c[0] + s.r * Math.cos(t), y: s.c[1] + (s.ry ?? s.r) * Math.sin(t) });
    }
  }
  return { pts, hullPts };
}

const faceOf = (nx: number, ny: number): Face => (Math.abs(nx) >= Math.abs(ny) ? (nx > 0 ? 'front' : 'rear') : ny > 0 ? 'left' : 'right');

export function buildStructure(v: VehicleParams, spacing = 0.12): Structure {
  const { pts, hullPts } = outlinePoints(v, spacing);
  const els: CrushElement[] = pts.map((p) => {
    const face = faceOf(p.nx, p.ny);
    const s = face === 'front' || face === 'rear' ? p.y : p.x;
    if (v.barrier) return { x: p.x, y: p.y, nx: p.nx, ny: p.ny, w: p.w, face, s, part: 'bumper', A: v.barrier.A, B: v.barrier.B, knees: v.barrier.knees ?? [], cs: Infinity, fs: 0, ks: 0 };
    const law = localLaw(v, face, s, p.corner);
    const { A, B } = faceStiffness(v, face);
    return { x: p.x, y: p.y, nx: p.nx, ny: p.ny, w: p.w, face, s, part: law.part, A: A * law.k, B: B * law.k, knees: law.knees.map(([d, k]) => [d, k * law.k] as [number, number]), cs: Infinity, fs: 0, ks: 0 };
  });
  // normalise the local factors per face so that a uniform full-face crush keeps the CRASH3 energy of the face
  for (const face of v.barrier ? [] : (['front', 'rear', 'left', 'right'] as Face[])) {
    const f = els.filter((e) => e.face === face);
    const { A, B } = faceStiffness(v, face);
    const wsum = f.reduce((s, e) => s + e.w, 0);
    const kA = f.reduce((s, e) => s + e.w * e.A, 0) / (wsum * A);
    const kB = f.reduce((s, e) => s + e.w * e.B, 0) / (wsum * B);
    for (const e of f) {
      e.A /= kA;
      e.B /= kB;
      e.knees = e.knees.map(([d, k]) => [d, k / kB]);
      const fs = e.A + e.B * collapseDepth(face, B);
      let lo = 0;
      let hi = 5;
      for (let k = 0; k < 40; k++) {
        const c = 0.5 * (lo + hi);
        if (loadForce(e, c) < fs) lo = c;
        else hi = c;
      }
      Object.assign(e, { cs: hi, fs, ks: COLLAPSE_SLOPE * e.B });
    }
  }
  const hull: HullEdge[] = hullPts.map((a, i) => {
    const b = hullPts[(i + 1) % hullPts.length];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const l = Math.hypot(ex, ey) || 1;
    const nx = ey / l;
    const ny = -ex / l;
    return { nx, ny, h: nx * a.x + ny * a.y };
  });
  const buckets: number[][] = hull.map(() => []);
  els.forEach((e, i) => {
    let best = 0;
    let bd = Infinity;
    hull.forEach((h, k) => {
      const d = Math.abs(h.nx * e.x + h.ny * e.y - h.h) - 0.5 * (h.nx * e.nx + h.ny * e.ny);
      if (d < bd) {
        bd = d;
        best = k;
      }
    });
    buckets[best].push(i);
  });
  // a hull edge without elements (short chords) borrows its neighbours'
  buckets.forEach((b, k) => {
    if (!b.length) buckets[k] = [...buckets[(k + hull.length - 1) % hull.length], ...buckets[(k + 1) % hull.length]];
  });
  const radius = Math.max(...hullPts.map((p) => Math.hypot(p.x, p.y)));
  return { elements: els, hull, hullPts, radius, buckets };
}

/* ------------------------------ dent shape ------------------------------ */

/**
 * What stands beside a dent is drawn in with it: sills, beams and sheet metal do not end at the edge of the thing that hit
 * them. The dent of a 25 cm post in a side is some 60 cm wide at half its depth and fades out over 60–90 cm; the ends of
 * the car, tied by the bumper beam, give way over a shorter length.
 */
const DRAW: Record<Face, number> = { left: 0.62, right: 0.62, front: 0.3, rear: 0.3 };
export function drawIn(v: VehicleParams, els: CrushElement[], c: ArrayLike<number>): number[] {
  if (v.barrier) return Array.from(c);
  const n = els.length;
  // element to element first: sheet metal does not fold in 12 cm steps
  const a = els.map((_, i) => Math.max(c[i] * 0.6 + 0.2 * (c[(i + n - 1) % n] + c[(i + 1) % n]), 0.85 * c[i]));
  return els.map((e, i) => {
    let m = a[i];
    for (let j = 0; j < n; j++) {
      if (els[j].face !== e.face || a[j] <= m) continue;
      const d = Math.abs(els[j].s - e.s) / DRAW[e.face];
      if (d < 1) m = Math.max(m, a[j] * (1 - d) ** 1.3);
    }
    return m;
  });
}

/* --------------------------- force–crush law --------------------------- */

/** Loading force per width f(c) [N/m]. */
export function loadForce(e: CrushElement, c: number): number {
  if (c <= 0) return 0;
  if (c < ELASTIC_RANGE) return (e.A * c) / ELASTIC_RANGE;
  if (c > e.cs) return e.fs + e.ks * (c - e.cs);
  let f = e.A + e.B * (c - ELASTIC_RANGE);
  const kn = e.knees;
  for (let j = 0; j < kn.length; j++) if (c > kn[j][0]) f += kn[j][1] * (c - kn[j][0]);
  return f;
}

/** Loading work per width W(c) = ∫₀ᶜ f [J/m]. */
export function loadWork(e: CrushElement, c: number): number {
  if (c <= 0) return 0;
  if (c < ELASTIC_RANGE) return (e.A * c * c) / (2 * ELASTIC_RANGE);
  if (c > e.cs) return loadWork(e, e.cs) + e.fs * (c - e.cs) + 0.5 * e.ks * (c - e.cs) ** 2;
  const p = c - ELASTIC_RANGE;
  let W = 0.5 * e.A * ELASTIC_RANGE + e.A * p + 0.5 * e.B * p * p;
  for (const [d, k] of e.knees) if (c > d) W += 0.5 * k * (c - d) ** 2;
  return W;
}

/** Tangent stiffness of the loading curve [N/m²]. */
function loadSlope(e: CrushElement, c: number): number {
  if (c < ELASTIC_RANGE) return e.A / ELASTIC_RANGE;
  if (c > e.cs) return e.ks;
  let k = e.B;
  for (const [d, kk] of e.knees) if (c > d) k += kk;
  return k;
}

/**
 * Hysteresis memory of one side of a contact column: the largest crush so far, the force there and the unloading
 * stiffness. Unloading is linear and returns e² of the work absorbed (restitution), the rest is permanent.
 */
export class CrushState {
  cm = 0;
  fm = 0;
  private _ku = Infinity;
  private dirty = false;
  /** Work already in the metal when this impact began [J/m]. */
  private before = 0;
  /**
   * @param gain stiffness against the plain law of the element (structures that miss each other in height, a bumper beam
   * that brings in the far rail)
   * @param crushed permanent crush left by an earlier impact [m]: there is no force until it is reached again
   */
  constructor(
    public el: CrushElement,
    private e2: number,
    private gain = 1,
    crushed = 0,
  ) {
    if (crushed > 0.005) {
      this.commit(this.memoryOf(crushed));
      this.before = this.dissipatedAll;
    }
  }
  /** Largest crush that leaves the permanent crush p. */
  private memoryOf(p: number): number {
    let c = p;
    for (let k = 0; k < 4; k++) {
      const f = this.gain * loadForce(this.el, c);
      c = p + f / Math.max(this.gain * loadSlope(this.el, c), (f * f) / (2 * this.e2 * Math.max(this.gain * loadWork(this.el, c), 1e-9)));
    }
    return c;
  }

  /** Unloading stiffness [N/m²] (computed when first needed after the memory grew). */
  get ku(): number {
    if (this.dirty) {
      this.dirty = false;
      const W = this.gain * loadWork(this.el, this.cm);
      this._ku = Math.max(this.gain * loadSlope(this.el, this.cm), (this.fm * this.fm) / (2 * this.e2 * Math.max(W, 1e-9)));
    }
    return this._ku;
  }

  /** Force per width at crush c without changing the memory. */
  force(c: number): number {
    if (c <= 0) return 0;
    if (c >= this.cm) return this.gain * loadForce(this.el, c);
    return Math.max(0, this.fm - this.ku * (this.cm - c));
  }

  /** Commit crush c (extends the memory when it is a new maximum); f = force at c when known. */
  commit(c: number, f?: number): void {
    if (c <= this.cm) return;
    this.cm = c;
    this.fm = f ?? this.gain * loadForce(this.el, c);
    this.dirty = true;
  }

  /** Permanent (residual) crush [m]. */
  get permanent(): number {
    return this.cm <= 0 ? 0 : Math.max(0, this.cm - this.fm / this.ku);
  }

  /** Work dissipated per width once fully unloaded [J/m]. */
  get dissipated(): number {
    return Math.max(0, this.dissipatedAll - this.before);
  }
  private get dissipatedAll(): number {
    return this.cm <= 0 ? 0 : this.gain * loadWork(this.el, this.cm) - (this.fm * this.fm) / (2 * this.ku);
  }

  /** Change of element (the column slid along the other body): keep the crush memory. */
  retarget(el: CrushElement, gain = this.gain, crushed = 0): void {
    if (el === this.el && gain === this.gain) return;
    this.el = el;
    this.gain = gain;
    const c = Math.max(this.cm, crushed > 0.005 ? this.memoryOf(crushed) : 0);
    if (c > 0) {
      this.cm = 0;
      this.commit(c);
    }
  }
}
