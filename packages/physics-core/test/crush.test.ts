import { describe, expect, it } from 'vitest';
import { crash3Energy, eesFromEnergy, energyFromEes, pdofCorrection, splitEnergy, uniformCrushFromEnergy } from '../src';

describe('CRASH3 / EES', () => {
  const A = 35_000;
  const B = 400_000;
  it('uniform profile matches L(AC + BC²/2 + G)', () => {
    const C = 0.3;
    const L = 1.5;
    const G = (A * A) / (2 * B);
    for (const n of [2, 4, 6]) {
      expect(crash3Energy(new Array(n).fill(C), L, A, B)).toBeCloseTo(L * (A * C + (B * C * C) / 2 + G), 6);
    }
  });

  it('linear profile integrates exactly (trapezoid of C², Simpson-like term)', () => {
    // C(y) = 0.6 y / L on [0, L]: ∫C = 0.3L, ∫C² = 0.12 L
    const L = 1.2;
    const G = (A * A) / (2 * B);
    const exact = A * 0.3 * L + (B / 2) * 0.12 * L + G * L;
    expect(crash3Energy([0, 0.2, 0.4, 0.6], L, A, B)).toBeCloseTo(exact, 6);
  });

  it('inverse of uniform crush round-trips', () => {
    for (const C of [0.05, 0.2, 0.5]) {
      const E = crash3Energy([C, C], 1.4, A, B, 0.3);
      expect(uniformCrushFromEnergy(E, 1.4, A, B, 0.3)).toBeCloseTo(C, 9);
    }
  });

  it('PDOF correction is clamped at 45°', () => {
    expect(pdofCorrection(0)).toBe(1);
    expect(pdofCorrection(Math.PI / 4)).toBeCloseTo(2, 12);
    expect(pdofCorrection(1.2)).toBeCloseTo(2, 12);
  });

  it('EES ↔ energy and series-spring split', () => {
    expect(eesFromEnergy(energyFromEes(9, 1300), 1300)).toBeCloseTo(9, 12);
    const [e1, e2] = splitEnergy(100, 1, 3);
    expect(e1 + e2).toBeCloseTo(100, 12);
    expect(e1 / e2).toBeCloseTo(3, 12); // softer vehicle absorbs more
  });
});
