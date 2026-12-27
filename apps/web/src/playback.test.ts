import type { Scenario, SimOutcome } from '@crashit/physics-core';
import { describe, expect, it } from 'vitest';
import { brakingAt, posesAt, replayStart, smoothPath, speedAt } from './playback';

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
    // well before the bend: on the northbound stretch, heading north
    const far = posesAt(sc, o, -5.5)[0];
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

  it('drives like a car: no jerks of the heading, bends within the grip, the impact speed as computed', () => {
    const h = 1 / 60;
    let w0: number | null = null;
    for (let t = -5; t < -h; t += h) {
      const a = posesAt(sc, o, t)[0];
      const b = posesAt(sc, o, t + h)[0];
      const w = (b.psi - a.psi) / h;
      const v = Math.hypot(b.x - a.x, b.y - a.y) / h;
      if (w0 !== null) expect(Math.abs(w - w0)).toBeLessThan(0.15); // 9°/s between frames
      w0 = w;
      // near the impact the computed speed has the last word
      if (t < -2) expect((Math.abs(w) * v) / 9.81).toBeLessThan(0.55);
      expect(v).toBeLessThan(10.2);
    }
    expect(speedAt(sc, o, -1e-6, 0)).toBeCloseTo(10, 2);
  });

  it('shows the braking that left the marks before the impact', () => {
    const b = { ...sc, values: { muRoad: 0.8 }, approachBrake: [null, { dist: 12, share: 1, locked: true }] } as unknown as Scenario;
    const o2 = { ...o } as SimOutcome;
    const T = -replayStart(b, o2);
    const before = speedAt(b, o2, -T, 1);
    // v² = 8² + 2·0.8·9.81·12, less what the build-up of the braking takes
    expect(before).toBeGreaterThan(15);
    expect(before).toBeLessThan(Math.sqrt(64 + 2 * 0.8 * 9.81 * 12) + 0.01);
    expect(brakingAt(b, o2, -0.5, 1)).toBe(true);
    expect(brakingAt(b, o2, -T, 1)).toBe(false);
  });

  it('vehicle without a path keeps the straight approach', () => {
    const p = posesAt(sc, o, -1)[1];
    expect(p.x).toBeCloseTo(3, 6);
    expect(p.y).toBeCloseTo(10, 6);
  });
});
