import * as THREE from 'three';

/** Sheet-metal parts of the body-in-white: pressed panels with flanges, and closed sections drawn along a curve. */
export type P3 = [number, number, number];
export interface Sheet {
  pos: number[];
  nrm: number[];
  idx: number[];
}

export const step01 = (t: number) => {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
};

export interface Pressing {
  /** Range of the panel's own coordinates and the mesh size [m]. */
  u: [number, number];
  v: [number, number];
  step: number;
  /** Signed distance to the edge of the panel, negative inside. */
  sd: (u: number, v: number) => number;
  /** Point of the panel; `h` is the pressing depth there. */
  at: (u: number, v: number, h: number) => P3;
  /** Full depth of the pressing [m]; the edge stays a flat flange. */
  depth: (u: number, v: number) => number;
  flange?: number;
  wall?: number;
  /** Direction the visible side looks to. */
  face: P3;
}

/** Pressed panel: marching squares over the outline, normals from the pressed shape itself so that ribs stay crisp. */
export function pressed(o: Pressing): Sheet {
  const flange = o.flange ?? 0.013;
  const wall = o.wall ?? 0.02;
  const h = (u: number, v: number) => o.depth(u, v) * step01((-o.sd(u, v) - flange) / wall);
  const P = (u: number, v: number) => o.at(u, v, h(u, v));
  const nu = Math.max(1, Math.round((o.u[1] - o.u[0]) / o.step));
  const nv = Math.max(1, Math.round((o.v[1] - o.v[0]) / o.step));
  const du = (o.u[1] - o.u[0]) / nu;
  const dv = (o.v[1] - o.v[0]) / nv;
  const W = nu + 1;
  const U = new Float64Array(W * (nv + 1));
  const V = new Float64Array(U.length);
  const S = new Float64Array(U.length);
  const e = 1e-3;
  for (let j = 0; j <= nv; j++)
    for (let i = 0; i <= nu; i++) {
      const k = j * W + i;
      let [u, v] = [o.u[0] + i * du, o.v[0] + j * dv];
      let s = o.sd(u, v);
      // grid points next to the edge move onto it: no slivers
      if (Math.abs(s) < 0.3 * o.step) {
        const gu = (o.sd(u + e, v) - o.sd(u - e, v)) / (2 * e);
        const gv = (o.sd(u, v + e) - o.sd(u, v - e)) / (2 * e);
        const g = Math.max(0.3, gu * gu + gv * gv);
        [u, v, s] = [u - (s * gu) / g, v - (s * gv) / g, 0];
      }
      U[k] = u;
      V[k] = v;
      S[k] = s;
    }
  const out: Sheet = { pos: [], nrm: [], idx: [] };
  const face = new THREE.Vector3(...o.face);
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const put = (u: number, v: number) => {
    const p = P(u, v);
    a.set(...P(u + 2 * e, v)).sub(b.set(...P(u - 2 * e, v)));
    b.set(...P(u, v + 2 * e)).sub(c.set(...P(u, v - 2 * e)));
    a.cross(b).normalize();
    if (a.dot(face) < 0) a.negate();
    out.pos.push(...p);
    out.nrm.push(a.x, a.y, a.z);
    return out.pos.length / 3 - 1;
  };
  const node = new Int32Array(U.length).fill(-1);
  const at = (k: number) => (node[k] < 0 ? (node[k] = put(U[k], V[k])) : node[k]);
  // the mesh follows the edges of the pressing as well as the edge of the panel: flange, foot, middle and top of the wall
  const levels = [0, -flange, -flange - wall / 2, -flange - wall];
  const cut = new Map<number, number>();
  const cross = (k: number, l: number, m: number) => {
    const key = (Math.min(k, l) * U.length + Math.max(k, l)) * 4 + m;
    let q = cut.get(key);
    if (q === undefined) {
      const t = (S[k] - levels[m]) / (S[k] - S[l]);
      cut.set(key, (q = put(U[k] + t * (U[l] - U[k]), V[k] + t * (V[l] - V[k]))));
    }
    return q;
  };
  // walk round a cell: [vertex, upper and lower band it belongs to]
  const ring: Array<[number, number, number]> = [];
  const band = (s: number) => {
    let b = 0;
    while (b < levels.length && s <= levels[b]) b++;
    return b; // 0 outside, 1 flange, 2 and 3 wall, 4 bottom
  };
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const q = [j * W + i, j * W + i + 1, (j + 1) * W + i + 1, (j + 1) * W + i];
      const b = q.map((k) => band(S[k]));
      const hi = Math.max(...b);
      if (hi === 0 || q.every((k) => S[k] >= 0)) continue;
      if (hi === Math.min(...b)) {
        const [m, n, o1, p] = q.map(at);
        out.idx.push(m, n, o1, m, o1, p);
        continue;
      }
      ring.length = 0;
      for (let k = 0; k < 4; k++) {
        const [m, n, bm, bn] = [q[k], q[(k + 1) % 4], b[k], b[(k + 1) % 4]];
        if (bm > 0) ring.push([at(m), bm, S[m] === levels[bm - 1] ? bm - 1 : bm]);
        if (bn > bm) for (let l = bm; l < bn; l++) S[n] !== levels[l] && ring.push([cross(m, n, l), l + 1, l]);
        else for (let l = bm - 1; l >= bn; l--) S[m] !== levels[l] && ring.push([cross(m, n, l), l + 1, l]);
      }
      for (let l = 1; l <= hi; l++) {
        const poly = ring.filter((r) => r[1] === l || r[2] === l);
        for (let k = 1; k + 1 < poly.length; k++) out.idx.push(poly[0][0], poly[k][0], poly[k + 1][0]);
      }
    }
  return out;
}

