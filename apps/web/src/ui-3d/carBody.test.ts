import { cogToFront, cogToRear } from '@crashit/physics-core';
import { toVehicleParams, VEHICLES } from '@crashit/vehicle-db';
import { describe, expect, it } from 'vitest';
import { carBody } from './carBody';
import { crushSurface, fieldFromDamage, FOLD_MAX, shatter } from './deformation';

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
    for (const mat of ['glass', 'lens', 'tailLens', 'plate', 'interior', 'seat']) expect(b.parts.some((p) => p.mat === mat), mat).toBe(true);
  });
});

describe('crushSurface', () => {
  const v = toVehicleParams(bodies[0]);
  const field = fieldFromDamage(v, { face: 'front', center: 0, width: v.width, depth: 0.4 } as Parameters<typeof fieldFromDamage>[1]);
  const paint = carBody(v).parts.find((p) => p.mat === 'paint')!;
  const pos = Float32Array.from(paint.geom.attributes.position.array);
  const nrm = Float32Array.from(paint.geom.attributes.normal.array);
  const r = crushSurface(field, pos, nrm, v.height)!;

  it('pushes the front in to the peak of the crush field and leaves the rear alone', () => {
    let max = 0;
    for (let i = 0; i < pos.length; i += 3) {
      const d = Math.hypot(r.delta[i], r.delta[i + 1], r.delta[i + 2]);
      if (pos[i] < 0) expect(d).toBe(0);
      max = Math.max(max, -r.delta[i]);
    }
    expect(max).toBeGreaterThan(0.8 * field.peak);
    expect(max).toBeLessThan(field.peak + FOLD_MAX);
  });
  it('keeps unit normals', () => {
    for (let i = 0; i < nrm.length; i += 3) if (Math.abs(Math.hypot(r.normal[i], r.normal[i + 1], r.normal[i + 2]) - 1) > 1e-3) throw new Error(`normal ${i / 3}: ${[...r.normal.slice(i, i + 3)]} from ${[...nrm.slice(i, i + 3)]} at ${[...pos.slice(i, i + 3)]}`);
  });
  it('returns null for parts outside the damage, and moves number plates as one piece', () => {
    expect(crushSurface(field, new Float32Array([-1.5, 0, 0.6]), new Float32Array([-1, 0, 0]), v.height)).toBeNull();
    const x = cogToFront(v);
    const p = crushSurface(field, new Float32Array([x, -0.26, 0.4, x, 0.26, 0.4, x, 0.26, 0.5]), new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0]), v.height, 3)!;
    for (let c = 0; c < 3; c++) expect([p.delta[3 + c], p.delta[6 + c]]).toEqual([p.delta[c], p.delta[c]]);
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
