import { type BodyProfile, BODY_PROFILES, profileAt, widthFactor } from '@crashit/vehicle-db';
import { cogToFront, cogToRear, type VehicleParams } from '@crashit/physics-core';
import * as THREE from 'three';

export const profileOf = (v: VehicleParams): BodyProfile => BODY_PROFILES[(v.bodyType as keyof typeof BODY_PROFILES) ?? 'hatchback'] ?? BODY_PROFILES.hatchback;

/** Body-frame x of normalised station u ∈ [0,1] (rear → front). */
const xAt = (v: VehicleParams, u: number) => -cogToRear(v) + u * v.length;

/** Superellipse ring point. */
function se(t: number, n: number): [number, number] {
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [Math.sign(c) * Math.abs(c) ** (2 / n), Math.sign(s) * Math.abs(s) ** (2 / n)];
}

/** Loft rings (each ring = K points) into a closed BufferGeometry with end caps. */
function loft(rings: number[][][], colors?: number[][][]): THREE.BufferGeometry {
  const K = rings[0].length;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  rings.forEach((ring, i) =>
    ring.forEach((p, k) => {
      pos.push(p[0], p[1], p[2]);
      if (colors) col.push(...colors[i][k]);
    }),
  );
  for (let i = 0; i < rings.length - 1; i++) {
    for (let k = 0; k < K; k++) {
      const a = i * K + k;
      const b = i * K + ((k + 1) % K);
      const c = (i + 1) * K + k;
      const d = (i + 1) * K + ((k + 1) % K);
      idx.push(a, c, b, b, c, d);
    }
  }
  // caps (fan around centroid)
  for (const [ri, flip] of [
    [0, true],
    [rings.length - 1, false],
  ] as Array<[number, boolean]>) {
    const ring = rings[ri];
    const cx = ring.reduce((s, p) => s + p[0], 0) / K;
    const cy = ring.reduce((s, p) => s + p[1], 0) / K;
    const cz = ring.reduce((s, p) => s + p[2], 0) / K;
    const ci = pos.length / 3;
    pos.push(cx, cy, cz);
    if (colors) col.push(...colors[ri][0]);
    for (let k = 0; k < K; k++) {
      const a = ri * K + k;
      const b = ri * K + ((k + 1) % K);
      if (flip) idx.push(ci, a, b);
      else idx.push(ci, b, a);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export interface CarGeometry {
  body: THREE.BufferGeometry;
  cabin: THREE.BufferGeometry | null;
  lights: Array<{ x: number; y: number; z: number; front: boolean }>;
  wheels: Array<{ x: number; y: number; r: number }>;
}

/**
 * Parametric car body (lofted superellipse sections along a body-type side profile), scaled to the real
 * dimensions of the vehicle. Body frame: x forward, y left, z up. Dense enough for vertex-displacement crush.
 */
export function buildCarGeometry(v: VehicleParams, bodyColor: THREE.Color): CarGeometry {
  const p = profileOf(v);
  const H = v.height;
  const W = v.width;
  const N = 72;
  const K = 28;
  const zc = p.clearance;
  const rings: number[][][] = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const x = xAt(v, u);
    const zb = profileAt(p.belt, u, p.belt[0][1]) * H;
    const a = (widthFactor(p, u) * W) / 2;
    const zm = (zc + zb) / 2;
    const b = (zb - zc) / 2;
    const ring: number[][] = [];
    for (let k = 0; k < K; k++) {
      const [cy, sz] = se((2 * Math.PI * k) / K - Math.PI / 2, 4.5);
      ring.push([x, a * cy * (sz < 0 ? 0.94 : 1), zm + b * sz]);
    }
    rings.push(ring);
  }
  const body = loft(rings);

  // Greenhouse where the roof is above the belt line.
  const r0 = p.roof[0][0];
  const r1 = p.roof[p.roof.length - 1][0];
  const M = 48;
  const gRings: number[][][] = [];
  const gCols: number[][][] = [];
  const glass = new THREE.Color('#2b3b4f');
  for (let i = 0; i <= M; i++) {
    const u = r0 + ((r1 - r0) * i) / M;
    const x = xAt(v, u);
    const zb = profileAt(p.belt, u, 0) * H - 0.02;
    const zt = Math.max(zb + 0.005, profileAt(p.roof, u, zb / H) * H);
    const a = (widthFactor(p, u) * W * 0.95) / 2;
    const ring: number[][] = [];
    const cols: number[][] = [];
    for (let k = 0; k < K; k++) {
      const [cy, sz] = se((2 * Math.PI * k) / K - Math.PI / 2, 3);
      const z = zb + ((sz + 1) / 2) * (zt - zb);
      const f = (z - zb) / Math.max(1e-6, zt - zb);
      const y = a * cy * (1 - (1 - p.tumble) * f);
      ring.push([x, y, z]);
      // Roof panel in body colour, windows dark.
      const roof = f > 0.93 && Math.abs(y) < a * p.tumble * 0.9;
      const c = roof ? bodyColor : glass;
      cols.push([c.r, c.g, c.b]);
    }
    gRings.push(ring);
    gCols.push(cols);
  }
  const cabin = r1 > r0 ? loft(gRings, gCols) : null;

  const f = cogToFront(v);
  const r = -cogToRear(v);
  const zl = profileAt(p.belt, 0.97, 0.6) * H - 0.12;
  const zt = profileAt(p.belt, 0.02, 0.6) * H - 0.1;
  const lights = [
    { x: f - 0.04, y: W * 0.33, z: zl, front: true },
    { x: f - 0.04, y: -W * 0.33, z: zl, front: true },
    { x: r + 0.03, y: W * 0.37, z: zt, front: false },
    { x: r + 0.03, y: -W * 0.37, z: zt, front: false },
  ];
  const wr = v.wheelRadius ?? p.wheelRadius;
  const ht = v.track / 2;
  const wheels = [
    { x: v.lf, y: ht, r: wr },
    { x: v.lf, y: -ht, r: wr },
    { x: -v.lr, y: ht, r: wr },
    { x: -v.lr, y: -ht, r: wr },
  ];
  return { body, cabin, lights, wheels };
}

/** Top-view outline polygon (body frame) and greenhouse/roof polygons for 2D drawing. */
export function topView(v: VehicleParams, n = 40): { body: Array<[number, number]>; glass: Array<[number, number]>; roof: Array<[number, number]> } {
  const p = profileOf(v);
  const left: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    left.push([xAt(v, u), (widthFactor(p, u) * v.width) / 2]);
  }
  const body = [...left, ...left.slice().reverse().map(([x, y]) => [x, -y] as [number, number])];
  const r0 = p.roof[0][0];
  const r1 = p.roof[p.roof.length - 1][0];
  const g: Array<[number, number]> = [];
  const rf: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const u = r0 + ((r1 - r0) * i) / n;
    const hb = (widthFactor(p, u) * v.width * 0.95) / 2;
    g.push([xAt(v, u), hb * 0.93]);
    const zr = profileAt(p.roof, u, 0);
    if (zr > 0.95) rf.push([xAt(v, u), hb * p.tumble * 0.85]);
  }
  const mirror = (pts: Array<[number, number]>) => [...pts, ...pts.slice().reverse().map(([x, y]) => [x, -y] as [number, number])];
  return { body, glass: mirror(g), roof: rf.length > 1 ? mirror(rf) : [] };
}
