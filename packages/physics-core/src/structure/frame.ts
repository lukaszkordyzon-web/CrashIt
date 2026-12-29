/**
 * Space frame of beams (Euler–Bernoulli, linear elastic) that floats freely: the loads are balanced by the inertia of
 * the nodal masses, as in a car body during an impact. The stiffness matrix is factored once, every load case is then a
 * back substitution.
 */
export interface FrameSection {
  /** Outer width (along the bar's side axis) and height, sheet thickness [m]. */
  b: number;
  h: number;
  t: number;
  /** Young's modulus [Pa]. */
  E: number;
}
export interface FrameBar extends FrameSection {
  i: number;
  j: number;
}

interface Local {
  /** Direction cosines, rows = local axes (along, side, up). */
  R: number[];
  L: number;
  A: number;
  Iy: number;
  Iz: number;
  J: number;
  /** Enclosed area of the box. */
  Ae: number;
  /** 12×12 stiffness in local axes. */
  k: Float64Array;
}

function local(p: ArrayLike<number>, q: ArrayLike<number>, s: FrameSection): Local {
  const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const L = Math.hypot(...d);
  const x = d.map((c) => c / L);
  const ref = Math.abs(x[2]) > 0.85 ? [1, 0, 0] : [0, 0, 1];
  // side = ref × x, up = x × side
  const y = [ref[1] * x[2] - ref[2] * x[1], ref[2] * x[0] - ref[0] * x[2], ref[0] * x[1] - ref[1] * x[0]];
  const ly = Math.hypot(...y);
  for (let c = 0; c < 3; c++) y[c] /= ly;
  const z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  const [bi, hi] = [s.b - 2 * s.t, s.h - 2 * s.t];
  const A = s.b * s.h - bi * hi;
  const Iy = (s.b * s.h ** 3 - bi * hi ** 3) / 12; // bending in the x–z plane
  const Iz = (s.h * s.b ** 3 - hi * bi ** 3) / 12;
  const [bm, hm] = [s.b - s.t, s.h - s.t];
  const Ae = bm * hm;
  const J = (2 * s.t * Ae * Ae) / (bm + hm);
  const G = s.E / 2.6;
  const k = new Float64Array(144);
  const set = (r: number, c: number, v: number) => {
    k[12 * r + c] = v;
    k[12 * c + r] = v;
  };
  const EA = (s.E * A) / L;
  const GJ = (G * J) / L;
  for (const [a, v] of [[0, EA], [3, GJ]]) set(a, a, v), set(a + 6, a + 6, v), set(a, a + 6, -v);
  const bend = (w: number, r: number, I: number, g: number) => {
    const c = s.E * I;
    const [k1, k2, k3, k4] = [(12 * c) / L ** 3, (g * 6 * c) / L ** 2, (4 * c) / L, (2 * c) / L];
    set(w, w, k1), set(w + 6, w + 6, k1), set(w, w + 6, -k1);
    set(w, r, k2), set(w, r + 6, k2), set(w + 6, r, -k2), set(w + 6, r + 6, -k2);
    set(r, r, k3), set(r + 6, r + 6, k3), set(r, r + 6, k4);
  };
  bend(1, 5, Iz, 1);
  bend(2, 4, Iy, -1);
  return { R: [...x, ...y, ...z], L, A, Iy, Iz, J, Ae, k };
}

export class FrameSolver {
  private readonly bars: Local[];
  private readonly n: number;
  /** Lower triangle of the Cholesky factor, row by row. */
  private readonly F: Float64Array[];
  private readonly first: Int32Array;
  constructor(
    readonly nodes: ReadonlyArray<readonly [number, number, number]>,
    readonly def: readonly FrameBar[],
    /** Mass at every node [kg]: takes up the inertia forces. */
    readonly mass: ArrayLike<number>,
  ) {
    const n = (this.n = 6 * nodes.length);
    this.bars = def.map((b) => local(nodes[b.i], nodes[b.j], b));
    const K = Array.from({ length: n }, (_, r) => new Float64Array(r + 1));
    let top = 0;
    this.bars.forEach((e, q) => {
      const at = [6 * def[q].i, 6 * def[q].j];
      // Tᵀ k T by 3×3 blocks
      for (let a = 0; a < 4; a++)
        for (let b = 0; b < 4; b++) {
          const [r0, c0] = [at[a >> 1] + 3 * (a & 1), at[b >> 1] + 3 * (b & 1)];
          if (c0 > r0 + 2) continue;
          for (let r = 0; r < 3; r++)
            for (let c = 0; c < 3; c++) {
              if (c0 + c > r0 + r) continue;
              let v = 0;
              for (let u = 0; u < 3; u++) for (let w = 0; w < 3; w++) v += e.R[3 * u + r] * e.k[12 * (3 * a + u) + 3 * b + w] * e.R[3 * w + c];
              K[r0 + r][c0 + c] += v;
            }
        }
    });
    for (let r = 0; r < n; r++) top = Math.max(top, K[r][r]);
    // the free body is held by springs far softer than the frame; balanced loads leave them unloaded
    for (let r = 0; r < n; r++) K[r][r] += top * 1e-9;
    // Cholesky within the profile of the matrix
    const first = (this.first = new Int32Array(n));
    for (let r = 0; r < n; r++) {
      let c = 0;
      while (c < r && K[r][c] === 0) c++;
      first[r] = c;
    }
    for (let r = 0; r < n; r++) {
      const R = K[r];
      for (let c = first[r]; c <= r; c++) {
        const C = K[c];
        let v = R[c];
        for (let m = Math.max(first[r], first[c]); m < c; m++) v -= R[m] * C[m];
        R[c] = c === r ? Math.sqrt(Math.max(v, top * 1e-12)) : v / C[c];
      }
    }
    this.F = K;
  }

