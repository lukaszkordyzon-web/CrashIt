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
  /** Lamps, grille and intakes: thin shells fitted onto the body surface. */
  lamps: Array<{ geom: THREE.BufferGeometry; mat: LampMat }>;
}

export type LampMat = 'housing' | 'drl' | 'beam' | 'tail' | 'tailLed' | 'grille' | 'intake' | 'indicator';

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
  const K = 64;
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
  const N = 160;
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

  // cross-section exponent: high = flat sides / flat bonnet with tight radii (vans are boxes)
  const NX = v.bodyType === 'van' ? 10 : 6.5;
  // section of the lower body at station u: centre x, half width a, centre height zm, half height b
  const section = (u: number) => {
    const x = xAt(v, u);
    const dEnd = Math.min(u, 1 - u) * L;
    // only the last few centimetres of the bumper roll under / over; the plan-view corners come from widthFactor
    const e = Math.min(1, dEnd / 0.07);
    const round = Math.sqrt(Math.max(0, 1 - (1 - e) * (1 - e)));
    const zb = profileAt(p.belt, u, p.belt[0][1]) * H;
    const a = ((widthFactor(p, u) * W) / 2) * (0.9 + 0.1 * round);
    const zLow = zc + (1 - round) * 0.05;
    const zTop = zb - (1 - round) * 0.03;
    return { x, a, zm: (zLow + zTop) / 2, b: (zTop - zLow) / 2 };
  };
  const rings: number[][][] = [];
  const ringA: number[] = [];
  const secs = stations.map(section);
  for (const sc of secs) {
    const { x, a, zm, b } = sc;
    const ring: number[][] = [];
    for (let k = 0; k < K; k++) {
      const [cy, sz] = se((2 * Math.PI * k) / K - Math.PI / 2, NX);
      // tumblehome above the shoulder, slight tuck under the sill
      let y = a * cy * (sz < -0.7 ? 1 - 0.1 * (-sz - 0.7) : 1) * (sz > 0.45 ? 1 - 0.07 * (sz - 0.45) : 1);
      const z = zm + b * sz;
      // wheel well: pull the side skin in behind the tyre
      if (Math.abs(y) > a * 0.55 && inWell(x, z)) y = Math.sign(y) * Math.min(Math.abs(y), ht - 0.13);
      ring.push([x, y, z]);
    }
    rings.push(ring);
    ringA.push(a);
  }
  /** Body surface x at (y, z) on the front (+1) or rear (−1) end; null when (y, z) is outside the body. */
  const inside = (q: { a: number; zm: number; b: number }, y: number, z: number) => Math.abs(y / q.a) ** NX + Math.abs((z - q.zm) / q.b) ** NX <= 1;
  const surfaceX = (y: number, z: number, end: 1 | -1): number | null => {
    const n = secs.length;
    const mid = Math.floor(n / 2);
    let prev = end > 0 ? n - 1 : 0;
    for (let k = 0; k <= mid; k++) {
      const i = end > 0 ? n - 1 - k : k;
      if (inside(secs[i], y, z)) {
        if (k === 0) return secs[i].x;
        // bisect between the outside station and this one
        let lo = 0;
        let hi = 1;
        const A = secs[prev];
        const B = secs[i];
        const lerp = (f: number) => ({ a: A.a + (B.a - A.a) * f, zm: A.zm + (B.zm - A.zm) * f, b: A.b + (B.b - A.b) * f });
        for (let it = 0; it < 18; it++) {
          const f = (lo + hi) / 2;
          if (inside(lerp(f), y, z)) hi = f;
          else lo = f;
        }
        return A.x + (B.x - A.x) * hi;
      }
      prev = i;
    }
    return null;
  };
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
      // lower rear valance and front splitter in black plastic
      if (dr < 0.1 && z < zc + 0.16) return BODY.trim;
      if (df < 0.08 && z < zc + 0.06) return BODY.trim;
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
  // ---- lamps, grille and intakes: grids projected onto the front / rear surface, slightly proud of the skin
  const hw = W / 2;
  const lamps: CarGeometry['lamps'] = [];
  const shell = (end: 1 | -1, y0: number, y1: number, zr: (f: number) => [number, number], off: number, mat: LampMat, mirror = true, nS = 14, nT = 4) => {
    for (const sg of mirror ? [1, -1] : [1]) {
      const pos: number[] = [];
      const idx: number[] = [];
      let ok = true;
      for (let i = 0; i <= nS; i++) {
        const f = i / nS;
        const y = y0 + (y1 - y0) * f;
        const [za, zb] = zr(f);
        for (let j = 0; j <= nT; j++) {
          const z = za + ((zb - za) * j) / nT;
          const x = surfaceX(y, z, end);
          if (x === null) {
            ok = false;
            break;
          }
          pos.push(x + end * off, sg * y, z);
        }
        if (!ok) break;
      }
      if (!ok) continue;
      for (let i = 0; i < nS; i++)
        for (let j = 0; j < nT; j++) {
          const a = i * (nT + 1) + j;
          const b = a + nT + 1;
          // outward-facing winding for each end and side
          if ((end > 0) === (sg > 0)) idx.push(a, b, a + 1, b, b + 1, a + 1);
          else idx.push(a, a + 1, b, b, a + 1, b + 1);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      lamps.push({ geom: g, mat });
    }
  };
  const tall = v.bodyType === 'van' || v.bodyType === 'suv';
  // headlamps: wedge-shaped, top edge sweeping up towards the corner, wrapping round it
  const hIn = 0.4 * hw;
  const hOut = 0.95 * hw;
  const hh = tall ? 0.13 : 0.1;
  shell(1, hIn, hOut, (f) => [zH - hh * (0.55 - 0.25 * f), zH + hh * (0.45 + 0.1 * f)], 0.006, 'housing');
  // daytime-running LED strip along the top edge
  shell(1, hIn + 0.01, hOut - 0.01, (f) => [zH + hh * (0.45 + 0.1 * f) - 0.024, zH + hh * (0.45 + 0.1 * f) - 0.01], 0.01, 'drl', true, 16, 1);
  // low-beam projector lens (on)
  shell(1, hIn + 0.05, hIn + 0.16, () => [zH - hh * 0.35, zH + hh * 0.2], 0.011, 'beam', true, 4, 3);
  // amber indicator at the outer end
  shell(1, hOut - 0.09, hOut - 0.015, (f) => [zH - hh * (0.3 - 0.1 * f), zH + hh * 0.15], 0.011, 'indicator', true, 3, 2);
  // grille between the lamps and the lower intake
  shell(1, 0, hIn - 0.04, (f) => [zc + (tall ? 0.3 : 0.24), zH + hh * (0.2 - 0.15 * f)], 0.005, 'grille', true, 6, 4);
  shell(1, 0, 0.62 * hw, (f) => [zc + 0.08, zc + 0.17 - 0.03 * f * f], 0.005, 'intake', true, 8, 2);
  // tail lamps: wide units wrapping round the rear corners, red LED contour inside
  const tIn = 0.45 * hw;
  const tOut = 0.96 * hw;
  const th = tall ? 0.16 : 0.1;
  shell(-1, tIn, tOut, (f) => [zT - th * 0.5, zT + th * (0.5 - 0.15 * f)], 0.006, 'tail');
  shell(-1, tIn + 0.02, tOut - 0.01, (f) => [zT + th * (0.5 - 0.15 * f) - 0.03, zT + th * (0.5 - 0.15 * f) - 0.015], 0.01, 'tailLed', true, 16, 1);
  shell(-1, tIn + 0.02, tIn + 0.04 + 0.3 * (tOut - tIn), () => [zT - th * 0.4, zT - th * 0.3], 0.01, 'tailLed', true, 6, 1);

  return { body, cabin, wheels, mirrors, handles, plates, rails, lamps };
}
