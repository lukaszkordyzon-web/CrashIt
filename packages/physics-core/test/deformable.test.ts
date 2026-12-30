import { describe, expect, it } from 'vitest';
import {
  angularMomentum,
  buildStructure,
  cogToFront,
  defaultVehicle,
  linearMomentum,
  loadForce,
  presetSideImpact,
  type RigidState,
  simulate,
  simulateDeformable,
  solveImpact,
  uniformCrushFromEnergy,
  DentedShape,
  dentedPenetration,
  structureOf,
} from '../src';

const v = defaultVehicle('a');
const xf = cogToFront(v);
const kmh = (x: number) => x / 3.6;

const headOn = (s1: number, s2: number, dy = 0): [RigidState, RigidState] => [
  { x: -xf, y: 0, psi: 0, vx: s1, vy: 0, omega: 0 },
  { x: xf, y: dy, psi: Math.PI, vx: -s2, vy: 0, omega: 0 },
];

describe('deformable structure', () => {
  it('builds a closed outline with stiffer rails, pillars and wheels than skin', () => {
    const st = buildStructure(v);
    expect(st.elements.length).toBeGreaterThan(80);
    const perim = st.elements.reduce((s, e) => s + e.w, 0);
    expect(perim).toBeGreaterThan(2 * (v.length + v.width) - 1);
    expect(perim).toBeLessThan(2 * (v.length + v.width));
    const front = st.elements.filter((e) => e.face === 'front');
    const rail = front.find((e) => e.part === 'rail')!;
    const fender = front.find((e) => e.part === 'fender' || e.part === 'corner')!;
    expect(rail.B).toBeGreaterThan(2 * fender.B);
    const side = st.elements.filter((e) => e.face === 'left');
    expect(side.find((e) => e.part === 'pillar')!.B).toBeGreaterThan(side.find((e) => e.part === 'door')!.B);
    // engine block: the centre of the front gets much stiffer once the crush reaches it
    const centre = front.find((e) => Math.abs(e.s) < 0.1)!;
    expect(loadForce(centre, centre.cs - 0.01) - loadForce(centre, centre.cs - 0.06)).toBeGreaterThan(2.5 * (loadForce(centre, 0.25) - loadForce(centre, 0.2)));
  });
});

