/**
 * Contact inside a crushed car. Seats, the engine with its gearbox, the battery, the tank… are units that keep their
 * shape: they push each other and the sheet metal away instead of passing through. Layers of sheet metal lying close
 * together (skin, pillar, trim) stay on their own side of one another.
 */

/** An oriented box: centre, axes (rows), half lengths; at rest. */
export interface Box {
  c: [number, number, number];
  a: number[];
  h: [number, number, number];
}
/** Parts that move as one rigid body. */
export interface Unit {
  pieces: number[];
  v: number[];
  boxes: Box[];
  volume: number;
  size: number;
  /** Upholstered: can be crushed between the doors. */
  soft: boolean;
  /** Points of a seat with the lining of the body beside them (not the wheel arches, which reach in). */
  beside: number[];
}
/** Rigid motion of a unit: rotation (row-major) about c0, then c0 goes to c1. */
export interface Motion {
  M: number[];
  c0: number[];
  c1: number[];
}

/** Rounded parts do not fill their box. */
const FILL = 0.92;
/** Parts of one unit are no further apart than this [m]. */
const TOUCH = 0.012;
/** Overlap of two units that is let be [m]. */
const SLACK = 0.004;

const boxAlong = (X: ArrayLike<number>, v: number[], a: number[]): Box => {
  const lo = [9, 9, 9];
  const hi = [-9, -9, -9];
  for (const q of v)
    for (let j = 0; j < 3; j++) {
      const p = a[3 * j] * X[3 * q] + a[3 * j + 1] * X[3 * q + 1] + a[3 * j + 2] * X[3 * q + 2];
      if (p < lo[j]) lo[j] = p;
      if (p > hi[j]) hi[j] = p;
    }
  const m = lo.map((l, j) => (l + hi[j]) / 2);
  return { c: [0, 1, 2].map((i) => m[0] * a[i] + m[1] * a[3 + i] + m[2] * a[6 + i]) as Box['c'], a, h: lo.map((l, j) => (FILL * (hi[j] - l)) / 2) as Box['h'] };
};
/** The smallest box about the points, tried upright and tilted about the transverse axis (backrests lean). */
export function boxOf(X: ArrayLike<number>, v: number[]): Box {
  let best: Box | null = null;
  let vol = Infinity;
  for (let k = 0; k < 18; k++) {
    const t = (k * Math.PI) / 36;
    const [c, s] = [Math.cos(t), Math.sin(t)];
    const b = boxAlong(X, v, [c, 0, s, 0, 1, 0, -s, 0, c]);
    const q = (b.h[0] + 1e-3) * (b.h[1] + 1e-3) * (b.h[2] + 1e-3);
    if (q < vol - 1e-9) (vol = q), (best = b);
  }
  return best!;
}

/** Gather the pieces that touch into units no larger than `most(piece)` [m]; the biggest pieces come first. */
export function unitsOf(X: ArrayLike<number>, pieces: Array<{ v: number[] }>, among: number[], most: (piece: number) => number): Unit[] {
  const ext = new Map(
    among.map((p) => {
      const b = [9, 9, 9, -9, -9, -9];
      for (const q of pieces[p].v) for (let j = 0; j < 3; j++) (b[j] = Math.min(b[j], X[3 * q + j])), (b[j + 3] = Math.max(b[j + 3], X[3 * q + j]));
      return [p, b] as const;
    }),
  );
  const span = (b: number[]) => Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
  const left = [...among].sort((a, b) => span(ext.get(b)!) - span(ext.get(a)!));
  const out: Unit[] = [];
  while (left.length) {
    const seed = left.shift()!;
    const mine = [seed];
    let all = [...ext.get(seed)!];
    for (let grown = true; grown; ) {
      grown = false;
      for (let k = 0; k < left.length; k++) {
        const b = ext.get(left[k])!;
        if (most(left[k]) !== most(seed)) continue;
        if (!mine.some((m) => [0, 1, 2].every((j) => ext.get(m)![j] < b[j + 3] + TOUCH && b[j] < ext.get(m)![j + 3] + TOUCH))) continue;
        const u = all.map((q, j) => (j < 3 ? Math.min(q, b[j]) : Math.max(q, b[j])));
        if (span(u) > most(seed)) continue;
        all = u;
        mine.push(...left.splice(k--, 1));
        grown = true;
      }
    }
    const boxes = mine.map((m) => boxOf(X, pieces[m].v)).filter((b) => Math.hypot(...b.h) > 0.05);
    out.push({ pieces: mine, v: mine.flatMap((m) => pieces[m].v), boxes, volume: boxes.reduce((s, b) => s + 8 * b.h[0] * b.h[1] * b.h[2], 1e-4), size: span(all), soft: most(seed) > 1.5, beside: [] });
  }
  return out;
}

