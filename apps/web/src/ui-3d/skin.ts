/**
 * Small geometry kernel for the car bodies: an implicit surface is meshed with surface nets, then the mesh is cut along
 * arbitrary curves (window outlines, shut lines, lamp contours), so every boundary is a crisp edge independent of the
 * grid. Regions can be recessed into the body. No three.js here: plain arrays, easy to test.
 */
export type Field = (x: number, y: number, z: number) => number;

/** 1-D curve through control points, smoothed with a Gaussian (gives fillets), sampled every `step`. */
export class Curve {
  private t: Float64Array;
  constructor(
    pts: Array<[number, number]>,
    sigma: number,
    private lo: number,
    hi: number,
    private step = 0.005,
  ) {
    const n = Math.ceil((hi - lo) / step) + 1;
    const p = [...pts].sort((a, b) => a[0] - b[0]);
    const raw = (x: number) => {
      if (x <= p[0][0]) {
        // continue the end slopes, so that the smoothing does not bend the ends
        const s = p.length > 1 ? (p[1][1] - p[0][1]) / (p[1][0] - p[0][0] || 1) : 0;
        return p[0][1] + s * (x - p[0][0]);
      }
      const m = p.length - 1;
      if (x >= p[m][0]) {
        const s = m > 0 ? (p[m][1] - p[m - 1][1]) / (p[m][0] - p[m - 1][0] || 1) : 0;
        return p[m][1] + s * (x - p[m][0]);
      }
      let k = 0;
      while (p[k + 1][0] < x) k++;
      return p[k][1] + ((p[k + 1][1] - p[k][1]) * (x - p[k][0])) / (p[k + 1][0] - p[k][0] || 1);
    };
    this.t = new Float64Array(n);
    const w: number[] = [];
    const R = sigma > 0 ? Math.ceil((3 * sigma) / step) : 0;
    let sum = 0;
    for (let k = -R; k <= R; k++) sum += w[k + R] = sigma > 0 ? Math.exp(-0.5 * ((k * step) / sigma) ** 2) : 1;
    const src = Float64Array.from({ length: n + 2 * R }, (_, i) => raw(lo + (i - R) * step));
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = 0; k <= 2 * R; k++) s += w[k] * src[i + k];
      this.t[i] = s / sum;
    }
  }
  at(x: number): number {
    const f = (x - this.lo) / this.step;
    const n = this.t.length - 1;
    if (f <= 0) return this.t[0];
    if (f >= n) return this.t[n];
    const i = f | 0;
    return this.t[i] + (this.t[i + 1] - this.t[i]) * (f - i);
  }
  slope(x: number): number {
    return (this.at(x + this.step) - this.at(x - this.step)) / (2 * this.step);
  }
}

/** Smooth maximum: rounds the intersection of two solids with radius ≈ k. */
export const smax = (a: number, b: number, k: number) => {
  const h = Math.max(0, k - Math.abs(a - b));
  return Math.max(a, b) + (h * h) / (4 * k);
};

export class Mesh3 {
  pos: number[] = [];
  /** Triangles: a, b, c, tag. */
  tris: Array<[number, number, number, number]> = [];

