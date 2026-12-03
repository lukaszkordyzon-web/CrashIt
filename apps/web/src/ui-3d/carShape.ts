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

/** Material slots of the lower body. */
export const BODY = { paint: 0, trim: 1, well: 2, head: 3, tail: 4, seam: 5, grille: 6 } as const;
/** Material slots of the greenhouse. */
export const CABIN = { paint: 0, glass: 1, trim: 2 } as const;

/**
 * Loft rings (K points each) into a closed BufferGeometry with end caps; every quad / cap triangle gets a material
 * slot from `cls` and the index buffer is sorted into one draw group per slot.
 */
function loft(rings: number[][][], cls: (tri: number[][], quad: { i: number; k: number } | null) => number, slots: number): THREE.BufferGeometry {
  const K = rings[0].length;
  const pos: number[] = [];
  rings.forEach((ring) => ring.forEach((p) => pos.push(p[0], p[1], p[2])));
  const buckets: number[][] = Array.from({ length: slots }, () => []);
  const P = (n: number) => [pos[3 * n], pos[3 * n + 1], pos[3 * n + 2]];
  for (let i = 0; i < rings.length - 1; i++) {
    for (let k = 0; k < K; k++) {
      const a = i * K + k;
      const b = i * K + ((k + 1) % K);
      const c = (i + 1) * K + k;
      const d = (i + 1) * K + ((k + 1) % K);
      const s = cls([P(a), P(b), P(c), P(d)], { i, k });
      buckets[s].push(a, b, c, b, d, c);
    }
  }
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
    for (let k = 0; k < K; k++) {
      const a = ri * K + k;
      const b = ri * K + ((k + 1) % K);
      const s = cls([P(ci), P(a), P(b)], null);
      if (flip) buckets[s].push(ci, b, a);
      else buckets[s].push(ci, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const idx: number[] = [];
  buckets.forEach((b, s) => {
    g.addGroup(idx.length, b.length, s);
    for (const n of b) idx.push(n);
  });
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const centroid = (pts: number[][]) => {
  const n = pts.length;
  return [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n, pts.reduce((s, p) => s + p[2], 0) / n];
};

export interface CarGeometry {
  /** Lower body, groups = BODY slots. */
  body: THREE.BufferGeometry;
  /** Greenhouse, groups = CABIN slots. */
  cabin: THREE.BufferGeometry | null;
  wheels: Array<{ x: number; y: number; r: number }>;
  mirrors: Array<{ x: number; y: number; z: number }>;
  handles: Array<{ x: number; y: number; z: number }>;
  plates: Array<{ x: number; z: number; front: boolean }>;
  /** Roof rails (SUV, estate): x0, x1, z, |y|. */
  rails: { x0: number; x1: number; z: number; y: number } | null;
}

/**
 * Parametric car body (lofted superellipse sections along a body-type side profile) at the real dimensions of the
 * vehicle, with recessed wheel wells, door shut lines, lamps and grille shaped into the surface. Body frame:
 * x forward, y left, z up. Dense enough for vertex-displacement crush.
 */
export function buildCarGeometry(v: VehicleParams): CarGeometry {
  const p = profileOf(v);
  const H = v.height;
  const W = v.width;
  const L = v.length;
  const K = 40;
  const NE = 5;
  const zc = p.clearance;
  const wr = v.wheelRadius ?? p.wheelRadius;
  const ht = v.track / 2;
  const wheelX = [v.lf, -v.lr];
  const xf = cogToFront(v);
  const xr = -cogToRear(v);
  const r0 = p.roof[0][0];
  const r1 = p.roof[p.roof.length - 1][0];
  const fourDoor = v.bodyType !== 'van' && v.bodyType !== 'city';

  // door shut lines (x positions) — front door starts just behind the A-pillar base
  const xA = xAt(v, r1) - 0.04;
  const seams = [xA, xA - 1.05];
  if (fourDoor && xA - 1.95 > -v.lr + wr * 0.6) seams.push(xA - 1.95);
  const gap = 0.0045;

  // ring stations: uniform + a pair around every shut line
  const us = new Set<number>();
  const N = 120;
  for (let i = 0; i <= N; i++) us.add(i / N);
  for (const s of seams) {
    const u = (s - xr) / L;
    us.add(u - gap / L);
    us.add(u + gap / L);
  }
  const stations = [...us].sort((a, b) => a - b);

  const zH = profileAt(p.belt, 0.97, 0.6) * H - 0.13; // headlight level
  const zT = profileAt(p.belt, 0.03, 0.6) * H - 0.12; // tail-light level
  const inWell = (x: number, z: number) => wheelX.some((wx) => (x - wx) ** 2 + (z - wr) ** 2 < (wr + 0.075) ** 2);

  const rings: number[][][] = [];
  const ringA: number[] = [];
  for (const u of stations) {
    const x = xAt(v, u);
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
    for (let k = 0; k < K; k++) {
      const [cy, sz] = se((2 * Math.PI * k) / K - Math.PI / 2, NE);
      let y = a * cy * (sz < 0 ? 0.96 : 1) * (sz > 0.6 ? 1 - 0.05 * (sz - 0.6) : 1); // slight shoulder
      const z = zm + b * sz;
      // wheel well: pull the side skin in behind the tyre
      if (Math.abs(y) > a * 0.55 && inWell(x, z)) y = Math.sign(y) * Math.min(Math.abs(y), ht - 0.13);
      ring.push([x, y, z]);
    }
    rings.push(ring);
    ringA.push(a);
  }
  const aAt = (x: number) => {
    const u = Math.min(1, Math.max(0, (x - xr) / L));
    return ((widthFactor(p, u) * W) / 2) * 0.98;
  };

  const body = loft(
    rings,
    (tri, q) => {
      const [x, y, z] = centroid(tri);
      const ay = Math.abs(y);
      const a = q ? ringA[q.i] : aAt(x);
      const df = xf - x;
      const dr = x - xr;
      const wellCount = tri.filter((pt) => Math.abs(pt[1]) < ht - 0.12 && inWell(pt[0], pt[2])).length;
      if (wellCount >= 2) return BODY.well;
      if (q && tri.length === 4) {
        const x0 = Math.min(tri[0][0], tri[2][0]);
        const x1 = Math.max(tri[0][0], tri[2][0]);
        const isSeam = seams.some((s) => x0 >= s - gap - 1e-6 && x1 <= s + gap + 1e-6);
        const zb = profileAt(p.belt, (x - xr) / L, 0.6) * H;
        if (isSeam && ay > a * 0.8 && z > zc + 0.1 && z < zb - 0.015 && !inWell(x, z)) return BODY.seam;
      }
      if (z < zc + 0.075 || (ay > a * 0.85 && z < zc + 0.12)) return BODY.trim;
      if (df < 0.42 && ay > a * 0.42 && ay < a * 0.97 && z > zH - 0.055 && z < zH + 0.04) return BODY.head;
      if (df < 0.12 && ay < a * 0.4 && z > zc + 0.19 && z < zH + 0.02) return BODY.grille;
      if (df < 0.12 && ay < a * 0.62 && z > zc + 0.06 && z < zc + 0.15) return BODY.grille;
      if (dr < 0.3 && ay > a * 0.5 && z > zT - 0.06 && z < zT + 0.045) return BODY.tail;
      if (dr < 0.12 && z < zc + 0.2) return BODY.trim;
      return BODY.paint;
    },
    7,
  );

  // Greenhouse where the roof is above the belt line.
  const M = 60;
  const gRings: number[][][] = [];
  const gInfo: Array<{ zb: number; zt: number; high: boolean }> = [];
  for (let i = 0; i <= M; i++) {
    const u = r0 + ((r1 - r0) * i) / M;
    const x = xAt(v, u);
    const zb = profileAt(p.belt, u, 0) * H - 0.02;
    const zt = Math.max(zb + 0.005, profileAt(p.roof, u, zb / H) * H);
    const a = (widthFactor(p, u) * W * 0.93) / 2;
    const ring: number[][] = [];
    for (let k = 0; k < K; k++) {
      const [cy, sz] = se((2 * Math.PI * k) / K - Math.PI / 2, 3.2);
      const z = zb + ((sz + 1) / 2) * (zt - zb);
      const f = (z - zb) / Math.max(1e-6, zt - zb);
      ring.push([x, a * cy * (1 - (1 - p.tumble) * f), z]);
    }
    gRings.push(ring);
    gInfo.push({ zb, zt, high: zt > H * 0.93 });
  }
  const xB = seams[1] + 0.02;
  const cabin =
    r1 > r0
      ? loft(
          gRings,
          (tri, q) => {
            if (!q) return CABIN.paint;
            const g = gInfo[q.i];
            const [x, y, z] = centroid(tri);
            const f = (z - g.zb) / Math.max(1e-6, g.zt - g.zb);
            const t = (2 * Math.PI * (q.k + 0.5)) / K - Math.PI / 2;
            const fromTop = Math.abs(((((t - Math.PI / 2 + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI); // 0 at the top
            const side = fromTop > 0.75;
            if (q.i === 0 || q.i >= M - 1) return CABIN.paint;
            if (f < 0.07) return CABIN.trim; // window seal line
            if (g.high && fromTop < 0.6) return CABIN.paint; // roof skin
            if (fromTop >= 0.6 && fromTop < 0.82 && (g.high || f > 0.35)) return CABIN.paint; // A/C pillars, roof edge
            if (side && Math.abs(x - xB) < 0.05 && g.high) return CABIN.trim; // B-pillar (gloss black)
            void y;
            return CABIN.glass;
          },
          3,
        )
      : null;

  const wheels = [
    { x: v.lf, y: ht, r: wr },
    { x: v.lf, y: -ht, r: wr },
    { x: -v.lr, y: ht, r: wr },
    { x: -v.lr, y: -ht, r: wr },
  ];
  const mx = xAt(v, r1) - 0.12;
  const mz = profileAt(p.belt, r1, 0.6) * H + 0.05;
  const mirrors = [
    { x: mx, y: (widthFactor(p, r1) * W) / 2 + 0.07, z: mz },
    { x: mx, y: -(widthFactor(p, r1) * W) / 2 - 0.07, z: mz },
  ];
  const handles: CarGeometry['handles'] = [];
  for (let s = 1; s < seams.length; s++) {
    const hx = seams[s] + 0.2;
    const hz = profileAt(p.belt, (hx - xr) / L, 0.6) * H - 0.08;
    const hy = aAt(hx) * 1.0 + 0.004;
    handles.push({ x: hx, y: hy, z: hz }, { x: hx, y: -hy, z: hz });
  }
  const plates = [
    { x: xf + 0.005, z: zc + 0.17, front: true },
    { x: xr - 0.005, z: zT - 0.2, front: false },
  ];
  const rails = v.bodyType === 'suv' || v.bodyType === 'kombi' ? { x0: xAt(v, r0) + 0.25, x1: xAt(v, r1) - 0.45, z: H + 0.01, y: (W * 0.93 * p.tumble) / 2 - 0.06 } : null;
  return { body, cabin, wheels, mirrors, handles, plates, rails };
}
