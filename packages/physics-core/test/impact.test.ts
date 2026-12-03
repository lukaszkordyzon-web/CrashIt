import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  angularMomentum,
  type ImpactBody,
  linearMomentum,
  pdofToClock,
  rotate,
  solveImpact,
} from '../src';

const finite = (lo: number, hi: number) => fc.double({ min: lo, max: hi, noNaN: true, noDefaultInfinity: true });

const arbConfig = fc.record({
  m1: finite(600, 3000),
  m2: finite(600, 40000),
  k1: finite(0.8, 1.4),
  k2: finite(0.8, 1.4),
  x1: finite(-5, -1.5),
  y1: finite(-2, 2),
  x2: finite(1.5, 5),
  y2: finite(-2, 2),
  psi1: finite(-Math.PI, Math.PI),
  psi2: finite(-Math.PI, Math.PI),
  vx1: finite(-5, 40),
  vy1: finite(-20, 20),
  vx2: finite(-30, 10),
  vy2: finite(-20, 20),
  w1: finite(-1, 1),
  w2: finite(-1, 1),
  px: finite(-1, 1),
  py: finite(-2, 2),
  angle: finite(Math.PI / 2 - 0.8, Math.PI / 2 + 0.8),
  e: finite(0, 1),
  muC: finite(0, 1.2),
});

type Cfg = typeof arbConfig extends fc.Arbitrary<infer T> ? T : never;

function bodies(c: Cfg): [ImpactBody, ImpactBody] {
  // Iz ≈ k·m·(L²+W²)/12 for a 4.5 × 1.8 m box.
  const iz = (m: number, k: number) => (k * m * (4.5 * 4.5 + 1.8 * 1.8)) / 12;
  return [
    { mass: c.m1, Iz: iz(c.m1, c.k1), state: { x: c.x1, y: c.y1, psi: c.psi1, vx: c.vx1, vy: c.vy1, omega: c.w1 } },
    { mass: c.m2, Iz: iz(c.m2, c.k2), state: { x: c.x2, y: c.y2, psi: c.psi2, vx: c.vx2, vy: c.vy2, omega: c.w2 } },
  ];
}

const relClose = (a: number, b: number, scale: number, tol: number) => Math.abs(a - b) <= tol * Math.max(1, scale);

