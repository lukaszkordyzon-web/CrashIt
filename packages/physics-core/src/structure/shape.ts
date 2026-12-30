import type { Vec2 } from '../math/vec2';
import type { Face } from '../model/layout';
import { cogToFront, cogToRear, type VehicleParams } from '../model/vehicle';
import type { Penetration } from '../dynamics/contact';
import type { Structure } from './body';

const FACES: Array<{ face: Face; nx: number; ny: number }> = [
  { face: 'front', nx: 1, ny: 0 },
  { face: 'rear', nx: -1, ny: 0 },
  { face: 'left', nx: 0, ny: 1 },
  { face: 'right', nx: 0, ny: -1 },
];

export interface Depth {
  /** How deep the point lies under the dented surface [m] (≤ 0: outside). */
  m: number;
  /** Outward normal there (body frame) and the crushed face (−1: undamaged outline). */
  nx: number;
  ny: number;
  face: number;
}

/**
 * Outline of a crushed vehicle in plan view: the undeformed hull less what every face was pushed in, C(s). The other
 * car may be in a dent but not in the body that is left.
 */
export class DentedShape {
  /** Crush of every outline element [m]. */
  readonly C: Float64Array;
  private readonly offset: number[];
  private readonly byFace: Array<{ k: number[]; s: number[] }>;
  /** How far every element of the undamaged, rounded outline lies behind the flat front (rear, side) of the car [m]. */
  private readonly gap: Float64Array;
  constructor(
    readonly st: Structure,
    v: VehicleParams,
    crush?: ArrayLike<number>,
  ) {
    this.C = crush ? Float64Array.from(crush) : new Float64Array(st.elements.length);
    this.offset = [cogToFront(v), cogToRear(v), v.width / 2, v.width / 2];
    this.gap = Float64Array.from(st.elements, (e) => {
      const f = FACES.findIndex(({ face }) => face === e.face);
      return Math.max(0, this.offset[f] - FACES[f].nx * e.x - FACES[f].ny * e.y);
    });
    this.byFace = FACES.map(({ face }) => {
      const k = st.elements.map((_, i) => i).filter((i) => st.elements[i].face === face);
      k.sort((a, b) => st.elements[a].s - st.elements[b].s);
      return { k, s: k.map((i) => st.elements[i].s) };
    });
  }
  /** Lower one of the elements of a face that coordinate s lies between; its share goes to `part`. */
  private part = 0;
  private seat(f: number, s: number): number {
    const S = this.byFace[f].s;
    const n = S.length;
    if (s <= S[0]) return (this.part = 0);
    if (s >= S[n - 1]) {
      this.part = 1;
      return n - 2;
    }
    let i = Math.min(n - 2, Math.floor(((s - S[0]) / (S[n - 1] - S[0])) * (n - 1)));
    while (i > 0 && S[i] > s) i--;
    while (i < n - 2 && S[i + 1] < s) i++;
    this.part = (s - S[i]) / (S[i + 1] - S[i] || 1);
    return i;
  }
  crushAt(f: number, s: number): number {
    const i = this.seat(f, s);
    const k = this.byFace[f].k;
    return this.C[k[i]] * (1 - this.part) + this.C[k[i + 1]] * this.part;
  }
  /** How far the surface lies behind the flat front (rear, side) of the undamaged car at s [m]. */
  sinkAt(f: number, s: number): number {
    const i = this.seat(f, s);
    const [a, b] = [this.byFace[f].k[i], this.byFace[f].k[i + 1]];
    return (this.C[a] + this.gap[a]) * (1 - this.part) + (this.C[b] + this.gap[b]) * this.part;
  }
  /** Pushes the face in by d at s; returns the element there. */
  push(f: number, s: number, d: number): number {
    const i = this.seat(f, s);
    const k = this.byFace[f].k;
    this.C[k[i]] += d;
    this.C[k[i + 1]] += d;
    this.pts = null;
    return k[this.part < 0.5 ? i : i + 1];
  }
  /** Index of the element of a face nearest to s. */
  elementAt(f: number, s: number): number {
    const i = this.seat(f, s);
    return this.byFace[f].k[this.part < 0.5 ? i : i + 1];
  }
  /** Pushes one element in to the depth c. */
  pressTo(k: number, c: number): void {
    if (c <= this.C[k]) return;
    this.C[k] = c;
    this.pts = null;
  }
  /** New crush of every element [m]. */
  set(crush: ArrayLike<number>): void {
    this.C.set(crush);
    this.pts = null;
  }
  private pts: Float64Array | null = null;
  /** Every element of the outline where it is now [x, y, …]; for a shape changed by its methods only. */
  get outline(): Float64Array {
    if (!this.pts) {
      const q = { x: 0, y: 0 };
      this.pts = new Float64Array(2 * this.st.elements.length);
      this.st.elements.forEach((e, i) => {
        this.clip(e.x, e.y, q);
        this.pts![2 * i] = q.x;
        this.pts![2 * i + 1] = q.y;
      });
    }
    return this.pts;
  }
  /** Where a point of the undeformed outline is now. */
  clip(x: number, y: number, out: { x: number; y: number }): void {
    out.x = Math.max(-this.offset[1] + this.sinkAt(1, y), Math.min(this.offset[0] - this.sinkAt(0, y), x));
    out.y = Math.max(-this.offset[3] + this.sinkAt(3, x), Math.min(this.offset[2] - this.sinkAt(2, x), y));
  }
  depth(x: number, y: number, out: Depth): Depth {
    out.m = Infinity;
    out.face = -1;
    const o = this.offset;
    if (x >= o[0] || -x >= o[1] || y >= o[2] || -y >= o[3]) {
      out.m = 0;
      return out;
    }
    for (const h of this.st.hull) {
      const d = h.h - h.nx * x - h.ny * y;
      if (d < out.m) {
        out.m = d;
        out.nx = h.nx;
        out.ny = h.ny;
        if (d <= 0) return out;
      }
    }
    let best = Infinity;
    for (let f = 0; f < 4; f++) {
      const { nx, ny } = FACES[f];
      const i = this.seat(f, f < 2 ? y : x);
      const [k0, k1] = [this.byFace[f].k[i], this.byFace[f].k[i + 1]];
      const c = this.C[k0] * (1 - this.part) + this.C[k1] * this.part;
      if (c <= 1e-6) continue; // undamaged there: the hull
      const d = this.offset[f] - nx * x - ny * y - c - this.gap[k0] * (1 - this.part) - this.gap[k1] * this.part;
      if (d < best) {
        best = d;
        if (d < out.m + 1e-9) {
          out.m = d;
          out.nx = nx;
          out.ny = ny;
          out.face = f;
        }
      }
    }
    return out;
  }
}

