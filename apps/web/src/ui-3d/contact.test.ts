import { cogToFront, damageFromProfile, simulateDeformable } from '@crashit/physics-core';
import { findModel, toVehicleParams } from '@crashit/vehicle-db';
import { describe, expect, it } from 'vitest';
import { sheetMeshes } from './Car3D';
import { carBody } from './carBody';
import { boxOf, normalsOf, roomIn, sticksOut, turned } from './contact';
import { fieldFromProfile } from './deformation';
import { crushAssembly, fit, topology } from './sheet';

describe('parts of a crushed car push each other away', () => {
  const v = toVehicleParams(findModel('skoda-fabia-3')!);
  const M = sheetMeshes(carBody(v).parts);
  const top = topology(M);
  const L = cogToFront(v);
  const boxes = top.units.map((u) => u.pieces.map((p) => boxOf(top.X, top.pieces[p].v)));
  const inside = (Q: Float64Array, q: number, b: { c: number[]; a: number[]; h: number[] }, m: number) =>
    [0, 1, 2].every((j) => Math.abs((Q[3 * q] - b.c[0]) * b.a[3 * j] + (Q[3 * q + 1] - b.c[1]) * b.a[3 * j + 1] + (Q[3 * q + 2] - b.c[2]) * b.a[3 * j + 2]) < b.h[j] - m);

  it('a front seat is one unit, headrest included', () => {
    const seat = top.units.filter((u) => u.boxes.some((b) => Math.abs(Math.abs(b.c[1]) - 0.35) < 0.02 && b.c[2] > 1.1 && b.c[0] > -1));
    expect(seat).toHaveLength(2);
    for (const u of seat) expect(u.boxes.some((b) => b.c[2] < 0.5)).toBe(true);
  });

  const cases: Array<[string, number, number]> = [
    ['door', -0.2, 130],
    ['front', 0, 130],
  ];
  it.each(cases)('%s: no metal inside the seats and the engine, layers on their own side', (name, x, kmh) => {
    const u = kmh / 3.6;
    const front = name === 'front';
    const r = simulateDeformable(
      [v, v],
      front
        ? [{ x: 0, y: 0, psi: 0, vx: u / 2, vy: 0, omega: 0 }, { x: 2 * L, y: 0, psi: Math.PI, vx: -u / 2, vy: 0, omega: 0 }]
        : [{ x: 0, y: 0, psi: 0, vx: 0, vy: 0, omega: 0 }, { x, y: -v.width / 2 - L, psi: Math.PI / 2, vx: 0, vy: u, omega: 0 }],
      { e: 0.1, muC: 0.4 },
    )!;
    const f = fieldFromProfile(v, damageFromProfile(v, r.profile[0], front ? { x: -1, y: 0 } : { x: 0, y: 1 }, 0))!;
    expect(f.peak).toBeGreaterThan(0.5);
    const res = crushAssembly(f, M, v.height);
    const P = Float64Array.from(top.X);
    M.forEach((m, k) => {
      const d = res[k]?.delta;
      if (d) top.ids[k].forEach((q, i) => [0, 1, 2].forEach((c) => (P[3 * q + c] = m.pos[3 * i + c] + d[3 * i + c])));
    });
    let bad = 0;
    top.units.forEach((unit, i) => {
      if (unit.size < 0.6) return;
      const at = fit(unit.v, top.X, P);
      boxes[i].forEach((b) => {
        const now = turned(at, b);
        for (const q of top.sheet) if (inside(P, q, now, 0.015) && !inside(top.X, q, b, -0.005)) bad++;
      });
    });
    expect(bad).toBeLessThan(10);
    // nor do the seats stick out of the body
    const room = roomIn(P, top.tri);
    for (const unit of top.units) expect(sticksOut(unit, P, room)).toBeLessThan(0.02);
    const N = normalsOf(P, top.tri, new Float64Array(P.length));
    let through = 0;
    top.layers.d.forEach((_, k) => {
      const s = top.layers.s[k];
      const [i, j] = [3 * top.layers.p[2 * k], 3 * top.layers.p[2 * k + 1]];
      if (s && Math.sign(s) * ((P[i] - P[j]) * N[j] + (P[i + 1] - P[j + 1]) * N[j + 1] + (P[i + 2] - P[j + 2]) * N[j + 2]) < -0.004) through++;
    });
    expect(through).toBeLessThan(0.006 * top.layers.d.length);
  });
});
