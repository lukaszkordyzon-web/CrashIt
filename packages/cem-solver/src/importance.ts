import { OUT, OUT_STRIDE } from './evaluate';
import { logNormalPdf } from './gaussian';
import type { ParamSpace } from './parameter-space';

export interface ArchivedIteration {
  mu: Float64Array;
  L: Float64Array;
  z: Float64Array;
  x: Float64Array;
  out: Float64Array;
  n: number;
}

/** Mixture log-density of all archived proposal distributions at z (defensive importance sampling). */
export function mixtureLogDensity(archive: ArchivedIteration[], z: ArrayLike<number>, off: number, d: number, tmp: Float64Array): number {
  let m = -Infinity;
  const vals = new Float64Array(archive.length);
  let total = 0;
  archive.forEach((a, k) => {
    vals[k] = logNormalPdf(z, off, a.mu, a.L, d, tmp);
    if (vals[k] > m) m = vals[k];
    total += a.n;
  });
  let s = 0;
  archive.forEach((a, k) => {
    s += (a.n / total) * Math.exp(vals[k] - m);
  });
  return m + Math.log(s);
}

export interface Weighted {
  /** Normalised weights, in archive order. */
  w: Float64Array;
  ess: number;
  n: number;
}

/** Self-normalised weights w ∝ exp(−J/2)·|dx/dz| / q̄(z) — target p(x) ∝ exp(−J/2) on the box. */
export function importanceWeights(space: ParamSpace, archive: ArchivedIteration[]): Weighted {
  const d = space.d;
  const n = archive.reduce((s, a) => s + a.n, 0);
  const logw = new Float64Array(n);
  const tmp = new Float64Array(d);
  let p = 0;
  for (const a of archive) {
    for (let i = 0; i < a.n; i++, p++) {
      const J = a.out[i * OUT_STRIDE + OUT.J];
      logw[p] = -0.5 * J + space.logJacobian(a.z, i * d) - mixtureLogDensity(archive, a.z, i * d, d, tmp);
    }
  }
  let m = -Infinity;
  for (let i = 0; i < n; i++) if (logw[i] > m) m = logw[i];
  const w = new Float64Array(n);
  let s = 0;
  for (let i = 0; i < n; i++) {
    w[i] = Number.isFinite(logw[i]) ? Math.exp(logw[i] - m) : 0;
    s += w[i];
  }
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    w[i] /= s;
    s2 += w[i] * w[i];
  }
  return { w, ess: 1 / s2, n };
}

/** Weighted mean and covariance of archived z. */
export function weightedMoments(archive: ArchivedIteration[], w: Float64Array, d: number): { mu: Float64Array; cov: Float64Array } {
  const mu = new Float64Array(d);
  let p = 0;
  for (const a of archive) for (let i = 0; i < a.n; i++, p++) for (let k = 0; k < d; k++) mu[k] += w[p] * a.z[i * d + k];
  const cov = new Float64Array(d * d);
  p = 0;
  for (const a of archive)
    for (let i = 0; i < a.n; i++, p++)
      for (let r = 0; r < d; r++) {
        const dr = a.z[i * d + r] - mu[r];
        for (let c = 0; c < d; c++) cov[r * d + c] += w[p] * dr * (a.z[i * d + c] - mu[c]);
      }
  return { mu, cov };
}
