import { computeCost } from '@crashit/cem-solver';
import { crushAt, simulate } from '@crashit/physics-core';
import { describe, expect, it } from 'vitest';
import { buildScenario, caseStiffness, damageEes, damageSpec, measuredProfile } from './case';
import { DEMO_TRUTH, demoCase } from './demo';

describe('inspection measurements as evidence', () => {
  const c = demoCase();
  const base = buildScenario(c)!.scenario;
  const truth = simulate(base, DEMO_TRUTH);

  it('stiffness: indicative class value unless a sourced one is given', () => {
    expect(caseStiffness(c.vehicles[0])!.source).toMatch(/orientacyjne/);
    const v = { ...c.vehicles[0], measured: { A: 90_000, B: 1_500_000, source: 'test X' } };
    expect(caseStiffness(v)).toEqual({ A: 90_000, B: 1_500_000, source: 'test X' });
    expect(damageEes(v)!).toBeGreaterThan(damageEes(c.vehicles[0])!);
  });

  it('a crush profile measured from the true impact fits it and replaces the severity estimate', () => {
    // "measure" the true crush of P2 at the six stations over the marked zone
    const d = damageSpec(c.vehicles[1])!;
    const L = d.width;
    const st = Array.from({ length: 6 }, (_, k) => d.center + L / 2 - (k * L) / 5);
    const c2 = structuredClone(c);
    // the measured crush also sets the overlap of the impact layout: measure again from that geometry until it settles
    let meas = st.map((s) => Math.round(crushAt(truth.detail!.profile[1], d.face, s) * 100) / 100);
    for (let k = 0; k < 3; k++) {
      c2.vehicles[1].measured = { L, c: meas, pdofClock: 9 };
      const o = simulate(buildScenario(c2)!.scenario, DEMO_TRUTH);
      meas = st.map((s) => Math.round(crushAt(o.detail!.profile[1], d.face, s) * 100) / 100);
    }
    expect(Math.max(...meas)).toBeGreaterThan(0.05);
    c2.vehicles[1].measured = { L, c: meas, pdofClock: 9 };
    expect(measuredProfile(c2.vehicles[1])).not.toBeNull();
    const sc = buildScenario(c2)!.scenario;
    expect(sc.evidence.crush?.[1]?.c).toEqual(meas);
    expect(sc.evidence.pdof[1]).not.toBeNull();
    const atTruth = computeCost(sc, DEMO_TRUTH, simulate(sc, DEMO_TRUTH)).terms.find((t) => t.key === 'crush2')!;
    expect(Math.abs(atTruth.sigma)).toBeLessThan(0.5);
    const fast = { ...DEMO_TRUTH, v1: DEMO_TRUTH.v1 * 1.35 };
    const atFast = computeCost(sc, fast, simulate(sc, fast)).terms.find((t) => t.key === 'crush2')!;
    expect(atFast.sigma).toBeGreaterThan(1);
  });

  it('measured friction, position accuracy and the slope reach the scenario', () => {
    const c2 = structuredClone(c);
    c2.muMeasured = { mu: 0.71, sigma: 0.03 };
    c2.accuracy = 'measured';
    c2.slope = { grade: 4, dir: Math.PI / 2 };
    const sc = buildScenario(c2)!.scenario;
    const u = sc.unknowns.find((k) => k.key === 'muRoad')!;
    expect(u.prior).toEqual({ mean: 0.71, sigma: 0.03 });
    expect(sc.values.muRoad).toBe(0.71);
    expect(sc.evidence.rest[0]!.sigmaPos).toBe(0.15);
    expect(sc.slope!.x).toBeCloseTo(0, 9);
    expect(sc.slope!.y).toBeCloseTo(0.04, 9);
  });
});
