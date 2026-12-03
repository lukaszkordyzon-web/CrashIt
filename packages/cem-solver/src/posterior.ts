import { PARAM_META } from '@crashit/physics-core';
import type { CemResult } from './cem';
import { importanceWeights } from './importance';
import { OUT, OUT_STRIDE } from './evaluate';
import { Rng } from './rng';

export interface Histogram {
  lo: number;
  hi: number;
  counts: number[];
}

export interface Marginal {
  key: string;
  label: string;
  unit: string;
  mean: number;
  std: number;
  q05: number;
  q50: number;
  q95: number;
  best: number;
  hist: Histogram;
}

export interface RestSample {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Posterior {
  /** Effective sample size of the importance weights. */
  ess: number;
  nSamples: number;
  marginals: Marginal[];
  derived: Marginal[];
  /** Correlation matrix of the unknowns. */
  corr: number[][];
  /** Weighted resample of rest positions (uncertainty cloud). */
  restCloud: RestSample[];
}

function weightedQuantile(vals: Float64Array, w: Float64Array, qs: number[]): number[] {
  const idx = Array.from(vals.keys()).sort((a, b) => vals[a] - vals[b]);
  const res: number[] = [];
  let acc = 0;
  let qi = 0;
  for (const i of idx) {
    acc += w[i];
    while (qi < qs.length && acc >= qs[qi]) {
      res.push(vals[i]);
      qi++;
    }
  }
  while (res.length < qs.length) res.push(vals[idx[idx.length - 1]]);
  return res;
}

function marginal(key: string, label: string, unit: string, vals: Float64Array, w: Float64Array, best: number, bins = 30): Marginal {
  let mean = 0;
  for (let i = 0; i < vals.length; i++) mean += w[i] * vals[i];
  let v = 0;
  for (let i = 0; i < vals.length; i++) v += w[i] * (vals[i] - mean) ** 2;
  const [q005, q05, q50, q95, q995] = weightedQuantile(vals, w, [0.005, 0.05, 0.5, 0.95, 0.995]);
  let lo = q005;
  let hi = q995;
  if (!(hi > lo)) {
    lo -= 1e-6 + Math.abs(lo) * 1e-3;
    hi += 1e-6 + Math.abs(hi) * 1e-3;
  }
  const counts = new Array<number>(bins).fill(0);
  for (let i = 0; i < vals.length; i++) {
    const b = Math.floor(((vals[i] - lo) / (hi - lo)) * bins);
    if (b >= 0 && b < bins) counts[b] += w[i];
  }
  return { key, label, unit, mean, std: Math.sqrt(v), q05, q50, q95, best, hist: { lo, hi, counts } };
}

/**
 * Approximate posterior p(x|evidence) ∝ exp(−J/2) from archived CEM samples via importance weighting
 * (docs/02 §3.5): w ∝ exp(−J/2) · |dx/dz| / q̄(z).
 */
export function computePosterior(res: CemResult, opts: { cloud?: number; seed?: number } = {}): Posterior {
  const { space, archive } = res;
  const d = space.d;
  const { w, ess, n } = importanceWeights(space, archive);
  const X = new Float64Array(n * d);
  const O = new Float64Array(n * OUT_STRIDE);
  let p = 0;
  for (const a of archive) {
    for (let i = 0; i < a.n; i++, p++) {
      X.set(a.x.subarray(i * d, i * d + d), p * d);
      O.set(a.out.subarray(i * OUT_STRIDE, (i + 1) * OUT_STRIDE), p * OUT_STRIDE);
    }
  }

  const col = (k: number) => {
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) v[i] = X[i * d + k];
    return v;
  };
  const outCol = (k: number) => {
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) v[i] = O[i * OUT_STRIDE + k];
    return v;
  };

  const marginals = space.keys.map((key, k) => marginal(key, PARAM_META[key].label, PARAM_META[key].unit, col(k), w, res.bestX[k]));

  const derived = [
    marginal('eDef', 'energia deformacji E_def', 'J', outCol(OUT.EDEF), w, NaN),
    marginal('dv1', '|Δv₁|', 'm/s', outCol(OUT.DV1), w, NaN),
    marginal('dv2', '|Δv₂|', 'm/s', outCol(OUT.DV2), w, NaN),
  ];

  const corr: number[][] = [];
  for (let a = 0; a < d; a++) {
    corr.push([]);
    for (let b = 0; b < d; b++) {
      let c = 0;
      for (let i = 0; i < n; i++) c += w[i] * (X[i * d + a] - marginals[a].mean) * (X[i * d + b] - marginals[b].mean);
      const den = marginals[a].std * marginals[b].std;
      corr[a].push(den > 0 ? c / den : a === b ? 1 : 0);
    }
  }

  // Systematic resampling of rest positions.
  const nc = opts.cloud ?? 300;
  const rng = new Rng(opts.seed ?? 12345);
  const restCloud: RestSample[] = [];
  let u = rng.uniform() / nc;
  let acc = w[0];
  let i = 0;
  for (let c = 0; c < nc; c++) {
    while (u > acc && i < n - 1) acc += w[++i];
    const o = i * OUT_STRIDE;
    restCloud.push({ x1: O[o + OUT.RX1], y1: O[o + OUT.RY1], x2: O[o + OUT.RX2], y2: O[o + OUT.RY2] });
    u += 1 / nc;
  }

  return { ess, nSamples: n, marginals, derived, corr, restCloud };
}
