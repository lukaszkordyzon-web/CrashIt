import type { Marginal } from '@crashit/cem-solver';
import { describe, expect, it } from 'vitest';
import { buildScenario, type SimpleCase, solveItem, type SolveItem, type SolveKey } from './case';
import { demoCase } from './demo';
import { solveAlerts } from './solve-check';

const D = Math.PI / 180;
const base = demoCase();
const withItems = (o: Partial<Record<SolveKey, Partial<SolveItem>>>): SimpleCase => {
  const c = structuredClone(base);
  c.solve = Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { ...solveItem(c, k as SolveKey), ...v }]));
  return c;
};
const keys = (c: SimpleCase) => buildScenario(c)!.scenario.unknowns.map((u) => u.key as string);

describe('what the solver may change', () => {
  it('searches everything unless told otherwise', () => {
    expect(keys(base)).toEqual(['v1', 'v2', 'impactDx', 'impactDy', 'psi1Off', 'psi2Off', 'contactAngle', 'e', 'muC', 'muRoad']);
  });
  it('holds known quantities, also against an earlier solution', () => {
    const c = withItems({ v2: { mode: 'known', value: 36 }, impact: { mode: 'known' }, psi1: { mode: 'known' } });
    expect(keys(c)).toEqual(['v1', 'psi2Off', 'contactAngle', 'e', 'muC', 'muRoad']);
    const old = { ...buildScenario(base)!.scenario.values, v2: 20, impactDx: 1, psi1Off: 0.2, v1: 15 };
    const v = buildScenario(c, old)!.scenario.values;
    expect([v.v2, v.impactDx, v.psi1Off, v.v1]).toEqual([10, 0, 0, 15]);
  });
  it('limits a speed to the given range, in any order', () => {
    const u = buildScenario(withItems({ v1: { mode: 'range', lo: 72, hi: 36 } }))!.scenario.unknowns[0];
    expect([u.lo, u.hi]).toEqual([10, 20]);
  });
  it('still has something to fit when everything is known', () => {
    const k = { mode: 'known' } as const;
    expect(keys(withItems({ v1: k, v2: k, psi1: k, psi2: k, impact: k, mu: k, contact: k }))).toEqual(['contactAngle', 'e', 'muC']);
  });
});

describe('inputs that contradict the evidence', () => {
  const m = (key: string, q50: number) => ({ key, q50 }) as Marginal;
  const run = (c: SimpleCase, ms: Marginal[], fit = 0.5) => solveAlerts(c, buildScenario(c)!.scenario, ms, fit).map((a) => a.key);
  it('says nothing about a consistent result', () => {
    expect(run(base, [m('v1', 14), m('psi1Off', 3 * D), m('impactDx', 0.3), m('muRoad', 0.79)])).toEqual([]);
  });
  it('reports a direction the solver had to turn, the more certain the sooner', () => {
    const c = structuredClone(base);
    c.vehicles[0].headingCertainty = 'exact';
    expect(run(base, [m('psi1Off', -5 * D)])).toEqual([]);
    expect(run(c, [m('psi1Off', -5 * D)])).toEqual(['psi1Off']);
  });
  it('reports results pressed against a limit and a poor fit with fixed values', () => {
    expect(run(base, [m('impactDx', 0), m('impactDy', -1.95)])).toEqual(['impact']);
    expect(run(withItems({ v1: { mode: 'range', lo: 30, hi: 60 } }), [m('v1', 59 / 3.6)])).toEqual(['v1']);
    expect(run(withItems({ v2: { mode: 'known', value: 60 } }), [], 6)).toEqual(['known']);
  });
});
