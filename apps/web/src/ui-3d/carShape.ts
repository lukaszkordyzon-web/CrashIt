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
      idx.push(a, b, c, b, d, c);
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
      if (flip) idx.push(ci, b, a);
      else idx.push(ci, a, b);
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
  /** Lower body with vertex colours (paint, black trim, wheel arches, grille). */
  body: THREE.BufferGeometry;
  /** Greenhouse with vertex colours (roof in paint, glass dark). */
  cabin: THREE.BufferGeometry | null;
  lights: Array<{ x: number; y: number; z: number; front: boolean; w: number; h: number }>;
  wheels: Array<{ x: number; y: number; r: number }>;
  mirrors: Array<{ x: number; y: number; z: number }>;
  grille: { x: number; z: number; w: number; h: number };
  plates: Array<{ x: number; z: number; front: boolean }>;
}

const TRIM = new THREE.Color('#1c1e21');
const ARCH = new THREE.Color('#08090a');
const GLASS = new THREE.Color('#1a2533');

/**
 * Parametric car body (lofted superellipse sections along a body-type side profile), scaled to the real
 * dimensions of the vehicle. Body frame: x forward, y left, z up. Dense enough for vertex-displacement crush.
 */
export function buildCarGeometry(v: VehicleParams, bodyColor: THREE.Color): CarGeometry {
  const p = profileOf(v);
  const H = v.height;
  const W = v.width;
  const L = v.length;
  const N = 96;
  const K = 36;
  const zc = p.clearance;
  const wr = v.wheelRadius ?? p.wheelRadius;
  const wheelX = [v.lf, -v.lr];
  const rings: number[][][] = [];
  const cols: number[][][] = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const x = xAt(v, u);
    // rounded bumpers: sections shrink smoothly over the last ~15 cm at both ends
    const dEnd = Math.min(u, 1 - u) * L;
    const e = Math.min(1, dEnd / 0.16);
    const round = Math.sqrt(Math.max(0, 1 - (1 - e) * (1 - e)));
    const zb = profileAt(p.belt, u, p.belt[0][1]) * H;
    const a = ((widthFactor(p, u) * W) / 2) * (0.62 + 0.38 * round);
    const zLow = zc + (1 - round) * 0.08;
    const zTop = zb - (1 - round) * 0.06;
    const zm = (zLow + zTop) / 2;
    const b = (zTop - zLow) / 2;
    const ring: number[][] = [];
    const col: number[][] = [];
    for (let k = 0; k < K; k++) {
      const [cy, sz] = se((2 * Math.PI * k) / K - Math.PI / 2, 5);
      const y = a * cy * (sz < 0 ? 0.95 : 1);
      const z = zm + b * sz;
      ring.push([x, y, z]);
      let c = bodyColor;
      if (z < zc + 0.13 || ((u > 0.975 || u < 0.02) && z < zm - b * 0.2)) c = TRIM;
      for (const wx of wheelX) if ((x - wx) ** 2 + (z - wr) ** 2 < (wr + 0.06) ** 2 && Math.abs(y) > a * 0.8) c = ARCH;
      col.push([c.r, c.g, c.b]);
    }
    rings.push(ring);
    cols.push(col);
  }
  const body = loft(rings, cols);

  // Greenhouse where the roof is above the belt line.
  const r0 = p.roof[0][0];
  const r1 = p.roof[p.roof.length - 1][0];
  const M = 56;
  const gRings: number[][][] = [];
  const gCols: number[][][] = [];
  for (let i = 0; i <= M; i++) {
    const u = r0 + ((r1 - r0) * i) / M;
    const x = xAt(v, u);
    const zb = profileAt(p.belt, u, 0) * H - 0.02;
    const zt = Math.max(zb + 0.005, profileAt(p.roof, u, zb / H) * H);
    const a = (widthFactor(p, u) * W * 0.93) / 2;
    const ring: number[][] = [];
    const cols2: number[][] = [];
    const pillar = i <= 1 || i >= M - 1;
    for (let k = 0; k < K; k++) {
      const [cy, sz] = se((2 * Math.PI * k) / K - Math.PI / 2, 3);
      const z = zb + ((sz + 1) / 2) * (zt - zb);
      const f = (z - zb) / Math.max(1e-6, zt - zb);
      const y = a * cy * (1 - (1 - p.tumble) * f);
      ring.push([x, y, z]);
      // roof skin in paint (top of the section, only where the roof is high), glass elsewhere
      const roof = (sz > 0.9 && zt > H * 0.93) || pillar;
      const c = roof ? bodyColor : GLASS;
      cols2.push([c.r, c.g, c.b]);
    }
    gRings.push(ring);
    gCols.push(cols2);
  }
  const cabin = r1 > r0 ? loft(gRings, gCols) : null;

  const f = cogToFront(v);
  const r = -cogToRear(v);
  const zl = profileAt(p.belt, 0.97, 0.6) * H - 0.1;
  const zt = profileAt(p.belt, 0.03, 0.6) * H - 0.1;
  const lights = [
    { x: f - 0.09, y: W * 0.33, z: zl, front: true, w: 0.36, h: 0.09 },
    { x: f - 0.09, y: -W * 0.33, z: zl, front: true, w: 0.36, h: 0.09 },
    { x: r + 0.06, y: W * 0.36, z: zt, front: false, w: 0.3, h: 0.1 },
    { x: r + 0.06, y: -W * 0.36, z: zt, front: false, w: 0.3, h: 0.1 },
  ];
  const ht = v.track / 2;
  const wheels = [
    { x: v.lf, y: ht, r: wr },
    { x: v.lf, y: -ht, r: wr },
    { x: -v.lr, y: ht, r: wr },
    { x: -v.lr, y: -ht, r: wr },
  ];
  const mx = xAt(v, r1) - 0.1;
  const mz = profileAt(p.belt, r1, 0.6) * H + 0.04;
  const mirrors = [
    { x: mx, y: (widthFactor(p, r1) * W) / 2 + 0.06, z: mz },
    { x: mx, y: -(widthFactor(p, r1) * W) / 2 - 0.06, z: mz },
  ];
  const grille = { x: f - 0.04, z: zc + 0.28, w: W * 0.42, h: 0.16 };
  const plates = [
    { x: f - 0.02, z: zc + 0.16, front: true },
    { x: r + 0.02, z: zc + 0.32, front: false },
  ];
  return { body, cabin, lights, wheels, mirrors, grille, plates };
}