export const turned = (m: Motion, b: Box) => {
  const { M, c0, c1 } = m;
  const d = [b.c[0] - c0[0], b.c[1] - c0[1], b.c[2] - c0[2]];
  const c = [0, 1, 2].map((i) => c1[i] + M[3 * i] * d[0] + M[3 * i + 1] * d[1] + M[3 * i + 2] * d[2]);
  const a = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let r = 0; r < 3; r++) for (let i = 0; i < 3; i++) a[3 * r + i] = M[3 * i] * b.a[3 * r] + M[3 * i + 1] * b.a[3 * r + 1] + M[3 * i + 2] * b.a[3 * r + 2];
  return { c, a, h: b.h };
};
type Turned = ReturnType<typeof turned>;
const half = (b: { a: number[]; h: number[] }, x: number, y: number, z: number) =>
  b.h[0] * Math.abs(b.a[0] * x + b.a[1] * y + b.a[2] * z) + b.h[1] * Math.abs(b.a[3] * x + b.a[4] * y + b.a[5] * z) + b.h[2] * Math.abs(b.a[6] * x + b.a[7] * y + b.a[8] * z);

/** How far two boxes went into each other beyond their overlap at rest, and the way out for the second one. */
function overlap(A0: Box, B0: Box, A: Turned, B: Turned): { by: number; x: number; y: number; z: number } | null {
  const d = [B.c[0] - A.c[0], B.c[1] - A.c[1], B.c[2] - A.c[2]];
  const R = Math.hypot(...A.h) + Math.hypot(...B.h);
  if (d[0] * d[0] + d[1] * d[1] + d[2] * d[2] > R * R) return null;
  let rest = -Infinity;
  let now = -Infinity;
  let out: number[] = [];
  for (let k = 0; k < 6; k++) {
    const [s0, s1] = k < 3 ? [A0, A] : [B0, B];
    const r = 3 * (k % 3);
    const e = [s0.a[r], s0.a[r + 1], s0.a[r + 2]];
    const f = [s1.a[r], s1.a[r + 1], s1.a[r + 2]];
    const g0 = (B0.c[0] - A0.c[0]) * e[0] + (B0.c[1] - A0.c[1]) * e[1] + (B0.c[2] - A0.c[2]) * e[2];
    // the second box stays on the side of the first one where it was
    const s = g0 < 0 ? -1 : 1;
    const q0 = Math.abs(g0) - half(A0, e[0], e[1], e[2]) - half(B0, e[0], e[1], e[2]);
    const q1 = s * (d[0] * f[0] + d[1] * f[1] + d[2] * f[2]) - half(A, f[0], f[1], f[2]) - half(B, f[0], f[1], f[2]);
    rest = Math.max(rest, q0);
    if (q1 > now) (now = q1), (out = [s * f[0], s * f[1], s * f[2]]);
  }
  const by = Math.min(0, rest) - now;
  return by > SLACK ? { by, x: out[0], y: out[1], z: out[2] } : null;
}

