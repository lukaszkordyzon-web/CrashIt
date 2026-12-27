import { describe, expect, it } from 'vitest';
import { laneBack } from './lane';
import { makeRoad } from './roads';

describe('lane of a car without a drawn path', () => {
  const road = makeRoad('straight', [{ x: -60, y: 0 }, { x: 40, y: 0 }], { width: 7, kerb: 0.12 })!;
  it('follows the road back at the same side of the centre line, although the heading is a little off', () => {
    const g = laneBack([road], { x: 2, y: -1.8 }, 0.06, 1.8)!;
    expect(g[0].x).toBeLessThan(-55);
    expect(g.at(-1)!.x).toBeCloseTo(-6, 5);
    for (const p of g) expect(p.y).toBeCloseTo(-1.8, 5);
    const back = laneBack([road], { x: 2, y: 1.8 }, Math.PI, 1.8)!;
    expect(back[0].x).toBeGreaterThan(30);
  });
  it('gives nothing when the car crossed the road or there is none there', () => {
    expect(laneBack([road], { x: 2, y: -1.8 }, Math.PI / 2, 1.8)).toBeNull();
    expect(laneBack([road], { x: 2, y: 30 }, 0, 1.8)).toBeNull();
  });
});
