import { besideLining, keepInside, keepLayers, layersOf, type Layers, type Motion, normalsOf, partSheets, partUnits, roomIn, sheetsNear, squash, type Unit, unitsOf } from './contact';
import { type CrushField, crushAtPoint, fieldsOf } from './deformation';

/**
 * Crush of a whole car as an assembly: sheet metal folds and tears but does not stretch, hard parts (engine, lamps,
 * mirrors, seats…) move as rigid bodies, and what is fixed to a panel (seals, seams, grille bars) goes with it.
 */
export type PartKind = 'sheet' | 'on' | 'hard';
export interface SheetMesh {
  pos: Float32Array;
  nrm: Float32Array;
  index: ArrayLike<number>;
  kind: PartKind;
  /** Rests on the outermost point of the panel behind it (number plates). */
  onTop?: boolean;
  /** Solid parts: what touches moves as one unit no larger than this [m], and pushes other parts away. */
  solid?: number;
}
export interface Crushed {
  delta: Float32Array;
  normal: Float32Array;
  /** Triangles torn open: 1 beyond the strain limit, 2 drawn far out (always gone); null when none. */
  torn: Uint8Array | null;
  /** The same at the vertices, 0 whole … 1 gone, to cut a smooth edge. */
  tear: Float32Array | null;
}

/** Strain a panel takes before it pulls its surroundings along, and the strain at which it tears. */
export const STRETCH = 1.05;
export const TEAR = 1.3;
/** Parts smaller than this keep their shape [m]. */
const SMALL = 0.42;
const SWEEPS = 60;

const roots = (n: number) => {
  const up = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i: number) => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  return { find, join: (a: number, b: number) => void (up[find(a)] = find(b)) };
};

interface Piece {
  kind: PartKind;
  onTop: boolean;
  v: number[];
  solid: number;
}
interface Topology {
  n: number;
  X: Float64Array;
  /** Shared point of each vertex of each mesh. */
  ids: Int32Array[];
  piece: Int32Array;
  pieces: Piece[];
  /** Edges of the panels and their lengths. */
  e: Int32Array;
  r: Float64Array;
  /** Points of the panels, their triangles, the layers lying close together. */
  sheet: Int32Array;
  tri: Int32Array;
  layers: Layers;
  units: Unit[];
}

