import { describe, expect, it } from 'vitest';
import { emptyCase } from './case';
import { demoCase } from './demo';
import { freeMissing, runFree } from './freerun';
import { pathsWithoutImpact } from './mode';

describe('free run without an impact point', () => {
  it('needs only models and paths, and finds the collision by itself', () => {
    const c = emptyCase();
    expect(freeMissing(c).map((m) => m.step)).toEqual(['cars', 'cars', 'crash', 'crash']);
    c.vehicles.forEach((v, i) => {
      v.modelId = 'vw-golf-7';
      v.path = i ? [{ x: 40, y: 0 }, { x: 5, y: 0 }] : [{ x: -40, y: 0 }, { x: -5, y: 0 }];
      v.drive = { speed: 50, brakeAt: null, brake: 'abs' };
    });
    expect(c.impact).toBeNull();
    expect(runFree(c)!.result.contact).toBe(true);
    // a car at 0 km/h stands at the start of its path until it is hit
    c.vehicles[1].path = [{ x: 0, y: 0 }, { x: 0, y: 6 }];
    c.vehicles[1].drive!.speed = 0;
    const r = runFree(c)!.result;
    expect(r.contact).toBe(true);
    expect(r.speeds[1]).toBeLessThan(0.2);
  });
  it('takes over a reconstruction: the path is drawn up to the old impact point, once', () => {
    const c = demoCase();
    c.vehicles[0].path = [{ x: -30, y: -1.8 }, { x: -12, y: -1.8 }];
    c.vehicles[1].stationary = true;
    delete c.vehicles[1].path;
    expect(pathsWithoutImpact(c)).toBe(true);
    expect(c.vehicles[0].path!.at(-1)).toEqual(c.impact);
    expect(c.vehicles[1].path).toHaveLength(2);
    expect(c.vehicles[1].drive!.speed).toBe(0);
    expect(pathsWithoutImpact(c)).toBe(false);
  });
});
