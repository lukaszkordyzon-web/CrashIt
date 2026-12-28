import { computeCost, computePosterior, ParamSpace, runCem, SyncEvaluator } from '@crashit/cem-solver';
import { lagRange, NEUTRAL_VALUES, railImpact, type Scenario, simulate } from '@crashit/physics-core';
import { describe, expect, it } from 'vitest';
import { buildScenario, missingFor } from './case';
import { demoCase } from './demo';
import { setRails } from './mode';
import { twin } from './railsTruth';

const line = (...p: Array<[number, number]>) => p.map(([x, y]) => ({ x, y }));
const SIDE = { paths: [line([-35, 0], [0, 0], [25, 0]), line([2, -28], [2, 0], [2, 20])] as [ReturnType<typeof line>, ReturnType<typeof line>], speeds: [58, 34] as [number, number], lag: -0.6, after: 'abs' as const };

describe('impact found by driving along the paths', () => {
  const { c, run } = twin(SIDE);
  const sc = buildScenario(c)!.scenario;
  const at = (o: object) => railImpact(sc, { ...NEUTRAL_VALUES, v1: 58 / 3.6, v2: 34 / 3.6, ...o });

  it('needs no impact point, and the cars stay on their lines whatever the unknowns', () => {
    expect(c.impact).toBeNull();
    expect(missingFor(c)).toEqual([]);
    for (const meet of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const im = at({ meet, off1: 0.3 });
      expect(im.met).toBe(true);
      expect(im.poi[0].y).toBeCloseTo(0.3, 6);
      expect(im.poi[1].x).toBeCloseTo(2, 6);
      expect(im.poi[1].psi).toBeCloseTo(Math.PI / 2, 6);
    }
    // who is first decides which part is struck
    expect(at({ meet: 0.1 }).poi[1].y).not.toBeCloseTo(at({ meet: 0.9 }).poi[1].y, 0);
  });
  it('meets where the full free run meets at the same speeds and lag', () => {
    const v = [58 / 3.6, 34 / 3.6];
    const [lo, hi] = lagRange(sc.rails!, sc.vehicles, v[0], v[1])!;
    const im = at({ meet: (SIDE.lag - lo) / (hi - lo) });
    run.outcome.poi.forEach((p, i) => expect(Math.hypot(p.x - im.poi[i].x, p.y - im.poi[i].y)).toBeLessThan(0.5));
  });
  it('says so when the paths do not meet', () => {
    const far = structuredClone(c);
    far.vehicles[1].path = far.vehicles[1].path!.map((p) => ({ x: p.x + 60, y: p.y }));
    expect(missingFor(far).some((m) => m.text.includes('nie spotykają'))).toBe(true);
    const s: Scenario = { ...sc, rails: { paths: [far.vehicles[0].path!, far.vehicles[1].path!] } };
    const o = simulate(s, { ...NEUTRAL_VALUES, v1: 10, v2: 10 });
    expect(o.status).toBe('NO_CONTACT');
    expect(computeCost(s, s.values, o).J).toBeGreaterThan(1e4);
  });
  it('a case with a point and directions gets paths through it, and back', () => {
    const d = demoCase();
    const h = d.vehicles.map((v) => v.heading!);
    setRails(d, true);
    expect(missingFor(d)).toEqual([]);
    expect(buildScenario(d)!.scenario.rails).toBeTruthy();
    setRails(d, false);
    d.vehicles.forEach((v, i) => expect(v.heading).toBeCloseTo(h[i], 6));
    expect(buildScenario(d)!.scenario.layout).toBeTruthy();
  });
  it('recovers the speeds of an accident made by the free run', async () => {
    const res = await runCem(sc, new SyncEvaluator(sc, new ParamSpace(sc.unknowns)), { samples: 160, maxIter: 14, firstSamples: 500, seed: 3, postRounds: 2 });
    const post = computePosterior(res);
    ([58, 34] as const).forEach((v, i) => {
      const m = post.marginals.find((q) => q.key === (i ? 'v2' : 'v1'))!;
      expect(m.q05 * 3.6 - 3).toBeLessThan(v);
      expect(m.q95 * 3.6 + 3).toBeGreaterThan(v);
    });
  }, 120_000);
});