/** Push overlapping units apart, one step; the one nearer the struck face is held by the other car. Returns the worst overlap [m]. */
export function partUnits(units: Unit[], at: Motion[], o: { x: number; y: number }): number {
  let worst = 0;
  const T = units.map((u, i) => u.boxes.map((b) => turned(at[i], b)));
  for (let i = 0; i < units.length; i++)
    for (let j = i + 1; j < units.length; j++) {
      const gap = Math.hypot(at[i].c1[0] - at[j].c1[0], at[i].c1[1] - at[j].c1[1], at[i].c1[2] - at[j].c1[2]);
      if (gap > units[i].size + units[j].size) continue;
      let top: ReturnType<typeof overlap> = null;
      units[i].boxes.forEach((A, k) =>
        units[j].boxes.forEach((B, l) => {
          const q = overlap(A, B, T[i][k], T[j][l]);
          if (q && q.by > (top?.by ?? 0)) top = q;
        }),
      );
      if (!top) continue;
      const t = top as { by: number; x: number; y: number; z: number };
      worst = Math.max(worst, t.by);
      const along = t.x * o.x + t.y * o.y;
      const share = Math.abs(along) > 0.5 ? (along < 0 ? 0.88 : 0.12) : units[i].volume / (units[i].volume + units[j].volume);
      const by = Math.min(0.06, t.by);
      const move = (u: number, g: number) => {
        at[u].c1 = [at[u].c1[0] + g * t.x, at[u].c1[1] + g * t.y, at[u].c1[2] + g * t.z];
        T[u] = units[u].boxes.map((b) => turned(at[u], b));
      };
      move(j, by * share);
      move(i, -by * (1 - share));
    }
  return worst;
}

/** The points of the sheets that a unit can meet within the next few steps. */
export function sheetsNear(units: Unit[], at: Motion[], P: Float64Array, sheet: Int32Array): Int32Array[] {
  return units.map((u, i) => {
    if (u.size < 0.25) return new Int32Array(0);
    const [x, y, z] = at[i].c1;
    const R = 0.6 * u.size + 0.2;
    return sheet.filter((q) => Math.abs(P[3 * q] - x) < R && Math.abs(P[3 * q + 1] - y) < R && Math.abs(P[3 * q + 2] - z) < R);
  });
}

/**
 * Sheet metal against the units: a point that went into a unit goes back out on the side where it was, and the unit
 * gives way to metal held by the other car (`w` small). Returns the worst overlap [m].
 */
