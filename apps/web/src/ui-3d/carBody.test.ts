import { cogToFront, cogToRear } from '@crashit/physics-core';
import { toVehicleParams, VEHICLES } from '@crashit/vehicle-db';
import { describe, expect, it } from 'vitest';
import { carBody } from './carBody';
import { fieldFromDamage, FOLD_MAX, shatter } from './deformation';
import { crushAssembly, type SheetMesh, TEAR } from './sheet';

const bodies = [...new Set(VEHICLES.map((v) => v.body))].map((b) => VEHICLES.find((v) => v.body === b)!);

describe('carBody', () => {
  it.each(bodies.map((m) => [m.body, m] as const))('%s: matches the vehicle dimensions, symmetric width, finite geometry', (_, m) => {
    const v = toVehicleParams(m);
    const b = carBody(v);
    const paint = b.parts.filter((p) => p.mat === 'paint');
    expect(paint.length).toBeGreaterThan(0);
    const [lo, hi] = [
      [9, 9, 9],
      [-9, -9, -9],
    ];
    for (const p of paint) {
      const a = p.geom.attributes.position.array;
      for (let i = 0; i < a.length; i++) {
        const c = i % 3;
        if (!Number.isFinite(a[i])) throw new Error('not finite');
        // mirrors stick out of the width given in the registration document
        if (c === 1 && Math.abs(a[i]) > v.width / 2 + 0.02) continue;
        lo[c] = Math.min(lo[c], a[i]);
        hi[c] = Math.max(hi[c], a[i]);
      }
    }
    expect(Math.abs(hi[0] - cogToFront(v))).toBeLessThan(0.06);
    expect(Math.abs(lo[0] + cogToRear(v))).toBeLessThan(0.06);
    expect(Math.abs(hi[1] - v.width / 2)).toBeLessThan(0.05);
    expect(Math.abs(hi[1] + lo[1])).toBeLessThan(0.02);
    expect(Math.abs(hi[2] - v.height)).toBeLessThan(0.08);
    for (const w of b.wheels) expect(w.y).toBeCloseTo(Math.sign(w.y) * (v.track / 2), 1);
    for (const mat of ['glass', 'lens', 'tailLens', 'plate', 'interior', 'seat', 'steel', 'alloy', 'iron', 'cooler', 'spring', 'exhaust']) expect(b.parts.some((p) => p.mat === mat), mat).toBe(true);
  });
});

describe('crushAssembly', () => {
  const v = toVehicleParams(bodies[0]);
  // the front half only: the damage ends abruptly, as in an offset impact
  const field = fieldFromDamage(v, { face: 'front', center: 0.4, width: 0.9, depth: 0.45 } as Parameters<typeof fieldFromDamage>[1]);
  const src = carBody(v).parts.filter((p) => ['paint', 'iron', 'spring'].includes(p.mat));
  const meshes: SheetMesh[] = src.map((p) => ({ pos: Float32Array.from(p.geom.attributes.position.array), nrm: Float32Array.from(p.geom.attributes.normal.array), index: p.geom.index!.array, kind: p.mat === 'spring' ? 'hard' : 'sheet' }));
  const res = crushAssembly(field, meshes, v.height);
  const len = (q: ArrayLike<number>, d: Float32Array | null, i: number, j: number) => Math.hypot(...[0, 1, 2].map((c) => q[3 * i + c] + (d ? d[3 * i + c] : 0) - q[3 * j + c] - (d ? d[3 * j + c] : 0)));

  it('pushes the front in to about the peak of the crush field and leaves the rear alone', () => {
    const [m, r] = [meshes[src.findIndex((p) => p.mat === 'paint')], res[src.findIndex((p) => p.mat === 'paint')]!];
    let max = 0;
    for (let i = 0; i < m.pos.length; i += 3) {
      if (m.pos[i] < -0.5) expect(Math.abs(r.delta[i])).toBeLessThan(1e-6);
      max = Math.max(max, -r.delta[i]);
    }
    expect(max).toBeGreaterThan(0.8 * field.peak);
    expect(max).toBeLessThan(field.peak + FOLD_MAX);
  });
  it('does not stretch: what is left of the panels keeps its size, the rest is torn', () => {
    res.forEach((r, k) => {
      if (!r) return;
      const { pos, index } = meshes[k];
      let gone = 0;
      for (let t = 0; t < index.length; t += 3) {
        if (r.torn?.[t / 3]) {
          gone++;
          continue;
        }
        for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
          const [i, j] = [index[t + a], index[t + b]];
          if (len(pos, r.delta, i, j) > TEAR * len(pos, null, i, j) + 0.006) throw new Error(`${src[k].mat}: ${len(pos, null, i, j)} -> ${len(pos, r.delta, i, j)}`);
        }
      }
      expect(gone / (index.length / 3)).toBeLessThan(0.08);
    });
  });
  it('hard parts keep their shape', () => {
    const k = src.findIndex((p) => p.mat === 'spring');
    const { pos, index } = meshes[k];
    let moved = 0;
    for (let t = 0; t < index.length; t += 3) {
      const [i, j] = [index[t], index[t + 1]];
      expect(Math.abs(len(pos, res[k]!.delta, i, j) - len(pos, null, i, j))).toBeLessThan(1e-3);
      moved = Math.max(moved, -res[k]!.delta[3 * i]);
    }
    expect(moved).toBeGreaterThan(0.01);
  });
  it('keeps unit normals', () => {
    for (const r of res) for (let i = 0; r && i < r.normal.length; i += 3) if (Math.abs(Math.hypot(r.normal[i], r.normal[i + 1], r.normal[i + 2]) - 1) > 1e-3) throw new Error(`normal ${i / 3}`);
  });
});

describe('shatter', () => {
  it('removes a whole pane once any of it moves beyond the limit; laminated panes stay', () => {
    const tri = (x: number) => [x, 0, 1, x + 0.1, 0, 1, x, 0.1, 1];
    const pos = new Float32Array([...tri(0), ...tri(1), ...tri(2)]);
    const delta = new Float32Array(27);
    delta[0] = -0.1;
    delta[9] = -0.1;
    const s = shatter(pos, [0, 1, 2, 3, 4, 5, 6, 7, 8], delta, 0.05, (x) => x > 0.9 && x < 1.5);
    expect(s.broken).toBe(1);
    expect(s.index).toEqual([3, 4, 5, 6, 7, 8]);
    expect(s.laminated).toEqual([3, 4, 5]);
  });
});
