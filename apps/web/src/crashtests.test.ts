import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { allWheels, chassisAtRest, DentedShape, type Obstacle, runCrashTest, simulatePostImpact, structureOf } from '@crashit/physics-core';
import { findModel, toVehicleParams } from '@crashit/vehicle-db';
import { compare, type RefTest } from '../scripts/crashtests';

const tests = JSON.parse(readFileSync(new URL('../../../docs/walidacja/testy-nhtsa.json', import.meta.url), 'utf8')) as RefTest[];
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;

describe('standard crash tests', () => {
  // [test, bias, mean error of one car] in cm, of the main measure (compare().m[0])
  for (const [kind, bias, err] of [
    ['wall', 5, 10],
    ['side', 4, 6],
    ['pole', 5, 8],
  ] as const)
    it(`${kind}: crushed as the cars in the laboratory`, () => {
      const d = tests.filter((t) => t.test === kind).map((t) => compare(t)).map((r) => r.c[0] - r.m[0]);
      expect(d.length).toBeGreaterThan(10);
      expect(Math.abs(mean(d))).toBeLessThan(bias);
      expect(mean(d.map(Math.abs))).toBeLessThan(err);
    });
  it('offset barrier of Euro NCAP: car and block together give way by 1.0–1.6 m at 64 km/h', () => {
    for (const id of ['vw-golf-7', 'vw-passat-b8']) {
      const r = runCrashTest('odb', toVehicleParams(findModel(id)!, 180));
      const most = (k: 0 | 1) => Math.max(...r.profile[k].filter((e) => e.face === 'front').map((e) => e.dynamic));
      expect(most(0) + most(1)).toBeGreaterThan(1);
      expect(most(0) + most(1)).toBeLessThan(1.6);
    }
  });
});

describe('dents from roadside objects', () => {
  const v = toVehicleParams(findModel('skoda-octavia-3')!);
  const run = (ob: Obstacle, kmh: number, psi = 0, broken?: number[]) => {
    const u = kmh / 3.6;
    return simulatePostImpact([v, v], [allWheels('rolling'), allWheels('rolling')], [[0, 0, psi, u * Math.cos(psi), -u * Math.sin(psi), 0], [0, 60, 0, 0, 0, 0]], {
      dt: 0.002, tMax: 5, mu: 0.75, obstacles: [ob], brokenObstacles: broken, shapes: [v, v].map((q) => new DentedShape(structureOf(q), q)) as [DentedShape, DentedShape], chassis: [chassisAtRest(), chassisAtRest()],
    });
  };
  const wall: Obstacle = { kind: 'concrete', a: { x: 6, y: -8 }, b: { x: 6, y: 8 } };
  it('a concrete wall crushes the front as the rigid wall of the test does', () => {
    const d = run(wall, 50).dents[0].depth;
    const lab = Math.max(...runCrashTest('wall', v, { speed: 50 }).profile[0].map((e) => e.crush));
    expect(Math.abs(d - lab)).toBeLessThan(0.08);
  });
  it('a tree goes in deeper than a wall, deeper the faster; a lamp post breaks off and dents less', () => {
    const [w, t, slow] = [run(wall, 50), run({ kind: 'tree', a: { x: 6, y: 0 } }, 50), run({ kind: 'tree', a: { x: 6, y: 0 } }, 30)].map((r) => r.dents[0].depth);
    expect(t).toBeGreaterThan(1.3 * w);
    expect(slow).toBeLessThan(0.8 * t);
    const lamp = run({ kind: 'lamp', a: { x: 6, y: 0.3 } }, 50);
    expect(lamp.obstacleEvents[0].broken).toBe(true);
    expect(lamp.dents[0].depth).toBeLessThan(0.5 * t);
    expect(run({ kind: 'lamp', a: { x: 6, y: 0.3 } }, 50, 0, [0]).dents).toHaveLength(0);
  });
  it('sideways into a tree: about the depth of the pole test', () => {
    const r = run({ kind: 'tree', a: { x: 1.3, y: 0 } }, 33, -Math.PI / 2);
    expect(r.dents[0].depth).toBeGreaterThan(0.24);
    expect(r.dents[0].depth).toBeLessThan(0.45);
  });
  it('a flat angle to a barrier turns the car along it, it keeps most of its speed', () => {
    const a = Math.PI / 9;
    const r = run({ kind: 'concrete', a: { x: 12 - 60 * Math.cos(a), y: -60 * Math.sin(a) }, b: { x: 12 + 60 * Math.cos(a), y: 60 * Math.sin(a) } }, 80);
    expect(r.dents[0].dv * 3.6).toBeLessThan(50);
    expect(r.final[0][0]).toBeGreaterThan(40);
  });
});
