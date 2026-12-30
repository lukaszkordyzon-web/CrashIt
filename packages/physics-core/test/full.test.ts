import { describe, expect, it } from 'vitest';
import { findModel, toVehicleParams } from '../../vehicle-db/src/index';
import { allWheels, beamGain, cogHeightOf, offRoad, rollCorners, rollSection, type DrivePlan, freeRun, heightGains, heightMatch, memberDamage, NEUTRAL_VALUES, type Scenario, simulateDeformable, simulatePostImpact, structureBand } from '../src/index';

const car = (id: string, load = 75) => toVehicleParams(findModel(id)!, load);
const [O, Y, X5] = ['skoda-octavia-3', 'toyota-yaris-4', 'bmw-x5-g05'].map((id) => car(id));
const D = 180 / Math.PI;
const scene = (over: Partial<Scenario> = {}): Scenario => ({
  name: '',
  vehicles: [O, Y],
  wheels: [allWheels('rolling'), allWheels('rolling')],
  poi: [{ x: 0, y: 0, psi: 0 }, { x: 0, y: 0, psi: 0 }],
  contact: { point: { x: 0, y: 0 }, angle: 0 },
  values: { ...NEUTRAL_VALUES, muRoad: 0.75, e: 0.1, muC: 0.5 },
  unknowns: [],
  evidence: { rest: [] } as unknown as Scenario['evidence'],
  sim: { dt: 0.004, tMax: 15, impactModel: 'deformable', full: true },
  muPeak: 1.15,
  ...over,
});
const go = (sc: Scenario, plans: [DrivePlan, DrivePlan | null]) => freeRun(sc, plans, [{ x: 0, y: 0, psi: 0 }, { x: 900, y: 900, psi: 0 }], { recordDt: 0.02 });
const cross = (extra: Partial<DrivePlan> = {}): [DrivePlan, DrivePlan] => [
  { path: [{ x: -30, y: 0 }, { x: 30, y: 0 }], speed: 50 / 3.6, ...extra },
  { path: [{ x: 0, y: -30 }, { x: 0, y: 30 }], speed: 50 / 3.6, ...extra },
];

describe('heights of the structures', () => {
  it('two cars meet fully, an SUV rides over the front of a small car', () => {
    const f = (v: typeof O) => structureBand(v, 'front');
    expect(heightGains(heightMatch(f(O), f(O)))).toEqual([1, 1]);
    const m = heightMatch(f(X5), f(O));
    expect(m.over).toBeGreaterThan(0.05);
    const [suv, low] = heightGains(m);
    expect(low).toBeLessThan(suv);
    // the same the other way round
    expect(heightGains(heightMatch(f(O), f(X5)))).toEqual([low, suv]);
    // braking lowers the nose of the SUV: they meet better
    expect(heightMatch(f(X5), f(O), -0.05).share).toBeGreaterThan(m.share);
  });
  it('the bumper beam brings in the other rail when one is hit', () => {
    expect(beamGain(O, 'front', -0.9, 0.9)).toBe(1);
    expect(beamGain(O, 'front', 0.2, 0.9)).toBeGreaterThan(1);
    expect(beamGain(O, 'left', 0.2, 0.9)).toBe(1);
  });
});

describe('against published crash tests', () => {
  // NHTSA NCAP, rigid wall, about 56 km/h: greatest crush measured on the car (sources in docs/walidacja)
  it.each([['vw-golf-7', 0.36, 0.45], ['vw-tiguan-2', 0.395, 0.395], ['bmw-x5-g05', 0.41, 0.41]])('%s: crush between the rails within 6 cm of the test', (id, lo, hi) => {
    const v = car(id, 180);
    const u = 56.3 / 3.6;
    // a car against its mirror image is a car against a wall
    const r = simulateDeformable([v, v], [{ x: -4, y: 0, psi: 0, vx: u, vy: 0, omega: 0 }, { x: 4, y: 0, psi: Math.PI, vx: -u, vy: 0, omega: 0 }], { e: 0.1, muC: 0.5 })!;
    // a wall flattens the middle evenly; at the corners the two cars hook into each other as no wall does
    for (const e of r.profile[0].filter((q) => q.face === 'front' && Math.abs(q.s) < 0.5)) {
      expect(e.crush).toBeGreaterThan(lo - 0.06);
      expect(e.crush).toBeLessThan(hi + 0.06);
    }
  });
});