  /** Surface nets of f = 0 inside the box, symmetric in y (f must be even in y). */
  static nets(f: Field, x0: number, x1: number, yMax: number, z0: number, z1: number, h: number): Mesh3 {
    const nx = Math.ceil((x1 - x0) / h) + 1;
    const ny = 2 * Math.ceil(yMax / h) + 1;
    const nz = Math.ceil((z1 - z0) / h) + 1;
    const cy = (ny - 1) / 2;
    const v = new Float32Array(nx * ny * nz);
    const id = (i: number, j: number, k: number) => (i * ny + j) * nz + k;
    for (let i = 0; i < nx; i++)
      for (let j = cy; j < ny; j++)
        for (let k = 0; k < nz; k++) v[id(i, j, k)] = v[id(i, 2 * cy - j, k)] = f(x0 + i * h, (j - cy) * h, z0 + k * h);
    const m = new Mesh3();
    const cell = new Int32Array(nx * ny * nz).fill(-1);
    const C = [0, 1, 2, 3, 4, 5, 6, 7].map((c) => [c & 1, (c >> 1) & 1, (c >> 2) & 1]);
    const E: Array<[number, number]> = [];
    for (let a = 0; a < 8; a++) for (const b of [1, 2, 4]) if (!(a & b)) E.push([a, a | b]);
    const val = new Float64Array(8);
    for (let i = 0; i < nx - 1; i++)
      for (let j = 0; j < ny - 1; j++)
        for (let k = 0; k < nz - 1; k++) {
          let neg = 0;
          for (let c = 0; c < 8; c++) {
            val[c] = v[id(i + C[c][0], j + C[c][1], k + C[c][2])];
            if (val[c] < 0) neg++;
          }
          if (neg === 0 || neg === 8) continue;
          let sx = 0;
          let sy = 0;
          let sz = 0;
          let n = 0;
          for (const [a, b] of E) {
            if (val[a] < 0 === val[b] < 0) continue;
            const t = val[a] / (val[a] - val[b]);
            sx += C[a][0] + t * (C[b][0] - C[a][0]);
            sy += C[a][1] + t * (C[b][1] - C[a][1]);
            sz += C[a][2] + t * (C[b][2] - C[a][2]);
            n++;
          }
          cell[id(i, j, k)] = m.pos.length / 3;
          m.pos.push(x0 + (i + sx / n) * h, (j - cy + sy / n) * h, z0 + (k + sz / n) * h);
        }
    const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
      if (a < 0 || b < 0 || c < 0 || d < 0) return;
      if (flip) m.tris.push([a, c, b, 0], [a, d, c, 0]);
      else m.tris.push([a, b, c, 0], [a, c, d, 0]);
    };
    for (let i = 1; i < nx - 1; i++)
      for (let j = 1; j < ny - 1; j++)
        for (let k = 1; k < nz - 1; k++) {
          const s = v[id(i, j, k)] < 0;
          if (s !== v[id(i + 1, j, k)] < 0) quad(cell[id(i, j - 1, k - 1)], cell[id(i, j, k - 1)], cell[id(i, j, k)], cell[id(i, j - 1, k)], !s);
          if (s !== v[id(i, j + 1, k)] < 0) quad(cell[id(i - 1, j, k - 1)], cell[id(i - 1, j, k)], cell[id(i, j, k)], cell[id(i, j, k - 1)], !s);
          if (s !== v[id(i, j, k + 1)] < 0) quad(cell[id(i - 1, j - 1, k)], cell[id(i, j - 1, k)], cell[id(i, j, k)], cell[id(i - 1, j, k)], !s);
        }
    // two Newton steps put the vertices on the true surface
    for (let it = 0; it < 2; it++)
      for (let q = 0; q < m.pos.length; q += 3) {
        const [x, y, z] = [m.pos[q], m.pos[q + 1], m.pos[q + 2]];
        const g = grad(f, x, y, z);
        const l2 = g[0] * g[0] + g[1] * g[1] + g[2] * g[2] || 1;
        const s = Math.max(-0.4 * h, Math.min(0.4 * h, f(x, y, z) / Math.sqrt(l2))) / Math.sqrt(l2);
        m.pos[q] -= s * g[0];
        m.pos[q + 1] -= s * g[1];
        m.pos[q + 2] -= s * g[2];
      }
    return m;
  }

  /** Cut every triangle accepted by `use` along d = 0 (so afterwards no triangle straddles the curve). */
  split(d: Field, use?: (tag: number, x: number, y: number, z: number) => boolean): void {
    const n = this.pos.length / 3;
    const val = new Map<number, number>();
    const at = (i: number) => {
      let q = val.get(i);
      if (q === undefined) {
        q = d(this.pos[3 * i], this.pos[3 * i + 1], this.pos[3 * i + 2]);
        if (Math.abs(q) < 2e-4) q = 0;
        val.set(i, q);
      }
      return q;
    };
    const mid = new Map<number, number>();
    const cut = (a: number, b: number) => {
      const key = a < b ? a * n + b : b * n + a;
      let m = mid.get(key);
      if (m === undefined) {
        const [p, q] = a < b ? [a, b] : [b, a];
        const t = at(p) / (at(p) - at(q));
        m = this.pos.length / 3;
        for (let c = 0; c < 3; c++) this.pos.push(this.pos[3 * p + c] + t * (this.pos[3 * q + c] - this.pos[3 * p + c]));
        mid.set(key, m);
      }
      return m;
    };
    const { tris, pos } = this;
    // the first piece replaces the triangle, the others are appended (they need no second look)
    for (let i = 0, count = tris.length; i < count; i++) {
      const [a, b, c, tag] = tris[i];
      if (use && !use(tag, pos[3 * a], pos[3 * a + 1], pos[3 * a + 2])) continue;
      const [da, db, dc] = [at(a), at(b), at(c)];
      if ((da >= 0 && db >= 0 && dc >= 0) || (da <= 0 && db <= 0 && dc <= 0)) continue;
      const v = [a, b, c];
      const s = [Math.sign(da), Math.sign(db), Math.sign(dc)];
      const z = s.indexOf(0);
      if (z >= 0) {
        const [p, q, r] = [v[z], v[(z + 1) % 3], v[(z + 2) % 3]];
        const m = cut(q, r);
        tris[i] = [p, q, m, tag];
        tris.push([p, m, r, tag]);
        continue;
      }
      // the vertex alone on its side
      const o = s[0] === s[1] ? 2 : s[0] === s[2] ? 1 : 0;
      const [p, q, r] = [v[o], v[(o + 1) % 3], v[(o + 2) % 3]];
      const m1 = cut(p, q);
      const m2 = cut(p, r);
      tris[i] = [p, m1, m2, tag];
      tris.push([m1, q, r, tag], [m1, r, m2, tag]);
    }
  }

  /** Run `work` on the triangles with a vertex in the given range of x only: many cuts in one place stay cheap. */
  within(x0: number, x1: number, work: () => void): void {
    const rest: Mesh3['tris'] = [];
    const part: Mesh3['tris'] = [];
    for (const t of this.tris) {
      const x = this.pos[3 * t[0]];
      (x > x0 && x < x1 ? part : rest).push(t);
    }
    this.tris = part;
    work();
    for (const t of this.tris) rest.push(t);
    this.tris = rest;
  }

  /** Retag triangles whose centroid satisfies the test. */
  mark(tag: number, test: (x: number, y: number, z: number, old: number) => boolean): void {
    const p = this.pos;
    for (const t of this.tris) {
      const [a, b, c] = t;
      if (test((p[3 * a] + p[3 * b] + p[3 * c]) / 3, (p[3 * a + 1] + p[3 * b + 1] + p[3 * c + 1]) / 3, (p[3 * a + 2] + p[3 * b + 2] + p[3 * c + 2]) / 3, t[3])) t[3] = tag;
    }
  }
}

