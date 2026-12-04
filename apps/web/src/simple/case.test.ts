import { computeCost, computePosterior, ParamSpace, runCem, SyncEvaluator } from '@crashit/cem-solver';
import { simulate } from '@crashit/physics-core';
import { describe, expect, it } from 'vitest';
import { lonLatToLocal, localToLonLat, tilesFor, TILE_SOURCES } from '../map/geo';
import { buildScenario, damageEes, damageSpec, emptyCase, missingFor, wheelsFor } from './case';
import { DEMO_TRUTH, demoCase } from './demo';

describe('simple case → scenario', () => {
  it('lists what is missing in an empty case', () => {
    const m = missingFor(emptyCase());
    expect(m.map((x) => x.step)).toEqual(expect.arrayContaining(['vehicles', 'wrecks', 'damage', 'impact']));
    expect(buildScenario(emptyCase())).toBeNull();
  });

  it('maps damage zones to the body frame', () => {
    const v = demoCase().vehicles[0];
    const front = damageSpec({ ...v, damage: { face: 'front', zones: [0], severity: 'medium' } })!;
    expect(front.center).toBeGreaterThan(0.5); // left third of the front → body y > 0
    expect(front.width).toBeCloseTo(1.814 / 3, 9);
    const side = damageSpec({ ...v, damage: { face: 'left', zones: [0], severity: 'medium' } })!;
    expect(side.center).toBeGreaterThan(0.8); // front third of the side → ahead of the CoG
    const ees = [damageEes({ ...v, damage: { face: 'front', zones: [0, 1, 2], severity: 'light' } })!, damageEes({ ...v, damage: { face: 'front', zones: [0, 1, 2], severity: 'severe' } })!];
    expect(ees[0]).toBeLessThan(ees[1]);
    expect(ees[1] * 3.6).toBeGreaterThan(40);
  });

  it('wheel damage comes from the physics: the demo side impact jams the struck front wheel', () => {
    const v = demoCase().vehicles[1];
    expect(wheelsFor({ ...v, braking: 'none' }).every((w) => w.mode === 'rolling'));
    const out = simulate(buildScenario(demoCase())!.scenario, DEMO_TRUTH);
    expect(out.damage![1].wheels.map((w) => w.state)).toEqual(['jammed', 'ok', 'ok', 'ok']);
    expect(out.damage![0].wheels.every((w) => w.state === 'ok')).toBe(true);
  });

  it('demo is consistent: ground truth fits the generated evidence', () => {
    const c = demoCase();
    const sc = buildScenario(c)!.scenario;
    const out = simulate(sc, DEMO_TRUTH);
    expect(out.status).toBe('OK');
    const cost = computeCost(sc, DEMO_TRUTH, out);
    expect(cost.J).toBeLessThan(cost.nResiduals);
  });

  it('demo: the inverse solver recovers the impact speeds', async () => {
    const sc = buildScenario(demoCase())!.scenario;
    const res = await runCem(sc, new SyncEvaluator(sc, new ParamSpace(sc.unknowns)), { samples: 300, maxIter: 30, seed: 3, postRounds: 2 });
    const post = computePosterior(res);
    for (const key of ['v1', 'v2'] as const) {
      const m = post.marginals.find((q) => q.key === key)!;
      expect(Math.abs(res.bestValues[key] - DEMO_TRUTH[key]) * 3.6).toBeLessThan(8);
      expect(DEMO_TRUTH[key]).toBeGreaterThan(m.q05 - 1);
      expect(DEMO_TRUTH[key]).toBeLessThan(m.q95 + 1);
    }
  }, 240_000); // ≈ 9000 runs of the detailed structure model
});

describe('geo', () => {
  const site = { lat: 52.2297, lon: 21.0122 };
  it('local ↔ lon/lat round trip with metre accuracy', () => {
    const ll = localToLonLat(site, 120, -80);
    const p = lonLatToLocal(site, ll.lon, ll.lat);
    expect(p.x).toBeCloseTo(120, 6);
    expect(p.y).toBeCloseTo(-80, 6);
    // 1/1000 degree of latitude ≈ 111 m
    expect(lonLatToLocal(site, site.lon, site.lat + 0.001).y).toBeCloseTo(111.2, 0);
  });

  it('tiles cover the requested area at the right zoom', () => {
    const b = { x0: -50, x1: 50, y0: -30, y1: 30 };
    const tiles = tilesFor(site, TILE_SOURCES.osm, b, 8);
    expect(tiles.length).toBeGreaterThan(0);
    expect(Math.min(...tiles.map((t) => t.x0))).toBeLessThanOrEqual(-50);
    expect(Math.max(...tiles.map((t) => t.x1))).toBeGreaterThanOrEqual(50);
    expect(Math.min(...tiles.map((t) => t.y0))).toBeLessThanOrEqual(-30);
    expect(Math.max(...tiles.map((t) => t.y1))).toBeGreaterThanOrEqual(30);
    const size = tiles[0].x1 - tiles[0].x0;
    expect(256 / size).toBeGreaterThan(8 / 1.5);
    expect(256 / size).toBeLessThan(8 * 1.5);
    expect(tiles[0].url).toMatch(/^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/);
  });
});
