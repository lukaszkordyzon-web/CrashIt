import { wheelPositions } from '@crashit/physics-core';
import { describe, expect, it } from 'vitest';
import { hangingPart, looseParts, tornOff } from './loose';
import { groundMarks } from './marks';
import { rollAt } from './playback';
import { type SimpleCase } from './simple/case';
import { demoCase } from './simple/demo';
import { runFree } from './simple/freerun';

const cross = (v1: number, v2: number, curbs = false, off = 0): SimpleCase => {
  const c = demoCase();
  c.vehicles[0].path = [{ x: -40, y: 0 }, { x: 40, y: 0 }];
  c.vehicles[1].path = [{ x: off, y: -40 }, { x: off, y: 40 }];
  c.vehicles.forEach((v, i) => (v.drive = { speed: i ? v2 : v1, brakeAt: null, brake: 'abs' }));
  c.roads = [];
  c.obstacles = [];
  c.curbs = curbs ? [{ a: { x: -60, y: 5 }, b: { x: 60, y: 5 }, height: 0.2 }, { a: { x: 60, y: 5 }, b: { x: 60, y: 60 }, height: 0.2 }] as SimpleCase['curbs'] : [];
  return c;
};
const run = (c: SimpleCase) => {
  const f = runFree(c)!;
  return { sc: f.scenario, o: f.outcome };
};

describe('marks on the ground', () => {
  it('a car on its roof or side leaves no tyre marks, its body scratches the ground', () => {
    let rolled = 0;
    for (const v1 of [80, 100, 120]) for (const v2 of [55, 80]) for (const off of [-1, 1.2]) {
      const { sc, o } = run(cross(v1, v2, true, off));
      for (const i of [0, 1]) {
        const tr = o.post?.trajectory ?? [];
        // the rounded side touches the ground from 86° on
        if (!tr.some((q) => Math.abs(q.s[i][6]) > 1.6)) continue;
        rolled++;
        if (process.env.SHOW) console.log('ROLL', v1, v2, i, tr.at(-1)!.s[i][6].toFixed(2), looseParts(sc, o, i).map((p) => p.key).join());
        const marks = groundMarks(sc, o, i);
        for (const m of marks.filter((q) => q.kind !== 'scrape')) for (const t of m.times) expect(Math.abs(rollAt(o, t, i))).toBeLessThan(1.2);
        expect(marks.some((m) => m.kind === 'scrape')).toBe(true);
      }
    }
    expect(rolled).toBeGreaterThan(0);
  });
  it('a torn-off wheel leaves no rubber: the bare hub cuts a groove', () => {
    const { sc, o } = run(cross(90, 90));
    const off = tornOff(sc, o, 0);
    const j = off.findIndex((t) => t !== null);
    expect(j).toBeGreaterThanOrEqual(0);
    const w = wheelPositions(sc.vehicles[0])[j];
    const tr = o.post!.trajectory!;
    for (const m of groundMarks(sc, o, 0).filter((q) => q.kind === 'tyre'))
      m.path.forEach((p, k) => {
        if (m.times[k] < off[j]!) return;
        const s = tr.find((q) => q.t === m.times[k])!.s[0];
        const [c, n] = [Math.cos(s[2]), Math.sin(s[2])];
        expect(Math.hypot(p.x - s[0] - c * w.a + n * w.b, p.y - s[1] - n * w.a - c * w.b)).toBeGreaterThan(0.5);
      });
  });
});

describe('parts coming off', () => {
  it('none in a slow bump; the more the harder the impact, each only when its mounting is overloaded', () => {
    const n = [15, 50, 90].map((v) => {
      const { sc, o } = run(cross(v, v));
      const all = [0, 1].flatMap((i) => looseParts(sc, o, i));
      for (const p of all) {
        expect(p.t0).toBeGreaterThanOrEqual(p.t);
        expect(p.force).toBeGreaterThan(0.45 * (p.by === 'press' ? p.press : p.pull));
      }
      return all.length;
    });
    expect(n[0]).toBe(0);
    expect(n[1]).toBeGreaterThan(0);
    expect(n[2]).toBeGreaterThan(n[1]);
  });
  it('exhaust: a hard blow from behind tears the silencer off its hangers, a harder one takes all of it', () => {
    const [soft, mid, hard] = [40, 80, 100].map((v) => {
      const c = cross(v, 10);
      c.vehicles[0].path = [{ x: -30, y: 0 }, { x: 60, y: 0 }];
      c.vehicles[1].path = [{ x: 0, y: -0.3 }, { x: 60, y: -0.3 }];
      const { sc, o } = run(c);
      return { hangs: !!hangingPart(sc, o, 1), off: looseParts(sc, o, 1).map((p) => p.key) };
    });
    expect(soft.hangs || soft.off.includes('silencer')).toBe(false);
    expect(mid.hangs).toBe(true);
    expect(mid.off).not.toContain('silencer');
    expect(hard.hangs).toBe(false);
    expect(hard.off).toEqual(expect.arrayContaining(['silencer', 'exhaust']));
  });
});
