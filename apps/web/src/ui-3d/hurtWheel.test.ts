import { describe, expect, it } from 'vitest';
import { TYRE_W, wheelGeometry } from './carWheel';
import { hurtWheel } from './hurtWheel';

const R = 0.31;
const w = wheelGeometry(R, 0);
const each = (a: Float32Array, f: (x: number, y: number, z: number, k: number) => void) => {
  for (let k = 0; k < a.length; k += 3) f(a[k], a[k + 1], a[k + 2], k);
};

describe('damaged wheel', () => {
  it('a flat tyre lies on the ground under the sunken hub, bulges there and stays round above', () => {
    const h = hurtWheel(w, R, { flat: true, rim: 0, state: 'flat' }, 0);
    expect(h.sag).toBeGreaterThan(0.04);
    expect(R - h.sag).toBeGreaterThan(w.rr); // the rim does not touch the ground
    let low = 0;
    let wide = 0;
    let top = 0;
    each(h.tyre!.to, (_x, y, z) => {
      low = Math.min(low, z);
      top = Math.max(top, z);
      if (z < -0.2) wide = Math.max(wide, Math.abs(y));
    });
    expect(-low).toBeCloseTo(R - h.sag, 2);
    expect(top).toBeCloseTo(R, 2);
    expect(wide).toBeGreaterThan(TYRE_W / 2 + 0.02);
  });
  it('the rim is pushed in where the blow was, the hub stays', () => {
    const h = hurtWheel(w, R, { flat: true, rim: 0.05, state: 'bent' }, 1);
    let at = 0;
    let deepest = 0;
    each(h.rim!.from, (x, _y, z, k) => {
      const q = Math.hypot(x, z);
      const d = q - Math.hypot(h.rim!.to[k], h.rim!.to[k + 2]);
      if (q < 0.06) expect(Math.abs(d)).toBeLessThan(1e-6);
      if (d > deepest) [deepest, at] = [d, Math.atan2(z, x)];
    });
    expect(deepest).toBeGreaterThan(0.04);
    expect(Math.abs(at - 1)).toBeLessThan(0.2);
  });
  it('an unhurt wheel is left as it is', () => {
    const h = hurtWheel(w, R, { state: 'bent' }, 0);
    expect([h.tyre, h.rim, h.back, h.sag]).toEqual([null, null, null, 0]);
  });
});