  /** Adds the inertia forces −m·a that balance the given nodal loads [Fx, Fy, Fz, Mx, My, Mz per node]. */
  balance(load: Float64Array): void {
    let M = 0;
    const c = [0, 0, 0];
    this.nodes.forEach((p, k) => {
      M += this.mass[k];
      for (let a = 0; a < 3; a++) c[a] += this.mass[k] * p[a];
    });
    for (let a = 0; a < 3; a++) c[a] /= M;
    const F = [0, 0, 0];
    const T = [0, 0, 0];
    const I = [0, 0, 0, 0, 0, 0]; // xx yy zz xy xz yz
    this.nodes.forEach((p, k) => {
      const r = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
      const f = load.subarray(6 * k, 6 * k + 6);
      for (let a = 0; a < 3; a++) F[a] += f[a];
      T[0] += r[1] * f[2] - r[2] * f[1] + f[3];
      T[1] += r[2] * f[0] - r[0] * f[2] + f[4];
      T[2] += r[0] * f[1] - r[1] * f[0] + f[5];
      const m = this.mass[k];
      I[0] += m * (r[1] ** 2 + r[2] ** 2);
      I[1] += m * (r[0] ** 2 + r[2] ** 2);
      I[2] += m * (r[0] ** 2 + r[1] ** 2);
      I[3] -= m * r[0] * r[1];
      I[4] -= m * r[0] * r[2];
      I[5] -= m * r[1] * r[2];
    });
    // (bars all in one line have no inertia about it)
    const e = 1e-9 * (I[0] + I[1] + I[2]) + 1e-12;
    for (let a = 0; a < 3; a++) I[a] += e;
    const w = solve3([I[0], I[3], I[4], I[3], I[1], I[5], I[4], I[5], I[2]], T);
    this.nodes.forEach((p, k) => {
      const r = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
      const m = this.mass[k];
      load[6 * k] -= m * (F[0] / M + w[1] * r[2] - w[2] * r[1]);
      load[6 * k + 1] -= m * (F[1] / M + w[2] * r[0] - w[0] * r[2]);
      load[6 * k + 2] -= m * (F[2] / M + w[0] * r[1] - w[1] * r[0]);
    });
  }

  /** Displacements under nodal loads (in place). */
  displace(u: Float64Array): Float64Array {
    const { F, first, n } = this;
    for (let r = 0; r < n; r++) {
      const R = F[r];
      let v = u[r];
      for (let c = first[r]; c < r; c++) v -= R[c] * u[c];
      u[r] = v / R[r];
    }
    for (let r = n - 1; r >= 0; r--) {
      const R = F[r];
      const v = (u[r] /= R[r]);
      for (let c = first[r]; c < r; c++) u[c] -= R[c] * v;
    }
    return u;
  }

  /** Largest equivalent (von Mises) stress in the walls of every bar, mean of its two ends [Pa]. */
  stress(u: Float64Array, out = new Float32Array(this.def.length)): Float32Array {
    const l = new Float64Array(12);
    const f = new Float64Array(12);
    this.bars.forEach((e, q) => {
      const d = this.def[q];
      [d.i, d.j].forEach((node, a) => {
        for (let h = 0; h < 2; h++)
          for (let r = 0; r < 3; r++) l[6 * a + 3 * h + r] = e.R[3 * r] * u[6 * node + 3 * h] + e.R[3 * r + 1] * u[6 * node + 3 * h + 1] + e.R[3 * r + 2] * u[6 * node + 3 * h + 2];
      });
      for (let r = 0; r < 12; r++) {
        let v = 0;
        for (let c = 0; c < 12; c++) v += e.k[12 * r + c] * l[c];
        f[r] = v;
      }
      let s = 0;
      for (const a of [0, 6]) {
        const sigma = Math.abs(f[a]) / e.A + (Math.abs(f[a + 4]) * d.h) / 2 / e.Iy + (Math.abs(f[a + 5]) * d.b) / 2 / e.Iz;
        const tau = Math.abs(f[a + 3]) / (2 * e.Ae * d.t);
        s += Math.sqrt(sigma * sigma + 3 * tau * tau) / 2;
      }
      out[q] = s;
    });
    return out;
  }
}

function solve3(m: number[], b: number[]): number[] {
  const det = (a: number[]) => a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6]);
  const D = det(m);
  return [0, 1, 2].map((c) => det(m.map((v, k) => (k % 3 === c ? b[(k / 3) | 0] : v))) / D);
}
