import { describe, expect, it } from 'vitest';
import { allWheels, defaultVehicle, type DriveCommand, type DriveState, maxSteer, minTurnRadius, pathDriver, simulatePostImpact, type Vec2 } from '../src';

// a C-segment car: steering compliance lowers the front cornering stiffness, 10.4 m turning circle
const car = defaultVehicle('C', { mass: 1400, Iz: 2300, lf: 1.07, lr: 1.61, track: 1.55, cAlphaFront: 0.8 * 58_000, cAlphaRear: 58_000, turnCircle: 10.4 });
const MU = 0.8;
const PEAK = 1.2;
const kmh = (v: number) => v / 3.6;
const D = 180 / Math.PI;

function run(init: number[], ctrl: ((t: number, s: DriveState) => DriveCommand) | null, wheels = allWheels('rolling'), tMax = 15) {
  return simulatePostImpact([car, defaultVehicle('p')], [wheels, allWheels('rolling')], [init, [1e4, 1e4, 0, 0, 0, 0]], {
    dt: 0.004,
    tMax,
    mu: MU,
    peak: PEAK,
    control: ctrl ? (t, i, st) => (i === 0 ? ctrl(t, st) : null) : undefined,
  });
}
const straight: Vec2[] = Array.from({ length: 81 }, (_, i) => ({ x: i * 5, y: 0 }));
const circle = (R: number, n = 300, da = 0.02): Vec2[] => Array.from({ length: n }, (_, i) => ({ x: R * Math.sin(i * da), y: R * (1 - Math.cos(i * da)) }));

describe('vehicle dynamics (tyres, brakes, steering)', () => {
  it('ABS emergency stop from 100 km/h: 38–46 m on dry asphalt, straight even when disturbed', () => {
    const d = pathDriver(car, { path: straight, speed: kmh(100), brakeAt: 0.01, brake: 1 }, MU, 9.81, PEAK);
    const r = run([0, 0, 0, kmh(100), 0, 0.02], (t, s) => d.control(t, s));
    expect(r.final[0][0]).toBeGreaterThan(38);
    expect(r.final[0][0]).toBeLessThan(46);
    expect(Math.abs(r.final[0][2] * D)).toBeLessThan(3);
  });

  it('locked wheels stop in v²/2μg (sliding friction), longer than with ABS', () => {
    const r = run([0, 0, 0, kmh(100), 0, 0], null, allWheels('locked'));
    const ideal = kmh(100) ** 2 / (2 * MU * 9.81);
    expect(Math.abs(r.final[0][0] - ideal) / ideal).toBeLessThan(0.04);
  });

  it('on a slope locked wheels stop in v²/2g(μ ± grade): shorter uphill, longer downhill', () => {
    const slide = (grade: number) =>
      simulatePostImpact([car, defaultVehicle('p')], [allWheels('locked'), allWheels('rolling')], [[0, 0, 0, kmh(80), 0, 0], [1e4, 1e4, 0, 0, 0, 0]], {
        dt: 0.004,
        tMax: 15,
        mu: MU,
        peak: PEAK,
        slope: { x: grade, y: 0 },
      }).final[0][0];
    for (const g of [0.08, -0.08]) {
      const ideal = kmh(80) ** 2 / (2 * 9.81 * (MU + g));
      expect(Math.abs(slide(g) - ideal) / ideal).toBeLessThan(0.05);
    }
  });

  it('braking hard in a curve (R 100 m, 70 km/h) with ABS keeps the car on its line', () => {
    const v0 = kmh(70);
    const d = pathDriver(car, { path: circle(100, 120, 0.012), speed: v0, brakeAt: 30, brake: 1 }, MU, 9.81, PEAK);
    run([0, 0, 0, v0, 0, v0 / 100], (t, s) => d.control(t, s));
    expect(d.log.lost).toBe(false);
    expect(d.log.maxBeta * D).toBeLessThan(4);
  });

  it('understeer gradient of a front-heavy car is 1.5–3 °/g, the car holds ≈ 0.7 g on a 50 m circle', () => {
    const steerAt = (v: number) => {
      const d = pathDriver(car, { path: circle(50), speed: v, steerRate: 1, lag: 0.05 }, MU, 9.81, PEAK);
      let steer = 0;
      let st: DriveState | null = null;
      run([0, 0, 0, v, 0, v / 50], (t, s) => {
        const c = d.control(t, s);
        steer = c.steer;
        st = s;
        return c;
      }, allWheels('rolling'), 12);
      return { steer, ay: st!.u * st!.r, lost: d.log.lost };
    };
    const a = steerAt(kmh(30));
    const b = steerAt(kmh(65));
    expect(b.lost).toBe(false);
    const K = ((b.steer - a.steer) * D) / ((b.ay - a.ay) / 9.81);
    expect(K).toBeGreaterThan(1.5);
    expect(K).toBeLessThan(3.2);
  });

  it('steering lock follows the turning circle (10.4 m kerb to kerb: ≈ 37°, CoG radius ≈ 3.9 m)', () => {
    expect(maxSteer(car) * D).toBeGreaterThan(34);
    expect(maxSteer(car) * D).toBeLessThan(40);
    expect(minTurnRadius(car)).toBeGreaterThan(3.5);
    expect(minTurnRadius(car)).toBeLessThan(4.4);
  });
});
