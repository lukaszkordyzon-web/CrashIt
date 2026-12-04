import { describe, expect, it } from 'vitest';
import {
  allWheels,
  applyWheelDamage,
  assessSafety,
  crumpleLength,
  defaultVehicle,
  injuryRisk,
  presetSideImpact,
  simulate,
  wheelDamage,
} from '../src';

const v = defaultVehicle('A', { wheelRadius: 0.31 });

describe('wheel damage from crush', () => {
  it('front crush: bumper only → wheels intact; reaching the tyre → bent (toe-out); past the hub → jammed', () => {
    const at = (depth: number) => wheelDamage(v, { face: 'front', center: 0.55, width: 0.8, depth });
    expect(at(0.3).every((w) => w.state === 'ok')).toBe(true);
    const bent = at(0.75);
    expect(bent[0].state).toBe('bent');
    expect(bent[0].toe).toBeGreaterThan(0); // left wheel points outwards (left)
    expect(bent[1].state).toBe('ok'); // right wheel outside the zone
    expect(at(1.0)[0].state).toBe('jammed');
  });

  it('side crush over the front wheel: bent, then jammed when driven ~18 cm inboard', () => {
    const at = (depth: number) => wheelDamage(v, { face: 'right', center: v.lf, width: 1, depth });
    expect(at(0.15)[1].state).toBe('bent');
    expect(at(0.15)[0].state).toBe('ok');
    expect(at(0.3)[1].state).toBe('jammed');
    expect(at(0.3)[3].state).toBe('ok');
  });

  it('a bent wheel steers off and drags, a jammed wheel locks', () => {
    const w = applyWheelDamage(allWheels('rolling'), [
      { state: 'bent', toe: 0.1, camber: 0, intrusion: 0.05, drag: 0.3 },
      { state: 'jammed', toe: -0.2, camber: 0, intrusion: 0.4, drag: 1 },
      { state: 'ok', toe: 0, camber: 0, intrusion: 0, drag: 0 },
      { state: 'ok', toe: 0, camber: 0, intrusion: 0, drag: 0 },
    ]);
    expect(w[0]).toMatchObject({ mode: 'braked', brakeFactor: 0.3, steer: 0.1 });
    expect(w[1].mode).toBe('locked');
    expect(w[2].mode).toBe('rolling');
  });

  it('the forward model applies it: faster impact → deeper crush → more wheels damaged', () => {
    const sc = presetSideImpact();
    const slow = simulate(sc, { ...sc.truth!, v1: 8 });
    const fast = simulate(sc, { ...sc.truth!, v1: 25 });
    expect(fast.damage![1].zone.depth).toBeGreaterThan(slow.damage![1].zone.depth);
    const n = (o: typeof slow) => o.damage!.flatMap((d) => d.wheels).filter((w) => w.state !== 'ok').length;
    expect(n(fast)).toBeGreaterThanOrEqual(n(slow));
    const off = simulate({ ...sc, sim: { ...sc.sim, wheelDamage: false } }, { ...sc.truth!, v1: 25 });
    expect(off.rest[1].x).not.toBeCloseTo(fast.rest[1].x, 3);
  });
});

describe('forces and occupant safety', () => {
  const sc = presetSideImpact();
  const pv = { ...sc.truth!, v1: 15 };
  const o = simulate(sc, pv);
  const s = assessSafety(sc.vehicles, o.impact, o.damage!, pv.e);

  it('crash pulse: impulse = ∫F dt, duration of tens of ms, Newton 3 and Δv = S/m', () => {
    const S = Math.hypot(o.impact.S.x, o.impact.S.y);
    let I = 0;
    for (let k = 1; k < s.pulse.samples.length; k++) {
      const a = s.pulse.samples[k - 1];
      const b = s.pulse.samples[k];
      I += 0.5 * (a.F + b.F) * (b.t - a.t);
    }
    expect(Math.abs(I - S) / S).toBeLessThan(0.01);
    expect(s.pulse.duration).toBeGreaterThan(0.03);
    expect(s.pulse.duration).toBeLessThan(0.2);
    for (let i = 0; i < 2; i++) expect(Math.abs(s.vehicles[i].dv - S / sc.vehicles[i].mass) / s.vehicles[i].dv).toBeLessThan(1e-9);
    expect(s.vehicles[0].peakAcc).toBeGreaterThan(s.vehicles[0].meanAcc);
  });

  it('occupant measures grow with impact speed; side crush deeper than the door → compartment intrusion', () => {
    const pv2 = { ...sc.truth!, v1: 25 };
    const o2 = simulate(sc, pv2);
    const s2 = assessSafety(sc.vehicles, o2.impact, o2.damage!, pv2.e);
    for (let i = 0; i < 2; i++) {
      expect(s2.vehicles[i].asi).toBeGreaterThan(s.vehicles[i].asi);
      expect(s2.vehicles[i].risk).toBeGreaterThan(s.vehicles[i].risk);
    }
    const struck = s2.vehicles[1];
    expect(struck.kind === 'near-side' || struck.kind === 'far-side').toBe(true);
    expect(struck.intrusion).toBeCloseTo(Math.max(0, struck.crush - struck.crumple), 9);
  });

  it('risk curves are monotone; near-side is the most dangerous at equal Δv', () => {
    expect(injuryRisk('frontal', 30)).toBeLessThan(injuryRisk('frontal', 60));
    expect(injuryRisk('near-side', 35)).toBeGreaterThan(injuryRisk('frontal', 35));
    expect(crumpleLength(v, 'left', 0, 1.2)).toBeLessThan(crumpleLength(v, 'left', v.lf + 0.8, 0.6));
  });
});
