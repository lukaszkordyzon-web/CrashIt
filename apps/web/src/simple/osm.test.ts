import { describe, expect, it } from 'vitest';
import { localToLonLat } from '../map/geo';
import { type OsmWay, osmToRoads, overpassQuery, parseOsm, wayWidth } from './osm';
import { roadGeometry } from './roads';

const site = { lat: 52.2297, lon: 21.0122 };
const LL = (x: number, y: number) => localToLonLat(site, x, y);
const way = (tags: Record<string, string>, pts: Array<[number, number]>): OsmWay => ({ tags, pts: pts.map(([x, y]) => LL(x, y)) });
const circ = (cx: number, cy: number, r: number, a0: number, a1: number, n = 12): Array<[number, number]> =>
  Array.from({ length: n + 1 }, (_, k) => {
    const a = ((a0 + ((a1 - a0) * k) / n) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });

describe('OpenStreetMap import', () => {
  it('widths from tags, lanes or the road class', () => {
    expect(wayWidth({ highway: 'residential', width: '6.5' })).toBe(6.5);
    expect(wayWidth({ highway: 'primary', lanes: '4' })).toBe(14);
    expect(wayWidth({ highway: 'residential' })).toBe(5.5);
    expect(wayWidth({ highway: 'service', oneway: 'yes' })).toBe(3.5);
  });

  it('parses Overpass JSON and OSM XML', () => {
    const json = JSON.stringify({
      elements: [{ type: 'way', id: 1, tags: { highway: 'residential' }, geometry: [{ lat: 52, lon: 21 }, { lat: 52.001, lon: 21 }] }],
    });
    expect(parseOsm(json)).toHaveLength(1);
    expect(overpassQuery(52, 21, 150)).toContain('around:150,52.000000,21.000000');
  });

  it('crossroads: ways split at the junction are joined, corners rounded by the road class', () => {
    const ways = [
      way({ highway: 'residential', name: 'Polna' }, [[-80, 0], [-30, 0], [0, 0]]),
      way({ highway: 'residential', name: 'Polna' }, [[0, 0], [40, 0], [80, 0]]),
      way({ highway: 'residential', name: 'Polna' }, [[80, 0], [120, 0]]),
      way({ highway: 'tertiary', name: 'Leśna' }, [[0, -80], [0, 0], [0, 80]]),
      way({ highway: 'residential' }, [[30, 30], [50, 30]]),
      way({ highway: 'footway' }, [[10, 10], [20, 20]]),
    ];
    const roads = osmToRoads(ways, site, { x: 0, y: 0 }, 60);
    // Polna is split at the crossing (two roads), the short street in the corner is kept, the footway is not
    expect(roads.length).toBe(4); // Polna east + its continuation joined into one road
    const xs = roads.filter((r) => r.name === 'Polna').flatMap((r) => r.strips[0].pts.map((p) => p.x));
    expect(Math.min(...xs)).toBeCloseTo(-60, 0); // clipped to the area
    expect(Math.max(...xs)).toBeCloseTo(60, 0);
    expect(roads.every((r) => r.src === 'osm' && r.kerb === 0.12)).toBe(true); // streets around: built-up area
    const g = roadGeometry(roads);
    expect(g.corners.length).toBe(4);
    expect(g.corners.every((c) => Math.abs(c.R - 6) < 0.01)).toBe(true);
  });

  it('streets that leave a roundabout at an angle or side by side join its ring without a stub or a gap', () => {
    const on = (a: number): [number, number] => [37 * Math.cos((a * Math.PI) / 180), 37 * Math.sin((a * Math.PI) / 180)];
    // Warsaw, rondo Dmowskiego in outline: one-way carriageways that turn into their street just off the ring
    const arms: Array<[number, number]> = [[2, 15], [28, 15], [62, 105], [92, 105], [135, 105], [178, 195], [222, 195], [268, 285], [312, 285]];
    const angles = [...new Set([...Array.from({ length: 36 }, (_, i) => 10 * i), ...arms.map(([a]) => a)])].sort((a, b) => a - b);
    const ways = [
      way({ highway: 'primary', oneway: 'yes', junction: 'roundabout' }, [...angles, 0].map(on)),
      ...arms.map(([a, to]) => {
        const [x, y] = on(a);
        const at = (d: number): [number, number] => [x * 1.4 + d * Math.cos((to * Math.PI) / 180), y * 1.4 + d * Math.sin((to * Math.PI) / 180)];
        return way({ highway: 'primary', oneway: 'yes', lanes: '2' }, [[x, y], at(4), at(60), at(200)]);
      }),
    ];
    const roads = osmToRoads(ways, site, { x: 0, y: 0 }, 150, 'all');
    const rb = roads.find((r) => r.kind === 'roundabout')!;
    expect(roads.length).toBe(10);
    expect(rb.opts!.arms!.length).toBe(0);
    for (const r of roads) if (r !== rb) expect(Math.min(...r.strips[0].pts.map((p) => Math.hypot(p.x, p.y)))).toBeLessThan(rb.opts!.radius!);
    // the outer kerb goes round the whole junction: nothing but the far ends of the streets is left open
    const g = roadGeometry(roads);
    const ends = g.edges.filter((e) => !e.island && !e.noWalk).flatMap((e) => [e.pts[0], e.pts[e.pts.length - 1]]);
    const open = ends.filter((p, i) => Math.hypot(p.x, p.y) < 100 && !ends.some((q, k) => k !== i && Math.hypot(p.x - q.x, p.y - q.y) < 0.1));
    expect(open).toEqual([]);
  });

  it('roundabout from its ring ways, a dual carriageway arm gets a splitter island', () => {
    const s3 = (Math.asin(3 / 15) * 180) / Math.PI;
    const y3 = 15 * Math.sin(((270 - s3) * Math.PI) / 180);
    const ways = [
      way({ highway: 'primary', junction: 'roundabout' }, circ(0, 0, 15, 0, 180)),
      way(
        { highway: 'primary', junction: 'roundabout' },
        [180, 200, 220, 240, 270 - s3, 270, 270 + s3, 300, 320, 340, 360].map((a) => [15 * Math.cos((a * Math.PI) / 180), 15 * Math.sin((a * Math.PI) / 180)] as [number, number]),
      ),
      way({ highway: 'primary' }, [[15, 0], [100, 0]]),
      way({ highway: 'primary' }, [[0, 15], [0, 100]]),
      way({ highway: 'primary' }, [[-100, 0], [-15, 0]]),
      way({ highway: 'primary', oneway: 'yes' }, [[-3, -100], [15 * Math.cos(((270 - s3) * Math.PI) / 180), y3]]),
      way({ highway: 'primary', oneway: 'yes' }, [[15 * Math.cos(((270 + s3) * Math.PI) / 180), y3], [3, -100]]),
    ];
    const roads = osmToRoads(ways, site, { x: 0, y: 0 }, 80, 'all');
    const rb = roads.find((r) => r.kind === 'roundabout')!;
    expect(rb).toBeTruthy();
    expect(rb.ctrl[0].x).toBeCloseTo(0, 0);
    expect(rb.opts!.radius!).toBeGreaterThan(17);
    expect(rb.opts!.arms!.length).toBe(1); // the dual carriageway; the other streets run their own way up to the ring
    const R = rb.opts!.radius!;
    const ends = roads.filter((r) => r !== rb).map((r) => Math.min(...r.strips[0].pts.map((p) => Math.hypot(p.x - rb.ctrl[0].x, p.y - rb.ctrl[0].y))));
    expect(ends.filter((d) => d < R).length).toBe(3);
    expect(rb.opts!.arms!.filter((a) => a.splitter).length).toBe(1);
    expect(roads.filter((r) => r.kind === 'free').length).toBe(5);
    const g = roadGeometry(roads);
    expect(g.corners.length).toBeGreaterThanOrEqual(8);
  });
});
