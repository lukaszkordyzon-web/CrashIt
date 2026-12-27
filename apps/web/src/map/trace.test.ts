import { describe, expect, it } from 'vitest';
import { controlPoints, fitRoad, type Raster, traceRoad } from './trace';

type P = { x: number; y: number };
/** Photo painted by a function of the local point, with sensor noise. */
function photo(f: (p: P) => [number, number, number], half = 60, res = 0.2): Raster {
  const n = Math.round((2 * half) / res);
  const rgba = new Uint8ClampedArray(4 * n * n);
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 16;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const c = f({ x: -half + (i + 0.5) * res, y: half - (j + 0.5) * res });
      const e = rnd();
      rgba.set([c[0] + e, c[1] + e, c[2] + e, 255], 4 * (j * n + i));
    }
  return { x0: -half, y1: half, res, w: n, h: n, rgba };
}
const GRASS: [number, number, number] = [92, 112, 70];
const ASPHALT: [number, number, number] = [112, 113, 116];
const WHITE: [number, number, number] = [225, 225, 222];
const CAR: [number, number, number] = [170, 30, 35];
const dist = (pts: P[], f: (p: P) => number) => Math.max(...pts.map((p) => Math.abs(f(p))));

describe('road traced from the photo', () => {
  // 7 m road at 20° through (0, 1), dashed centre line, pavement on one side, a parked car, a side road at s = 25
  const a = (20 * Math.PI) / 180;
  const along = (p: P) => p.x * Math.cos(a) + (p.y - 1) * Math.sin(a);
  const across = (p: P) => -p.x * Math.sin(a) + (p.y - 1) * Math.cos(a);
  const img = photo((p) => {
    const [s, o] = [along(p), across(p)];
    if (Math.abs(s - 25) < 3 && o < 0) return ASPHALT;
    if (Math.abs(o) > 3.5) return o > 3.5 && o < 6 ? [178, 170, 160] : GRASS;
    if (Math.abs(o) < 0.08 && ((s % 6) + 6) % 6 < 3) return WHITE;
    if (s > -22 && s < -17.5 && o > 1.4 && o < 3.3) return CAR;
    return ASPHALT;
  });

  it('finds the axis and the width from one click off the centre', () => {
    const t = traceRoad(img, { x: 2, y: 0 });
    if (typeof t === 'string') throw new Error(t);
    expect(t.width).toBeGreaterThan(6.7);
    expect(t.width).toBeLessThan(7.3);
    expect(dist(t.pts, across)).toBeLessThan(0.4);
    // through the side road, both ways to the end of the photo
    expect(Math.max(...t.pts.map(along))).toBeGreaterThan(45);
    expect(Math.min(...t.pts.map(along))).toBeLessThan(-45);
    expect(controlPoints(t.pts).length).toBe(2);
  });

  it('follows a bend', () => {
    const R = 40;
    const c = { x: 0, y: R };
    const bend = photo((p) => (Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - R) < 3 ? ASPHALT : GRASS));
    const t = traceRoad(bend, { x: 0, y: 0.5 });
    if (typeof t === 'string') throw new Error(t);
    expect(t.width).toBeCloseTo(6, 0);
    expect(dist(t.pts, (p) => Math.hypot(p.x - c.x, p.y - c.y) - R)).toBeLessThan(0.5);
    expect(t.pts.length).toBeGreaterThan(80);
  });

  it('refuses a click beside the road and a place without edges', () => {
    expect(traceRoad(img, { x: 0, y: -20 })).toBe('colour');
    expect(traceRoad(photo(() => ASPHALT), { x: 0, y: 0 })).toBe('edges');
  });

  it('moves a shifted OSM axis onto the road and corrects the width', () => {
    const at = (s: number) => ({ x: s * Math.cos(a) + 1.5 * Math.sin(a), y: 1 + s * Math.sin(a) - 1.5 * Math.cos(a) });
    const t = fitRoad(img, [at(-40), at(40)], 5.5)!;
    expect(t.width).toBeGreaterThan(6.7);
    expect(t.width).toBeLessThan(7.3);
    expect(dist(t.pts, across)).toBeLessThan(0.4);
    expect(fitRoad(photo(() => GRASS), [at(-40), at(40)], 5.5)).toBeNull();
  });
});