describe('deformable impact', () => {
  it('conserves linear and angular momentum (oblique offset impact with friction)', () => {
    const pre: [RigidState, RigidState] = [
      { x: -xf, y: 0, psi: 0.1, vx: 14, vy: 1, omega: 0.2 },
      { x: 0.4, y: -0.3, psi: Math.PI / 2 + 0.3, vx: -2, vy: 9, omega: -0.1 },
    ];
    const r = simulateDeformable([v, defaultVehicle('b', { mass: 1100, Iz: 1600 })], pre, { e: 0.1, muC: 0.5 })!;
    expect(r).not.toBeNull();
    const bodies = [v, { mass: 1100, Iz: 1600 }];
    const p0 = linearMomentum(bodies, r.impact.pre);
    const p1 = linearMomentum(bodies, r.impact.post);
    expect(Math.abs(p1.x - p0.x)).toBeLessThan(1e-6 * Math.hypot(p0.x, p0.y));
    expect(Math.abs(p1.y - p0.y)).toBeLessThan(1e-6 * Math.hypot(p0.x, p0.y));
    const L0 = angularMomentum(bodies as never, r.impact.pre);
    const L1 = angularMomentum(bodies as never, r.impact.post);
    expect(Math.abs(L1 - L0)).toBeLessThan(1e-6 * Math.max(1, Math.abs(L0)) + 1e-3);
    expect(r.impact.eDef).toBeGreaterThan(0);
    expect(r.energy[0] + r.energy[1]).toBeCloseTo(r.impact.eDef, 3);
  });

  it('central head-on of equal cars gives the impulse-model result', () => {
    const pre = headOn(kmh(50), kmh(50));
    const r = simulateDeformable([v, v], pre, { e: 0.1, muC: 0.3 })!;
    const imp = solveImpact({ mass: v.mass, Iz: v.Iz, state: pre[0] }, { mass: v.mass, Iz: v.Iz, state: pre[1] }, { point: { x: 0, y: 0 }, angle: Math.PI / 2, e: 0.1, muC: 0.3 });
    expect(r.impact.dv[0].x).toBeCloseTo(imp.dv[0].x, 0);
    expect(Math.abs(r.impact.dv[0].x - imp.dv[0].x) / Math.abs(imp.dv[0].x)).toBeLessThan(0.02);
    expect(Math.abs(r.impact.dv[0].y)).toBeLessThan(1e-4);
    expect(Math.abs(r.impact.eDef - imp.eDef) / imp.eDef).toBeLessThan(0.03);
    // symmetric: both absorb the same, contact 50–120 ms
    expect(r.energy[0]).toBeCloseTo(r.energy[1], 0);
    expect(r.duration).toBeGreaterThan(0.05);
    expect(r.duration).toBeLessThan(0.12);
  });

  it('fast head-on: the energy stays in the wrecks, they do not bounce off, and the crush keeps growing', () => {
    let last = 0;
    for (const s of [50, 80, 100, 130]) {
      const r = simulateDeformable([v, v], headOn(kmh(s), kmh(s)), { e: 0.1, muC: 0.3 })!;
      const ees = Math.sqrt((2 * r.energy[0]) / v.mass);
      expect(ees / kmh(s)).toBeGreaterThan(0.97);
      expect(-r.impact.post[0].vx / kmh(s)).toBeLessThan(0.15);
      const front = r.profile[0].filter((e) => e.face === 'front' && Math.abs(e.s) < 0.6);
      const mean = front.reduce((q, e) => q + e.crush, 0) / front.length;
      expect(mean).toBeGreaterThan(last + 0.1);
      last = mean;
    }
    expect(last).toBeLessThan(1.7);
  });

  it('restitution: frictionless central impact separates at ≈ e × closing speed', () => {
    for (const e of [0.1, 0.3]) {
      const r = simulateDeformable([v, v], headOn(kmh(30), kmh(30)), { e, muC: 0 })!;
      const sep = r.impact.post[1].vx - r.impact.post[0].vx;
      expect(sep / (2 * kmh(30))).toBeGreaterThan(e - 0.05);
      expect(sep / (2 * kmh(30))).toBeLessThan(e + 0.05);
    }
  });

  it('crush depth agrees with the CRASH3 inverse for a full-width frontal', () => {
    // two equal cars at 2×30 km/h ≡ each into a rigid barrier at 30 km/h
    const r = simulateDeformable([v, v], headOn(kmh(30), kmh(30)), { e: 0.1, muC: 0 })!;
    const front = r.profile[0].filter((e) => e.face === 'front' && Math.abs(e.s) < 0.5);
    const mean = front.reduce((s, e) => s + e.crush, 0) / front.length;
    // the rounded corners meet late and carry little
    const expected = uniformCrushFromEnergy(r.energy[0], v.width * 0.8, v.crushA, v.crushB);
    expect(mean).toBeGreaterThan(0.75 * expected);
    expect(mean).toBeLessThan(1.3 * expected);
  });

  it('converges with the time step', () => {
    const pre: [RigidState, RigidState] = [
      { x: 0.3, y: -0.9 - xf + 0.1, psi: Math.PI / 2, vx: 0, vy: 14, omega: 0 },
      { x: 0, y: 0, psi: 0, vx: 8, vy: 0, omega: 0 },
    ];
    const a = simulateDeformable([v, v], pre, { e: 0.1, muC: 0.4, dt: 1e-4 })!;
    const b = simulateDeformable([v, v], pre, { e: 0.1, muC: 0.4 })!;
    for (const i of [0, 1]) {
      expect(Math.abs(a.impact.dv[i].x - b.impact.dv[i].x)).toBeLessThan(0.05);
      expect(Math.abs(a.impact.dv[i].y - b.impact.dv[i].y)).toBeLessThan(0.05);
      expect(Math.abs(a.impact.dOmega[i] - b.impact.dOmega[i])).toBeLessThan(0.05);
    }
  });

  it('a side hit on the front wheel crushes the side, not the far side, and jams the wheel', () => {
    const struck = defaultVehicle('b', { stiffness: { side: { A: 15_000, B: 120_000 } } });
    // striker's front into the left side of the struck car at its front axle
    const pre: [RigidState, RigidState] = [
      { x: struck.lf, y: 0.9 + xf + 0.02, psi: -Math.PI / 2, vx: 0, vy: -kmh(50), omega: 0 },
      { x: 0, y: 0, psi: 0, vx: 0, vy: 0, omega: 0 },
    ];
    const o = simulateDeformable([v, struck], pre, { e: 0.1, muC: 0.4 })!;
    const left = o.profile[1].filter((e) => e.face === 'left');
    const right = o.profile[1].filter((e) => e.face === 'right');
    expect(Math.max(...left.map((e) => e.crush))).toBeGreaterThan(0.2);
    expect(Math.max(...right.map((e) => e.crush))).toBe(0);
    // the soft side absorbs more than the striker's front
    expect(o.energy[1]).toBeGreaterThan(o.energy[0]);
  });

  it('returns null when the outlines never meet', () => {
    const pre: [RigidState, RigidState] = [
      { x: 0, y: 0, psi: 0, vx: 10, vy: 0, omega: 0 },
      { x: 0, y: 5, psi: 0, vx: 10, vy: 0, omega: 0 },
    ];
    expect(simulateDeformable([v, v], pre, { e: 0.1, muC: 0.4 })).toBeNull();
  });

  it('is fast enough for the inverse solver', () => {
    const pre = headOn(kmh(50), kmh(40), 0.4);
    simulateDeformable([v, v], pre, { e: 0.1, muC: 0.4 });
    const t0 = performance.now();
    for (let k = 0; k < 20; k++) simulateDeformable([v, v], pre, { e: 0.1, muC: 0.4 });
    expect((performance.now() - t0) / 20).toBeLessThan(40);
  });
});

