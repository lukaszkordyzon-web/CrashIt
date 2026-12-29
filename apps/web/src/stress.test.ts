import { VEHICLES, toVehicleParams } from '@crashit/vehicle-db';
import { describe, expect, it } from 'vitest';
import { emptyCase } from './simple/case';
import { runFree } from './simple/freerun';
import { carStress, stressStep } from './stress';
import { carFrame } from './ui-3d/carFrame';

describe('frame of the body', () => {
  it('every body style gives one connected frame', () => {
    const seen = new Set<string>();
    for (const m of VEHICLES) {
      if (seen.has(m.body)) continue;
      seen.add(m.body);
      const f = carFrame(toVehicleParams(m));
      const group = f.nodes.map((_, k) => k);
      const root = (k: number): number => (group[k] === k ? k : (group[k] = root(group[k])));
      for (const b of f.bars) group[root(b.i)] = root(b.j);
      expect(new Set(f.nodes.map((_, k) => root(k))).size, m.id).toBe(1);
      // no joint bridges a real gap
      const gap = Math.max(...f.bars.filter((_, k) => f.member[k] < 0).map((b) => Math.hypot(...[0, 1, 2].map((a) => f.nodes[b.i][a] - f.nodes[b.j][a]))));
      expect(gap, m.id).toBeLessThan(0.45);
      expect(f.nodes.flat().every(Number.isFinite)).toBe(true);
    }
    expect(seen.size).toBeGreaterThan(4);
  });
});

const crash = (speed: number, side: boolean) => {
  const c = emptyCase();
  c.vehicles[0].modelId = 'skoda-octavia-3';
  c.vehicles[1].modelId = 'toyota-yaris-4';
  c.vehicles[0].path = [{ x: -30, y: 0 }, { x: 30, y: 0 }];
  c.vehicles[1].path = side ? [{ x: 0.4, y: -30 }, { x: 0.4, y: 30 }] : [{ x: 30, y: 0.3 }, { x: -30, y: 0.3 }];
  c.vehicles.forEach((v) => (v.drive = { speed, brakeAt: null, brake: 'abs' }));
  const f = runFree(c)!;
  return { sc: f.scenario, o: f.result.outcome };
};

describe('stress in the parts of the body', () => {
  const show = (r: ReturnType<typeof crash>, i: number) => {
    const s = carStress(r.sc, r.o, i)!;
    return s;
  };
  const strain = (s: ReturnType<typeof show>, name: RegExp) => Math.max(...s.members.filter((m) => name.test(m.name)).map((m) => m.peak / m.limit));
  it('head-on: the crash boxes and front longitudinals yield, the rear and the roof do not', () => {
    const r = crash(50, false);
    for (const i of [0, 1]) {
      const s = show(r, i);
      expect(strain(s, /crash box przedni/)).toBe(1);
      expect(s.members.slice(0, 8).some((m) => /podłużnica przednia/.test(m.name))).toBe(true);
      expect(strain(s, /crash box tylny|zderzaka tylnego|rama dachu/)).toBeLessThan(0.9);
      // starts from nothing and is over when the contact ends
      expect(Math.max(...s.ratio[0])).toBeLessThan(0.2);
      expect(stressStep(s, -0.1)).toBeNull();
      expect(stressStep(s, 1)).toBeNull();
      expect(stressStep(s, 0.02)).toBeGreaterThan(0);
    }
  });
  it('hit in the side: the struck side works harder than the other, the other car takes it on its front', () => {
    const r = crash(50, true);
    const tops = [0, 1].map((i) => show(r, i));
    const struck = r.o.damage![0].profile!.filter((e) => e.crush > 0.05 && (e.face === 'left' || e.face === 'right')).length > r.o.damage![1].profile!.filter((e) => e.crush > 0.05 && (e.face === 'left' || e.face === 'right')).length ? 0 : 1;
    const sum = (s: (typeof tops)[0], re: RegExp) => s.members.filter((m) => re.test(m.name)).reduce((a, m) => a + (m as unknown as { top: number }).top, 0);
    const [l, p] = [sum(tops[struck], /(próg|słupek B|belka drzwi.*) lew/), sum(tops[struck], /(próg|słupek B|belka drzwi.*) praw/)];
    expect(Math.max(l, p)).toBeGreaterThan(1.3 * Math.min(l, p));
    expect(strain(tops[1 - struck], /przedn/)).toBeGreaterThan(0.7);
  });
  it('harder hits strain the body more', () => {
    const mean = (v: number) => show(crash(v, false), 0).most.reduce((a, b) => a + b, 0);
    expect(mean(60)).toBeGreaterThan(1.15 * mean(20));
  });
});