describe('Kudlich–Slibar impact — invariants (property based)', () => {
  it('conserves linear and angular momentum, E_def ≥ 0, closed form = energy difference, u_n\' = −e u_n', () => {
    fc.assert(
      fc.property(arbConfig, finite(-10, 10), finite(-10, 10), (c, ox, oy) => {
        const [b1, b2] = bodies(c);
        const r = solveImpact(b1, b2, { point: { x: c.px, y: c.py }, angle: c.angle, e: c.e, muC: c.muC });
        if (r.status === 'NO_CONTACT') return;
        const B = [b1, b2];
        const p0 = linearMomentum(B, r.pre);
        const p1 = linearMomentum(B, r.post);
        const pScale = Math.hypot(p0.x, p0.y) + Math.hypot(r.S.x, r.S.y);
        expect(relClose(p0.x, p1.x, pScale, 1e-12)).toBe(true);
        expect(relClose(p0.y, p1.y, pScale, 1e-12)).toBe(true);
        const O = { x: ox, y: oy };
        const L0 = angularMomentum(B, r.pre, O);
        const L1 = angularMomentum(B, r.post, O);
        expect(relClose(L0, L1, Math.abs(L0) + 20 * pScale, 1e-11)).toBe(true);
        expect(relClose(r.eDef, r.eDefCheck, r.kineticBefore, 1e-9)).toBe(true);
        if (r.status === 'OK') {
          expect(r.eDef).toBeGreaterThanOrEqual(-1e-9 * r.kineticBefore);
          expect(relClose(r.unPost, -c.e * r.un, Math.abs(r.un), 1e-9)).toBe(true);
          // Impulse lies inside (stick) or on the edge (slide) of the Coulomb cone.
          const Sn = r.S.x * r.n.x + r.S.y * r.n.y;
          const St = r.S.x * r.t.x + r.S.y * r.t.y;
          expect(Math.abs(St)).toBeLessThanOrEqual(c.muC * Sn * (1 + 1e-9) + 1e-9);
        }
      }),
      { numRuns: 10_000, seed: 42 },
    );
  });

  it('is invariant under rigid rotation + translation of the whole scene', () => {
    fc.assert(
      fc.property(arbConfig, finite(-Math.PI, Math.PI), finite(-50, 50), finite(-50, 50), (c, rot, tx, ty) => {
        const [b1, b2] = bodies(c);
        const inp = { point: { x: c.px, y: c.py }, angle: c.angle, e: c.e, muC: c.muC };
        const r = solveImpact(b1, b2, inp);
        const tr = (b: ImpactBody): ImpactBody => {
          const p = rotate({ x: b.state.x, y: b.state.y }, rot);
          const v = rotate({ x: b.state.vx, y: b.state.vy }, rot);
          return { ...b, state: { x: p.x + tx, y: p.y + ty, psi: b.state.psi + rot, vx: v.x, vy: v.y, omega: b.state.omega } };
        };
        const P = rotate(inp.point, rot);
        const r2 = solveImpact(tr(b1), tr(b2), { ...inp, point: { x: P.x + tx, y: P.y + ty }, angle: inp.angle + rot });
        expect(r2.status).toBe(r.status);
        if (r.status === 'NO_CONTACT') return;
        expect(relClose(r2.eDef, r.eDef, r.kineticBefore, 1e-9)).toBe(true);
        const S = rotate(r.S, rot);
        const sc = Math.hypot(S.x, S.y);
        expect(relClose(r2.S.x, S.x, sc, 1e-9)).toBe(true);
        expect(relClose(r2.S.y, S.y, sc, 1e-9)).toBe(true);
        expect(relClose(r2.pdof[0], r.pdof[0], 1, 1e-9) || Math.abs(Math.abs(r2.pdof[0] - r.pdof[0]) - 2 * Math.PI) < 1e-9).toBe(true);
      }),
      { numRuns: 2_000, seed: 7 },
    );
  });

  it('is symmetric under swapping vehicle labels', () => {
    fc.assert(
      fc.property(arbConfig, (c) => {
        const [b1, b2] = bodies(c);
        const inp = { point: { x: c.px, y: c.py }, angle: c.angle, e: c.e, muC: c.muC };
        const r = solveImpact(b1, b2, inp);
        const s = solveImpact(b2, b1, inp);
        if (r.status === 'NO_CONTACT') return;
        expect(s.status).toBe(r.status);
        const sc = Math.hypot(r.S.x, r.S.y);
        expect(relClose(s.S.x, -r.S.x, sc, 1e-9)).toBe(true);
        expect(relClose(s.S.y, -r.S.y, sc, 1e-9)).toBe(true);
        expect(relClose(s.eDef, r.eDef, r.kineticBefore, 1e-9)).toBe(true);
      }),
      { numRuns: 2_000, seed: 3 },
    );
  });
});