export function grad(f: Field, x: number, y: number, z: number, e = 0.004): [number, number, number] {
  return [(f(x + e, y, z) - f(x - e, y, z)) / (2 * e), (f(x, y + e, z) - f(x, y - e, z)) / (2 * e), (f(x, y, z + e) - f(x, y, z - e)) / (2 * e)];
}

export interface Soup {
  pos: number[];
  nrm: number[];
  idx: number[];
}
export const soup = (): Soup => ({ pos: [], nrm: [], idx: [] });

/** Triangles with one tag as an indexed surface moved `off` along the outward normal (− = into the body). */
export function extract(m: Mesh3, tags: number[], normal: (x: number, y: number, z: number) => [number, number, number], off = 0, into = soup()): Soup {
  const map = new Map<number, number>();
  const v = (i: number) => {
    let k = map.get(i);
    if (k === undefined) {
      const [x, y, z] = [m.pos[3 * i], m.pos[3 * i + 1], m.pos[3 * i + 2]];
      const n = normal(x, y, z);
      k = into.pos.length / 3;
      into.pos.push(x + off * n[0], y + off * n[1], z + off * n[2]);
      into.nrm.push(...n);
      map.set(i, k);
    }
    return k;
  };
  for (const [a, b, c, t] of m.tris) if (tags.includes(t)) into.idx.push(v(a), v(b), v(c));
  return into;
}

/** Side walls between a recessed region and the skin around it (from offset o0 down to o1). */
export function walls(m: Mesh3, tags: number[], normal: (x: number, y: number, z: number) => [number, number, number], o0: number, o1: number, into = soup()): Soup {
  const edges = new Map<string, [number, number]>();
  for (const [a, b, c, t] of m.tris) {
    if (!tags.includes(t)) continue;
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const rev = `${q}_${p}`;
      if (edges.has(rev)) edges.delete(rev);
      else edges.set(`${p}_${q}`, [p, q]);
    }
  }
  for (const [p, q] of edges.values()) {
    const P = m.pos.slice(3 * p, 3 * p + 3);
    const Q = m.pos.slice(3 * q, 3 * q + 3);
    const np = normal(P[0], P[1], P[2]);
    const nq = normal(Q[0], Q[1], Q[2]);
    const t = [Q[0] - P[0], Q[1] - P[1], Q[2] - P[2]];
    // the wall faces the inside of the region
    const w = [np[1] * t[2] - np[2] * t[1], np[2] * t[0] - np[0] * t[2], np[0] * t[1] - np[1] * t[0]];
    const l = Math.hypot(w[0], w[1], w[2]) || 1;
    const k = into.pos.length / 3;
    for (const [V, n, o] of [
      [P, np, o0],
      [Q, nq, o0],
      [Q, nq, o1],
      [P, np, o1],
    ] as Array<[number[], number[], number]>) {
      into.pos.push(V[0] + o * n[0], V[1] + o * n[1], V[2] + o * n[2]);
      into.nrm.push(w[0] / l, w[1] / l, w[2] / l);
    }
    into.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  return into;
}
