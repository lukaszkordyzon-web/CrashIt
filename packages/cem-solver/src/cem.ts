import type { ParamValues, Scenario } from '@crashit/physics-core';
import { type Evaluator, OUT, OUT_STRIDE } from './evaluate';
import { cholesky } from './gaussian';
import { type ArchivedIteration, importanceWeights, weightedMoments } from './importance';
import { ParamSpace } from './parameter-space';
import { Rng } from './rng';

export interface CemOptions {
  /** Samples per iteration N. */
  samples: number;
  /** Samples of the first iteration (default N): a wide first look keeps the search from settling in a wrong valley. */
  firstSamples?: number;
  /** Elite fraction ρ. */
  eliteFrac: number;
  /** Mean smoothing α. */
  alpha: number;
  /** Covariance smoothing β. */
  beta: number;
  maxIter: number;
  minIter: number;
  seed: number;
  /** Relative tolerance on the elite-mean cost plateau. */
  tol: number;
  /** Std floor in z (added to the diagonal as variance). */
  zFloor: number;
  /** How many last iterations are archived for the posterior. */
  archiveIters: number;
  /** Posterior refinement: samples per round, max rounds, target ESS and proposal inflation (std factor). */
  postSamples: number;
  postRounds: number;
  postEssTarget: number;
  postInflate: number;
  signal?: AbortSignal;
  onProgress?: (p: CemProgress) => void;
  /** Every evaluated batch (physical parameters x: N×d, outputs: N×OUT_STRIDE) — for a live view of the search. */
  onBatch?: (iter: number, x: Float64Array, out: Float64Array, n: number) => void;
}

export const DEFAULT_CEM: CemOptions = {
  samples: 500,
  eliteFrac: 0.1,
  alpha: 0.7,
  beta: 0.5,
  maxIter: 40,
  minIter: 8,
  seed: 1,
  tol: 5e-3,
  zFloor: 0.02,
  archiveIters: 5,
  postSamples: 0,
  postRounds: 10,
  postEssTarget: 400,
  postInflate: 1.3,
};

export interface CemProgress {
  iter: number;
  evaluations: number;
  bestJ: number;
  eliteMeanJ: number;
  /** Physical-space mean and std of the elite. */
  eliteMean: number[];
  eliteStd: number[];
  /** Max std in z (sampling distribution width). */
  zSpread: number;
}

export interface CemResult {
  space: ParamSpace;
  bestX: number[];
  bestJ: number;
  bestValues: ParamValues;
  history: CemProgress[];
  archive: ArchivedIteration[];
  iterations: number;
  evaluations: number;
  converged: boolean;
  stopReason: 'converged' | 'maxIter' | 'aborted';
  /** Effective sample size of the posterior importance weights after refinement. */
  ess: number;
}

/** Initial z-distribution from bounds and optional priors. */
function initialDistribution(space: ParamSpace, sc: Scenario): { mu: Float64Array; sigma: Float64Array } {
  const mu = new Float64Array(space.d);
  const sigma = new Float64Array(space.d);
  space.specs.forEach((s, k) => {
    if (s.prior) {
      const zm = space.toZ(space.specs.map((q, j) => (j === k ? s.prior!.mean : (q.lo + q.hi) / 2)))[k];
      const p = 1 / (1 + Math.exp(-zm));
      const dxdz = (s.hi - s.lo) * p * (1 - p);
      mu[k] = zm;
      sigma[k] = Math.min(1.5, Math.max(0.1, (2 * s.prior.sigma) / dxdz));
    } else {
      mu[k] = 0;
      sigma[k] = 1.5;
    }
  });
  void sc;
  return { mu, sigma };
}

/**
 * Cross-Entropy Method over the scenario unknowns (docs/02 §3.4).
 * Sampling happens only here (single seeded RNG) ⇒ result is independent of how the evaluator parallelises.
 */