describe('Kudlich–Slibar impact — analytical limit cases', () => {
  const central = (e: number, muC: number, v1: number, v2: number, m1 = 1500, m2 = 1000) =>
    solveImpact(
      { mass: m1, Iz: 2500, state: { x: -2, y: 0, psi: 0, vx: v1, vy: 0, omega: 0 } },
      { mass: m2, Iz: 1800, state: { x: 2, y: 0, psi: 0, vx: v2, vy: 0, omega: 0 } },
      { point: { x: 0, y: 0 }, angle: Math.PI / 2, e, muC },
    );

  it('collinear central impact matches the 1-D formula Δv₁ = (1+e) m₂/(m₁+m₂) (v₁−v₂)', () => {
    for (const e of [0, 0.15, 0.5, 1]) {
      const r = central(e, 0.5, 20, 5);
      const expected = -((1 + e) * 1000 * (20 - 5)) / 2500;
      expect(r.dv[0].x).toBeCloseTo(expected, 12);
      expect(r.dv[0].y).toBeCloseTo(0, 12);
      expect(r.dv[1].x).toBeCloseTo((-expected * 1500) / 1000, 12);
      const eDef = (0.5 * (1 - e * e) * 1500 * 1000 * 15 * 15) / 2500;
      expect(r.eDef).toBeCloseTo(eDef, 6);
    }
  });

  it('elastic frictionless central impact dissipates nothing', () => {
    expect(Math.abs(central(1, 0, 20, -10).eDef)).toBeLessThan(1e-9);
  });

  it('plastic sticking impact gives a common velocity of the contact point', () => {
    const r = solveImpact(
      { mass: 1500, Iz: 2500, state: { x: -2.2, y: 0.3, psi: 0.2, vx: 15, vy: 1, omega: 0.2 } },
      { mass: 1200, Iz: 2000, state: { x: 1.0, y: -0.5, psi: 1.5, vx: 0, vy: 8, omega: 0 } },
      { point: { x: -0.2, y: 0.4 }, angle: Math.PI / 2, e: 0, muC: 5 },
    );
    expect(r.mode).toBe('stick');
    expect(Math.abs(r.unPost)).toBeLessThan(1e-12);
    expect(Math.abs(r.utPost)).toBeLessThan(1e-12);
  });

  it('separating bodies → NO_CONTACT', () => {
    expect(central(0.1, 0.5, 5, 20).status).toBe('NO_CONTACT');
  });

  it('PDOF: frontal = 12 o\'clock, struck on the left side = 9, struck on the right side = 3', () => {
    const r = central(0.1, 0, 20, 0);
    expect(pdofToClock(r.pdof[0])).toBeCloseTo(12, 9);
    expect(pdofToClock(r.pdof[1])).toBeCloseTo(6, 9); // struck from behind
    // Vehicle 2 heading north (ψ = 90°) hit on its left (west) side by vehicle 1 heading east.
    const t = solveImpact(
      { mass: 1500, Iz: 2500, state: { x: -3, y: 0, psi: 0, vx: 15, vy: 0, omega: 0 } },
      { mass: 1500, Iz: 2500, state: { x: 0, y: 0, psi: Math.PI / 2, vx: 0, vy: 0, omega: 0 } },
      { point: { x: -0.9, y: 0 }, angle: Math.PI / 2, e: 0.1, muC: 0 },
    );
    expect(pdofToClock(t.pdof[1])).toBeCloseTo(9, 9);
    const right = solveImpact(
      { mass: 1500, Iz: 2500, state: { x: -3, y: 0, psi: 0, vx: 15, vy: 0, omega: 0 } },
      { mass: 1500, Iz: 2500, state: { x: 0, y: 0, psi: -Math.PI / 2, vx: 0, vy: 0, omega: 0 } },
      { point: { x: -0.9, y: 0 }, angle: Math.PI / 2, e: 0.1, muC: 0 },
    );
    expect(pdofToClock(right.pdof[1])).toBeCloseTo(3, 9);
  });

  it('eccentric impact induces yaw with the correct sign', () => {
    // Vehicle 1 (east-bound) hits vehicle 2 (at rest, heading north) ahead of its CoG (y > 0):
    // the push towards +x above the CoG must turn vehicle 2 clockwise (ω < 0).
    const r = solveImpact(
      { mass: 1500, Iz: 2500, state: { x: -3, y: 1.2, psi: 0, vx: 15, vy: 0, omega: 0 } },
      { mass: 1500, Iz: 2500, state: { x: 0, y: 0, psi: Math.PI / 2, vx: 0, vy: 0, omega: 0 } },
      { point: { x: -0.9, y: 1.2 }, angle: Math.PI / 2, e: 0.1, muC: 0.3 },
    );
    expect(r.dOmega[1]).toBeLessThan(0);
  });
});