describe('springs, dampers and turning wheels', () => {
  const stop = (lock: boolean, v = 100) => {
    const r = go(scene(), [{ path: [{ x: 0, y: 0 }, { x: 200, y: 0 }], speed: v / 3.6, brakeAt: 10, lockBrake: lock }, null]);
    return { r, d: r.approach.find((q) => Math.hypot(q.s[0][3], q.s[0][4]) < 0.3)!.s[0][0] - 10 };
  };
  it('ABS stops shorter than locked wheels; the nose dives by a degree or two', () => {
    const [abs, locked] = [stop(false), stop(true)];
    const dec = (100 / 3.6) ** 2 / 2 / abs.d;
    expect(dec).toBeGreaterThan(6.8);
    expect(dec).toBeLessThan(8.6);
    expect(locked.d).toBeGreaterThan(abs.d);
    const dive = Math.max(...abs.r.approach.map((q) => q.a![0][1])) * D;
    expect(dive).toBeGreaterThan(1);
    expect(dive).toBeLessThan(4);
  });
  it('locked wheels do not turn and leave marks, wheels held by ABS go on turning', () => {
    const turned = (r: ReturnType<typeof go>) => r.approach.at(-1)!.a![0][3];
    const [abs, locked] = [stop(false), stop(true)];
    expect(turned(abs.r)).toBeGreaterThan(turned(locked.r) + 50);
    expect(locked.r.approach.some((q) => q.a![0][7] === 15)).toBe(true);
  });
  it('a car driven at the rear spins in a bend too tight for its speed; with ESP it does not', () => {
    const R = 40;
    const path = [{ x: 0, y: 0 }, ...Array.from({ length: 40 }, (_, k) => ({ x: 20 + R * Math.sin(k * 0.12), y: R * (1 - Math.cos(k * 0.12)) }))];
    const run = (esp: boolean) => go(scene({ vehicles: [{ ...O, drive: 'RWD' }, Y] }), [{ path, speed: 65 / 3.6, esp }, null]).logs[0]!;
    expect(run(false).spun).toBe(true);
    expect(run(true).spun).toBeFalsy();
  });
});

