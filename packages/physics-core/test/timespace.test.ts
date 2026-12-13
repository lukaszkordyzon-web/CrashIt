import { describe, expect, it } from 'vitest';
import { actualApproach, clearDistance, programAt, speedBeforeBraking, stoppingDistance, timeSpace } from '../src';

const p = { tReact: 1, tBuild: 0.2, decel: 7.5 };

describe('time–space analysis', () => {
  it('stopping distance: 50 km/h, 1 s reaction, 0.2 s build-up, 7.5 m/s² ≈ 27.9 m', () => {
    const v = 50 / 3.6;
    const expected = v * 1.2 - (7.5 * 0.04) / 6 + (v - 0.75) ** 2 / 15;
    expect(stoppingDistance(v, p)).toBeCloseTo(expected, 6);
    expect(expected).toBeGreaterThan(27);
    expect(expected).toBeLessThan(29);
  });

  it('actual approach agrees with speedBeforeBraking and reproduces the impact speed', () => {
    const act = actualApproach(10, 15, p);
    expect(act.v0).toBeCloseTo(speedBeforeBraking(10, 15, 7.5 / 9.81, 1, 9.81, 0.2), 9);
    const at = programAt(act.v0, act.sReactToImpact, p);
    expect(at.reached).toBe(true);
    expect(at.v).toBeCloseTo(10, 4);
    expect(at.t).toBeCloseTo(act.tReactToImpact, 4);
  });

  it('a car over the limit that could have stopped at the limit', () => {
    // 70 km/h at the danger, braking marks 20 m, impact at 40 km/h
    const vImp = 40 / 3.6;
    const v70 = actualApproach(vImp, 20, p).v0;
    const r = timeSpace({ vImpact: vImp, skid: 20, program: p, vLimit: 50 / 3.6 })!;
    expect(r.v0).toBeCloseTo(v70, 9);
    expect(r.actualSpeed.stops).toBe(false);
    expect(r.actualSpeed.vAtCollision).toBeCloseTo(vImp, 3);
    expect(r.atLimit!.stops).toBe(true);
    expect(r.vAvoid).toBeGreaterThan(50 / 3.6);
    expect(r.vAvoid).toBeLessThan(r.v0);
  });

  it('without marks the danger time is needed', () => {
    expect(timeSpace({ vImpact: 14, skid: 0, program: p })).toBeNull();
    const r = timeSpace({ vImpact: 14, skid: 0, program: p, tDanger: 1.5 })!;
    expect(r.sDanger).toBeCloseTo(21, 9);
    expect(r.actualSpeed.stops).toBe(false);
  });

  it('clearing distance of a crossing car', () => {
    // self heading east at the origin (2 m wide lane strip), other heading north 1 m south of it, 4 m long
    const d = clearDistance({ x: 0, y: 0, psi: 0 }, 2, { x: 0, y: -1, psi: Math.PI / 2 }, 4, 1.8);
    expect(d).toBeCloseTo(1 + 2 + 1, 9);
    expect(clearDistance({ x: 0, y: 0, psi: 0 }, 2, { x: 0, y: -1, psi: 0 }, 4, 1.8)).toBeNull();
  });
});