export async function runCem(sc: Scenario, evaluator: Evaluator, options: Partial<CemOptions> = {}): Promise<CemResult> {
  const o: CemOptions = { ...DEFAULT_CEM, ...options };
  const space = new ParamSpace(sc.unknowns);
  const d = space.d;
  if (d === 0) throw new Error('runCem: no unknowns');
  const N = o.samples;
  const nElite = Math.max(2, Math.ceil(o.eliteFrac * N));
  const rng = new Rng(o.seed);

  const init = initialDistribution(space, sc);
  let mu = init.mu;
  let cov = new Float64Array(d * d);
  for (let k = 0; k < d; k++) cov[k * d + k] = init.sigma[k] ** 2;

  // Rank weights w_r ∝ ln(N_e + ½) − ln(r).
  const w = new Float64Array(nElite);
  let wsum = 0;
  for (let r = 0; r < nElite; r++) {
    w[r] = Math.log(nElite + 0.5) - Math.log(r + 1);
    wsum += w[r];
  }
  for (let r = 0; r < nElite; r++) w[r] /= wsum;

  const history: CemProgress[] = [];
  const archive: ArchivedIteration[] = [];
  let bestJ = Infinity;
  let bestX: number[] = [];
  let evaluations = 0;
  let stopReason: CemResult['stopReason'] = 'maxIter';

  for (let iter = 0; iter < o.maxIter; iter++) {
    if (o.signal?.aborted) {
      stopReason = 'aborted';
      break;
    }
    const n = iter === 0 ? Math.max(N, o.firstSamples ?? N) : N;
    const L = cholesky(cov, d);
    const z = new Float64Array(n * d);
    const x = new Float64Array(n * d);
    const xi = new Float64Array(d);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < d; k++) xi[k] = rng.normal();
      for (let r = 0; r < d; r++) {
        let s = mu[r];
        for (let c = 0; c <= r; c++) s += L[r * d + c] * xi[c];
        z[i * d + r] = s;
      }
      space.toX(z, x, i * d, i * d);
    }

    const out = await evaluator.evaluate(x, n);
    evaluations += n;
    o.onBatch?.(iter, x, out, n);
    if (o.signal?.aborted) {
      stopReason = 'aborted';
      break;
    }

    const idx = Array.from({ length: n }, (_, i) => i);
    const Js = (i: number) => {
      const v = out[i * OUT_STRIDE + OUT.J];
      return Number.isFinite(v) ? v : Number.MAX_VALUE;
    };
    // Deterministic sort: ties broken by index.
    const order = idx.sort((a, b) => Js(a) - Js(b) || a - b);

    if (Js(order[0]) < bestJ) {
      bestJ = Js(order[0]);
      bestX = Array.from(x.subarray(order[0] * d, order[0] * d + d));
    }

    archive.push({ mu: mu.slice(), L, z, x, out, n });
    if (archive.length > o.archiveIters) archive.shift();

    // Weighted elite statistics in z.
    const muHat = new Float64Array(d);
    for (let r = 0; r < nElite; r++) {
      const i = order[r];
      for (let k = 0; k < d; k++) muHat[k] += w[r] * z[i * d + k];
    }
    const covHat = new Float64Array(d * d);
    for (let r = 0; r < nElite; r++) {
      const i = order[r];
      for (let a = 0; a < d; a++) {
        const da = z[i * d + a] - muHat[a];
        for (let b = 0; b <= a; b++) covHat[a * d + b] += w[r] * da * (z[i * d + b] - muHat[b]);
      }
    }
    for (let a = 0; a < d; a++) for (let b = 0; b < a; b++) covHat[b * d + a] = covHat[a * d + b];

    const nextMu = new Float64Array(d);
    const nextCov = new Float64Array(d * d);
    for (let k = 0; k < d; k++) nextMu[k] = o.alpha * muHat[k] + (1 - o.alpha) * mu[k];
    for (let k = 0; k < d * d; k++) nextCov[k] = o.beta * covHat[k] + (1 - o.beta) * cov[k];
    for (let k = 0; k < d; k++) nextCov[k * d + k] += o.zFloor * o.zFloor;
    mu = nextMu;
    cov = nextCov;

    // Progress in physical units.
    let eliteMeanJ = 0;
    const em = new Array<number>(d).fill(0);
    const es = new Array<number>(d).fill(0);
    for (let r = 0; r < nElite; r++) {
      const i = order[r];
      eliteMeanJ += Js(i) / nElite;
      for (let k = 0; k < d; k++) em[k] += x[i * d + k] / nElite;
    }
    for (let r = 0; r < nElite; r++) {
      const i = order[r];
      for (let k = 0; k < d; k++) es[k] += (x[i * d + k] - em[k]) ** 2 / nElite;
    }
    let zSpread = 0;
    for (let k = 0; k < d; k++) zSpread = Math.max(zSpread, Math.sqrt(cov[k * d + k]));
    const prog: CemProgress = {
      iter,
      evaluations,
      bestJ,
      eliteMeanJ,
      eliteMean: em,
      eliteStd: es.map(Math.sqrt),
      zSpread,
    };
    history.push(prog);
    o.onProgress?.(prog);

    if (iter + 1 >= o.minIter && history.length > 3) {
      const prev = history[history.length - 4].eliteMeanJ;
      if (Math.abs(prev - eliteMeanJ) < o.tol * (1 + Math.abs(eliteMeanJ))) {
        stopReason = 'converged';
        break;
      }
    }
  }

  // Posterior refinement (docs/02 §3.5): the CEM sampling distribution collapses faster than the
  // posterior, so add rounds drawn from the inflated importance-weighted moments until ESS is adequate.
  let ess = 0;
  if (stopReason !== 'aborted' && archive.length > 0) {
    const M = o.postSamples || N;
    for (let round = 0; ; round++) {
      const iw = importanceWeights(space, archive);
      ess = iw.ess;
      if (ess >= o.postEssTarget || round >= o.postRounds || o.signal?.aborted) break;
      const mom = weightedMoments(archive, iw.w, d);
      const pc = new Float64Array(d * d);
      for (let k = 0; k < d * d; k++) pc[k] = o.postInflate * o.postInflate * mom.cov[k];
      for (let k = 0; k < d; k++) pc[k * d + k] += o.zFloor * o.zFloor;
      const L = cholesky(pc, d);
      const z = new Float64Array(M * d);
      const x = new Float64Array(M * d);
      const xi = new Float64Array(d);
      for (let i = 0; i < M; i++) {
        for (let k = 0; k < d; k++) xi[k] = rng.normal();
        for (let r = 0; r < d; r++) {
          let s = mom.mu[r];
          for (let c = 0; c <= r; c++) s += L[r * d + c] * xi[c];
          z[i * d + r] = s;
        }
        space.toX(z, x, i * d, i * d);
      }
      const out = await evaluator.evaluate(x, M);
      evaluations += M;
      for (let i = 0; i < M; i++) {
        const J = out[i * OUT_STRIDE + OUT.J];
        if (J < bestJ) {
          bestJ = J;
          bestX = Array.from(x.subarray(i * d, i * d + d));
        }
      }
      archive.push({ mu: mom.mu, L, z, x, out, n: M });
    }
  }

  const bestValues = space.apply(sc.values, bestX.length ? bestX : new Array(d).fill(0));
  return {
    space,
    bestX,
    bestJ,
    bestValues,
    history,
    archive,
    iterations: history.length,
    evaluations,
    converged: stopReason === 'converged',
    stopReason,
    ess,
  };
}

