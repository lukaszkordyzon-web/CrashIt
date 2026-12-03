import { describe, expect, it } from 'vitest';
import { allWheels, defaultVehicle, simulatePostImpact, type WheelConfig } from '../src';

const veh = defaultVehicle('A');
const pair = [veh, defaultVehicle('B', { mass: 1200, Iz: 1900 })] as [typeof veh, typeof veh];
const T = (m: number, I: number, s: number[]) => 0.5 * m * (s[3] ** 2 + s[4] ** 2) + 0.5 * I * s[5] ** 2;

describe('post-impact motion (RK4)', () => {
  it('all wheels locked, pure translation: stopping distance = v²/(2μg) (within regularisation error)', () => {
    for (const v0 of [5, 12, 20]) {
      const r = simulatePostImpact(
        pair,
        [allWheels('locked'), allWheels('locked')],
        [
          [0, 0, 0, v0, 0, 0],
          [0, 50, 0, 0, 0, 0],
        ],
        { dt: 0.001, tMax: 20, mu: 0.8 },
      );
      expect(r.status).toBe('OK');
      const d = (v0 * v0) / (2 * 0.8 * 9.81);
      expect(Math.abs(r.final[0][0] - d) / d).toBeLessThan(0.01);
      expect(Math.abs(r.final[0][1])).toBeLessThan(1e-9);
    }
  });

  it('energy balance T(t) + W(t) = T(0)', () => {
    const wheels: [WheelConfig[], WheelConfig[]] = [
      [
        { mode: 'locked', brakeFactor: 1, steer: 0, muFactor: 1.2 },
        { mode: 'rolling', brakeFactor: 0, steer: 0.1, muFactor: 1 },
        { mode: 'braked', brakeFactor: 0.6, steer: 0, muFactor: 1 },
        { mode: 'rolling', brakeFactor: 0, steer: 0, muFactor: 1 },
      ],
      allWheels('braked', 0.7),
    ];
    const init: [number[], number[]] = [
      [0, 0, 0.3, 8, 4, 1.5],
      [10, 0, -1, 12, -3, -2],
    ];
    const r = simulatePostImpact(pair, wheels, init, { dt: 0.001, tMax: 20, mu: 0.75, recordDt: 0.05 });
    expect(r.status).toBe('OK');
    for (let i = 0; i < 2; i++) {
      const W = r.final[i][6];
      expect(Math.abs(r.kineticEnd[i] + W - r.kinetic0[i]) / r.kinetic0[i]).toBeLessThan(1e-6);
    }
    expect(r.trajectory!.length).toBeGreaterThan(10);
  });

  it('RK4 converges with 4th order in the smooth regime', () => {
    // Locked wheels: regularised Coulomb friction is C∞ (no Kamm clamp kinks); short horizon before stop logic.
    const run = (dt: number) =>
      simulatePostImpact(pair, [allWheels('locked'), allWheels('locked')], [
        [0, 0, 0, 15, 3, 1.2],
        [5, 0, 0.5, 10, -2, -0.8],
      ], { dt, tMax: 0.8, mu: 0.8 }).final;
    const a = run(0.008);
    const b = run(0.004);
    const c = run(0.002);
    const err = (p: number[][], q: number[][]) =>
      Math.hypot(p[0][0] - q[0][0], p[0][1] - q[0][1], p[1][0] - q[1][0], p[1][1] - q[1][1], p[0][2] - q[0][2], p[1][2] - q[1][2]);
    const ratio = err(a, b) / err(b, c);
    expect(ratio).toBeGreaterThan(12);
    expect(ratio).toBeLessThan(20);
  });

  it('CEM step size (5 ms) agrees with a fine reference (0.5 ms) to well below σ_pos', () => {
    const run = (dt: number) =>
      simulatePostImpact(pair, [allWheels('braked', 0.8), [
        { mode: 'locked', brakeFactor: 1, steer: 0, muFactor: 1 },
        { mode: 'rolling', brakeFactor: 0, steer: 0, muFactor: 1 },
        { mode: 'braked', brakeFactor: 0.5, steer: 0, muFactor: 1 },
        { mode: 'braked', brakeFactor: 0.5, steer: 0, muFactor: 1 },
      ]], [
        [0, 0, 0, 9, 5, 2],
        [5, 0, 0.5, 6, -4, -1.5],
      ], { dt, tMax: 20, mu: 0.8 }).final;
    const a = run(0.005);
    const b = run(0.0005);
    for (let i = 0; i < 2; i++) {
      expect(Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1])).toBeLessThan(0.05);
      expect(Math.abs(a[i][2] - b[i][2])).toBeLessThan(0.01);
    }
  });

  it('a stopped vehicle stays put (no creep)', () => {
    const r = simulatePostImpact(pair, [allWheels('rolling'), allWheels('rolling')], [
      [0, 0, 0, 0, 0.6, 0.3],
      [5, 5, 0, 0, 0, 0],
    ], { dt: 0.002, tMax: 20, mu: 0.9 });
    expect(r.status).toBe('OK');
    expect(r.tStop[0]).toBeLessThan(2);
    expect(r.final[1].slice(0, 3)).toEqual([5, 5, 0]);
  });

  it('is deterministic', () => {
    const run = () =>
      simulatePostImpact(pair, [allWheels('braked'), allWheels('rolling', 0)], [
        [0, 0, 0, 13, 2, 0.7],
        [5, 0, 0.5, 2, -6, -1.1],
      ], { dt: 0.002, tMax: 20, mu: 0.8 });
    expect(run().final).toEqual(run().final);
  });

  it('kinetic energy of the helper matches the solver', () => {
    const r = simulatePostImpact(pair, [allWheels('locked'), allWheels('locked')], [
      [0, 0, 0, 3, 1, 0.5],
      [5, 0, 0, 1, 0, 0],
    ], { dt: 0.002, tMax: 20, mu: 0.8 });
    expect(r.kinetic0[0]).toBeCloseTo(T(veh.mass, veh.Iz, [0, 0, 0, 3, 1, 0.5]), 9);
  });
});

