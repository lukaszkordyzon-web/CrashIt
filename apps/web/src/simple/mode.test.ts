import { describe, expect, it } from 'vitest';
import { emptyCase } from './case';
import { demoCase } from './demo';
import { freeMissing, lagOf, leadIn, meetingLag, runFree, setLag } from './freerun';
import { pathsWithoutImpact, sampleCars } from './mode';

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

describe('which car is first', () => {
  const two = () => {
    const c = emptyCase();
    sampleCars(c);
    return c;
  };
  it('a later car comes from further away at its speed: they miss, and meet again at the right lag', () => {
    const c = two();
    expect(runFree(c)!.result.contact).toBe(true);
    setLag(c, 2);
    expect(lagOf(c)).toBe(2);
    expect(leadIn(c.vehicles[0], 0)).toBeNull();
    // 40 km/h for 2 s, straight back from (0, -28)
    expect(leadIn(c.vehicles[1], 1)!.y).toBeCloseTo(-28 - (2 * 40) / 3.6, 6);
    expect(runFree(c)!.result.contact).toBe(false);
    setLag(c, -2);
    expect(lagOf(c)).toBe(-2);
    expect(runFree(c)!.result.contact).toBe(false);
    setLag(c, meetingLag(c)!);
    expect(runFree(c)!.result.contact).toBe(true);
  });
  it('finds the lag for other speeds, with braking, and says when there is none', () => {
    const c = two();
    c.vehicles[0].drive = { speed: 90, brakeAt: 10, brake: 'abs' };
    c.vehicles[1].drive = { speed: 25, brakeAt: null, brake: 'abs' };
    expect(runFree(c)!.result.contact).toBe(false);
    setLag(c, meetingLag(c)!);
    const r = runFree(c)!.result;
    expect(r.contact).toBe(true);
    // braking starts at the same place of the path, wherever the car comes from
    expect(r.speeds[0] * 3.6).toBeLessThan(80);
    expect(r.speeds[1] * 3.6).toBeCloseTo(25, 0);
    c.vehicles[0].drive = { speed: 30, brakeAt: 2, brake: 'abs' };
    expect(meetingLag(c)).toBeNull();
    c.vehicles[1].path = c.vehicles[1].path!.map((p) => ({ x: p.x + 60, y: p.y }));
    expect(meetingLag(c)).toBeNull();
  });
});
