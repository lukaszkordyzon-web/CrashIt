import { presetSideImpact, simulate } from '@crashit/physics-core';
import { describe, expect, it } from 'vitest';
import { computeCost } from '../src/cost';

/** Quarter circle of radius R ending at the vehicle's impact position, tangent to its heading. */
function arcTo(x: number, y: number, psi: number, R: number) {
  const cx = x - R * Math.sin(psi);
  const cy = y + R * Math.cos(psi);
  const pts = [];
  for (let k = 0; k <= 12; k++) {
    const a = psi - Math.PI / 2 - (Math.PI / 2) * (1 - k / 12);
    pts.push({ x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) });
  }
  return pts;
}

describe('path of travel in the cost', () => {
  const sc = presetSideImpact();
  const out = simulate(sc, sc.values);
  const pre = out.impact.pre[0];
  const v = Math.hypot(pre.vx, pre.vy);

  it('a curve the car can take at its speed adds nothing', () => {
    const R = (2 * v * v) / (sc.values.muRoad * 9.81);
    const c = computeCost({ ...sc, approach: [arcTo(pre.x, pre.y, pre.psi, R), null] }, sc.values, out);
    expect(c.terms.find((t) => t.key === 'path1')).toBeUndefined();
  });

  it('a curve too sharp for the speed is penalised, braking before the impact eases it', () => {
    const R = (0.6 * v * v) / (sc.values.muRoad * 9.81);
    const path = arcTo(pre.x, pre.y, pre.psi, R);
    const c = computeCost({ ...sc, approach: [path, null] }, sc.values, out);
    const t = c.terms.find((x) => x.key === 'path1');
    expect(t).toBeDefined();
    expect(t!.sigma).toBeGreaterThan(2);
    // braking marks right before the impact: the car was even faster in the curve
    const cb = computeCost({ ...sc, approach: [path, null], approachBrake: [{ dist: 8, share: 0.85 }, null] }, sc.values, out);
    expect(cb.terms.find((x) => x.key === 'path1')!.sigma).toBeGreaterThan(t!.sigma);
  });

  it('a curve tighter than the steering lock is a hard miss', () => {
    const c = computeCost({ ...sc, approach: [arcTo(pre.x, pre.y, pre.psi, 2.5), null] }, sc.values, out);
    const t = c.terms.find((x) => x.key === 'path1');
    expect(t && t.sigma >= 4).toBe(true);
  });
});
