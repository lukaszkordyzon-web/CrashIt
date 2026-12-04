import { describe, expect, it } from 'vitest';
import { allWheels, cogToFront, defaultVehicle, type Obstacle, type PostImpactOptions, simulatePostImpact } from '../src';

const v = defaultVehicle('a');
const pair: [typeof v, typeof v] = [v, defaultVehicle('b')];
const kmh = (x: number) => x / 3.6;
const FAR = [0, 500, 0, 0, 0, 0];
/** Vehicle 1 driving / sliding from the origin; vehicle 2 parked far away. */
const run = (init: number[], opts: Partial<PostImpactOptions>, mode: 'rolling' | 'locked' = 'rolling') =>
  simulatePostImpact(pair, [allWheels(mode), allWheels('rolling')], [init, FAR], { dt: 0.002, tMax: 30, mu: 0.8, recordDt: 0.02, ...opts });

describe('roadside objects', () => {
  const ahead = (kind: Obstacle['kind'], d = 5): Obstacle => ({ kind, a: { x: cogToFront(v) + d, y: 0 } });

  it('a slow car is stopped by a lamp post, a fast one breaks it off and drives on', () => {
    const slow = run([0, 0, 0, kmh(15), 0, 0], { obstacles: [ahead('lamp')] }, 'rolling');
    expect(slow.obstacleEvents.length).toBe(1);
    expect(slow.obstacleEvents[0].broken).toBe(false);
    expect(slow.final[0][0]).toBeLessThan(5.3);
    const fast = run([0, 0, 0, kmh(60), 0, 0], { obstacles: [ahead('lamp')] }, 'locked');
    expect(fast.obstacleEvents[0].broken).toBe(true);
    expect(fast.obstacleEvents[0].energy).toBeLessThan(60_000);
    // ran on past the post
    expect(fast.final[0][0]).toBeGreaterThan(12);
  });

  it('a tree stops the car at the tree, absorbing all its energy, and stays standing', () => {
    const r = run([0, 0, 0, kmh(50), 0, 0], { obstacles: [ahead('tree')] }, 'rolling');
    const ev = r.obstacleEvents[0];
    expect(ev.broken).toBe(false);
    expect(ev.energy / r.kinetic0[0]).toBeGreaterThan(0.85);
    // car crushed around the trunk, but not through it
    expect(ev.deflection).toBeGreaterThan(0.3);
    expect(ev.deflection).toBeLessThan(1.0);
    expect(r.final[0][0]).toBeLessThan(5 + 0.95);
  });

  it('a concrete barrier redirects a car at a shallow angle; a steel guardrail deflects more', () => {
    const angle = (20 * Math.PI) / 180;
    // barrier along x at y = 3 (car heading up-right towards it)
    const barrier = (kind: Obstacle['kind']): Obstacle => ({ kind, a: { x: -50, y: 3 }, b: { x: 200, y: 3 } });
    const init = [0, 0, angle, kmh(80), 0, 0];
    const c = run(init, { obstacles: [barrier('concrete')], rollover: false }, 'rolling');
    const g = run(init, { obstacles: [barrier('guardrail')], rollover: false }, 'rolling');
    for (const r of [c, g]) {
      expect(r.obstacleEvents.length).toBe(1);
      // stays on the road side of the barrier
      expect(Math.max(...r.trajectory!.map((q) => q.s[0][1]))).toBeLessThan(3);
    }
    expect(g.obstacleEvents[0].deflection).toBeGreaterThan(c.obstacleEvents[0].deflection);
    expect(c.obstacleEvents[0].deflection).toBeLessThan(0.35);
  });

  it('wheels in a ditch run on soft soil: the car stops sooner', () => {
    const ditch: Obstacle = { kind: 'ditch', a: { x: -10, y: 0 }, b: { x: 200, y: 0 }, width: 3, depth: 0.6 };
    const free = run([0, 0, 0, kmh(40), 0, 0], {});
    const inDitch = run([0, 0, 0, kmh(40), 0, 0], { obstacles: [ditch] });
    expect(inDitch.final[0][0]).toBeLessThan(0.6 * free.final[0][0]);
  });
});

describe('roll-over', () => {
  // the car slides sideways (+y body = left) towards a kerb at y = 2
  const kerb = [{ a: { x: -100, y: 2 }, b: { x: 100, y: 2 }, height: 0.15 }];

  it('a car sliding sideways into a high kerb at speed trips and rolls; slowly it does not', () => {
    const fast = run([0, 0, 0, 0, kmh(45), 0], { curbs: kerb }, 'locked');
    expect(fast.roll[0].quarterTurns).toBeGreaterThanOrEqual(1);
    expect(fast.roll[0].rest).not.toBe('wheels');
    // it rolled on beyond the kerb
    expect(fast.final[0][1]).toBeGreaterThan(2.2);
    const slow = run([0, 0, 0, 0, kmh(12), 0], { curbs: kerb }, 'locked');
    expect(slow.roll[0].quarterTurns).toBe(0);
    expect(slow.roll[0].rest).toBe('wheels');
  });

  it('rolling dissipates the energy (T + W stays T0) and the recorded roll angle is continuous', () => {
    const r = run([0, 0, 0, 0, kmh(55), 0], { curbs: kerb }, 'locked');
    expect(Math.abs(r.final[0][6] + r.kineticEnd[0] - r.kinetic0[0]) / r.kinetic0[0]).toBeLessThan(0.02);
    const tr = r.trajectory!;
    for (let k = 1; k < tr.length; k++) expect(Math.abs(tr[k].s[0][6] - tr[k - 1].s[0][6])).toBeLessThan(0.5);
    expect(Math.abs(tr[tr.length - 1].s[0][6])).toBeGreaterThan(1.2);
  });

  it('sliding sideways into a ditch trips the car', () => {
    const ditch: Obstacle = { kind: 'ditch', a: { x: -50, y: 4 }, b: { x: 50, y: 4 }, width: 3, depth: 0.8 };
    const r = run([0, 0, 0, 0, kmh(50), 0], { obstacles: [ditch] }, 'locked');
    expect(r.roll[0].quarterTurns).toBeGreaterThanOrEqual(1);
  });
});
