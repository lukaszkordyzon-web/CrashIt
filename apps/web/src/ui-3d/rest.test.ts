import { expect, it } from 'vitest';
import { heightOn, lieDown, outerPoints } from './rest';

// 4 × 1.8 × 1.4 m, centre 0.5 m up; the front left corner crushed by 0.4 m
const P = outerPoints((add) => {
  for (const x of [-2, 2]) for (const z of [-0.5, 0.9]) add(x, -0.9, z), add(x, x > 0 ? 0.5 : 0.9, z);
});

it('height of a rolled body', () => {
  expect(heightOn(P, 0)).toBeCloseTo(0.5);
  expect(heightOn(P, Math.PI)).toBeCloseTo(0.9);
  expect(heightOn(P, Math.PI / 2)).toBeCloseTo(0.9);
});
it('on its crushed side it leans until front and rear both touch the ground', () => {
  for (const [phi, side] of [[-Math.PI / 2, 0.4], [Math.PI / 2, 0]] as const) {
    const r = lieDown(P, phi + 0.2);
    const h = heightOn(P, r.phi, r.theta);
    const z = P.map(([x, y, q]) => h - Math.sin(r.theta) * x + Math.cos(r.theta) * (Math.sin(r.phi) * y + Math.cos(r.phi) * q));
    const down = P.filter((_, k) => z[k] < 0.02);
    expect(Math.min(...z)).toBeCloseTo(0, 5);
    expect(down.length).toBeGreaterThanOrEqual(3);
    expect(down.some((p) => p[0] > 0) && down.some((p) => p[0] < 0)).toBe(true);
    expect(Math.abs(r.theta)).toBeCloseTo(Math.atan(side / 4), 1);
  }
});
