import { posesAt, steerAt } from '../playback';
import { describe, expect, it } from 'vitest';
import { emptyCase } from './case';
import { demoCase } from './demo';
import { freeMissing, freeSummary, lagOf, leadIn, meetingLag, runFree, setLag } from './freerun';
import { pathsWithoutImpact, sampleCars } from './mode';

describe('free run without an impact point', () => {
  it('needs only models and paths, and finds the collision by itself', () => {
    const c = emptyCase();
    expect(freeMissing(c).map((m) => m.step)).toEqual(['cars', 'cars', 'crash', 'crash']);
    c.vehicles.forEach((v, i) => {
      v.modelId = 'vw-golf-7';
      v.path = i ? [{ x: 40, y: 0 }, { x: 5, y: 0 }] : [{ x: -40, y: 0 }, { x: -5, y: 0 }];
      v.drive = { speed: 50, brakeAt: null, brake: 'abs' };
    });
    expect(c.impact).toBeNull();
    expect(runFree(c)!.result.contact).toBe(true);
    // a car at 0 km/h stands at the start of its path until it is hit
    c.vehicles[1].path = [{ x: 0, y: 0 }, { x: 0, y: 6 }];
    c.vehicles[1].drive!.speed = 0;
    const r = runFree(c)!.result;
    expect(r.contact).toBe(true);
    expect(r.speeds[1]).toBeLessThan(0.2);
  });
  it('takes over a reconstruction: the path is drawn up to the old impact point, once', () => {
    const c = demoCase();
    c.vehicles[0].path = [{ x: -30, y: -1.8 }, { x: -12, y: -1.8 }];
    c.vehicles[1].stationary = true;
    delete c.vehicles[1].path;
    expect(pathsWithoutImpact(c)).toBe(true);
    expect(c.vehicles[0].path!.at(-1)).toEqual(c.impact);
    expect(c.vehicles[1].path).toHaveLength(2);
    expect(c.vehicles[1].drive!.speed).toBe(0);
    expect(pathsWithoutImpact(c)).toBe(false);
  });
});

describe('which car is first', () => {
  const two = () => {
    const c = emptyCase();
    sampleCars(c);
    return c;
  };
  it('a later car comes from further away at its speed: they miss, and meet again at the right lag', () => {
    const c = two();
    expect(runFree(c)!.result.contact).toBe(true);
    setLag(c, 2);
    expect(lagOf(c)).toBe(2);
    expect(leadIn(c.vehicles[0], 0)).toBeNull();
    // 40 km/h for 2 s, straight back from (0, -28)
    expect(leadIn(c.vehicles[1], 1)!.y).toBeCloseTo(-28 - (2 * 40) / 3.6, 6);
    expect(runFree(c)!.result.contact).toBe(false);
    setLag(c, -2);
    expect(lagOf(c)).toBe(-2);
    expect(runFree(c)!.result.contact).toBe(false);
    setLag(c, meetingLag(c)!);
    expect(runFree(c)!.result.contact).toBe(true);
  });
  it('finds the lag from the real drive when a car slides off its line in a bend', () => {
    for (const [v1, v2] of [[160, 65], [120, 90], [70, 65]]) {
      const c = two();
      c.vehicles[0].path = [{ x: -18, y: -1 }, { x: 4, y: 1.8 }, { x: 8, y: 0.5 }, { x: 60, y: -2 }];
      c.vehicles[1].path = [{ x: 2, y: -18 }, { x: 3.2, y: -6 }, { x: 4.2, y: 0 }, { x: -11, y: -1 }];
      c.vehicles[0].drive = { speed: v1, brakeAt: null, brake: 'abs' };
      c.vehicles[1].drive = { speed: v2, brakeAt: null, brake: 'abs' };
      setLag(c, -1.7);
      const lag = meetingLag(c);
      expect(lag).not.toBeNull();
      setLag(c, lag!);
      expect(runFree(c)!.result.contact).toBe(true);
    }
  });
  it('finds the lag for other speeds, with braking, and says when there is none', () => {
    const c = two();
    c.vehicles[0].drive = { speed: 90, brakeAt: 10, brake: 'abs' };
    c.vehicles[1].drive = { speed: 25, brakeAt: null, brake: 'abs' };
    expect(runFree(c)!.result.contact).toBe(false);
    setLag(c, meetingLag(c)!);
    const r = runFree(c)!.result;
    expect(r.contact).toBe(true);
    // braking starts at the same place of the path, wherever the car comes from
    expect(r.speeds[0] * 3.6).toBeLessThan(80);
    expect(r.speeds[1] * 3.6).toBeCloseTo(25, 0);
    c.vehicles[0].drive = { speed: 30, brakeAt: 2, brake: 'abs' };
    expect(meetingLag(c)).toBeNull();
    c.vehicles[1].path = c.vehicles[1].path!.map((p) => ({ x: p.x + 60, y: p.y }));
    expect(meetingLag(c)).toBeNull();
  });
});

