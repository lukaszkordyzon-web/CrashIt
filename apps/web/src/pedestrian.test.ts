import { cogHeightOf, cogToRear } from '@crashit/physics-core';
import { Euler, Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { B, gait, N, newPed, type PedSpec, pedsOf, stride } from './pedestrian';
import { posesAt, suspensionTrack } from './playback';
import { emptyCase } from './simple/case';
import { freeSummary, meetingDelay, pedText, removeCar, runFree } from './simple/freerun';
import { replayEnd } from './store';
import { designOf } from './ui-3d/carDesign';
import { figureOf, PersonMesh } from './ui-3d/personMesh';

/** One car along x at `v` km/h that starts to brake 2 m before the person at the origin; the other stands far off. */
const street = (v: number, ped: Partial<PedSpec> = {}, model = 'skoda-octavia-3', brakeAt: number | null = 38) => {
  const c = emptyCase();
  c.vehicles[0].modelId = model;
  c.vehicles[1].modelId = 'toyota-yaris-4';
  c.vehicles[0].path = [{ x: -40, y: 0 }, { x: 90, y: 0 }];
  c.vehicles[1].path = [{ x: 0, y: 60 }, { x: 0, y: 80 }];
  c.vehicles[0].drive = { speed: v, brakeAt, brake: 'abs' };
  c.vehicles[1].drive = { speed: 0, brakeAt: null, brake: 'abs' };
  c.pedestrians = [{ ...newPed(), path: [{ x: 0, y: 0 }], ...ped }];
  return c;
};
const go = (c: ReturnType<typeof street>) => {
  const r = runFree(c)!;
  return { r, p: pedsOf(r.outcome)[0] };
};
const pts = (p: ReturnType<typeof go>['p'], t: number) => p.at(t, new Float32Array(3 * N));

describe('a person hit by a car', () => {
  it.each([
    [30, 'skoda-octavia-3', 'adult'],
    [40, 'skoda-octavia-3', 'adult'],
    [50, 'hyundai-tucson-4', 'adult'],
    [60, 'hyundai-tucson-4', 'adult'],
    [40, 'hyundai-tucson-4', 'child'],
    [50, 'skoda-octavia-3', 'child'],
  ] as const)('is thrown as far as in real accidents: %i km/h, %s, %s', (v, model, kind) => {
    const { p } = go(street(v, { kind }, model));
    // Happer et al. (SAE 2000-01-0846), braking car: v = 12.7·√d − 2.6 km/h, ± 9 km/h
    expect(Math.abs(12.7 * Math.sqrt(p.hit!.thrown) - 2.6 - p.hit!.speed * 3.6)).toBeLessThan(9);
  });
  it('keeps its bones, makes up no energy, does not sink into the road and comes to lie', () => {
    const { p } = go(street(50));
    const h = p.hit!;
    const a = pts(p, h.t).slice();
    const len = (q: Float32Array, i: number, j: number) => Math.hypot(q[3 * i] - q[3 * j], q[3 * i + 1] - q[3 * j + 1], q[3 * i + 2] - q[3 * j + 2]);
    let last = a;
    for (let t = h.t + 1 / 60; t < p.end; t += 1 / 60) {
      const q = pts(p, t).slice();
      for (const [i, j] of [[B.hipL, B.knL], [B.knR, B.anR], [B.shL, B.elL], [B.head, B.neck], [B.shL, B.shR]]) expect(Math.abs(len(q, i, j) / len(a, i, j) - 1)).toBeLessThan(0.12);
      expect(Math.min(...[...Array(N).keys()].map((k) => q[3 * k + 2]))).toBeGreaterThan(-0.06);
      expect(q[3 * B.waist + 2]).toBeLessThan(3);
      for (let k = 0; k < N; k++) expect(Math.hypot(q[3 * k] - last[3 * k], q[3 * k + 1] - last[3 * k + 1], q[3 * k + 2] - last[3 * k + 2]) * 60).toBeLessThan(3.2 * h.speed + 8);
      last = q;
    }
    expect(last[3 * B.waist + 2]).toBeLessThan(0.45);
    expect(last[3 * B.head + 2]).toBeLessThan(0.6);
  });
  it('the driver brakes from the moment of the hit unless told otherwise, and the replay lasts until the person lies', () => {
    const c = street(50, {}, 'skoda-octavia-3', null);
    const a = go(c);
    expect(a.r.outcome.pre!.at(-1)!.s[0][0]).toBeLessThan(35);
    expect(replayEnd(a.r.outcome)).toBeGreaterThanOrEqual(a.p.end);
    c.vehicles[0].drive!.onPed = 'none';
    expect(go(c).r.outcome.pre!.at(-1)!.s[0][0]).toBeGreaterThan(70);
  });
});

/** Deepest corner of the figure inside the body of the first car [m], from the hit on. */
function inCar(r: ReturnType<typeof go>['r'], p: ReturnType<typeof go>['p']): number {
  const v = r.scenario.vehicles[0];
  const [d, back, hc] = [designOf(v), cogToRear(v), cogHeightOf(v)];
  const springs = suspensionTrack(r.scenario, r.outcome, 0, r.outcome.pre![0].t);
  const m = new PersonMesh(p.height, figureOf(p.spec.kind, 0), true);
  const c = new Vector3();
  let worst = 0;
  for (let t = p.hit!.t - 0.1; t < p.hit!.t + 3; t += 1 / 30) {
    m.update(pts(p, t));
    const P = m.corners();
    const a = posesAt(r.scenario, r.outcome, t)[0];
    const s = springs(t);
    const inv = new Matrix4().makeRotationZ(a.psi).setPosition(a.x, a.y, 0).multiply(new Matrix4().makeRotationFromEuler(new Euler(s.roll, s.pitch, 0, 'YXZ')).setPosition(0, 0, hc + s.z)).invert();
    for (let i = 0; i < P.length; i += 12) {
      c.fromArray(P, i).applyMatrix4(inv);
      if (Math.abs(c.x) < 3.2 && Math.abs(c.y) < 1.1) worst = Math.max(worst, -d.f(c.x + back, c.y, c.z + hc));
    }
  }
  return worst;
}

describe('the car and the person', () => {
  it.each([
    [50, 'skoda-octavia-3', 'adult', 0],
    [30, 'skoda-octavia-3', 'adult', 0.5],
    [90, 'bmw-x5-g05', 'adult', 0.3],
    [40, 'hyundai-tucson-4', 'child', 0],
    [15, 'hyundai-tucson-4', 'child', 0],
  ] as const)('the person does not go through the bodywork: %i km/h, %s, %s', (v, model, kind, y) => {
    const { r, p } = go(street(v, { kind, path: [{ x: 0, y }] }, model));
    expect(inCar(r, p)).toBeLessThan(0.08);
  });
  it('leaves dents, deeper at a higher speed, and cracks the windscreen with the head', () => {
    const sum = (v: number) => go(street(v)).p.hit!.dents;
    const [slow, fast] = [sum(25), sum(70)];
    const deep = (d: typeof slow) => Math.max(...d.map((q) => q.depth));
    expect(slow.length).toBeGreaterThan(0);
    expect(deep(fast)).toBeGreaterThan(deep(slow));
    expect(deep(fast)).toBeLessThanOrEqual(0.1);
    expect(fast.some((q) => q.part === 'maska' || q.part === 'krawędź maski')).toBe(true);
    const all = [60, 80, 100].flatMap((v) => go(street(v, {}, 'toyota-yaris-4')).p.hit!.dents);
    expect(all.some((q) => q.web > 0.5 && q.part === 'szyba czołowa')).toBe(true);
  });
});

describe('a scene with one car', () => {
  it('runs without the other car and throws the person just as far', () => {
    const c = street(50);
    const two = go(c).p.hit!;
    removeCar(c, 1);
    const { r, p } = go(c);
    expect(p.hit!.thrown).toBeCloseTo(two.thrown, 1);
    expect(r.result.contact).toBe(false);
    const text = freeSummary(r.result, r.scenario).join(' ');
    expect(text).toMatch(/P1 przejechał/);
    expect(text).not.toMatch(/P2|minęły/);
    // nothing of the scene lies far away
    for (const q of [r.outcome.contactPoint, ...r.outcome.poi, ...r.outcome.rest]) expect(Math.hypot(q.x, q.y)).toBeLessThan(200);
  });
  it('the car that stays becomes P1 with its path and speed, and may hit a tree', () => {
    const c = street(50);
    delete c.pedestrians;
    c.vehicles[1].path = [{ x: 0, y: 60 }, { x: 0, y: 100 }];
    c.vehicles[1].drive = { speed: 40, brakeAt: null, brake: 'abs', delay: 2 };
    c.obstacles = [{ kind: 'tree', a: { x: 0, y: 85 } }];
    removeCar(c, 0);
    expect(c.vehicles[0].modelId).toBe('toyota-yaris-4');
    expect(c.vehicles[0].drive).toMatchObject({ speed: 40, delay: 0 });
    const r = runFree(c)!;
    expect(freeSummary(r.result, r.scenario).join(' ')).toMatch(/P1 uderzył w drzewo/);
  });
});

describe('a person on foot', () => {
  it('walks along the drawn path, sets out when told and is told apart from one who was hit', () => {
    const c = street(50, { path: [{ x: 60, y: 30 }, { x: 60, y: 40 }], speed: 5, delay: 1 });
    const { r, p } = go(c);
    const t0 = r.outcome.pre![0].t;
    expect(pts(p, t0 + 0.9)[3 * B.waist + 1]).toBeCloseTo(30, 1);
    expect(pts(p, t0 + 3)[3 * B.waist + 1]).toBeCloseTo(30 + 2 * (5 / 3.6), 0);
    expect(p.hit).toBeNull();
    expect(pedText([p], t0)[0]).toMatch(/nie potrącony/);
  });
  it('a time of setting out is found at which the car hits them', () => {
    const c = street(50, { path: [{ x: 0, y: -8 }, { x: 0, y: 8 }], speed: 18 }, 'skoda-octavia-3', null);
    expect(go(c).p.hit).toBeNull();
    const d = meetingDelay(c, 0);
    expect(d).not.toBeNull();
    c.pedestrians![0].delay = d!;
    expect(go(c).p.hit?.car).toBe(0);
  });
  it('who has too far to walk is on the way already when the run starts', () => {
    const c = street(50, { path: [{ x: 0, y: -20 }, { x: 0, y: 8 }], speed: 5 }, 'skoda-octavia-3', null);
    const d = meetingDelay(c, 0)!;
    expect(d).toBeLessThan(-8);
    c.pedestrians![0].delay = d;
    expect(go(c).p.hit?.car).toBe(0);
  });
  it('feet on the ground do not slip, the knees and hips bend as they do in people', () => {
    const H = 1.75;
    const a = new Float64Array(3 * N);
    const b = new Float64Array(3 * N);
    for (const v of [1.4, 3.3]) {
      const D = stride(H, v);
      let [most, least] = [0, 180];
      for (let f = 0; f < 1; f += 0.02) {
        gait(a, H, f, v);
        gait(b, H, f + 0.002, v);
        // left foot flat on the ground
        if (v < 2 ? f > 0.1 && f < 0.3 : f > 0.08 && f < 0.12) expect(Math.abs(b[3 * B.anL] + 0.002 * D - a[3 * B.anL])).toBeLessThan(0.001);
        // rolling off: the toes stay where they are
        if (v < 2 && f > 0.4 && f < 0.58) expect(Math.abs(b[3 * B.toL] + 0.002 * D - a[3 * B.toL])).toBeLessThan(0.002);
        expect(Math.min(a[3 * B.toL + 2], a[3 * B.anL + 2])).toBeGreaterThan(0);
        const u = [0, 1, 2].map((i) => a[3 * B.knL + i] - a[3 * B.hipL + i]);
        const w = [0, 1, 2].map((i) => a[3 * B.anL + i] - a[3 * B.knL + i]);
        const knee = (Math.acos((u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (Math.hypot(...u) * Math.hypot(...w))) * 180) / Math.PI;
        [most, least] = [Math.max(most, knee), Math.min(least, knee)];
        // and only backwards
        expect(u[2] * w[0] - u[0] * w[2]).toBeGreaterThan(-1e-6);
      }
      expect(least).toBeLessThan(15);
      expect(Math.abs(most - (v < 2 ? 60 : 100))).toBeLessThan(12);
    }
  });
  it('sets out and stops without a jump', () => {
    const c = street(50, { path: [{ x: 60, y: 30 }, { x: 60, y: 34 }], speed: 6, delay: 0.5 });
    const { r, p } = go(c);
    const t0 = r.outcome.pre![0].t;
    let last = pts(p, t0).slice();
    for (let t = t0 + 1 / 60; t < t0 + 5; t += 1 / 60) {
      const q = pts(p, t).slice();
      for (let k = 0; k < 3 * N; k++) expect(Math.abs(q[k] - last[k]) * 60).toBeLessThan(7.5);
      last = q;
    }
    expect(last[3 * B.waist + 1]).toBeCloseTo(34, 1);
  });
  it.each(['man', 'woman', 'child'] as const)('the figure (%s) is as tall as the person, stands on the road and keeps its shape', (f) => {
    const H = f === 'child' ? 1.2 : 1.75;
    const m = new PersonMesh(H, f, true);
    const q = new Float64Array(3 * N);
    const size = (w: number) => {
      gait(q, H, 0.3, 1.4, w);
      m.update(q);
      const P = m.corners();
      let [lo, hi, wide] = [9, 0, 0];
      for (let k = 0; k < P.length; k += 3) [lo, hi, wide] = [Math.min(lo, P[k + 2]), Math.max(hi, P[k + 2]), Math.max(wide, Math.abs(P[k + 1]))];
      return [lo, hi, wide];
    };
    for (const w of [0, 1]) {
      const [lo, hi, wide] = size(w);
      expect(Math.abs(lo)).toBeLessThan(0.025);
      expect(Math.abs(hi / H - 1)).toBeLessThan(0.045);
      expect(wide).toBeLessThan(0.21 * H);
    }
  });
});
