import { describe, expect, it } from 'vitest';
import { emptyCase } from './case';
import { demoCase } from './demo';
import { runFree } from './freerun';
import { sampleCars } from './mode';
import { pathsTo } from './place';
import { answered, askFor, ASKS, nextBlank, nextOnMap, required } from './story';

describe('the description can be filled in any order', () => {
  it('points at the nearest missing fact and never at an optional one', () => {
    const c = emptyCase();
    expect(askFor(null, 'place', 'solve', c)).toBe('place');
    expect(nextBlank('place', c, 'solve')).toBe('car0');
    expect(nextBlank('rest0', c, 'solve')).toBe('rest1');
    const d = demoCase();
    expect(ASKS.solve.filter((a) => required(a) && !answered(a, d, []))).toEqual([]);
    expect(nextBlank('place', d, 'solve')).toBeNull();
    d.vehicles[1].rest = null;
    // looks on from the present place, then from the beginning
    expect(nextBlank('damage1', d, 'solve')).toBe('rest1');
  });
  it('one click on the map after another: only what a click can place', () => {
    const c = emptyCase();
    // solved along the paths nothing but the wrecks is placed by a click
    expect(nextOnMap('car1', c)).toBeNull();
    expect(nextBlank('car1', { ...c, vehicles: c.vehicles.map((v) => ({ ...v, modelId: 'toyota-yaris-4' })) as typeof c.vehicles }, 'solve')).toBe('path0');
    c.rails = false;
    expect(nextOnMap('impact', c)).toBe('from0');
    // a car without a model cannot be placed where it stopped
    expect(nextOnMap('from1', c)).toBeNull();
    c.vehicles[1].modelId = 'vw-golf-7';
    expect(nextOnMap('from1', c)).toBe('rest1');
  });
});

describe('the free run has no steps', () => {
  it('opens with two cars that can be let go at once, and hit each other', () => {
    const c = emptyCase();
    sampleCars(c, { x: 100, y: 20 });
    expect(runFree(c)!.result.contact).toBe(true);
    expect(c.vehicles[0].path![1]).toEqual({ x: 100, y: 20 });
    pathsTo(c, { x: 0, y: 0 });
    const xs = c.vehicles.flatMap((v) => v.path!.map((p) => p.x));
    expect(Math.min(...xs) + Math.max(...xs)).toBe(0);
    for (const step of ['place', 'cars', 'crash', 'result'] as const) expect(askFor('impact', step, 'free', c)).toBe('result');
  });
});
