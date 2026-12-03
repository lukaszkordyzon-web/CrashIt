import { describe, expect, it } from 'vitest';
import { cholesky, logNormalPdf, ParamSpace, Rng } from '../src';

describe('Rng', () => {
  it('is deterministic per seed and differs between seeds', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    const c = new Rng(43);
    const sa = Array.from({ length: 10 }, () => a.nextU32());
    expect(Array.from({ length: 10 }, () => b.nextU32())).toEqual(sa);
    expect(Array.from({ length: 10 }, () => c.nextU32())).not.toEqual(sa);
  });

  it('normal() has ~zero mean and unit variance', () => {
    const r = new Rng(1);
    let s = 0;
    let s2 = 0;
    const n = 200_000;
    for (let i = 0; i < n; i++) {
      const v = r.normal();
      s += v;
      s2 += v * v;
    }
    expect(Math.abs(s / n)).toBeLessThan(0.01);
    expect(Math.abs(s2 / n - 1)).toBeLessThan(0.01);
  });
});

describe('cholesky / logNormalPdf', () => {
  it('reconstructs A = L Lᵀ', () => {
    const A = Float64Array.from([4, 2, 0.6, 2, 3, 0.5, 0.6, 0.5, 2]);
    const L = cholesky(A, 3);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) {
        let s = 0;
        for (let k = 0; k < 3; k++) s += L[i * 3 + k] * L[j * 3 + k];
        expect(s).toBeCloseTo(A[i * 3 + j], 12);
      }
  });

  it('log pdf of a 1-D standard normal', () => {
    const L = cholesky(Float64Array.from([1]), 1);
    expect(logNormalPdf([1.3], 0, Float64Array.from([0]), L, 1, new Float64Array(1))).toBeCloseTo(-0.5 * 1.69 - 0.5 * Math.log(2 * Math.PI), 12);
  });
});

describe('ParamSpace', () => {
  const sp = new ParamSpace([
    { key: 'v1', lo: 1, hi: 35 },
    { key: 'e', lo: 0, hi: 0.4 },
  ]);
  it('round-trips x → z → x and stays inside bounds', () => {
    const x = new Float64Array(2);
    sp.toX(sp.toZ([12.3, 0.11]), x);
    expect(x[0]).toBeCloseTo(12.3, 9);
    expect(x[1]).toBeCloseTo(0.11, 9);
    sp.toX([50, -50], x);
    expect(x[0]).toBeLessThanOrEqual(35);
    expect(x[1]).toBeGreaterThanOrEqual(0);
  });

  it('log-Jacobian matches finite differences', () => {
    const z = [0.3, -1.2];
    const h = 1e-6;
    const xa = new Float64Array(2);
    const xb = new Float64Array(2);
    let fd = 0;
    for (let k = 0; k < 2; k++) {
      const za = [...z];
      const zb = [...z];
      za[k] -= h;
      zb[k] += h;
      sp.toX(za, xa);
      sp.toX(zb, xb);
      fd += Math.log((xb[k] - xa[k]) / (2 * h));
    }
    expect(sp.logJacobian(z)).toBeCloseTo(fd, 6);
  });
});