export function partSheets(units: Unit[], at: Motion[], X: Float64Array, P: Float64Array, w: Float32Array, near: Int32Array[], hold = false): number {
  let worst = 0;
  units.forEach((u, i) => {
    const T = u.boxes.map((b) => turned(at[i], b));
    // clips and hoses give way anyway
    if (!T.length || u.size < 0.25) return;
    const lo = [0, 1, 2].map((j) => Math.min(...T.map((b) => b.c[j] - Math.hypot(...b.h))));
    const hi = [0, 1, 2].map((j) => Math.max(...T.map((b) => b.c[j] + Math.hypot(...b.h))));
    const sheet = near[i];
    // the furthest the unit is asked to go, each way
    const go = [0, 0, 0, 0, 0, 0];
    for (let n = 0; n < sheet.length; n++) {
      const q = 3 * sheet[n];
      if (P[q] < lo[0] || P[q] > hi[0] || P[q + 1] < lo[1] || P[q + 1] > hi[1] || P[q + 2] < lo[2] || P[q + 2] > hi[2]) continue;
      for (let k = 0; k < T.length; k++) {
        const b = T[k];
        const dx = P[q] - b.c[0];
        const dy = P[q + 1] - b.c[1];
        const dz = P[q + 2] - b.c[2];
        const a = b.a;
        const [l0, l1, l2] = [a[0] * dx + a[1] * dy + a[2] * dz, a[3] * dx + a[4] * dy + a[5] * dz, a[6] * dx + a[7] * dy + a[8] * dz];
        const h = b.h;
        // inside across two of the axes; along the third it may have come out on the far side
        if (+(Math.abs(l0) > h[0]) + +(Math.abs(l1) > h[1]) + +(Math.abs(l2) > h[2]) > 1) continue;
        const r = u.boxes[k];
        const [ex, ey, ez] = [X[q] - r.c[0], X[q + 1] - r.c[1], X[q + 2] - r.c[2]];
        const m0 = r.a[0] * ex + r.a[1] * ey + r.a[2] * ez;
        const m1 = r.a[3] * ex + r.a[4] * ey + r.a[5] * ez;
        const m2 = r.a[6] * ex + r.a[7] * ey + r.a[8] * ez;
        const [g0, g1, g2] = [Math.abs(m0) - h[0], Math.abs(m1) - h[1], Math.abs(m2) - h[2]];
        // fixed in or on the unit from the start
        if (g0 < 0.002 && g1 < 0.002 && g2 < 0.002) continue;
        const e = g0 >= g1 && g0 >= g2 ? 0 : g1 >= g2 ? 1 : 2;
        const l = e === 0 ? l0 : e === 1 ? l1 : l2;
        if ((e !== 0 && Math.abs(l0) > h[0]) || (e !== 1 && Math.abs(l1) > h[1]) || (e !== 2 && Math.abs(l2) > h[2])) continue;
        const s = (e === 0 ? m0 : e === 1 ? m1 : m2) < 0 ? -1 : 1;
        const by = h[e] - s * l;
        if (by <= 0 || by > 2 * h[e] + 0.3) continue;
        worst = Math.max(worst, by);
        const f = hold ? 1 : w[q / 3] / (w[q / 3] + 0.12);
        for (let j = 0; j < 3; j++) {
          const n1 = s * a[3 * e + j] * by;
          P[q + j] += f * n1;
          const m = -(1 - f) * n1;
          if (m > go[j]) go[j] = m;
          else if (m < go[3 + j]) go[3 + j] = m;
        }
        break;
      }
    }
    if (!hold) at[i].c1 = at[i].c1.map((c, j) => c + Math.max(-0.05, Math.min(0.05, go[j] + go[3 + j])));
  });
  return worst;
}