export interface Placed {
  x: number;
  y: number;
  psi: number;
}

/**
 * Deepest overlap of two crushed bodies; same meaning as `polygonPenetration` (normal from A to B). Null: apart.
 * `only`: the deepest of the points that pass this test (e.g. those still closing).
 */
export function dentedPenetration(A: DentedShape, a: Placed, B: DentedShape, b: Placed, only?: (p: Vec2, n: Vec2) => boolean): Penetration | null {
  if (Math.hypot(a.x - b.x, a.y - b.y) > A.st.radius + B.st.radius) return null;
  const d: Depth = { m: 0, nx: 0, ny: 0, face: -1 };
  let best: Penetration | null = null;
  for (const [X, x, Y, y, sign] of [[A, a, B, b, -1], [B, b, A, a, 1]] as Array<[DentedShape, Placed, DentedShape, Placed, number]>) {
    const [cx, nx] = [Math.cos(x.psi), Math.sin(x.psi)];
    const [cy, ny] = [Math.cos(y.psi), Math.sin(y.psi)];
    const R2 = Y.st.radius ** 2;
    const P = X.outline;
    for (let i = 0; i < P.length; i += 2) {
      const wx = x.x + cx * P[i] - nx * P[i + 1];
      const wy = x.y + nx * P[i] + cx * P[i + 1];
      const [rx, ry] = [wx - y.x, wy - y.y];
      if (rx * rx + ry * ry > R2) continue;
      Y.depth(cy * rx + ny * ry, -ny * rx + cy * ry, d);
      if (d.m <= (best?.depth ?? 0)) continue;
      const hit: Penetration = { depth: d.m, n: { x: sign * (cy * d.nx - ny * d.ny), y: sign * (ny * d.nx + cy * d.ny) }, point: { x: wx, y: wy } };
      if (!only || only(hit.point, hit.n)) best = hit;
    }
  }
  return best;
}

/** Overlap left by `settle`: outlines are followed element by element, so a few centimetres are within their accuracy [m]. */
const SETTLED = 0.08;

/** Pushes the walls of two crushed bodies in where the other one still is, deepest place first. */
export function settle(A: DentedShape, a: Placed, B: DentedShape, b: Placed): void {
  const d: Depth = { m: 0, nx: 0, ny: 0, face: -1 };
  const q = { x: 0, y: 0 };
  for (let it = 0; it < 80; it++) {
    let deepest = SETTLED;
    let hit: { Y: DentedShape; f: number; s: number } | null = null;
    for (const [X, x, Y, y] of [[A, a, B, b], [B, b, A, a]] as Array<[DentedShape, Placed, DentedShape, Placed]>) {
      const [cx, sx, cy, sy] = [Math.cos(x.psi), Math.sin(x.psi), Math.cos(y.psi), Math.sin(y.psi)];
      for (const e of X.st.elements) {
        X.clip(e.x, e.y, q);
        const rx = x.x + cx * q.x - sx * q.y - y.x;
        const ry = x.y + sx * q.x + cx * q.y - y.y;
        const [px, py] = [cy * rx + sy * ry, -sy * rx + cy * ry];
        Y.depth(px, py, d);
        if (d.m <= deepest) continue;
        deepest = d.m;
        const f = d.face >= 0 ? d.face : Math.abs(d.nx) > Math.abs(d.ny) ? (d.nx > 0 ? 0 : 1) : d.ny > 0 ? 2 : 3;
        hit = { Y, f, s: f < 2 ? py : px };
      }
    }
    if (!hit) return;
    hit.Y.push(hit.f, hit.s, deepest - SETTLED / 2);
  }
}