describe('secondary contacts', () => {
  it('a vehicle driving into another one pushes it instead of passing through (momentum conserved at contact)', () => {
    const a = defaultVehicle('A');
    const b = defaultVehicle('B');
    const len = a.lf + a.frontOverhang + (b.length - b.lf - b.frontOverhang);
    const init: [number[], number[]] = [
      [0, 0, 0, 10, 0, 0],
      [len + 1, 0, 0, 0, 0, 0],
    ];
    const free = simulatePostImpact([a, b], [allWheels('rolling'), allWheels('rolling')], init, { dt: 0.002, tMax: 10, mu: 0.8 });
    expect(free.final[0][0]).toBeGreaterThan(free.final[1][0]); // without contact handling: passes through
    expect(free.secondary).toHaveLength(0);

    const r = simulatePostImpact([a, b], [allWheels('rolling'), allWheels('rolling')], init, {
      dt: 0.002,
      tMax: 30,
      mu: 0.8,
      recordDt: 0.01,
      contact: { e: 0.1, muC: 0.4 },
    });
    expect(r.secondary.length).toBeGreaterThan(0);
    expect(r.final[1][0]).toBeGreaterThan(len + 1.5); // B was pushed
    // never deeper than the contact tolerance + one step of travel
    for (const s of r.trajectory!) expect(s.s[1][0] - s.s[0][0]).toBeGreaterThan(len - 0.06);
    // the contact impulse is internal: dissipated energy is booked as work
    const T0 = r.kinetic0[0] + r.kinetic0[1];
    const W = r.final[0][6] + r.final[1][6];
    expect(Math.abs(T0 - (W + r.kineticEnd[0] + r.kineticEnd[1])) / T0).toBeLessThan(1e-6);
  });
});
