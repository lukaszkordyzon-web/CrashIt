import { groundHeight } from '@crashit/physics-core';
import { describe, expect, it } from 'vitest';
import { makeRoad, onRoad, roadCentreLines, roadKerbs } from './roads';

const O = { width: 7, kerb: 0.12 };

describe('road network', () => {
  it('a straight road has two kerbs, pavement on both sides, carriageway at 0', () => {
    const r = makeRoad('straight', [{ x: -20, y: 0 }, { x: 20, y: 0 }], O)!;
    const k = roadKerbs([r]);
    expect(k.length).toBe(2);
    expect(groundHeight(k, { x: 0, y: 0 })).toBe(0);
    expect(groundHeight(k, { x: 0, y: 4.5 })).toBeCloseTo(0.12);
    expect(groundHeight(k, { x: 0, y: -4.5 })).toBeCloseTo(0.12);
    // beyond the pavement: ground level again
    expect(groundHeight(k, { x: 0, y: 9 })).toBe(0);
  });

  it('crossroads: kerbs cut at the junction, the junction area is carriageway', () => {
    const r = makeRoad('cross', [{ x: 0, y: 0 }, { x: 10, y: 0 }], O)!;
    const k = roadKerbs([r]);
    expect(k.length).toBe(8);
    for (const p of [{ x: 0, y: 0 }, { x: 3, y: 3 }, { x: -3, y: 3 }, { x: 0, y: 20 }, { x: -20, y: 0 }]) expect(groundHeight(k, p)).toBe(0);
    expect(groundHeight(k, { x: 6, y: 6 })).toBeCloseTo(0.12);
    expect(roadCentreLines([r]).length).toBe(4);
  });

  it('T-junction: the main road kerb is open only at the stem', () => {
    const r = makeRoad('tee', [{ x: 0, y: 0 }, { x: 0, y: -10 }], O)!;
    const k = roadKerbs([r]);
    expect(groundHeight(k, { x: 0, y: 4.5 })).toBeCloseTo(0.12); // opposite the stem: kerb
    expect(groundHeight(k, { x: 0, y: -5 })).toBe(0); // the stem
    expect(groundHeight(k, { x: 6, y: -5 })).toBeCloseTo(0.12);
  });

  it('roundabout: raised island, ring and arms are carriageway', () => {
    const r = makeRoad('roundabout', [{ x: 0, y: 0 }, { x: 10, y: 0 }], { ...O, radius: 18 })!;
    const k = roadKerbs([r]);
    expect(groundHeight(k, { x: 0, y: 0 })).toBeCloseTo(0.12); // island centre
    expect(groundHeight(k, { x: 0, y: 14.5 })).toBe(0); // on the ring (arm direction)
    expect(groundHeight(k, { x: 11, y: 11 })).toBe(0); // ring between arms
    expect(groundHeight(k, { x: 30, y: 0 })).toBe(0); // arm
    expect(groundHeight(k, { x: 14, y: 14 })).toBeCloseTo(0.12); // outside the ring between arms
    expect(onRoad([r], { x: 30, y: 0 })).toBe(true);
  });

  it('road without kerb gives no physics kerbs', () => {
    const r = makeRoad('curve', [{ x: 0, y: 0 }, { x: 20, y: 5 }, { x: 40, y: 0 }], { width: 6, kerb: 0 })!;
    expect(r.strips[0].pts.length).toBeGreaterThan(5);
    expect(roadKerbs([r]).length).toBe(0);
  });
});
