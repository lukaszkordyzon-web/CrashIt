import * as THREE from 'three';
import { type Dent, pedsOf } from '../pedestrian';
import type { SimOutcome } from '@crashit/physics-core';

/** Dents that people left on car i of a free run. */
export const dentsOn = (o: SimOutcome | undefined, i: number): Dent[] => (o ? pedsOf(o).flatMap((p) => p.hit?.dents ?? []).filter((d) => d.car === i) : []);

/** How much of a dent there is at time t: it takes a few hundredths of a second. */
export const dentAt = (d: Dent, t: number) => Math.max(0, Math.min(1, (t - d.t + 0.01) / 0.035));

/** Share of the depth at a point: a shallow bowl, uneven as buckled sheet is. */
const bowl = (d: Dent, x: number, y: number, z: number) => {
  const q = ((x - d.x) ** 2 + (y - d.y) ** 2 / 1.35 + (z - d.z) ** 2) / d.radius ** 2;
  if (q >= 1) return 0;
  const uneven = d.web ? 1 : 1 + 0.16 * Math.sin(23 * x + 9 * y + 40 * d.x) + 0.12 * Math.sin(31 * y - 12 * x + 50 * d.y);
  return (1 - q) ** 2 * uneven;
};

/** Vertices a dent moves (k: index of the vertex; d, n: change of place and normal once the dent is there). */
export interface Moved {
  dent: Dent;
  k: Uint32Array;
  d: Float32Array;
  n: Float32Array;
}
export function pressed(d: Dent, pos: ArrayLike<number>, nrm: ArrayLike<number>): Moved | null {
  const ks: number[] = [];
  const ds: number[] = [];
  const ns: number[] = [];
  const e = 0.01;
  const R = d.radius * 1.2;
  for (let i = 0; i < pos.length; i += 3) {
    const [x, y, z] = [pos[i], pos[i + 1], pos[i + 2]];
    if (Math.abs(x - d.x) > R || Math.abs(y - d.y) > R || Math.abs(z - d.z) > R) continue;
    const a = bowl(d, x, y, z);
    if (a <= 0) continue;
    ks.push(i / 3);
    const g = [bowl(d, x + e, y, z) - a, bowl(d, x, y + e, z) - a, bowl(d, x, y, z + e) - a].map((q) => (q / e) * d.depth);
    const N = [nrm[i], nrm[i + 1], nrm[i + 2]];
    const f = g[0] * N[0] + g[1] * N[1] + g[2] * N[2];
    const s = N[0] * d.n[0] + N[1] * d.n[1] + N[2] * d.n[2];
    for (let c = 0; c < 3; c++) {
      ds.push(-d.n[c] * a * d.depth);
      ns.push((g[c] - f * N[c]) * s);
    }
  }
  return ks.length ? { dent: d, k: Uint32Array.from(ks), d: Float32Array.from(ds), n: Float32Array.from(ns) } : null;
}

/** Web of cracks round the place of the strike, over the triangles of the glass it lies on (shares their vertices). */
export function webOn(d: Dent, glass: THREE.BufferGeometry, pos: ArrayLike<number>): THREE.BufferGeometry | null {
  const I = glass.index?.array;
  if (!I || !d.web) return null;
  const up = new THREE.Vector3(-d.n[2], 0, d.n[0]).normalize(); // along the glass, towards the roof
  const own: number[] = [];
  const P = (k: number) => new THREE.Vector3(pos[3 * k] - d.x, pos[3 * k + 1] - d.y, pos[3 * k + 2] - d.z);
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [P(I[t]), P(I[t + 1]), P(I[t + 2])];
    const m = a.clone().add(b).add(c).multiplyScalar(1 / 3);
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    // the windscreen only: not the side windows, not the far side
    if (Math.abs(n.x * d.n[0] + n.y * d.n[1] + n.z * d.n[2]) < 0.6 || Math.abs(m.x * d.n[0] + m.y * d.n[1] + m.z * d.n[2]) > 0.16) continue;
    own.push(I[t], I[t + 1], I[t + 2]);
  }
  if (!own.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', glass.attributes.position);
  g.setAttribute('normal', glass.attributes.normal);
  const uv = new Float32Array((pos.length / 3) * 2);
  for (let k = 0; k < pos.length / 3; k++) {
    const q = P(k);
    uv[2 * k] = 0.5 + q.y / (1.2 * d.web);
    uv[2 * k + 1] = 0.5 + q.dot(up) / (1.2 * d.web);
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(own);
  return g;
}