/** What does not depend on the damage: shared points, connected pieces, edges. */
export function topology(meshes: SheetMesh[]): Topology {
  // ---- one vertex per point in space, whatever material it belongs to
  const ids = meshes.map((m) => new Int32Array(m.pos.length / 3));
  const X: number[] = [];
  const seen = new Map<number, number>();
  meshes.forEach((m, k) => {
    // parts of different kinds are not welded to each other
    const salt = m.kind === 'sheet' ? 0 : k + 1;
    for (let i = 0; i < ids[k].length; i++) {
      const [x, y, z] = [m.pos[3 * i], m.pos[3 * i + 1], m.pos[3 * i + 2]];
      const kk = ((Math.round((x + 8) * 2000) * 16000 + Math.round((y + 4) * 2000)) * 8000 + Math.round((z + 1) * 2000)) * 64 + salt;
      let q = seen.get(kk);
      if (q === undefined) {
        q = X.length / 3;
        X.push(x, y, z);
        seen.set(kk, q);
      }
      ids[k][i] = q;
    }
  });
  const n = X.length / 3;
  // ---- connected pieces
  const uf = roots(n);
  meshes.forEach((m, k) => {
    for (let t = 0; t < m.index.length; t += 3) {
      uf.join(ids[k][m.index[t]], ids[k][m.index[t + 1]]);
      uf.join(ids[k][m.index[t]], ids[k][m.index[t + 2]]);
    }
  });
  const kindOf = new Map<number, Piece & { lo: number[]; hi: number[] }>();
  meshes.forEach((m, k) => {
    for (const q of ids[k]) {
      const r = uf.find(q);
      let c = kindOf.get(r);
      if (!c) kindOf.set(r, (c = { kind: m.kind, lo: [9, 9, 9], hi: [-9, -9, -9], onTop: !!m.onTop, v: [], solid: m.solid ?? 0 }));
      for (let j = 0; j < 3; j++) {
        c.lo[j] = Math.min(c.lo[j], X[3 * q + j]);
        c.hi[j] = Math.max(c.hi[j], X[3 * q + j]);
      }
    }
  });
  const piece = new Int32Array(n);
  const pieces: Piece[] = [];
  const no = new Map<number, number>();
  for (const [root, c] of kindOf) {
    const ext = [0, 1, 2].map((j) => c.hi[j] - c.lo[j]).sort((a, b) => b - a);
    const size = Math.hypot(...ext);
    // blocks (engine, gearbox, tank) do not bend, long or thin parts do
    const block = c.solid > 0 && size < 1 && ext[1] > 0.35 * ext[0] && ext[2] > 0.2 * ext[0];
    no.set(root, pieces.length);
    pieces.push({ kind: c.kind === 'sheet' && (size < SMALL || block) ? 'hard' : c.kind, onTop: c.onTop, v: c.v, solid: c.solid });
  }
  for (let q = 0; q < n; q++) {
    piece[q] = no.get(uf.find(q))!;
    pieces[piece[q]].v.push(q);
  }
  const E: number[] = [];
  const R: number[] = [];
  const done = new Set<number>();
  meshes.forEach((m, k) => {
    if (m.kind !== 'sheet') return;
    for (let t = 0; t < m.index.length; t++) {
      const i = ids[k][m.index[t]];
      const j = ids[k][m.index[t % 3 === 2 ? t - 2 : t + 1]];
      if (i === j || pieces[piece[i]].kind !== 'sheet') continue;
      const key = i < j ? i * n + j : j * n + i;
      if (done.has(key)) continue;
      done.add(key);
      E.push(i, j);
      R.push(Math.hypot(X[3 * i] - X[3 * j], X[3 * i + 1] - X[3 * j + 1], X[3 * i + 2] - X[3 * j + 2]));
    }
  });
  const tri: number[] = [];
  meshes.forEach((m, k) => {
    if (m.kind === 'sheet')
      for (let t = 0; t < m.index.length; t += 3) {
        const i = ids[k][m.index[t]];
        if (pieces[piece[i]].kind === 'sheet') tri.push(i, ids[k][m.index[t + 1]], ids[k][m.index[t + 2]]);
      }
  });
  const X64 = Float64Array.from(X);
  const T = Int32Array.from(tri);
  const sheet = Int32Array.from({ length: n }, (_, q) => q).filter((q) => pieces[piece[q]].kind === 'sheet');
  const units = unitsOf(X64, pieces, [...pieces.keys()].filter((p) => pieces[p].kind === 'hard' && pieces[p].solid > 0), (p) => pieces[p].solid);
  besideLining(units, X64, T);
  return { n, X: X64, ids, piece, pieces, e: Int32Array.from(E), r: Float64Array.from(R), sheet, tri: T, layers: layersOf(X64, sheet, piece, T), units };
}
const known = new WeakMap<object, Topology>();