/** Pairs of points of different sheets lying close together: the point, the closest one, its distance and side. */
export interface Layers {
  /** point, neighbour */
  p: Int32Array;
  d: Float64Array;
  /** Distance along the normal of the neighbour, with sign; 0: beside it, not in front of it. */
  s: Float64Array;
}
/** Sum of the triangle normals at every point. */
export function normalsOf(P: ArrayLike<number>, tri: Int32Array, out: Float64Array): Float64Array {
  out.fill(0);
  for (let t = 0; t < tri.length; t += 3) {
    const i = 3 * tri[t];
    const j = 3 * tri[t + 1];
    const k = 3 * tri[t + 2];
    const ux = P[j] - P[i];
    const uy = P[j + 1] - P[i + 1];
    const uz = P[j + 2] - P[i + 2];
    const vx = P[k] - P[i];
    const vy = P[k + 1] - P[i + 1];
    const vz = P[k + 2] - P[i + 2];
    const x = uy * vz - uz * vy;
    const y = uz * vx - ux * vz;
    const z = ux * vy - uy * vx;
    (out[i] += x), (out[i + 1] += y), (out[i + 2] += z);
    (out[j] += x), (out[j + 1] += y), (out[j + 2] += z);
    (out[k] += x), (out[k + 1] += y), (out[k + 2] += z);
  }
  for (let q = 0; q < out.length; q += 3) {
    const l = Math.sqrt(out[q] * out[q] + out[q + 1] * out[q + 1] + out[q + 2] * out[q + 2]);
    if (l > 1e-12) (out[q] /= l), (out[q + 1] /= l), (out[q + 2] /= l);
  }
  return out;
}
export function layersOf(X: Float64Array, sheet: Int32Array, piece: Int32Array, tri: Int32Array, near = 0.045): Layers {
  const N = normalsOf(X, tri, new Float64Array(X.length));
  const cell = (x: number, y: number, z: number) => (Math.floor((x + 8) / near) * 400 + Math.floor((y + 4) / near)) * 200 + Math.floor((z + 1) / near);
  const grid = new Map<number, number[]>();
  for (const q of sheet) {
    const k = cell(X[3 * q], X[3 * q + 1], X[3 * q + 2]);
    const g = grid.get(k);
    if (g) g.push(q);
    else grid.set(k, [q]);
  }
  const p: number[] = [];
  const d: number[] = [];
  const s: number[] = [];
  for (const q of sheet) {
    const [x, y, z] = [X[3 * q], X[3 * q + 1], X[3 * q + 2]];
    let best = -1;
    let bd = near * near;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++) {
          const g = grid.get(cell(x + i * near, y + j * near, z + k * near));
          if (!g) continue;
          for (const c of g) {
            if (piece[c] === piece[q]) continue;
            const r = (X[3 * c] - x) ** 2 + (X[3 * c + 1] - y) ** 2 + (X[3 * c + 2] - z) ** 2;
            if (r < bd) (bd = r), (best = c);
          }
        }
    if (best < 0) continue;
    const l = Math.sqrt(bd);
    const n = (x - X[3 * best]) * N[3 * best] + (y - X[3 * best + 1]) * N[3 * best + 1] + (z - X[3 * best + 2]) * N[3 * best + 2];
    p.push(q, best);
    d.push(l);
    s.push(l > 0.002 && Math.abs(n) > 0.6 * l ? n : 0);
  }
  return { p: Int32Array.from(p), d: Float64Array.from(d), s: Float64Array.from(s) };
}
/** One pass over the layers: neither further apart than they were, nor through each other. */
export function keepLayers(L: Layers, P: Float64Array, N: Float64Array, w: Float32Array): void {
  for (let k = 0; k < L.d.length; k++) {
    const a = L.p[2 * k];
    const b = L.p[2 * k + 1];
    const sum = w[a] + w[b];
    if (!(sum > 0)) continue;
    const i = 3 * a;
    const j = 3 * b;
    let x = P[i] - P[j];
    let y = P[i + 1] - P[j + 1];
    let z = P[i + 2] - P[j + 2];
    const s0 = L.s[k];
    if (s0) {
      const s = s0 < 0 ? -1 : 1;
      const lack = 0.4 * Math.abs(s0) - s * (x * N[j] + y * N[j + 1] + z * N[j + 2]);
      if (lack > 0) {
        const f = Math.min(lack, 0.03) * s;
        const fa = (f * w[a]) / sum;
        const fb = (f * w[b]) / sum;
        (P[i] += fa * N[j]), (P[i + 1] += fa * N[j + 1]), (P[i + 2] += fa * N[j + 2]);
        (P[j] -= fb * N[j]), (P[j + 1] -= fb * N[j + 1]), (P[j + 2] -= fb * N[j + 2]);
        x += f * N[j];
        y += f * N[j + 1];
        z += f * N[j + 2];
      }
    }
    const l = Math.sqrt(x * x + y * y + z * z);
    const max = 1.1 * L.d[k] + 0.006;
    if (l > max) {
      const f = (l - max) / (l * sum);
      const fa = f * w[a];
      const fb = f * w[b];
      (P[i] -= fa * x), (P[i + 1] -= fa * y), (P[i + 2] -= fa * z);
      (P[j] += fb * x), (P[j + 1] += fb * y), (P[j + 2] += fb * z);
    }
  }
}

