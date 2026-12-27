import { cogToFront, cogToRear } from '@crashit/physics-core';
import { findModel, toVehicleParams } from '@crashit/vehicle-db';
import { describe, expect, it } from 'vitest';
import { carBody } from './carBody';
import { fillet, lineDist, LOOKS, polyDist, type Pt } from './carLook';

describe('outlines', () => {
  const sq: Pt[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
  it('signed distance to a closed outline and to a stroke', () => {
    expect(polyDist(sq, 0.5, 0.4)).toBeCloseTo(-0.4);
    expect(polyDist(sq, 1.3, 0.5)).toBeCloseTo(0.3);
    expect(lineDist({ pts: [[0, 0], [1, 0]], t: 0.02 }, 0.5, 0.03)).toBeCloseTo(0.02);
  });
  it('rounding cuts the corners only', () => {
    const r = fillet(sq, 0.1);
    expect(polyDist(r, 0.005, 0.005)).toBeGreaterThan(0);
    expect(polyDist(r, 0.5, 0.01)).toBeLessThan(0);
  });
});

describe('styled models', () => {
  it.each(Object.keys(LOOKS))('%s: true size, all parts present', (id) => {
    const m = findModel(id);
    expect(m, 'in the catalogue').toBeDefined();
    const v = toVehicleParams(m!);
    const b = carBody(v);
    const lo = [9, 9, 9];
    const hi = [-9, -9, -9];
    let bad = 0;
    for (const p of b.parts) {
      const a = p.geom.attributes.position.array;
      for (let i = 0; i < a.length; i++) {
        if (!Number.isFinite(a[i])) bad++;
        const c = i % 3;
        if (p.mat !== 'paint' || (c === 1 && Math.abs(a[i]) > v.width / 2 + 0.02)) continue;
        lo[c] = Math.min(lo[c], a[i]);
        hi[c] = Math.max(hi[c], a[i]);
      }
    }
    expect(bad).toBe(0);
    expect(Math.abs(hi[0] - cogToFront(v))).toBeLessThan(0.06);
    expect(Math.abs(lo[0] + cogToRear(v))).toBeLessThan(0.06);
    expect(Math.abs(hi[1] - v.width / 2)).toBeLessThan(0.05);
    expect(Math.abs(hi[1] + lo[1])).toBeLessThan(0.02);
    expect(Math.abs(hi[2] - v.height)).toBeLessThan(0.08);
    for (const mat of ['glass', 'lens', 'drl', 'dark', 'tailLens', 'tailLed', 'plate', 'interior']) expect(b.parts.some((p) => p.mat === mat), mat).toBe(true);
  });
});