/** `key`: the car the meshes come from; what does not depend on the damage is kept for it. */
export function crushAssembly(field: CrushField, meshes: SheetMesh[], height: number, key?: object): Array<Crushed | null> {
  const top = (key && known.get(key)) || topology(meshes);
  if (key) known.set(key, top);
  const { n, X, ids, piece, pieces } = top;
  const D = new Float64Array(3 * n);
  const a: [number, number, number] = [0, 0, 0];
  const o = field.outward;
  const faces = fieldsOf(field);
  const w = new Float32Array(n);
  let any = false;
  const smooth = (t: number) => {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
  };
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [X[3 * i], X[3 * i + 1], X[3 * i + 2]];
    if (crushAtPoint(field, x, y, z, height, a)) {
      any = true;
      D[3 * i] = a[0];
      D[3 * i + 1] = a[1];
      D[3 * i + 2] = a[2];
    }
    // the crushed zone stays where the other car left it; its surroundings give way, less and less with the distance
    let far = Infinity;
    for (const q of faces) {
      const s = Math.abs(-x * q.outward.y + y * q.outward.x - q.sCenter) - q.halfWidth;
      const d = q.offset - (x * q.outward.x + y * q.outward.y);
      far = Math.min(far, Math.max((s - 0.15) / 0.75, (d - 1.5 * q.peak - 0.45) / 0.6));
    }
    w[i] = (1 - smooth(far)) / (1 + 25 * Math.hypot(a[0], a[1], a[2]));
  }
  if (!any) return meshes.map(() => null);

  // ---- pieces reached by the damage
  const hit = new Uint8Array(pieces.length);
  for (let q = 0; q < n; q++) if (w[q] > 0) hit[piece[q]] = 1;
  const kind = new Uint8Array(n); // 0 untouched, 1 sheet, 2 on a panel, 3 hard
  for (let q = 0; q < n; q++) if (hit[piece[q]]) kind[q] = { sheet: 1, on: 2, hard: 3 }[pieces[piece[q]].kind];

  // ---- strain limit of the panels
  const P = new Float64Array(3 * n);
  for (let i = 0; i < 3 * n; i++) P[i] = X[i] + D[i];
  const act: number[] = [];
  for (let q = 0; q < top.r.length; q++) if (w[top.e[2 * q]] > 0 || w[top.e[2 * q + 1]] > 0) act.push(q);
  const e = Int32Array.from({ length: 2 * act.length }, (_, q) => top.e[2 * act[q >> 1] + (q & 1)]);
  const r = Float64Array.from(act, (q) => top.r[q]);
  const lk: number[] = [];
  for (let k = 0; k < top.layers.d.length; k++) if (w[top.layers.p[2 * k]] > 0 || w[top.layers.p[2 * k + 1]] > 0) lk.push(k);
  const layers: Layers = { p: Int32Array.from({ length: 2 * lk.length }, (_, q) => top.layers.p[2 * lk[q >> 1] + (q & 1)]), d: Float64Array.from(lk, (k) => top.layers.d[k]), s: Float64Array.from(lk, (k) => top.layers.s[k]) };
  const N = new Float64Array(3 * n);
  // normals are needed only where a layer leans on
  const lean = new Uint8Array(n);
  for (let k = 0; k < layers.d.length; k++) if (layers.s[k]) lean[layers.p[2 * k + 1]] = 1;
  const about: number[] = [];
  for (let t = 0; t < top.tri.length; t += 3) if (lean[top.tri[t]] || lean[top.tri[t + 1]] || lean[top.tri[t + 2]]) about.push(top.tri[t], top.tri[t + 1], top.tri[t + 2]);
  const tri = Int32Array.from(about);
  const relax = (sweeps: number) => {
  for (let it = 0; it < sweeps; it++) {
    if (it % 12 === 0) normalsOf(P, tri, N);
    if (it % 3 === 0) keepLayers(layers, P, N, w);
    let moved = 0;
    for (let q = 0; q < r.length; q++) {
      const c = it % 2 ? r.length - 1 - q : q;
      const i = 3 * e[2 * c];
      const j = 3 * e[2 * c + 1];
      const x = P[j] - P[i];
      const y = P[j + 1] - P[i + 1];
      const z = P[j + 2] - P[i + 2];
      const l = Math.sqrt(x * x + y * y + z * z);
      const max = STRETCH * r[c];
      if (l <= max) continue;
      const wi = w[i / 3];
      const wj = w[j / 3];
      const f = (l - max) / (l * (wi + wj));
      if (!Number.isFinite(f)) continue;
      moved++;
      P[i] += wi * f * x;
      P[i + 1] += wi * f * y;
      P[i + 2] += wi * f * z;
      P[j] -= wj * f * x;
      P[j + 1] -= wj * f * y;
      P[j + 2] -= wj * f * z;
    }
    if (!moved) break;
  }
  };
  relax(SWEEPS);

  // ---- parts fixed to a panel follow the correction of the closest point of a panel
  const follow = (which: (piece: number, kind: number) => boolean) => {
  const G = 0.05;
  const cell = (x: number, y: number, z: number) => (Math.floor((x + 8) / G) * 400 + Math.floor((y + 4) / G)) * 200 + Math.floor((z + 1) / G);
  const grid = new Map<number, number[]>();
  const corrected = (q: number) => Math.abs(P[3 * q] - X[3 * q] - D[3 * q]) + Math.abs(P[3 * q + 1] - X[3 * q + 1] - D[3 * q + 1]) + Math.abs(P[3 * q + 2] - X[3 * q + 2] - D[3 * q + 2]) > 1e-4;
  for (let q = 0; q < n; q++)
    if (kind[q] === 1 && (w[q] > 0 || corrected(q))) {
      const k = cell(X[3 * q], X[3 * q + 1], X[3 * q + 2]);
      const g = grid.get(k);
      if (g) g.push(q);
      else grid.set(k, [q]);
    }
  for (let q = 0; q < n; q++) {
    if (kind[q] < 2 || !w[q] || !which(piece[q], kind[q])) continue;
    const [x, y, z] = [X[3 * q], X[3 * q + 1], X[3 * q + 2]];
    let best = -1;
    let bd = 0.07 ** 2;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++)
          for (const c of grid.get(cell(x + i * G, y + j * G, z + k * G)) ?? []) {
            const d = (X[3 * c] - x) ** 2 + (X[3 * c + 1] - y) ** 2 + (X[3 * c + 2] - z) ** 2;
            if (d < bd) (bd = d), (best = c);
          }
    if (best >= 0) for (let c = 0; c < 3; c++) P[3 * q + c] += P[3 * best + c] - X[3 * best + c] - D[3 * best + c];
  }
  };

  // ---- solid units push each other and the sheets away
  const units = top.units;
  const unitOf = new Map<number, number>();
  units.forEach((u, i) => u.pieces.forEach((p) => unitOf.set(p, i)));
  // small ones hang on a panel, the big ones stand on their own
  follow((p) => (units[unitOf.get(p) ?? -1]?.size ?? 9) < 0.6);
  const at: Motion[] = units.map((u) => fit(u.v, X, P));
  let near: Int32Array[] = [];
  let room = roomIn(P, top.tri);
  for (let it = 0; it < 14; it++) {
    if (it % 5 === 0) {
      near = sheetsNear(units, at, P, top.sheet);
      if (it) room = roomIn(P, top.tri);
    }
    const a = Math.max(partUnits(units, at, o), keepInside(units, at, X, room));
    const b = partSheets(units, at, X, P, w, near);
    if (Math.max(a, b) < 0.004) break;
    relax(4);
  }
  for (let it = 0; it < 3 && partSheets(units, at, X, P, w, near, true) > 0.002; it++);
  follow((p) => !unitOf.has(p));

  // ---- hard parts: the rigid motion closest to what the crush asks for
  const turn = new Map<number, number[]>();
  for (const [root, c] of pieces.entries()) {
    if (c.kind !== 'hard' || !(hit[root] || unitOf.has(root))) continue;
    const u = unitOf.get(root);
    const { M, c0, c1 } = u === undefined ? fit(c.v, X, P) : at[u];
    turn.set(root, M);
    let out = 0;
    const to = c.v.map((q) => {
      const v = [0, 1, 2].map((i) => c1[i] + M[3 * i] * (X[3 * q] - c0[0]) + M[3 * i + 1] * (X[3 * q + 1] - c0[1]) + M[3 * i + 2] * (X[3 * q + 2] - c0[2]));
      return v;
    });
    // a plate lies on the outermost point of the panel behind it, whatever side was struck
    const nx = c.onTop ? Math.sign(c0[0]) : 0;
    if (c.onTop) {
      const lo = [1, 2].map((j) => Math.min(...c.v.map((q) => X[3 * q + j])) - 0.01);
      const hi = [1, 2].map((j) => Math.max(...c.v.map((q) => X[3 * q + j])) + 0.01);
      for (const q of top.sheet) {
        const [x, y, z] = [X[3 * q], X[3 * q + 1], X[3 * q + 2]];
        if (y < lo[0] || y > hi[0] || z < lo[1] || z > hi[1] || Math.abs(x - c0[0]) > 0.08) continue;
        const [a, b, d] = [P[3 * q] - c1[0], P[3 * q + 1] - c1[1], P[3 * q + 2] - c1[2]];
        out = Math.max(out, nx * (M[0] * a + M[3] * b + M[6] * d) + 0.004);
      }
      out = Math.min(out, 0.12);
    }
    c.v.forEach((q, k) => {
      P[3 * q] = to[k][0] + nx * out * M[0];
      P[3 * q + 1] = to[k][1] + nx * out * M[3];
      P[3 * q + 2] = to[k][2] + nx * out * M[6];
    });
  }

  squash(units, P, roomIn(P, top.tri));
  // what the contacts moved outside the damaged zone counts as well
  for (let q = 0; q < n; q++) if (!kind[q] && (P[3 * q] !== X[3 * q] || P[3 * q + 1] !== X[3 * q + 1] || P[3 * q + 2] !== X[3 * q + 2])) kind[q] = { sheet: 1, on: 2, hard: 3 }[pieces[piece[q]].kind];

  // ---- back to the meshes: displacements, normals of the bent surface, tears
  const still = new Uint8Array(n);
  for (let q = 0; q < n; q++) if (P[3 * q] === X[3 * q] && P[3 * q + 1] === X[3 * q + 1] && P[3 * q + 2] === X[3 * q + 2]) still[q] = 1;
  /** Has the edge been drawn out too far (1) or very far (2)? */
  const drawn = (p: number, q: number) => {
    const l0 = Math.sqrt((X[3 * p] - X[3 * q]) ** 2 + (X[3 * p + 1] - X[3 * q + 1]) ** 2 + (X[3 * p + 2] - X[3 * q + 2]) ** 2);
    const l1 = Math.sqrt((P[3 * p] - P[3 * q]) ** 2 + (P[3 * p + 1] - P[3 * q + 1]) ** 2 + (P[3 * p + 2] - P[3 * q + 2]) ** 2);
    return l1 > 2 * l0 + 0.01 ? 2 : l1 > TEAR * l0 + 0.004 ? 1 : 0;
  };
  const f0 = new Float64Array(3);
  const f1 = new Float64Array(3);
  const face = (B: Float64Array, i: number, j: number, k: number, out: Float64Array) => {
    const ux = B[3 * j] - B[3 * i];
    const uy = B[3 * j + 1] - B[3 * i + 1];
    const uz = B[3 * j + 2] - B[3 * i + 2];
    const vx = B[3 * k] - B[3 * i];
    const vy = B[3 * k + 1] - B[3 * i + 1];
    const vz = B[3 * k + 2] - B[3 * i + 2];
    out[0] = uy * vz - uz * vy;
    out[1] = uz * vx - ux * vz;
    out[2] = ux * vy - uy * vx;
  };
  return meshes.map((m, k) => {
    const id = ids[k];
    if (!id.some((q) => kind[q])) return null;
    const delta = new Float32Array(m.pos.length);
    const normal = Float32Array.from(m.nrm);
    const sum = new Float64Array(m.pos.length);
    for (let i = 0; i < id.length; i++) if (kind[id[i]]) for (let c = 0; c < 3; c++) delta[3 * i + c] = P[3 * id[i] + c] - X[3 * id[i] + c];
    const torn = new Uint8Array(m.index.length / 3);
    let tears = 0;
    for (let t = 0; t < m.index.length; t += 3) {
      const i = id[m.index[t]];
      const j = id[m.index[t + 1]];
      const l = id[m.index[t + 2]];
      if (!kind[i] || kind[i] === 3 || (still[i] && still[j] && still[l])) continue;
      const far = Math.max(drawn(i, j), drawn(j, l), drawn(l, i));
      if (far) {
        torn[t / 3] = far;
        tears++;
        continue;
      }
      face(X, i, j, l, f0);
      face(P, i, j, l, f1);
      const l0 = Math.sqrt(f0[0] * f0[0] + f0[1] * f0[1] + f0[2] * f0[2]);
      for (let c = 0; c < 3; c++) {
        const q = m.index[t + c];
        // the winding of the source is not relied upon: the side is the one the old normal looks to
        const side = f0[0] * m.nrm[3 * q] + f0[1] * m.nrm[3 * q + 1] + f0[2] * m.nrm[3 * q + 2];
        if (Math.abs(side) < 0.4 * l0) continue;
        const g = Math.sign(side);
        sum[3 * q] += g * f1[0];
        sum[3 * q + 1] += g * f1[1];
        sum[3 * q + 2] += g * f1[2];
      }
    }
    if (tears) {
      // scraps left between the tears fall off
      const keep = roots(n);
      for (let t = 0; t < torn.length; t++)
        if (!torn[t]) {
          keep.join(id[m.index[3 * t]], id[m.index[3 * t + 1]]);
          keep.join(id[m.index[3 * t]], id[m.index[3 * t + 2]]);
        }
      const size = new Map<number, number>();
      for (let t = 0; t < torn.length; t++) if (!torn[t]) size.set(keep.find(id[m.index[3 * t]]), (size.get(keep.find(id[m.index[3 * t]])) ?? 0) + 1);
      for (let t = 0; t < torn.length; t++) {
        const q = id[m.index[3 * t]];
        if (!torn[t] && kind[q] === 1 && size.get(keep.find(q))! < 14) torn[t] = 2;
      }
    }
    let tear: Float32Array | null = null;
    if (tears) {
      const near = new Map<number, [number, number]>();
      for (let t = 0; t < m.index.length; t++) {
        const q = id[m.index[t]];
        const c = near.get(q) ?? near.set(q, [0, 0]).get(q)!;
        c[0] += torn[Math.floor(t / 3)] ? 1 : 0;
        c[1]++;
      }
      tear = Float32Array.from(id, (q) => {
        const c = near.get(q);
        return c ? Math.min(1, (1.3 * c[0]) / c[1]) : 0;
      });
    }
    for (let i = 0; i < id.length; i++) {
      const q = id[i];
      if (kind[q] === 3) {
        const M = turn.get(piece[q])!;
        for (let c = 0; c < 3; c++) normal[3 * i + c] = M[3 * c] * m.nrm[3 * i] + M[3 * c + 1] * m.nrm[3 * i + 1] + M[3 * c + 2] * m.nrm[3 * i + 2];
      } else if (kind[q] && (delta[3 * i] || delta[3 * i + 1] || delta[3 * i + 2])) {
        const l = Math.hypot(sum[3 * i], sum[3 * i + 1], sum[3 * i + 2]);
        if (l > 1e-12) for (let c = 0; c < 3; c++) normal[3 * i + c] = sum[3 * i + c] / l;
      }
    }
    return { delta, normal, torn: tears ? torn : null, tear };
  });
}