describe('after the first impact', () => {
  it('a second blow adds to the crush that is there, and is kept as a stage of its own', () => {
    const o = go(scene(), cross()).outcome;
    expect(o.stages!.length).toBeGreaterThan(1);
    for (let k = 1; k < o.stages!.length; k++) {
      expect(o.stages![k].t).toBeGreaterThan(o.stages![k - 1].t);
      for (const i of [0, 1]) o.stages![k].crush[i].forEach((c, n) => expect(c).toBeGreaterThanOrEqual(o.stages![k - 1].crush[i][n] - 1e-9));
    }
    const last = o.stages!.at(-1)!;
    expect(o.damage![0].profile!.map((e) => e.crush)).toEqual(Array.from(last.crush[0]));
  });
  it('a driver who brakes after the impact stops sooner', () => {
    const way = (after: DrivePlan['after']) => {
      const o = go(scene(), cross({ after })).outcome;
      return [0, 1].reduce((a, i) => a + Math.hypot(o.rest[i].x - o.poi[i].x, o.rest[i].y - o.poi[i].y), 0);
    };
    expect(way('brake')).toBeLessThan(way('none'));
  });
  it('parts give way from the outside in: beam, crash boxes, rails, engine', () => {
    const o = go(scene({ vehicles: [O, O] }), [{ path: [{ x: -30, y: 0 }, { x: 40, y: 0 }], speed: 85 / 3.6 }, { path: [{ x: 30, y: 0 }, { x: -40, y: 0 }], speed: 85 / 3.6 }]).outcome;
    const m = memberDamage(O, o.detail!.profile[0], o.detail!.samples.map((q) => ({ t: q.t, crush: q.crush?.[0] })));
    const t = (k: string) => m.find((q) => q.key === k)!.t!;
    expect(t('beamF')).toBeLessThanOrEqual(t('boxFL'));
    expect(t('boxFL')).toBeLessThan(t('railFL'));
    expect(t('boxFL')).toBeLessThan(t('engine'));
    expect(m.some((q) => /tyln/.test(q.name))).toBe(false);
  });
  it('a roof struck by the ground is pushed in, on the side it fell on', () => {
    // sliding sideways into a high kerb, to the left
    const kerb = [{ a: { x: -100, y: 2 }, b: { x: 100, y: 2 }, height: 0.15 }];
    const run = (v: number) => simulatePostImpact([O, O], [allWheels('locked'), allWheels('locked')], [[0, 0, 0, 0, v / 3.6, 0], [1e4, 1e4, 0, 0, 0, 0]], { dt: 0.004, tMax: 15, mu: 0.75, curbs: kerb });
    const hits = run(70).roofHits;
    expect(hits.length).toBeGreaterThan(0);
    // one entry for a blow, not for every step of rocking on the edge
    expect(hits.length).toBeLessThan(12);
    expect(hits[0].side).toBe('left');
    expect(Math.max(...hits.map((h) => h.crush))).toBeGreaterThan(0.02);
    for (const h of hits) expect(h.crush).toBeLessThanOrEqual(0.5);
    expect(run(12).roofHits).toEqual([]);
  });
  it('a car that rolled over comes to lie flat on a side, the roof or its wheels, not on an edge', () => {
    const kerb = [{ a: { x: -100, y: 2 }, b: { x: 100, y: 2 }, height: 0.15 }];
    for (const v of [35, 45, 55, 65, 75, 85]) for (const u of [0, 8]) for (const sign of [1, -1]) {
      const k = kerb.map((q) => ({ ...q, a: { x: sign * q.a.x, y: sign * q.a.y }, b: { x: sign * q.b.x, y: sign * q.b.y } }));
      const r = simulatePostImpact([O, O], [allWheels('locked'), allWheels('locked')], [[0, 0, 0, u, (sign * v) / 3.6, 0], [1e4, 1e4, 0, 0, 0, 0]], { dt: 0.004, tMax: 15, mu: 0.75, curbs: k, chassis: undefined });
      expect(r.status, `${v} ${u}`).toBe('OK');
      const z = rollCorners(rollSection(O, cogHeightOf(O)), r.roll[0].phi).map((q) => q.z).sort((a, b) => a - b);
      // two corners of the section on the ground
      expect(z[1] - z[0], `${v} km/h: ${(r.roll[0].phi * D).toFixed(0)}°`).toBeLessThan(0.05);
    }
  });
  it('a tripped car rolls on or falls back on its wheels; it does not slide a long way on its side', () => {
    const kerb = [{ a: { x: -300, y: 2 }, b: { x: 300, y: 2 }, height: 0.15, depth: 2 }];
    const rest = new Set<string>();
    for (const u of [0, 12, 25]) for (const v of [30, 45, 60, 80]) for (const w of [0, 1.5]) {
      const r = simulatePostImpact([O, O], [allWheels('rolling'), allWheels('rolling')], [[0, 0, 0, u, v / 3.6, w], [1e4, 1e4, 0, 0, 0, 0]], { dt: 0.004, tMax: 15, mu: 0.75, curbs: kerb, recordDt: 0.05 });
      rest.add(r.roll[0].rest);
      let [run, most] = [0, 0];
      const tr = r.trajectory!;
      for (let k = 1; k < tr.length; k++) {
        const a = Math.abs(Math.atan2(Math.sin(tr[k].s[0][6]), Math.cos(tr[k].s[0][6])));
        run = a > 1.2 && a < 2.1 ? run + Math.hypot(tr[k].s[0][0] - tr[k - 1].s[0][0], tr[k].s[0][1] - tr[k - 1].s[0][1]) : 0;
        most = Math.max(most, run);
      }
      expect(most, `${u} m/s along, ${v} km/h across, yaw ${w}`).toBeLessThan(w ? 18 : 36);
      // thrown forward at speed it does not stay on its side
      if (u === 25) expect(r.roll[0].rest).not.toBe('side');
    }
    expect(rest.has('wheels')).toBe(true);
  });
  it('the verge begins behind the pavement', () => {
    const kerb = [{ a: { x: -50, y: 2 }, b: { x: 50, y: 2 }, height: 0.12, depth: 2 }];
    expect([0, 3, 5].map((y) => offRoad(kerb, { x: 0, y }))).toEqual([false, false, true]);
    expect(offRoad(undefined, { x: 0, y: 9 })).toBe(false);
  });
});
