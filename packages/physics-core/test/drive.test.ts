import { describe, expect, it } from 'vitest';
import { allWheels, defaultVehicle, freeRun, pathCurve, pathDemand, pathDriver, presetSideImpact, simulatePostImpact, type Vec2 } from '../src';

const car = defaultVehicle('car');
const MU = 0.8;
const kmh = (v: number) => v / 3.6;

/** Straight 40 m, then a quarter circle of radius R to the left, then straight on. */
function bend(R: number): Vec2[] {
  const pts: Vec2[] = [];
  for (let x = -40; x < 0; x += 5) pts.push({ x, y: 0 });
  for (let k = 0; k <= 12; k++) {
    const a = (k / 12) * (Math.PI / 2);
    pts.push({ x: R * Math.sin(a), y: R - R * Math.cos(a) });
  }
  for (let y = R + 5; y <= R + 60; y += 5) pts.push({ x: R, y });
  return pts;
}

/** Drive one car along a path; the second car is parked far away. */
function drive(path: Vec2[], speed: number, extra: { brakeAt?: number } = {}) {
  const d = pathDriver(car, { path, speed, ...extra }, MU);
  const c = d.curve;
  const a = c.p[0];
  const b = c.p[4];
  const res = simulatePostImpact([car, car], [allWheels('rolling'), allWheels('rolling')], [[a.x, a.y, Math.atan2(b.y - a.y, b.x - a.x), speed, 0, 0], [500, 500, 0, 0, 0, 0]], {
    dt: 0.004,
    tMax: 20,
    mu: MU,
    control: (t, i, st) => (i === 0 ? d.control(t, st) : null),
    stopWhen: (_t, st) => d.log.s >= c.length - 1 && Math.hypot(st[0].x - c.p[c.p.length - 1].x, st[0].y - c.p[c.p.length - 1].y) > 30,
  });
  return { log: d.log, res, curve: c };
}

describe('driving along a drawn path', () => {
  it('curvature of the drawn path', () => {
    const c = pathCurve(bend(20));
    const mid = c.k[c.p.findIndex((p) => p.x > 13 && p.y > 5)];
    expect(1 / mid).toBeGreaterThan(17);
    expect(1 / mid).toBeLessThan(23);
  });

  it('a straight road and a gentle curve are followed closely', () => {
    const r = drive(bend(25), kmh(40));
    expect(r.log.lost).toBe(false);
    expect(r.log.maxOff).toBeLessThan(0.6);
  });

  it('too fast for the curve: the car runs wide, it does not drive better than physics allows', () => {
    const r = drive(bend(20), kmh(80));
    expect(r.log.lost).toBe(true);
    expect(r.log.maxOff).toBeGreaterThan(3);
    // on a road with μ 0.8 no car takes R 20 m at 80 km/h: v²/R = 24.7 m/s² > μg = 7.8 m/s²
    const dem = pathDemand(pathCurve(bend(20)), kmh(80), MU, car);
    expect(dem.ratio).toBeGreaterThan(2.5);
    expect(dem.vmax * 3.6).toBeLessThan(50);
  });

  it('a curve sharper than the steering lock cannot be followed even slowly', () => {
    const r = drive(bend(2.5), kmh(10));
    expect(r.log.lost).toBe(true);
    expect(pathDemand(pathCurve(bend(2.5)), kmh(10), MU, car).tooTight).toBe(true);
  });

  it('braking: stops in about v² / (2 μ g)', () => {
    const path = Array.from({ length: 41 }, (_, k) => ({ x: k * 5, y: 0 }));
    const r = drive(path, kmh(60), { brakeAt: 20 });
    const xStop = r.res.final[0][0];
    const ideal = kmh(60) ** 2 / (2 * MU * 9.81);
    expect(xStop - 20).toBeGreaterThan(ideal * 0.9);
    expect(xStop - 20).toBeLessThan(ideal * 1.35);
  });
});

describe('free run (no solver)', () => {
  const sc = presetSideImpact();
  const parked = [sc.poi[0], sc.poi[1]] as [typeof sc.poi[0], typeof sc.poi[1]];
  const ew = (y: number, x0: number): Vec2[] => [{ x: x0, y }, { x: x0 + 40, y }, { x: x0 + 80, y }];
  const ns = (x: number, y0: number): Vec2[] => [{ x, y: y0 }, { x, y: y0 + 40 }, { x, y: y0 + 80 }];

  it('two cars timed to meet at a crossing collide, the full impact model takes over', () => {
    // both reach the crossing (40, 0) after 40 m at 50 km/h
    const r = freeRun({ ...sc, layout: undefined }, [{ path: ew(0, 0), speed: kmh(50) }, { path: ns(40, -40), speed: kmh(50) }], parked);
    expect(r.contact).toBe(true);
    expect(r.tContact).toBeGreaterThan(2);
    expect(r.tContact).toBeLessThan(3.2);
    expect(r.outcome?.post).toBeTruthy();
    expect(r.speeds[0] * 3.6).toBeGreaterThan(45);
  });

  it('one car later: no collision, the gap is reported', () => {
    const r = freeRun({ ...sc, layout: undefined }, [{ path: ew(0, 0), speed: kmh(50) }, { path: ns(40, -60), speed: kmh(50) }], parked);
    expect(r.contact).toBe(false);
    expect(r.minGap).toBeGreaterThan(0.5);
  });
});
