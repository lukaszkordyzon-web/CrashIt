/** Dense d×d helpers (row-major Float64Array). */

/** Cholesky A = L Lᵀ with adaptive jitter. Returns lower-triangular L. */
export function cholesky(A: Float64Array, d: number): Float64Array {
  let jitter = 0;
  for (let attempt = 0; attempt < 10; attempt++) {
    const L = new Float64Array(d * d);
    let ok = true;
    for (let i = 0; i < d && ok; i++) {
      for (let j = 0; j <= i; j++) {
        let s = A[i * d + j] + (i === j ? jitter : 0);
        for (let k = 0; k < j; k++) s -= L[i * d + k] * L[j * d + k];
        if (i === j) {
          if (!(s > 0)) {
            ok = false;
            break;
          }
          L[i * d + i] = Math.sqrt(s);
        } else {
          L[i * d + j] = s / L[j * d + j];
        }
      }
    }
    if (ok) return L;
    let tr = 0;
    for (let i = 0; i < d; i++) tr += Math.abs(A[i * d + i]);
    jitter = jitter === 0 ? 1e-10 * (tr / d || 1) : jitter * 10;
  }
  throw new Error('cholesky: matrix not positive definite');
}

/** log N(z; μ, LLᵀ). */
export function logNormalPdf(z: ArrayLike<number>, zOff: number, mu: Float64Array, L: Float64Array, d: number, tmp: Float64Array): number {
  // Solve L y = z − μ (forward substitution).
  let logDet = 0;
  let q = 0;
  for (let i = 0; i < d; i++) {
    let s = z[zOff + i] - mu[i];
    for (let k = 0; k < i; k++) s -= L[i * d + k] * tmp[k];
    tmp[i] = s / L[i * d + i];
    q += tmp[i] * tmp[i];
    logDet += Math.log(L[i * d + i]);
  }
  return -0.5 * q - logDet - 0.5 * d * Math.log(2 * Math.PI);
}

export function logSumExp(a: ArrayLike<number>): number {
  let m = -Infinity;
  for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i];
  if (!Number.isFinite(m)) return m;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.exp(a[i] - m);
  return m + Math.log(s);
}
