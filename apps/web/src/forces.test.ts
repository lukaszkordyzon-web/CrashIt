import { describe, expect, it } from 'vitest';
import { contactIndex, crushedParts, partLoads, wheelLoads } from './forces';
import { emptyCase } from './simple/case';
import { runFree } from './simple/freerun';

describe('forces on the parts of a car', () => {
  const c = emptyCase();
  c.vehicles[0].modelId = 'skoda-octavia-3';
  c.vehicles[1].modelId = 'toyota-yaris-4';
  c.vehicles[0].path = [{ x: -30, y: 0 }, { x: 30, y: 0 }];
  c.vehicles[1].path = [{ x: 30, y: 0.3 }, { x: -30, y: 0.3 }];
  c.vehicles.forEach((v) => (v.drive = { speed: 50, brakeAt: null, brake: 'abs' }));
  const f = runFree(c)!;
  const o = f.result.outcome;
  it('the parts of either car together carry the force between the cars', () => {
    const d = o.detail!;
    const k = d.samples.reduce((b, s, j) => (Math.hypot(s.F.x, s.F.y) > Math.hypot(d.samples[b].F.x, d.samples[b].F.y) ? j : b), 0);
    const F = Math.hypot(d.samples[k].F.x, d.samples[k].F.y);
    for (const i of [0, 1]) {
      const sum = partLoads(f.scenario, o, i).reduce((a, p) => a + p.series[k], 0);
      expect(Math.abs(sum - F) / F).toBeLessThan(0.05);
    }
  });
  it('head-on, the longitudinals and the bumper carry the most, and are on the list of the damaged', () => {
    const top = partLoads(f.scenario, o, 0).slice(0, 3).map((p) => p.name);
    expect(top.some((n) => /podłużnica/.test(n))).toBe(true);
    expect(crushedParts(f.scenario.vehicles[0], o.damage![0].profile!).some((p) => /podłużnica/.test(p.name))).toBe(true);
  });
  it('the wheels carry the weight of the car while it drives, and nothing is shown for them during the contact', () => {
    const w = wheelLoads(f.scenario, o, -0.5, 0)!;
    expect(w.reduce((a, q) => a + q.n, 0) / (f.scenario.vehicles[0].mass * 9.81)).toBeCloseTo(1, 1);
    expect(Math.max(...w.map((q) => q.used))).toBeLessThan(0.2);
    expect(contactIndex(o, 0.02)).not.toBeNull();
    expect(wheelLoads(f.scenario, o, 0.02, 0)).toBeNull();
    expect(contactIndex(o, -0.5)).toBeNull();
  });
});
