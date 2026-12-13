import { type MarkEvidence, presetSideImpact, simulate } from '@crashit/physics-core';
import { describe, expect, it } from 'vitest';
import { computeCost } from '../src/cost';
import { markFit } from '../src/marks';

describe('marks on the road as evidence', () => {
  const sc = presetSideImpact();
  const truth = simulate(sc, sc.values, { recordDt: 0.02 });
  const v = sc.vehicles[1];
  // left-front wheel track of P2 over its first second after the impact
  const tr = truth.post!.trajectory!.filter((q) => q.t <= 1);
  const pts = tr.map((q) => {
    const [x, y, psi] = q.s[1];
    return { x: x + Math.cos(psi) * v.lf - Math.sin(psi) * (v.track / 2), y: y + Math.sin(psi) * v.lf + Math.cos(psi) * (v.track / 2) };
  });
  const mark: MarkEvidence = { vehicle: 1, pts, when: 'after', kind: 'tyre', sigma: 0.5 };
  const withMark = { ...sc, evidence: { ...sc.evidence, marks: [mark] } };

  it('the true motion runs along its own wheel mark, also in the solver (coarse track)', () => {
    expect(markFit(sc, truth, mark).rms).toBeLessThan(0.05);
    const solving = simulate(withMark, sc.values);
    expect(solving.post!.trajectory!.length).toBeGreaterThan(10);
    expect(markFit(withMark, solving, mark).rms).toBeLessThan(0.1);
  });

  it('a wrong speed moves the wheel tracks off the mark and raises the cost', () => {
    const wrong = { ...sc.values, v1: sc.values.v1 * 1.25 };
    const a = computeCost(withMark, sc.values, simulate(withMark, sc.values));
    const b = computeCost(withMark, wrong, simulate(withMark, wrong));
    const ta = a.terms.find((t) => t.key === 'mark1')!;
    const tb = b.terms.find((t) => t.key === 'mark1')!;
    expect(ta.sigma).toBeLessThan(0.3);
    expect(tb.sigma).toBeGreaterThan(1);
  });

  it('a braking mark before the impact ends under a wheel at the POI', () => {
    const p = truth.poi[0];
    const vv = sc.vehicles[0];
    const w = { x: p.x + Math.cos(p.psi) * vv.lf - Math.sin(p.psi) * (vv.track / 2), y: p.y + Math.sin(p.psi) * vv.lf + Math.cos(p.psi) * (vv.track / 2) };
    const back = (q: { x: number; y: number }, d: number) => ({ x: q.x - d * Math.cos(p.psi), y: q.y - d * Math.sin(p.psi) });
    const on: MarkEvidence = { vehicle: 0, pts: [back(w, 12), w], when: 'before', kind: 'tyre', sigma: 0.5 };
    expect(markFit(sc, truth, on).rms).toBeLessThan(1e-6);
    // the same mark ending 2 m short of the impact position
    const short: MarkEvidence = { ...on, pts: [back(w, 14), back(w, 2)] };
    expect(markFit(sc, truth, short).rms).toBeGreaterThan(1.9);
  });
});