/** The rigid motion of the points v closest to what the crush asks for. */
export function fit(v: number[], X: Float64Array, P: Float64Array): Motion {
  const c0 = [0, 0, 0];
  const c1 = [0, 0, 0];
  for (const q of v) for (let j = 0; j < 3; j++) (c0[j] += X[3 * q + j] / v.length), (c1[j] += P[3 * q + j] / v.length);
  const A = new Float64Array(9);
  for (const q of v) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) A[3 * i + j] += (P[3 * q + i] - c1[i]) * (X[3 * q + j] - c0[j]);
  return { M: rotationOf(A), c0, c1 };
}

/** Rotation closest to the matrix A (row-major), by the iteration of Müller et al. (2016): stable for flat parts too. */
function rotationOf(A: Float64Array): number[] {
  let [x, y, z, s] = [0, 0, 0, 1];
  const mat = () => [
    1 - 2 * (y * y + z * z), 2 * (x * y - s * z), 2 * (x * z + s * y),
    2 * (x * y + s * z), 1 - 2 * (x * x + z * z), 2 * (y * z - s * x),
    2 * (x * z - s * y), 2 * (y * z + s * x), 1 - 2 * (x * x + y * y),
  ];
  for (let it = 0; it < 24; it++) {
    const R = mat();
    const om = [0, 0, 0];
    let den = 1e-9;
    for (let c = 0; c < 3; c++) {
      const [r0, r1, r2] = [R[c], R[3 + c], R[6 + c]];
      const [a0, a1, a2] = [A[c], A[3 + c], A[6 + c]];
      om[0] += r1 * a2 - r2 * a1;
      om[1] += r2 * a0 - r0 * a2;
      om[2] += r0 * a1 - r1 * a0;
      den += r0 * a0 + r1 * a1 + r2 * a2;
    }
    const g = 1 / Math.abs(den);
    const l = Math.hypot(om[0], om[1], om[2]) * g;
    if (l < 1e-6) break;
    const h = Math.sin(l / 2) / l;
    const [ax, ay, az, aw] = [om[0] * g * h, om[1] * g * h, om[2] * g * h, Math.cos(l / 2)];
    [x, y, z, s] = [aw * x + ax * s + ay * z - az * y, aw * y - ax * z + ay * s + az * x, aw * z + ax * y - ay * x + az * s, aw * s - ax * x - ay * y - az * z];
    const q = Math.hypot(x, y, z, s);
    (x /= q), (y /= q), (z /= q), (s /= q);
  }
  return mat();
}
