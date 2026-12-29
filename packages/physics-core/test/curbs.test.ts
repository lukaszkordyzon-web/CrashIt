import { describe, expect, it } from 'vitest';
import { kerbPinch, kerbWheelDamage, allWheels, defaultVehicle, groundHeight, intersectionCurbs, simulatePostImpact, wheel, type Curb } from '../src';

const A = defaultVehicle('A', { wheelRadius: 0.31 });
const B = defaultVehicle('B');
const pair = [A, B] as [typeof A, typeof A];
// kerb face along y = 2 (x from −50 to 50), pavement on the +y side
const kerb = (height: number): Curb[] => [{ a: { x: -50, y: 2 }, b: { x: 50, y: 2 }, height }];
const run = (vy: number, height: number, curbs = true) =>
  simulatePostImpact(
    pair,
    [allWheels('rolling'), allWheels('locked')],
    [
      [0, 0, Math.PI / 2, vy, 0, 0], // heading +y, towards the kerb
      [40, -40, 0, 0, 0, 0],
    ],
    { dt: 0.002, tMax: 30, mu: 0.8, curbs: curbs ? kerb(height) : undefined },
  );

describe('kerbs', () => {
  it('ground height: pavement left of the face, carriageway elsewhere; intersection kerbs leave both roads low', () => {
    expect(groundHeight(kerb(0.12), { x: 0, y: 3 })).toBe(0.12);
    expect(groundHeight(kerb(0.12), { x: 0, y: 1 })).toBe(0);
    const ic = intersectionCurbs(3.5, 0.12);
    expect(groundHeight(ic, { x: 0, y: 30 })).toBe(0);
    expect(groundHeight(ic, { x: -30, y: 1 })).toBe(0);
    expect(groundHeight(ic, { x: 0, y: 0 })).toBe(0);
    for (const [x, y] of [[5, 5], [-5, 5], [-5, -5], [5, -5], [20, 4]]) expect(groundHeight(ic, { x, y })).toBe(0.12);
  });

  it('a slow car rolling into a high kerb is stopped by it', () => {
    const r = run(1.5, 0.2);
    const ev = r.curbEvents.filter((e) => e.vehicle === 0);
    expect(ev[0].kind).toBe('blocked');
    const frontY = r.final[0][1] + A.lf;
    expect(frontY).toBeLessThan(2.001);
    expect(Math.abs(r.final[0][3])).toBeLessThan(0.06);
  });

  it('a fast car climbs the kerb, losing energy at each axle; energy balance stays exact', () => {
    const free = run(10, 0.12, false);
    const r = run(10, 0.12);
    const ev = r.curbEvents.filter((e) => e.vehicle === 0);
    expect(ev.map((e) => e.kind)).toEqual(['climb', 'climb', 'climb', 'climb']);
    expect(ev.every((e) => e.energy > 0)).toBe(true);
    expect(r.final[0][1]).toBeGreaterThan(2 + A.lr);
    expect(r.final[0][1]).toBeLessThan(free.final[0][1]); // energy lost at the kerb → stops earlier
    const W = r.final[0][6];
    expect(Math.abs(r.kineticEnd[0] + W - r.kinetic0[0]) / r.kinetic0[0]).toBeLessThan(1e-6);
  });
});

describe('a wheel that slides sideways into a kerb', () => {
  // heading along the kerb, sliding to the left into it
  const slide = (v: number, height = 0.12, on = true) =>
    simulatePostImpact(pair, [allWheels('rolling'), allWheels('locked')], [[0, 0, 0, 1, v, 0], [40, -40, 0, 0, 0, 0]], { dt: 0.002, tMax: 30, mu: 0.8, curbs: kerb(height), wheelBreaks: on });
  it('slowly: nothing; faster: bent; fast: both wheels of that side break and fold under the car', () => {
    expect(slide(4.2).wheelBreaks).toHaveLength(0);
    const mid = slide(6);
    expect(mid.wheelBreaks.length).toBeGreaterThan(0);
    expect(mid.wheelBreaks.every((b) => b.damage.state === 'bent')).toBe(true);
    const r = slide(9);
    expect(r.wheelBreaks.map((b) => [b.wheel, b.damage.state]).sort()).toEqual([[0, 'broken'], [2, 'broken']]);
    // the kerb holds the bottom of the left wheels: pushed to the right, under the car, the top leans out
    expect(r.wheelBreaks[0].damage.camber).toBeLessThan(-0.8);
  });
  it('a low kerb lets the wheel ride up; the damage can be switched off; driving over a kerb straight breaks nothing', () => {
    expect(slide(9, 0.05).wheelBreaks).toHaveLength(0);
    expect(slide(9, 0.12, false).wheelBreaks).toHaveLength(0);
    expect(run(10, 0.12).wheelBreaks).toHaveLength(0);
  });
});

describe('tyres and rims at a kerb', () => {
  it('fast over a kerb: every tyre is pinched flat and the rim dented, slowly or over a low one nothing happens', () => {
    const fast = run(20, 0.15).wheelBreaks;
    expect(fast.length).toBeGreaterThan(0);
    expect(fast.every((b) => b.damage.state === 'flat' && b.damage.flat && b.damage.rim! > 0.01)).toBe(true);
    expect(run(20, 0.04).wheelBreaks).toHaveLength(0);
    expect(kerbPinch(9, 0.15).state).toBe('ok');
    expect(kerbPinch(12, 0.15).state).toBe('flat');
    expect(kerbPinch(12, 0.1).state).toBe('ok');
  });
  it('a wheel reached by the crush loses its air and its rim is bent', () => {
    const w = kerbWheelDamage(5, 1, 1, true);
    expect(w.state).toBe('bent');
    expect(w.flat).toBe(true);
    expect(w.rim).toBeGreaterThan(0.01);
  });
});

describe('dynamic load transfer', () => {
  it('braking with the front axle only: transfer shortens the stop, rear-only lengthens it', () => {
    const fr = [wheel('locked'), wheel('locked'), wheel('rolling'), wheel('rolling')];
    const re = [wheel('rolling'), wheel('rolling'), wheel('locked'), wheel('locked')];
    const dist = (w: typeof fr, lt: boolean) =>
      simulatePostImpact(pair, [w, allWheels('locked')], [[0, 0, 0, 15, 0, 0], [0, 80, 0, 0, 0, 0]], { dt: 0.002, tMax: 30, mu: 0.8, loadTransfer: lt }).final[0][0];
    expect(dist(fr, true)).toBeLessThan(dist(fr, false) * 0.95);
    expect(dist(re, true)).toBeGreaterThan(dist(re, false) * 1.05);
  });
});
