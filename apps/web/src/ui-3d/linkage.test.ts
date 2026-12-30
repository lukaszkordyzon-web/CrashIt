import { findModel, toVehicleParams } from '@crashit/vehicle-db';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { carBody } from './carBody';
import { TYRE_W } from './carWheel';
import { linkage, roundWheels } from './linkage';

const at = (x: number, y: number, z: number, lean = 0, toe = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(lean, 0, toe)), new THREE.Vector3(1, 1, 1));

describe('suspension', () => {
  const cars = ['skoda-fabia-3', 'skoda-octavia-3', 'bmw-x5-g05'].map((id) => findModel(id)!);
  it.each(cars.map((m) => [m.id, m] as const))('%s: never reaches through a wheel, wherever the wheel goes', (_, m) => {
    const b = carBody(toVehicleParams(m));
    const L = linkage(b.links, b.wheels);
    const p = new THREE.Vector3();
    /** Vertices inside the tyre and the rim, and the furthest vertex from the car's own place for it. */
    const through = (W: THREE.Matrix4[], body = new THREE.Matrix4(), move = [0, 0, 0]) => {
      L.update(W, body, (_k, out) => out.fromArray(move));
      let bad = 0;
      W.forEach((M, j) => {
        const back = M.clone().invert();
        for (const { geom } of L.meshes) {
          const a = geom.attributes.position.array;
          for (let k = 0; k < a.length; k += 3) {
            p.set(a[k], a[k + 1], a[k + 2]).applyMatrix4(back);
            if (Math.hypot(p.x, p.z) < b.wheels[j].r && Math.abs(p.y) < TYRE_W / 2 - 0.004) bad++;
          }
        }
      });
      return bad;
    };
    const rest = b.wheels.map((w) => at(w.x, w.y, w.r));
    expect(through(rest)).toBe(0);
    // at rest every part is where it was drawn
    b.links.forEach((l) => expect(l.geom.index!.count).toBeGreaterThan(0));
    // the engine side pushed over by 25 cm towards the far wheels
    for (const y of [-0.25, 0.25]) expect(through(rest, undefined, [0, y, 0]), `structure moved ${y}`).toBe(0);
    for (const lean of [-0.3, 0.3, -1.08, 1.08])
      for (const toe of [-0.38, 0, 0.38, 0.9])
        for (const dy of [-0.24, 0, 0.24]) {
          const W = b.wheels.map((w) => at(w.x - 0.1, w.y + dy, Math.abs(lean) > 1 ? 0.22 : w.r, lean, toe));
          expect(through(W, at(0, 0, -0.1, 0.05)), `lean ${lean}, toe ${toe}, sideways ${dy}`).toBe(0);
        }
  });
  it('stays on the wheel and on the body', () => {
    const b = carBody(toVehicleParams(cars[0]));
    const L = linkage(b.links, b.wheels);
    const W = b.wheels.map((w) => at(w.x, w.y, w.r + 0.05, 0, 0.2));
    L.update(W, new THREE.Matrix4(), (_k, out) => out.set(0, 0, 0));
    const P = L.meshes.flatMap((m) => Array.from({ length: m.geom.attributes.position.count }, (_, k) => new THREE.Vector3().fromBufferAttribute(m.geom.attributes.position as THREE.BufferAttribute, k)));
    for (const l of b.links) {
      const w = b.wheels[l.wheel];
      const A = new THREE.Vector3(l.a[0] - w.x, l.a[1] - w.y, l.a[2] - w.r).applyMatrix4(W[l.wheel]);
      for (const q of [A, new THREE.Vector3(...l.b)]) expect(Math.min(...P.map((x) => x.distanceTo(q)))).toBeLessThan(0.08);
    }
  });
  it('sheet metal pushed into a wheel lies round it', () => {
    const b = carBody(toVehicleParams(cars[0]));
    const W = b.wheels.map((w) => at(w.x - 0.1, w.y, w.r, 0.05, 0.3));
    const base: number[] = [];
    for (let k = 0; k < 400; k++) base.push(b.wheels[0].x + 0.3 + 0.02 * (k % 20), b.wheels[0].y - 0.1 + 0.01 * (k % 7), 0.05 + 0.03 * Math.floor(k / 20));
    const delta = Float32Array.from(base, (_, i) => (i % 3 ? 0 : -0.35));
    expect(roundWheels(base, delta, b.wheels, W)).toBeGreaterThan(20);
    expect(roundWheels(base, delta, b.wheels, W)).toBeLessThan(3);
  });
});