describe('simulate() with the detailed model', () => {
  it('the bodies do not pass through each other: what is left of them overlaps by a few centimetres at most', () => {
    // side impacts, a corner hit and an offset head-on, fast enough to push far into each other
    for (const [x, y, psi, v1, v2] of [[0, -4.2, Math.PI / 2, 25, 22], [-1.5, -4, Math.PI / 2, 25, 25], [3.4, -3.4, 2.3, 22, 22], [4.8, 1.1, Math.PI, 20, 20]]) {
      const sc = presetSideImpact();
      sc.sim.impactModel = 'deformable';
      sc.poi = [{ x: 0, y: 0, psi: 0 }, { x, y, psi }];
      const o = simulate(sc, { ...sc.values, v1, v2, impactDx: 0, impactDy: 0, psi1Off: 0, psi2Off: 0, beta1: 0, beta2: 0, omega1: 0, omega2: 0 }, { recordDt: 0.02 });
      expect(o.status).not.toBe('NO_CONTACT');
      const S = [0, 1].map((i) => new DentedShape(structureOf(sc.vehicles[i]), sc.vehicles[i], o.detail!.profile[i].map((e) => e.crush)));
      const deep = o.post!.trajectory!.filter((q) => q.t > o.detail!.duration).map((q) => ({ t: q.t, d: dentedPenetration(S[0], { x: q.s[0][0], y: q.s[0][1], psi: q.s[0][2] }, S[1], { x: q.s[1][0], y: q.s[1][1], psi: q.s[1][2] })?.depth ?? 0 }));
      // right after the impact the sheet springs back (≈ 0.1–0.2 m); then the bodies are clear of each other
      expect(Math.max(...deep.map((q) => q.d))).toBeLessThan(0.22);
      expect(Math.max(0, ...deep.filter((q) => q.t > o.detail!.duration + 0.25).map((q) => q.d))).toBeLessThan(0.06);
    }
  });

  it('replays the contact phase, reports element crush and damages the wheels', () => {
    const sc = presetSideImpact();
    sc.sim.impactModel = 'deformable';
    const o = simulate(sc, sc.values, { recordDt: 0.01 });
    expect(o.status).not.toBe('NO_CONTACT');
    expect(o.detail).toBeDefined();
    expect(o.detail!.samples.length).toBeGreaterThan(20);
    expect(o.damage![0].profile!.length).toBeGreaterThan(80);
    const tr = o.post!.trajectory!;
    expect(tr[0].t).toBe(0);
    // first contact pose is where the replay starts and the trajectory is continuous through the contact
    expect(tr[0].s[0][0]).toBeCloseTo(o.impact.pre[0].x, 6);
    for (let k = 1; k < tr.length; k++) expect(tr[k].t).toBeGreaterThan(tr[k - 1].t);
    const kc = tr.findIndex((q) => q.t > o.detail!.duration);
    expect(Math.hypot(tr[kc].s[0][0] - tr[kc - 1].s[0][0], tr[kc].s[0][1] - tr[kc - 1].s[0][1])).toBeLessThan(0.5);
    // impulse model for the same scenario: same order of magnitude
    sc.sim.impactModel = 'impulse';
    const oi = simulate(sc, sc.values);
    const dv = (x: typeof o) => Math.hypot(x.impact.dv[1].x, x.impact.dv[1].y);
    expect(dv(o) / dv(oi)).toBeGreaterThan(0.7);
    expect(dv(o) / dv(oi)).toBeLessThan(1.4);
  });
});
