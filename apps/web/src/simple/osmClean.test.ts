import type { Vec2 } from '@crashit/physics-core';
import { describe, expect, it } from 'vitest';
import { localToLonLat } from '../map/geo';
import { type OsmWay, osmToRoads, selectWays, skippedText } from './osm';
import { makeRoad, onStrip, polyLen, roadGeometry, stripPatches } from './roads';
import { parseSurround, tidySurround } from './surround';

const site = { lat: 52.2297, lon: 21.0122 };
const way = (tags: Record<string, string>, pts: Array<[number, number]>): OsmWay => ({ tags, pts: pts.map(([x, y]) => localToLonLat(site, x, y)) });
const O = { x: 0, y: 0 };
const main = way({ highway: 'residential' }, [[-80, 0], [0, 0], [80, 0]]);

describe('clean import from the map', () => {
  it('leaves out garages, passages, parking aisles and driveways away from the scene', () => {
    const ways = [
      main,
      way({ highway: 'service', tunnel: 'yes', layer: '-1' }, [[0, 0], [0, 60]]),
      way({ highway: 'service', tunnel: 'building_passage' }, [[20, 0], [20, 40]]),
      way({ highway: 'service', service: 'parking_aisle' }, [[40, 40], [70, 40]]),
      way({ highway: 'service', service: 'driveway' }, [[10, 0], [10, 25]]),
    ];
    const { keep, skipped } = selectWays(ways, site, O);
    expect(keep).toEqual([main, ways[4]]); // the driveway at the scene stays
    expect(skipped).toEqual({ hidden: 2, minor: 1, level: 0 });
    expect(skippedText(skipped)).toContain('alejki parkingowe: 1');
  });

  it('keeps one level where roads cross on a viaduct', () => {
    const over = way({ highway: 'secondary', bridge: 'yes', layer: '1' }, [[30, -60], [30, 60]]);
    expect(selectWays([main, over], site, O).keep).toEqual([main]);
    expect(selectWays([main, over], site, { x: 30, y: 40 }).keep).toEqual([over]);
    // a bridge that crosses nothing here is just a road
    const river = way({ highway: 'secondary', bridge: 'yes', layer: '1' }, [[80, 0], [140, 0]]);
    expect(selectWays([main, river], site, O).keep).toHaveLength(2);
  });

  it('drops stubs that end nowhere, keeps short links between roads', () => {
    const ways = [main, way({ highway: 'residential' }, [[-80, 9], [80, 9]]), way({ highway: 'residential' }, [[40, 0], [40, 9]]), way({ highway: 'residential' }, [[-40, 0], [-40, -9]])];
    const roads = osmToRoads(ways, site, O, 70);
    expect(roads.filter((r) => polyLen(r.strips[0].pts) < 12)).toHaveLength(1);
  });

  it('two widths that continue each other: closed kerbs, no gap', () => {
    const roads = osmToRoads([way({ highway: 'residential', width: '7' }, [[-60, 0], [0, 0]]), way({ highway: 'residential', width: '4' }, [[0, 0], [60, 0]])], site, O, 70, 'all');
    expect(roads).toHaveLength(2);
    const g = roadGeometry(roads);
    expect(g.walks).toHaveLength(2);
    for (const w of g.walks) expect(Math.abs(w.a[0].x - w.a[w.a.length - 1].x)).toBeCloseTo(120, 0);
  });

  it('sharp bends and uneven points give no spikes or loops', () => {
    const ctrl = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40.3, y: 0.4 }, { x: 40, y: 2 }, { x: 5, y: 12 }];
    const r = makeRoad('free', ctrl, { width: 6, kerb: 0.12 })!;
    const s = r.strips[0];
    expect(polyLen(s.pts)).toBeLessThan(1.03 * polyLen(ctrl));
    const far = (p: Vec2) => !onStrip(s, p, -0.15);
    expect(stripPatches(s).flat().some(far)).toBe(false);
    for (const e of roadGeometry([r]).edges) expect(e.pts.some(far)).toBe(false);
  });

  it('trees and lamps stand beside the road, canopies and buildings on the road are left out', () => {
    const node = (tags: Record<string, string>, x: number, y: number) => ({ type: 'node', tags, ...localToLonLat(site, x, y) });
    const block = (tags: Record<string, string>, x: number, y: number) => ({ type: 'way', tags, geometry: ([[x, y], [x + 12, y], [x + 12, y + 12], [x, y + 12], [x, y]] as Array<[number, number]>).map(([a, b]) => localToLonLat(site, a, b)) });
    const s = parseSurround(
      JSON.stringify({ elements: [node({ natural: 'tree' }, 10, 2.2), node({ natural: 'tree' }, 20, 0.1), node({ natural: 'tree' }, 30, 8), node({ highway: 'street_lamp' }, 12, -2.5), block({ building: 'yes' }, 0, 10), block({ building: 'yes' }, 30, -6), block({ building: 'roof' }, 50, 10)] }),
      site,
    );
    expect(s.buildings).toHaveLength(2);
    const road = makeRoad('straight', [{ x: -80, y: 0 }, { x: 80, y: 0 }], { width: 6, kerb: 0.12 })!;
    const t = tidySurround(s, [road]);
    expect(t.buildings).toHaveLength(1);
    expect(t.trees.map((p) => Math.round(p.y * 10) / 10)).toEqual([3.6, 8]);
    expect(t.lamps[0].y).toBeCloseTo(-3.6, 1);
  });
});