/** The same part on the other side of the car. */
export function mirrored(s: Sheet): Sheet {
  const flip = (a: number[]) => a.map((x, i) => (i % 3 === 1 ? -x : x));
  const idx: number[] = [];
  for (let i = 0; i < s.idx.length; i += 3) idx.push(s.idx[i], s.idx[i + 2], s.idx[i + 1]);
  return { pos: flip(s.pos), nrm: flip(s.nrm), idx };
}

export function geometry(s: Sheet): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(s.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(s.nrm, 3));
  g.setIndex(s.idx);
  return g;
}

/** Points along a smooth curve through the given ones, evenly spaced. */
export function along(line: P3[], step: number): THREE.Vector3[] {
  const c = new THREE.CatmullRomCurve3(line.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
  const n = Math.max(2, Math.ceil(c.getLength() / step));
  return c.getSpacedPoints(n);
}

/**
 * Closed box section with rounded corners along a smooth line: w across, h high, `r` corner radius; `scale` changes the
 * section along the line (0…1), `lip` adds the welding flanges. Fine enough along its length to buckle.
 */
export function section(line: P3[], w: number, h: number, o: { r?: number; step?: number; scale?: (t: number) => [number, number]; lip?: number; lipAt?: number; flat?: boolean } = {}): THREE.BufferGeometry {
  const pts = o.flat ? line.map((p) => new THREE.Vector3(...p)) : along(line, o.step ?? 0.045);
  const N = pts.length;
  const r = Math.min(o.r ?? 0.012, w / 2.2, h / 2.2);
  const ring: Array<[number, number, number, number]> = [];
  for (const [sx, sy, a0] of [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]])
    for (const a of [0, 45, 90]) {
      const t = ((a0 + a) * Math.PI) / 180;
      ring.push([sx * (w / 2 - r) + r * Math.cos(t), sy * (h / 2 - r) + r * Math.sin(t), Math.cos(t), Math.sin(t)]);
    }
  const s: Sheet = { pos: [], nrm: [], idx: [] };
  const M = ring.length;
  let ref: THREE.Vector3 | null = null;
  const frames = pts.map((p, k) => {
    const t = pts[Math.min(N - 1, k + 1)].clone().sub(pts[Math.max(0, k - 1)]).normalize();
    // the frame is carried along, so that the section does not flip where the line stands upright
    const first: THREE.Vector3 = ref ?? new THREE.Vector3().crossVectors(Math.abs(t.z) > 0.85 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1), t);
    const side = first.clone().addScaledVector(t, -first.dot(t)).normalize();
    ref = side;
    return { p, t, side, up: new THREE.Vector3().crossVectors(t, side) };
  });
  frames.forEach(({ p, side, up }, k) => {
    const [a, b] = o.scale?.(k / (N - 1)) ?? [1, 1];
    for (const [x, y, nx, ny] of ring) {
      const q = p.clone().addScaledVector(side, a * x).addScaledVector(up, b * y);
      const n = side.clone().multiplyScalar(nx).addScaledVector(up, ny).normalize();
      s.pos.push(q.x, q.y, q.z);
      s.nrm.push(n.x, n.y, n.z);
    }
    if (k < N - 1) for (let j = 0; j < M; j++) {
      const [q, e] = [k * M + j, k * M + ((j + 1) % M)];
      s.idx.push(q, q + M, e, e, q + M, e + M);
    }
  });
  for (const [k, g] of [[0, -1], [N - 1, 1]]) {
    const f = frames[k];
    const c = s.pos.length / 3;
    for (let j = 0; j < M; j++) {
      s.pos.push(...s.pos.slice(3 * (k * M + j), 3 * (k * M + j) + 3));
      s.nrm.push(g * f.t.x, g * f.t.y, g * f.t.z);
    }
    for (let j = 1; j + 1 < M; j++) s.idx.push(c, c + j, c + j + 1);
  }
  if (o.lip) {
    const b0 = (o.lipAt ?? -1) * (h / 2 - 0.002);
    for (const g of [1, -1]) {
      const c = s.pos.length / 3;
      frames.forEach(({ p, side, up }, k) => {
        const [a, b] = o.scale?.(k / (N - 1)) ?? [1, 1];
        for (const x of [w / 2 - 0.004, w / 2 + o.lip!]) {
          const q = p.clone().addScaledVector(side, g * a * x).addScaledVector(up, b * b0);
          s.pos.push(q.x, q.y, q.z);
          s.nrm.push(up.x, up.y, up.z);
        }
        if (k < N - 1) s.idx.push(c + 2 * k, c + 2 * k + 1, c + 2 * k + 2, c + 2 * k + 1, c + 2 * k + 3, c + 2 * k + 2);
      });
    }
  }
  return geometry(s);
}
