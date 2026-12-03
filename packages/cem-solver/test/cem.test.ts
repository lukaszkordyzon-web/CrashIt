import { PRESETS, presetSideImpact, type Scenario, simulate } from '@crashit/physics-core';
import { describe, expect, it } from 'vitest';
import {
  computeCost,
  computePosterior,
  evaluateBatch,
  type Evaluator,
  OUT,
  OUT_STRIDE,
  ParamSpace,
  Rng,
  runCem,
  SyncEvaluator,
} from '../src';

describe('cost J(x)', () => {
  it('ground truth of every twin scenario fits the (rounded) evidence: J/ν ≪ 1', () => {
    for (const p of PRESETS) {
      const sc = p.make();
      const out = simulate(sc, sc.truth!);
      const c = computeCost(sc, sc.truth!, out, []);
      expect(c.penalty).toBe(0);
      expect(c.J / c.nResiduals).toBeLessThan(0.1);
      expect(c.nResiduals).toBe(7);
    }
  });

  it('missing contact gets a large, finite and ordered penalty', () => {
    const sc = presetSideImpact();
    const pv = { ...sc.truth!, v1: 0.5, v2: 20 };
    const c = computeCost(sc, pv, simulate(sc, pv));
    expect(Number.isFinite(c.J)).toBe(true);
    expect(c.J).toBeGreaterThan(1e4);
  });
});

describe('batch evaluation', () => {
  it('results do not depend on how the batch is split (worker-count independence)', () => {
    const sc = presetSideImpact();
    const sp = new ParamSpace(sc.unknowns);
    const n = 12;
    const xs = new Float64Array(n * sp.d);
    for (let i = 0; i < n; i++) sp.toX(sp.toZ(sc.unknowns.map((u, k) => u.lo + ((u.hi - u.lo) * ((i * 7 + k * 3) % 11 + 0.5)) / 11)), xs, 0, i * sp.d);
    const whole = new Float64Array(n * OUT_STRIDE);
    evaluateBatch(sc, sp.keys, sc.values, xs, n, whole);
    const parts = new Float64Array(n * OUT_STRIDE);
    for (const [a, b] of [
      [0, 5],
      [5, 6],
      [6, 12],
    ]) {
      evaluateBatch(sc, sp.keys, sc.values, xs.subarray(a * sp.d, b * sp.d), b - a, parts, a * OUT_STRIDE);
    }
    expect(Array.from(parts)).toEqual(Array.from(whole));
  });
});

/** Analytic evaluator: J = Σ ((x−c)/s)². The exact posterior is N(c, s²) per coordinate. */
class QuadraticEvaluator implements Evaluator {
  constructor(
    private readonly c: number[],
    private readonly s: number[],
  ) {}
  async evaluate(xs: Float64Array, n: number): Promise<Float64Array> {
    const d = this.c.length;
    const out = new Float64Array(n * OUT_STRIDE);
    for (let i = 0; i < n; i++) {
      let J = 0;
      for (let k = 0; k < d; k++) J += ((xs[i * d + k] - this.c[k]) / this.s[k]) ** 2;
      out[i * OUT_STRIDE + OUT.J] = J;
    }
    return out;
  }
}

describe('CEM + posterior on an analytic problem', () => {
  const sc = {
    ...presetSideImpact(),
    unknowns: [
      { key: 'v1', lo: 0, hi: 40 },
      { key: 'v2', lo: 0, hi: 40 },
      { key: 'e', lo: 0, hi: 1 },
    ],
  } as Scenario;

  it('finds the minimum and recovers posterior mean/std (importance weighting is calibrated)', async () => {
    const c = [17, 9, 0.3];
    const s = [1.2, 0.6, 0.05];
    const res = await runCem(sc, new QuadraticEvaluator(c, s), { samples: 800, seed: 5, maxIter: 30 });
    res.bestX.forEach((v, k) => expect(Math.abs(v - c[k])).toBeLessThan(0.5 * s[k]));
    const post = computePosterior(res);
    expect(post.ess).toBeGreaterThan(200);
    post.marginals.forEach((m, k) => {
      expect(Math.abs(m.mean - c[k])).toBeLessThan(0.2 * s[k]);
      expect(m.std / s[k]).toBeGreaterThan(0.8);
      expect(m.std / s[k]).toBeLessThan(1.2);
      expect(m.q05).toBeLessThan(c[k]);
      expect(m.q95).toBeGreaterThan(c[k]);
    });
  });

  it('90% intervals are calibrated: coverage over noisy replicas ≈ 90%', async () => {
    // Observations y = c + noise·s; the posterior P5–P95 must cover the true c in ~90% of replicas.
    const s = [1, 0.5, 0.05];
    const c = [15, 10, 0.4];
    let hits = 0;
    let total = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const r = new Rng(1000 + seed);
      const y = c.map((v, k) => v + r.normal() * s[k]);
      const res = await runCem(sc, new QuadraticEvaluator(y, s), { samples: 300, seed, maxIter: 25 });
      computePosterior(res).marginals.forEach((m, k) => {
        total++;
        if (c[k] >= m.q05 && c[k] <= m.q95) hits++;
      });
    }
    expect(hits / total).toBeGreaterThan(0.78);
    expect(hits / total).toBeLessThan(0.99);
  });

  it('is deterministic for a given seed', async () => {
    const run = () => runCem(sc, new QuadraticEvaluator([10, 20, 0.5], [1, 1, 0.1]), { samples: 100, seed: 9, maxIter: 6 });
    const [a, b] = await Promise.all([run(), run()]);
    expect(a.bestX).toEqual(b.bestX);
    expect(a.history).toEqual(b.history);
  });

  it('stops promptly when aborted', async () => {
    const ctl = new AbortController();
    const res = await runCem(sc, new QuadraticEvaluator([10, 20, 0.5], [1, 1, 0.1]), {
      samples: 50,
      maxIter: 100,
      onProgress: (p) => p.iter === 2 && ctl.abort(),
      signal: ctl.signal,
    });
    expect(res.stopReason).toBe('aborted');
    expect(res.iterations).toBe(3);
  });
});

describe('twin experiment (full physics)', () => {
  it('side impact: recovers impact speeds within the posterior band', async () => {
    const sc = presetSideImpact();
    const truth = sc.truth!;
    const res = await runCem(sc, new SyncEvaluator(sc, new ParamSpace(sc.unknowns)), { samples: 400, seed: 11, maxIter: 30 });
    const post = computePosterior(res);
    const best = res.bestValues;
    expect(res.bestJ / 7).toBeLessThan(1);
    expect(Math.abs(best.v1 - truth.v1)).toBeLessThan(1.5);
    expect(Math.abs(best.v2 - truth.v2)).toBeLessThan(1.5);
    for (const key of ['v1', 'v2'] as const) {
      const m = post.marginals.find((q) => q.key === key)!;
      // Allow a small margin for rounding of evidence + finite sampling.
      expect(truth[key]).toBeGreaterThan(m.q05 - 0.5);
      expect(truth[key]).toBeLessThan(m.q95 + 0.5);
    }
  });
});