/** Room between the sides of the body, over squares of 6 cm seen from the side: least and greatest y. */
export interface Room {
  lo: Map<number, number>;
  hi: Map<number, number>;
}
const SQ = 0.06;
/** Trim and structure between the skin and the seats [m]. */
const LINING = 0.05;
const square = (x: number, z: number) => Math.round(x / SQ) * 1000 + Math.round(z / SQ);
export function roomIn(P: Float64Array, tri: Int32Array): Room {
  const lo = new Map<number, number>();
  const hi = new Map<number, number>();
  for (let t = 0; t < tri.length; t += 3) {
    const [i, j, k] = [3 * tri[t], 3 * tri[t + 1], 3 * tri[t + 2]];
    if (P[i + 2] < 0.2) continue;
    const wide = Math.max(Math.abs(P[i] - P[j]), Math.abs(P[i] - P[k]), Math.abs(P[j] - P[k]), Math.abs(P[i + 2] - P[j + 2]), Math.abs(P[i + 2] - P[k + 2]), Math.abs(P[j + 2] - P[k + 2]));
    const m = Math.min(12, Math.max(1, Math.ceil(wide / (0.8 * SQ))));
    for (let a = 0; a <= m; a++)
      for (let b = 0; a + b <= m; b++) {
        const [u, v] = [a / m, b / m];
        const w = 1 - u - v;
        const s = square(w * P[i] + u * P[j] + v * P[k], w * P[i + 2] + u * P[j + 2] + v * P[k + 2]);
        const y = w * P[i + 1] + u * P[j + 1] + v * P[k + 1];
        if (!(lo.get(s)! <= y)) lo.set(s, y);
        if (!(hi.get(s)! >= y)) hi.set(s, y);
      }
  }
  return { lo, hi };
}
const isSeat = (u: Unit) => u.soft && u.size > 1;
/** Seats stay between the sides of the body: they give way as long as there is room. Returns the furthest one sticks out [m]. */
export function keepInside(units: Unit[], at: Motion[], X: Float64Array, room: Room): number {
  let worst = 0;
  units.forEach((u, i) => {
    if (!isSeat(u)) return;
    const { M, c0, c1 } = at[i];
    let [over, under] = [-1, -1];
    for (const q of u.beside) {
      const [a, b, c] = [X[3 * q] - c0[0], X[3 * q + 1] - c0[1], X[3 * q + 2] - c0[2]];
      const s = square(c1[0] + M[0] * a + M[1] * b + M[2] * c, c1[2] + M[6] * a + M[7] * b + M[8] * c);
      const y = c1[1] + M[3] * a + M[4] * b + M[5] * c;
      over = Math.max(over, y - (room.hi.get(s) ?? 9) + LINING);
      under = Math.max(under, (room.lo.get(s) ?? -9) + LINING - y);
    }
    worst = Math.max(worst, over, under);
    // squeezed from both sides: halfway
    const by = Math.max(0, over) - Math.max(0, under);
    if (by) at[i].c1 = [c1[0], c1[1] - Math.max(-0.06, Math.min(0.06, by)), c1[2]];
  });
  return worst;
}
/** What still sticks out is crushed: seats yield between the doors. */
export function squash(units: Unit[], P: Float64Array, room: Room): void {
  for (const u of units)
    if (isSeat(u))
      for (const q of u.beside) {
        const s = square(P[3 * q], P[3 * q + 2]);
        const lo = (room.lo.get(s) ?? -9) + LINING;
        const hi = (room.hi.get(s) ?? 9) - LINING;
        P[3 * q + 1] = lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, P[3 * q + 1]));
      }
}
/** The furthest a unit reaches into the lining of the sides [m]. */
export function sticksOut(u: Unit, P: ArrayLike<number>, room: Room): number {
  let out = 0;
  for (const q of u.beside) {
    const s = square(P[3 * q], P[3 * q + 2]);
    out = Math.max(out, P[3 * q + 1] - (room.hi.get(s) ?? 9) + LINING, (room.lo.get(s) ?? -9) + LINING - P[3 * q + 1]);
  }
  return out;
}
/** Note which points of the seats are clear of the lining at rest. */
export function besideLining(units: Unit[], X: Float64Array, tri: Int32Array): void {
  const room = roomIn(X, tri);
  for (const u of units)
    if (isSeat(u))
      u.beside = u.v.filter((q) => {
        const s = square(X[3 * q], X[3 * q + 2]);
        return X[3 * q + 1] < (room.hi.get(s) ?? 9) - LINING && X[3 * q + 1] > (room.lo.get(s) ?? -9) + LINING;
      });
}
