import { describe, expect, it } from 'vitest';
import { type FrameBar, FrameSolver } from '../src';

const S = { b: 0.06, h: 0.1, t: 0.002, E: 210e9 };
const area = 0.06 * 0.1 - 0.056 * 0.096;
const Iy = (0.06 * 0.1 ** 3 - 0.056 * 0.096 ** 3) / 12;

describe('beam frame of the car body', () => {
  // 2 m beam along x in 8 bars
  const nodes = Array.from({ length: 9 }, (_, k) => [k * 0.25, 0, 0] as [number, number, number]);
  const bars: FrameBar[] = Array.from({ length: 8 }, (_, k) => ({ i: k, j: k + 1, ...S }));

  it('three-point bending: deflection and stress of the textbook, with the supports played by balancing forces', () => {
    const f = new FrameSolver(nodes, bars, nodes.map(() => 1));
    const u = new Float64Array(54);
    u[6 * 4 + 2] = -10_000;
    u[2] = u[6 * 8 + 2] = 5_000;
    const s = f.stress(f.displace(u));
    const sag = (u[2] + u[6 * 8 + 2]) / 2 - u[6 * 4 + 2];
    expect(sag / ((10_000 * 2 ** 3) / (48 * S.E * Iy))).toBeCloseTo(1, 3);
    // the bar next to the middle: mean of the moments at 1.0 and 0.75 m
    expect(s[3] / (((5_000 * 0.875 * 0.05) / Iy))).toBeCloseTo(1, 3);
  });

  it('pushed at one end and stopped by its own mass: the compression falls off linearly', () => {
    const f = new FrameSolver(nodes, bars, nodes.map(() => 10));
    const u = new Float64Array(54);
    u[0] = 90_000;
    f.balance(u);
    expect(nodes.reduce((a, _, k) => a + u[6 * k], 0)).toBeCloseTo(0, 6);
    const s = f.stress(f.displace(u));
    s.forEach((q, k) => expect((q * area) / (90_000 - 10_000 * (k + 1))).toBeCloseTo(1, 3));
  });

  it('an oblique frame carries the load in any orientation alike', () => {
    const turn = ([x, y, z]: [number, number, number]): [number, number, number] => {
      const [c, s] = [Math.cos(0.7), Math.sin(0.7)];
      return [c * x - s * y, s * x + c * y, z];
    };
    const L: Array<[number, number, number]> = [[0, 0, 0], [0.5, 0, 0], [1, 0, 0], [1, 0.5, 0], [1, 1, 0], [1, 1.6, 0.6]];
    const B = [0, 1, 2, 3, 4].map((k) => ({ i: k, j: k + 1, ...S }));
    const F: [number, number, number] = [4000, -2000, 0];
    const run = (p: typeof L, q: typeof F) => {
      const f = new FrameSolver(p, B, p.map(() => 5));
      const u = new Float64Array(36);
      u.set(q, 0);
      f.balance(u);
      return f.stress(f.displace(u));
    };
    const [a, b] = [run(L, F), run(L.map(turn), turn(F))];
    a.forEach((s, k) => expect(b[k] / s).toBeCloseTo(1, 4));
  });
});
