import { describe, expect, it } from 'vitest';
import { makeRoad, onRoad, roadCentreLines, roadGeometry, roadKerbs } from './roads';

const O = { width: 7, kerb: 0.12 };
const near = (k: ReturnType<typeof roadKerbs>, x: number, y: number, d = 0.3) =>
  k.some((c) => {
    const dx = c.b.x - c.a.x;
    const dy = c.b.y - c.a.y;
    const t = Math.max(0, Math.min(1, ((x - c.a.x) * dx + (y - c.a.y) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(c.a.x + dx * t - x, c.a.y + dy * t - y) < d;
  });

describe('roads', () => {
  it('straight road: two kerbs along the edges', () => {
    const r = makeRoad('straight', [{ x: -20, y: 0 }, { x: 20, y: 0 }], O)!;
    const k = roadKerbs([r]);
    expect(k.length).toBe(2);
    expect(near(k, 0, 3.5)).toBe(true);
    expect(near(k, 0, -3.5)).toBe(true);
  });

  it('cross: four rounded corners with the default radius', () => {
    const r = makeRoad('cross', [{ x: 0, y: 0 }, { x: 10, y: 0 }], O)!;
    const g = roadGeometry([r]);
    expect(g.corners.length).toBe(4);
    for (const c of g.corners) {
      expect(c.R).toBeCloseTo(8, 1);
      expect(Math.abs(c.C.x)).toBeCloseTo(3.5, 1);
      expect(Math.abs(c.C.y)).toBeCloseTo(3.5, 1);
    }
    const k = roadKerbs([r]);
    // NE corner: arc centre (11.5, 11.5), radius 8 → arc passes (11.5 − 8/√2, 11.5 − 8/√2)
    const m = 11.5 - 8 / Math.SQRT2;
    expect(near(k, m, m, 0.15)).toBe(true);
    // no kerb left at the sharp corner
    expect(near(k, 3.5, 3.5, 0.5)).toBe(false);
    // kerbs start at the tangent points (3.5, 11.5)
    expect(near(k, 3.5, 12)).toBe(true);
    expect(near(k, 3.5, 7)).toBe(false);
    // the corner area is carriageway
    expect(g.fills.length).toBe(4);
  });

  it('corner radius override and sharp corner', () => {
    const r = makeRoad('cross', [{ x: 0, y: 0 }, { x: 10, y: 0 }], O)!;
    const g0 = roadGeometry([r]);
    const ne = g0.corners.find((c) => c.C.x > 0 && c.C.y > 0)!;
    const g1 = roadGeometry([r], { [ne.key]: 0 });
    const k = g1.edges.filter((e) => e.kerb);
    expect(g1.corners.find((c) => c.key === ne.key)!.R).toBe(0);
    expect(k.some((e) => e.pts.some((p) => Math.hypot(p.x - 3.5, p.y - 3.5) < 0.05))).toBe(true);
    const g2 = roadGeometry([r], { [ne.key]: 15 });
    expect(g2.corners.find((c) => c.key === ne.key)!.R).toBeCloseTo(15, 1);
  });

  it('skewed junction arms get rounded corners too', () => {
    const r = makeRoad('cross', [{ x: 0, y: 0 }, { x: 10, y: 0 }], {
      ...O,
      arms: [
        { angle: 0, width: 7, length: 40 },
        { angle: 60, width: 6, length: 40 },
        { angle: 180, width: 7, length: 40 },
        { angle: 250, width: 8, length: 40 },
      ],
    })!;
    const g = roadGeometry([r]);
    expect(g.corners.length).toBe(4);
    expect(g.corners.every((c) => c.R > 5)).toBe(true);
  });

  it('tee', () => {
    const r = makeRoad('tee', [{ x: 0, y: 0 }, { x: 0, y: -10 }], O)!;
    const g = roadGeometry([r]);
    expect(g.corners.length).toBe(2);
  });

  it('roundabout: island, apron, splitters, entry / exit radii', () => {
    const r = makeRoad('roundabout', [{ x: 0, y: 0 }, { x: 10, y: 0 }], { ...O, radius: 18 })!;
    const g = roadGeometry([r]);
    expect(g.discs.length).toBe(1);
    expect(g.discs[0].kind).toBe('apron');
    expect(g.islands.filter((i) => i.kind === 'splitter').length).toBe(4);
    expect(g.islands.filter((i) => i.kind === 'centre').length).toBe(1);
    // 4 arms × 2 corners
    expect(g.corners.length).toBe(8);
    const radii = g.corners.map((c) => Math.round(c.R)).sort((a, b) => a - b);
    expect(radii).toEqual([12, 12, 12, 12, 15, 15, 15, 15]);
    expect(onRoad([r], { x: 30, y: 0 })).toBe(true);
    expect(onRoad([r], { x: 0, y: 0 })).toBe(false);
  });

  it('roundabout fully configurable', () => {
    const r = makeRoad('roundabout', [{ x: 0, y: 0 }, { x: 10, y: 0 }], {
      ...O,
      radius: 22,
      ring: 8,
      apron: 0,
      arms: [
        { angle: 0, width: 7, length: 40, entryR: 20, exitR: 25 },
        { angle: 110, width: 7, length: 30 },
        { angle: 220, width: 10, length: 30, splitter: true },
      ],
    })!;
    const g = roadGeometry([r]);
    expect(g.discs[0].kind).toBe('centre');
    expect(g.corners.length).toBe(6);
    expect(g.islands.filter((i) => i.kind === 'splitter').length).toBe(1);
    expect(g.corners.some((c) => Math.round(c.R) === 20)).toBe(true);
    expect(g.corners.some((c) => Math.round(c.R) === 25)).toBe(true);
  });

  it('curve without kerb: no physics kerbs, centre line', () => {
    const r = makeRoad('curve', [{ x: 0, y: 0 }, { x: 20, y: 5 }, { x: 40, y: 0 }], { width: 6, kerb: 0 })!;
    expect(roadCentreLines([r]).length).toBe(1);
    expect(roadKerbs([r]).length).toBe(0);
  });
});
