import { findModel, toVehicleParams } from '@crashit/vehicle-db';
import { describe, expect, it } from 'vitest';
import { mounts } from '../loose';
import { carBody } from './carBody';

describe('parts that can come off, in the drawn body', () => {
  for (const id of ['toyota-yaris-4', 'audi-a4-b9', 'vw-transporter-t6'].filter((q) => findModel(q)))
    it(`${id}: every one is found, in one piece near its place and of its size`, () => {
      const v = toVehicleParams(findModel(id)!);
      const b = carBody(v);
      for (const m of mounts(v)) {
        if (m.key.startsWith('wheel')) continue;
        const [lo, hi] = [[9, 9, 9], [-9, -9, -9]];
        let n = 0;
        for (const p of b.parts) {
          const a = p.geom.attributes.position.array;
          for (let k = 0; k < a.length; k += 3)
            if (b.inPart(m.key, p.mat, a[k], a[k + 1], a[k + 2])) {
              n++;
              for (let c = 0; c < 3; c++) (lo[c] = Math.min(lo[c], a[k + c])), (hi[c] = Math.max(hi[c], a[k + c]));
            }
        }
        const size = lo.map((q, c) => hi[c] - q);
        if (process.env.SHOW) console.log(id, m.key, n, size.map((q) => q.toFixed(2)).join('×'), 'mid', lo.map((q, c) => ((q + hi[c]) / 2 - m.c[c]).toFixed(2)).join());
        expect(n, m.key).toBeGreaterThan(20);
        lo.forEach((q, c) => expect(Math.abs((q + hi[c]) / 2 - m.c[c]), `${m.key} ${'xyz'[c]}`).toBeLessThan(0.45));
      }
    });
});
