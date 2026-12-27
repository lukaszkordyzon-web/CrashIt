import { computePosterior, ParamSpace, runCem, SyncEvaluator } from '@crashit/cem-solver';
import { describe, expect, it } from 'vitest';
import { buildScenario } from './case';
import { DEMO_TRUTH, demoCase } from './demo';

// its own file: takes over a minute, so it runs beside the other tests
describe('simple case solved', () => {
  it('demo: the inverse solver recovers the impact speeds', async () => {
    const sc = buildScenario(demoCase())!.scenario;
    const res = await runCem(sc, new SyncEvaluator(sc, new ParamSpace(sc.unknowns)), { samples: 300, maxIter: 30, seed: 3, postRounds: 2 });
    const post = computePosterior(res);
    for (const key of ['v1', 'v2'] as const) {
      const m = post.marginals.find((q) => q.key === key)!;
      expect(Math.abs(res.bestValues[key] - DEMO_TRUTH[key]) * 3.6).toBeLessThan(8);
      expect(DEMO_TRUTH[key]).toBeGreaterThan(m.q05 - 1);
      expect(DEMO_TRUTH[key]).toBeLessThan(m.q95 + 1);
    }
  }, 240_000); // ≈ 9000 runs of the detailed structure model
});
