/**
 * Runs the cars of real NHTSA tests (docs/walidacja/testy-nhtsa.json) through the same tests on the model and prints
 * the measured and the computed crush: tsx apps/web/scripts/crashtests.ts [file.json] [-v] [--check] [--tune]
 */
import { readFileSync } from 'node:fs';
import { type CrashTest, crushAt, runCrashTest, type VehicleParams } from '@crashit/physics-core';
import { findModel, toVehicleParams, type VehicleModel } from '@crashit/vehicle-db';

export interface RefTest {
  id: string;
  test: 'wall' | 'side' | 'pole';
  name: string;
  body: VehicleModel['body'];
  mass: number;
  v: number;
  wb: number;
  width: number;
  length: number | null;
  height: number;
  front: number | null;
  overhang?: number;
  /** Impact point behind the front axle [mm]. */
  ip?: number;
  /** Width over which C1…C6 were measured [mm]. */
  L?: number;
  /** The stiffness was set on this test; the others only check it. */
  fit?: boolean;
  /** wall: C1…C6; otherwise [distance behind the impact point, crush at mid-door height], [mm]. */
  c: number[] | Array<[number, number]>;
}

export const carOf = (t: RefTest): VehicleParams =>
  toVehicleParams(
    { id: `nhtsa-${t.id}`, make: '', model: t.name, gen: '—', years: '', body: t.body, length: (t.length ?? t.wb * 1.72) / 1000, width: t.width / 1000, height: t.height, wheelbase: t.wb / 1000, mass: t.mass - 180, frontShare: t.front ?? undefined, frontOverhang: t.overhang ? t.overhang / 1000 : undefined },
    180,
  );

/** Measured and computed crush of one test [cm]. wall: middle (C3, C4), rails (C2, C5), corners (C1, C6); others: greatest, mean / width at half depth. */
export function compare(t: RefTest, own: { front?: number; side?: number } = {}, car?: VehicleParams): { name: string; m: number[]; c: number[]; id: string; test: CrashTest } {
  // `car`: a model of the list in place of the measured car
  const v = car ? { ...car, stiffness: { ...car.stiffness! } } : carOf(t);
  for (const key of ['front', 'side'] as const) {
    const s = v.stiffness![key]!;
    v.stiffness![key] = { A: s.A * (own[key] ?? 1), B: s.B * (own[key] ?? 1) };
  }
  const r = runCrashTest(t.test, v, { speed: t.v, at: t.ip ? t.ip / 1000 : undefined });
  const P = r.profile[0];
  if (t.test === 'wall') {
    const L = Math.min(t.L ?? 1300, v.width * 1000 - 300) / 1000;
    const M = t.c as number[];
    const C = [0, 1, 2, 3, 4, 5].map((k) => crushAt(P, 'front', L / 2 - (k * L) / 5));
    const f = (a: number[], s: number) => [(a[2] + a[3]) / 2, (a[1] + a[4]) / 2, (a[0] + a[5]) / 2].map((x) => x * s);
    return { id: t.id, test: t.test, name: t.name, m: f(M, 0.1), c: f(C, 100) };
  }
  const M = t.c as Array<[number, number]>;
  const x0 = v.lf - t.ip! / 1000;
  const C = M.map(([x]) => [x, 1000 * crushAt(P, 'left', x0 - x / 1000)] as [number, number]);
  const f = (a: Array<[number, number]>) => {
    const top = Math.max(...a.map((q) => q[1]));
    if (t.test === 'side') {
      const on = a.filter((q) => q[0] >= 150 && q[0] <= 1650);
      return [top / 10, on.reduce((s, q) => s + q[1], 0) / on.length / 10];
    }
    // width at half depth [cm]
    let w = 0;
    for (let k = 1; k < a.length; k++) if (a[k][1] + a[k - 1][1] > top) w += (a[k][0] - a[k - 1][0]) / 10;
    return [top / 10, w];
  };
  return { id: t.id, test: t.test, name: t.name, m: f(M), c: f(C) };
}

export const LABELS = { wall: ['środek', 'podłużnice', 'narożniki'], side: ['największy', 'średni'], pole: ['największy', 'szerokość w połowie głębokości'] };

export function summary(rows: Array<ReturnType<typeof compare>>) {
  return (['wall', 'side', 'pole'] as const).map((test) => {
    const q = rows.filter((r) => r.test === test);
    const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
    return { test, n: q.length, stats: LABELS[test].map((label, k) => ({ label, m: mean(q.map((r) => r.m[k])), c: mean(q.map((r) => r.c[k])), abs: mean(q.map((r) => Math.abs(r.c[k] - r.m[k]))), sd: Math.sqrt(mean(q.map((r) => (r.m[k] - mean(q.map((z) => z.m[k]))) ** 2))) })) };
  });
}

/** Cars of the list among the tests. */
const OWN: Array<[RegExp, string[]]> = [
  [/2019 Toyota Corolla Hatch/, ['toyota-corolla-e210', 'toyota-corolla-e210-sedan']],
  [/2017 Audi A4/, ['audi-a4-b9', 'audi-a4-b9-avant']],
  [/2018 Audi Q5/, ['audi-q5-fy']],
  [/2018 Volkswagen Tiguan/, ['vw-tiguan-2']],
  [/2022 Hyundai Tucson/, ['hyundai-tucson-4']],
  [/2019 BMW X5/, ['bmw-x5-g05']],
];

function tune(tests: RefTest[]) {
  const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
  for (const [re, ids] of OWN) {
    const own = tests.filter((t) => re.test(t.name));
    const best = (['front', 'side'] as const).map((key) => {
      const q = own.filter((t) => (t.test === 'wall') === (key === 'front'));
      if (!q.length) return 1;
      let [f, err] = [1, Infinity];
      for (let k = 0.7; k <= 1.401; k += 0.05) {
        const d = q.map((t) => {
          const r = compare(t, { [key]: k });
          return (r.c[0] - r.m[0]) / r.m[0];
        });
        if (Math.abs(mean(d)) < err) [f, err] = [k, Math.abs(mean(d))];
      }
      return +f.toFixed(2);
    });
    for (const id of ids) console.log(`  '${id}': { front: ${best[0]}, side: ${best[1]} },`, findModel(id) ? '' : '??', own.map((t) => t.test).join(' '));
  }
}

if (process.argv[1]?.endsWith('crashtests.ts')) {
  const file = process.argv[2]?.endsWith('.json') ? process.argv[2] : new URL('../../../docs/walidacja/testy-nhtsa.json', import.meta.url);
  const tests = JSON.parse(readFileSync(file, 'utf8')) as RefTest[];
  if (process.argv.includes('--tune')) tune(tests);
  const rows = tests.map((t) => compare(t));
  // the half that the stiffness was not set on
  if (process.argv.includes('--check')) rows.splice(0, rows.length, ...rows.filter((_, k) => !tests[k].fit));
  if (process.argv.includes('-v')) for (const r of rows) console.log(r.test.padEnd(5), r.name.padEnd(34), r.m.map((x) => x.toFixed(0)).join('/').padEnd(10), r.c.map((x) => x.toFixed(0)).join('/'));
  for (const s of summary(rows)) for (const k of s.stats) console.log(`${s.test} (${s.n}) ${k.label}: pomiar ${k.m.toFixed(1)} ± ${k.sd.toFixed(1)}, model ${k.c.toFixed(1)}, średni błąd ${k.abs.toFixed(1)} cm`);
}
