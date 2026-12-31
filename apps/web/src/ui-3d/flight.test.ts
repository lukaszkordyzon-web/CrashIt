import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { looseParts, type LoosePart } from '../loose';
import { posesAt } from '../playback';
import { replayEnd } from '../store';
import { demoCase } from '../simple/demo';
import { runFree } from '../simple/freerun';
import { flight } from './flight';
import { exitOf } from './outline';

/** Corners of a slightly curved panel about its middle. */
const panel = ([a, b, c]: number[], flat: number) => {
  const p: number[] = [];
  const s = [a, b, c];
  for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) for (const k of [-1, 1]) {
    const q = [0, 0, 0];
    const [m, n] = [0, 1, 2].filter((x) => x !== flat);
    (q[m] = (i * s[m]) / 2), (q[n] = (j * s[n]) / 2), (q[flat] = k * 0.03 - 0.03 * (i * i + j * j));
    p.push(...q);
  }
  return Float32Array.from(p);
};
const SIZE: Record<string, [number[], number]> = { bonnet: [[1.1, 1.4, 0.1], 2], door: [[1.1, 0.1, 1.1], 1], gate: [[0.2, 1.3, 1], 0], bumper: [[0.4, 1.7, 0.4], 0], silencer: [[0.5, 0.3, 0.2], 2], wheel: [[0.62, 0.2, 0.62], 1] };
const tyre = Float32Array.from(Array.from({ length: 32 }, (_, k) => [0.31 * Math.cos((k >> 1) * (Math.PI / 8)), k % 2 ? 0.1 : -0.1, 0.31 * Math.sin((k >> 1) * (Math.PI / 8))]).flat());

const PATHS = {
  cross: [[-40, 0, 40, 0], [0, -40, 0, 40]],
  behind: [[-30, 0, 60, 0], [0, -0.3, 60, -0.3]],
  head: [[-40, 0, 40, 0], [40, 0.4, -40, 0.4]],
  side: [[-40, 0, 40, 0], [0, -5, 0, 40]],
};
const throwAll = (kind: keyof typeof PATHS, v1: number, v2: number) => {
  const c = demoCase();
  c.vehicles.forEach((v, i) => {
    const [a, b, x, y] = PATHS[kind][i];
    v.path = [{ x: a, y: b }, { x, y }];
  });
  c.vehicles.forEach((v, i) => (v.drive = { speed: i ? v2 : v1, brakeAt: null, brake: 'abs' }));
  c.roads = [];
  c.obstacles = [];
  c.curbs = [];
  const { scenario: sc, outcome: o } = runFree(c)!;
  if (!o.detail) throw new Error(`${kind}: ${o.status}`);
  const crushed = [0, 1].map((k) => o.detail!.profile[k].map((e) => ({ x: e.x - e.nx * e.crush, y: e.y - e.ny * e.crush })));
  return [0, 1].flatMap((i) =>
    looseParts(sc, o, i).flatMap((part: LoosePart) => {
      const s = Object.entries(SIZE).find(([k]) => part.key.startsWith(k))?.[1];
      if (!s) return [];
      const pts = part.key.startsWith('wheel') ? tyre : panel(...s);
      const f = flight(sc, o, i, part, new THREE.Vector3(...part.c), pts, crushed, replayEnd(o));
      // how far it turned, how far it went, how it lies at the end
      let turned = 0;
      const n = f.rows.length / 7;
      const [a, b] = [new THREE.Quaternion(), new THREE.Quaternion()];
      let fast = 0;
      for (let k = 1; k < n; k++) {
        const d = a.fromArray(f.rows, 7 * k - 4).angleTo(b.fromArray(f.rows, 7 * k + 3));
        turned += d;
        fast = Math.max(fast, d * 60);
      }
      const up = new THREE.Vector3().setComponent(s[1], 1).applyQuaternion(b).z;
      const v = Math.hypot(f.rows[14] - f.rows[7], f.rows[15] - f.rows[8]) * 60;
      let stop = 0;
      for (let k = 1; k < n; k++) if (Math.hypot(f.rows[7 * k] - f.rows[7 * k - 7], f.rows[7 * k + 1] - f.rows[7 * k - 6]) > 1e-5) stop = k;
      // no corner of it ends up inside a car
      let inside = 0;
      const car = posesAt(sc, o, replayEnd(o));
      for (let k = 0; k < pts.length; k += 3) {
        const x = new THREE.Vector3().fromArray(pts, k).applyQuaternion(b).add(new THREE.Vector3().fromArray(f.rows, 7 * n - 7));
        car.forEach((c, j) => {
          const [dx, dy] = [x.x - c.x, x.y - c.y];
          const g = exitOf(crushed[j], Math.cos(c.psi) * dx + Math.sin(c.psi) * dy, -Math.sin(c.psi) * dx + Math.cos(c.psi) * dy);
          if (g && x.z > 0.15) inside = Math.max(inside, g.d);
        });
      }
      let low = 9;
      for (let k = 0; k < pts.length; k += 3) low = Math.min(low, new THREE.Vector3().fromArray(pts, k).applyQuaternion(b).z + f.rows[7 * n - 5]);
      return [{ key: part.key, turns: turned / (2 * Math.PI), fast, up: Math.abs(up), v, way: Math.hypot(f.rows[7 * n - 7] - f.rows[0], f.rows[7 * n - 6] - f.rows[1]), time: stop / 60, end: n / 60, low, inside }];
    }),
  );
};

describe('parts thrown off a car', () => {
  it('tumble when thrown fast, come to rest lying on the road and do not glide on', () => {
    const all = [throwAll('cross', 60, 60), throwAll('cross', 110, 110), throwAll('behind', 100, 10), throwAll('head', 90, 90), throwAll('side', 100, 12)].flat();
    if (process.env.SHOW) for (const a of all) console.log(a.key.padEnd(9), Object.entries(a).slice(1).map(([k, x]) => `${k} ${(x as number).toFixed(2)}`).join('  '));
    expect(all.length).toBeGreaterThan(4);
    for (const a of all) {
      // a wheel may still be rolling when the replay ends, or stay leaning on the wreck it came off
      if (a.key.startsWith('wheel')) {
        expect(Math.abs(a.low), a.key).toBeLessThan(0.02);
        if (a.time < a.end - 0.2 && a.way > 2) expect(a.up, `${a.key} has fallen over`).toBeGreaterThan(0.5);
        continue;
      }
      expect(a.fast, a.key).toBeLessThan(40);
      expect(a.inside, a.key).toBeLessThan(0.06);
      expect(Math.abs(a.low), a.key).toBeLessThan(0.02);
      expect(a.time, `${a.key} comes to rest`).toBeLessThan(a.end - 0.2);
      // no farther than it would slide at 0.35 g
      expect(a.way, a.key).toBeLessThan((a.v + 3) ** 2 / (2 * 0.35 * 9.81) + 3);
      if (/bonnet|door|gate/.test(a.key)) expect(a.up, `${a.key} lies flat`).toBeGreaterThan(0.8);
    }
    const panels = all.filter((a) => /bonnet|door/.test(a.key) && a.v > 8);
    expect(panels.length).toBeGreaterThan(0);
    expect(panels.filter((a) => a.turns > 0.9).length / panels.length).toBeGreaterThan(0.6);
  });
});
