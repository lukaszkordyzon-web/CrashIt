import { defaultVehicle } from '@crashit/physics-core';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { describe, expect, it } from 'vitest';
import { modelParts, prepareModel, saveModel } from './customModel';

/** OBJ (Y-up) with axis-aligned boxes: [cx, cy, cz, sx, sy, sz, name]. */
function obj(boxes: Array<[number, number, number, number, number, number, string]>) {
  let out = 'mtllib pack.mtl\n';
  let n = 0;
  for (const [cx, cy, cz, sx, sy, sz, name] of boxes) {
    out += `o ${name}\nusemtl paint\n`;
    for (const dx of [-1, 1]) for (const dy of [-1, 1]) for (const dz of [-1, 1]) out += `v ${cx + (dx * sx) / 2} ${cy + (dy * sy) / 2} ${cz + (dz * sz) / 2}\n`;
    const f = (a: number, b: number, c: number, d: number) => (out += `f ${n + a} ${n + b} ${n + c} ${n + d}\n`);
    f(1, 2, 4, 3), f(5, 7, 8, 6), f(1, 5, 6, 2), f(3, 4, 8, 7), f(1, 3, 7, 5), f(2, 6, 8, 4);
    n += 8;
  }
  return out;
}

describe('own 3D models', () => {
  // a "pack": a car (4.5 × 1.4 high × 1.8 wide, Y-up, long along z), its wheel touching it, a tyre and a truck elsewhere
  const pack = obj([
    [0, 0.8, 0, 1.8, 1.0, 4.5, 'Car_Body'],
    [0.9, 0.3, 1.4, 0.25, 0.6, 0.6, 'Car_Wheel'],
    [10, 0.3, 0, 0.6, 0.6, 0.25, 'Tyre'],
    [-10, 1.5, 0, 2.5, 3.0, 9, 'Truck'],
  ]);
  const zip = zipSync({ 'pack/model.obj': strToU8(pack), 'pack/pack.mtl': strToU8('newmtl paint\nKd 0.8 0.1 0.1\n'), 'readme.txt': strToU8('hi') });
  const v = defaultVehicle('a');

  it('reads a zipped OBJ pack, splits it into objects and picks the car', async () => {
    const key = await saveModel(zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer);
    const info = (await modelParts(key, v))!;
    expect(info.parts.length).toBe(3);
    expect(info.parts[info.auto].label).toMatch(/Car/);
    const pm = await prepareModel(zip.buffer as ArrayBuffer, v, false);
    expect(pm.meshes.length).toBe(2); // body + wheel
    const box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (const m of pm.meshes) {
      m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox!;
      box.min = [Math.min(box.min[0], b.min.x), Math.min(box.min[1], b.min.y), Math.min(box.min[2], b.min.z)];
      box.max = [Math.max(box.max[0], b.max.x), Math.max(box.max[1], b.max.y), Math.max(box.max[2], b.max.z)];
    }
    expect(box.max[0] - box.min[0]).toBeCloseTo(v.length, 3);
    expect(box.max[1] - box.min[1]).toBeCloseTo(v.width, 3);
    expect(box.max[2] - box.min[2]).toBeCloseTo(v.height, 3);
    expect(box.min[2]).toBeCloseTo(0, 6);
    // the truck can be chosen instead
    const truck = info.parts.findIndex((p) => p.label === 'Truck');
    expect((await prepareModel(zip.buffer as ArrayBuffer, v, false, truck)).meshes.length).toBe(1);
  });

  it('rejects files that are not models', async () => {
    await expect(saveModel(zipSync({ 'a.txt': strToU8('x') }).buffer as ArrayBuffer)).rejects.toThrow();
  });
});
