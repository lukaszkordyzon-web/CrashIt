import type { Scenario, SimOutcome } from '@crashit/physics-core';
import { describe, expect, it } from 'vitest';
import { posesAt, smoothPath } from './playback';

describe('approach along a drawn path', () => {
  // P1 comes from the south, turns left onto the eastbound road and hits at the origin at 10 m/s
  const pre = [
    { x: 0, y: 0, psi: 0.05, vx: 10, vy: 0, omega: 0 },
    { x: 3, y: 2, psi: -Math.PI / 2, vx: 0, vy: -8, omega: 0 },
  ];
  const o = { impact: { pre, post: pre }, post: { trajectory: [] }, status: 'OK' } as unknown as SimOutcome;
  const path = [
    { x: -20, y: -25 },
    { x: -20, y: -10 },
    { x: -15, y: -1 },
    { x: -6, y: 0 },
  ];
  const sc = { approach: [path, null] } as unknown as Scenario;

  it('starts at the drawn start, ends at the impact pose, follows the curve', () => {
    const curve = smoothPath([...path, { x: 0, y: 0 }], 0.1).p;
    const dist = (q: { x: number; y: number }) => Math.min(...curve.map((c) => Math.hypot(c.x - q.x, c.y - q.y)));
    const at0 = posesAt(sc, o, -1e-6)[0];
    expect(Math.hypot(at0.x, at0.y)).toBeLessThan(1e-3);
    expect(at0.psi).toBeCloseTo(0.05, 2);
    for (const t of [-0.5, -1.5, -2.5, -3.2]) expect(dist(posesAt(sc, o, t)[0])).toBeLessThan(0.6);
    // ≈ 3.2 s × 10 m/s back: on the northbound stretch, heading north
    const far = posesAt(sc, o, -3.6)[0];
    expect(far.x).toBeLessThan(-18);
    expect(Math.abs(far.psi - Math.PI / 2)).toBeLessThan(0.35);
    // continuous: 0.1 s steps move ≈ 1 m
    for (let t = -3; t < 0; t += 0.1) {
      const a = posesAt(sc, o, t)[0];
      const b = posesAt(sc, o, Math.min(-1e-6, t + 0.1))[0];
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(1.1);
      expect(Math.abs(b.psi - a.psi)).toBeLessThan(0.5);
    }
  });

  it('vehicle without a path keeps the straight approach', () => {
    const p = posesAt(sc, o, -1)[1];
    expect(p.x).toBeCloseTo(3, 6);
    expect(p.y).toBeCloseTo(10, 6);
  });
});