describe('driving through bends and past the end of the path', () => {
  const round = (speed: number, ease = false, exit = 15) => {
    const c = emptyCase();
    sampleCars(c);
    // a quarter of a small roundabout, r = 14 m; the other car stands aside
    c.vehicles[0].path = [{ x: -25, y: -14 }, { x: 0, y: -14 }, { x: 9.9, y: -9.9 }, { x: 14, y: 0 }, { x: 14, y: exit }];
    c.vehicles[0].drive = { speed, brakeAt: null, brake: 'abs', ease };
    c.vehicles[1].path = [{ x: 60, y: 60 }, { x: 60, y: 66 }];
    c.vehicles[1].drive = { speed: 0, brakeAt: null, brake: 'abs' };
    return runFree(c)!.result;
  };
  it('an ordinary driver slows down and stays on the line', () => {
    const r = round(50, true);
    expect(r.logs[0]!.lost).toBe(false);
    expect(r.logs[0]!.maxOff).toBeLessThan(0.8);
    expect(Math.min(...r.approach.filter((q) => q.t < 4).map((q) => q.s[0][3]))).toBeLessThan(36 / 3.6);
  });
  it('held at a speed the bend does not allow he slides and runs wide, then slows down and gets back onto the line', () => {
    const r = round(50, false, 80); // the exit is long enough to come back
    expect(r.logs[0]!.lost).toBe(true);
    expect(r.logs[0]!.returns).toHaveLength(1);
    const back = r.approach.filter((q) => q.t > r.logs[0]!.returns[0].t + 0.5 && q.s[0][1] < 80);
    expect(Math.max(0, ...back.map((q) => Math.abs(q.s[0][0] - 14)))).toBeLessThan(1.5); // well inside the lane
    const e = r.approach.at(-1)!.s[0];
    expect(Math.hypot(e[3], e[4])).toBeLessThan(1);
  });
  it('after running wide at speed the car returns to the line wherever that is possible, and does not circle', () => {
    const c = emptyCase();
    sampleCars(c);
    c.vehicles[0].path = [{ x: 150, y: 3 }, { x: 80, y: 5.2 }, { x: 34, y: -1.8 }, { x: -22, y: 3 }, { x: -14, y: -43 }, { x: 37.5, y: 18 }];
    c.vehicles[1].path = [{ x: 400, y: 400 }, { x: 400, y: 406 }];
    c.vehicles[1].drive = { speed: 0, brakeAt: null, brake: 'abs' };
    for (const inSkid of ['lift', 'brake', 'gas'] as const) {
      c.vehicles[0].drive = { speed: 80, brakeAt: null, brake: 'abs', inSkid };
      const r = runFree(c)!.result;
      const l = r.logs[0]!;
      expect(l.maxOff).toBeGreaterThan(5);
      expect(l.returns.length).toBeGreaterThan(0);
      const e = r.approach.at(-1)!.s[0];
      // past the end of its line, on its extension, stopped
      expect(l.s).toBeGreaterThan(300);
      expect(Math.hypot(e[3], e[4])).toBeLessThan(1);
      expect(freeSummary(r).join(' ')).toContain('Wrócił na tor');
    }
  });
  it('past the end of the path the car goes straight on and stops', () => {
    const r = round(30, true);
    const e = r.approach.at(-1)!.s[0];
    expect(Math.abs(e[0] - 14)).toBeLessThan(1);
    expect(e[1]).toBeGreaterThan(15);
    expect(e[1]).toBeLessThan(35);
    expect(Math.hypot(e[3], e[4])).toBeLessThan(1);
  });
  it('the replay covers the ground its speed says, and the front wheels turn into the bend', () => {
    const c = emptyCase();
    sampleCars(c);
    c.vehicles[0].path = [{ x: -150, y: 0 }, { x: 150, y: 0 }];
    c.vehicles[0].drive = { speed: 160, brakeAt: null, brake: 'abs' };
    c.vehicles[1].path = [{ x: 0, y: 60 }, { x: 0, y: 66 }];
    c.vehicles[1].drive = { speed: 0, brakeAt: null, brake: 'abs' };
    const f = runFree(c)!;
    const t0 = f.result.outcome.pre![0].t;
    const [a, b] = [1, 2].map((t) => posesAt(f.scenario, f.result.outcome, t0 + t)[0]);
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(160 / 3.6, 0);
    expect(Math.abs(steerAt(f.scenario, f.result.outcome, t0 + 1, 0))).toBeLessThan(0.01);
    const r = round(30, true);
    const pre = r.outcome.pre!;
    const k = pre.findIndex((q) => q.s[0][0] > 7);
    // r ≈ 14 m, wheelbase 2.7 m: about 11°
    expect(steerAt(f.scenario, r.outcome, pre[k].t, 0)).toBeGreaterThan(0.12);
    expect(steerAt(f.scenario, r.outcome, pre[k].t, 0)).toBeLessThan(0.3);
  });
  it('front-wheel drive ploughs on (understeer), rear-wheel drive on the throttle in the wet swings its tail round (oversteer)', () => {
    const drive = (modelId: string, inSkid: 'lift' | 'gas') => {
      const c = emptyCase();
      sampleCars(c);
      c.surface = 'wet';
      c.vehicles[0].modelId = modelId;
      const R = 20;
      c.vehicles[0].path = [{ x: -50, y: -R }, { x: -25, y: -R }, { x: 0, y: -R }, ...[15, 30, 45, 60, 75, 90].map((a) => ({ x: R * Math.sin((a * Math.PI) / 180), y: -R * Math.cos((a * Math.PI) / 180) })), { x: R, y: 50 }];
      c.vehicles[0].drive = { speed: 55, brakeAt: null, brake: 'abs', inSkid };
      c.vehicles[1].path = [{ x: 200, y: 200 }, { x: 200, y: 206 }];
      c.vehicles[1].drive = { speed: 0, brakeAt: null, brake: 'abs' };
      return runFree(c)!.result.logs[0]!;
    };
    const f = drive('toyota-yaris-4', 'gas');
    expect(f.skids.map((k) => k.kind)).toEqual(['under']);
    expect(f.spun).toBe(false);
    expect(f.maxOff).toBeGreaterThan(5);
    const r = drive('bmw-3-g20', 'gas');
    expect(r.skids.map((k) => k.kind)).toContain('over');
    expect(r.spun).toBe(true);
  });
});
