import { describe, expect, it } from 'vitest';
import { B, gait, N, newPed, type PedSpec, pedsOf } from './pedestrian';
import { emptyCase } from './simple/case';
import { freeSummary, meetingDelay, pedText, removeCar, runFree } from './simple/freerun';
import { replayEnd } from './store';
import { LOOKS, PersonMesh } from './ui-3d/personMesh';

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
    const c = street(50, { path: [{ x: 0, y: -8 }, { x: 0, y: 8 }], speed: 12 }, 'skoda-octavia-3', null);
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
  it('feet on the ground stay in place while walking', () => {
    const H = 1.75;
    const a = new Float64Array(3 * N);
    const b = new Float64Array(3 * N);
    for (const v of [1.4, 3.3])
      for (let s = 0; s < 3; s += 0.07) {
        gait(a, H, s, v);
        gait(b, H, s + 0.02, v);
        const planted = [B.anL, B.anR].filter((k) => a[3 * k + 2] < 0.05 * H && b[3 * k + 2] < 0.05 * H);
        for (const k of planted) expect(Math.abs(b[3 * k] + 0.02 - a[3 * k])).toBeLessThan(0.012);
        expect(Math.min(a[3 * B.toL + 2], a[3 * B.anL + 2])).toBeGreaterThan(0);
      }
  });
  it('the figure is a closed skin facing outwards, of the size of the person', () => {
    const m = new PersonMesh(1.75, 1, LOOKS[0]);
    const q = new Float64Array(3 * N);
    gait(q, 1.75, 0.4, 1.4);
    m.update(q);
    const P = m.geometry.attributes.position.array;
    const I = m.geometry.index!.array;
    let vol = 0;
    for (let k = 0; k < I.length; k += 3) {
      const [a, b, c] = [I[k], I[k + 1], I[k + 2]].map((i) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]]);
      vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
    // 75 kg of a person and clothes
    expect(vol).toBeGreaterThan(0.06);
    expect(vol).toBeLessThan(0.11);
    let [lo, hi] = [9, 0];
    for (let k = 2; k < P.length; k += 3) (lo = Math.min(lo, P[k])), (hi = Math.max(hi, P[k]));
    expect(lo).toBeGreaterThan(-0.03);
    expect(hi).toBeGreaterThan(1.65);
    expect(hi).toBeLessThan(1.82);
  });
});
