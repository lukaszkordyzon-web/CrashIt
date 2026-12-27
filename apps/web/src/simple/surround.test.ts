import { describe, expect, it } from 'vitest';
import { lonLatToLocal } from '../map/geo';
import { blank, fitPlane, gridHeight, type HeightGrid, orthoSource, parseHeights, toPL1992, wmsLayers } from '../map/geoportal';
import { buildingGeometry } from '../ui-3d/Surroundings3D';
import { parseSurround, relief, surroundOffset, terrainSlope } from './surround';

const site = { lat: 52.2297, lon: 21.0122 };
const grid = (f: (x: number, y: number) => number, step: number, n: number): HeightGrid => {
  const h: number[] = [];
  for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) h.push(f(i * step, j * step));
  return { cx: 0, cy: 0, step, n, h };
};

describe('geoportal', () => {
  // reference values: PROJ, EPSG:4258 → EPSG:2180
  it.each([
    [52.2297, 21.0122, [637382.204, 486757.209]],
    [50.0614, 19.9372, [567060.148, 244213.708]],
    [53.4285, 14.5528, [204684.704, 627375.024]],
  ] as Array<[number, number, [number, number]]>)('PL-1992 of %f, %f within 2 cm of PROJ', (lat, lon, [e, n]) => {
    const q = toPL1992(lat, lon);
    expect(Math.abs(q.e - e)).toBeLessThan(0.02);
    expect(Math.abs(q.n - n)).toBeLessThan(0.02);
  });
  it('reads heights of a list answer and refuses an unexpected one', () => {
    expect(parseHeights('486617.00 637222.00 110.6,486627.00 637222.00 110.9', 2)).toEqual([110.6, 110.9]);
    expect(parseHeights('110.6', 1)).toEqual([110.6]);
    expect(parseHeights('110.6', 2)).toBeNull();
    expect(parseHeights('0,0', 2)).toBeNull();
    expect(parseHeights('<html>error</html>', 1)).toBeNull();
  });
  it('lists the drawable layers of a WMS, without groups and styles', () => {
    const xml = '<Service><Name>WMS</Name></Service><Layer><Title>all</Title><Layer queryable="1"><Name>dzialki</Name><Style><Name>default</Name></Style></Layer><Layer><Name>budynki</Name></Layer><Layer><Name>powiaty</Name></Layer></Layer>';
    expect(wmsLayers(xml, /./)).toEqual(['dzialki', 'budynki', 'powiaty']);
    expect(wmsLayers(xml, /dzial|budyn/)).toEqual(['dzialki', 'budynki']);
  });
  it('asks for the photo by the bounds of the tile', () => {
    const u = new URL(orthoSource('HighResolution').url(1, 1, 0));
    expect(u.searchParams.get('BBOX')!.split(',').map(Number)).toEqual([0, 0, 20037508.343, 20037508.343]);
  });
  it('recognises an empty photo', () => {
    expect(blank(new Array(400).fill(255))).toBe(true);
    expect(blank(Array.from({ length: 400 }, (_, i) => (i * 37) % 255))).toBe(false);
  });
});

describe('terrain', () => {
  const plane = (x: number, y: number) => 100 + 0.03 * x - 0.04 * y;
  it('finds the gradient and its direction', () => {
    const s = terrainSlope([grid(plane, 5, 6)]);
    expect(s.grade).toBeCloseTo(5, 5);
    expect(s.dir).toBeCloseTo(Math.atan2(-0.04, 0.03), 5);
    expect(s.rms).toBeLessThan(1e-9);
    expect(fitPlane(grid(plane, 5, 6), 16).h0).toBeCloseTo(100, 6);
  });
  it('interpolates between the points and keeps the edge value outside', () => {
    const g = grid(plane, 5, 6);
    expect(gridHeight(g, 3.3, -7.1)).toBeCloseTo(plane(3.3, -7.1), 6);
    expect(gridHeight(g, 500, 0)).toBeCloseTo(plane(30, 0), 6);
  });
  it('is flat where the cars move and shows only what differs from the road plane', () => {
    const hill = (x: number, y: number) => plane(x, y) + (Math.hypot(x, y) > 80 ? 6 : 0);
    const z = relief([grid(hill, 5, 6), grid(hill, 20, 8)], { x: 0, y: 0 }, 30);
    expect(z(20, 10)).toBe(0);
    expect(z(60, 0)).toBeCloseTo(0, 6);
    expect(z(120, 0)).toBeCloseTo(6, 6);
  });
});

describe('surroundings from OpenStreetMap', () => {
  const at = (x: number, y: number) => ({ lat: site.lat + y / 111_290, lon: site.lon + x / 68_300 });
  const ring = (...p: Array<[number, number]>) => [...p, p[0]].map(([x, y]) => at(x, y));
  const text = JSON.stringify({
    elements: [
      { type: 'way', tags: { building: 'apartments', 'building:levels': '5' }, geometry: ring([10, 10], [10, 25], [40, 25], [40, 10]) },
      { type: 'way', tags: { building: 'house' }, geometry: ring([-20, 0], [-10, 0], [-10, 8], [-20, 8]) },
      { type: 'relation', tags: { building: 'yes', height: '12,5 m' }, members: [{ role: 'outer', geometry: ring([50, 50], [70, 50], [70, 70]) }, { role: 'inner', geometry: ring([60, 55], [62, 55], [62, 57]) }] },
      { type: 'node', ...at(5, 5), tags: { natural: 'tree' } },
      { type: 'node', ...at(6, 5), tags: { highway: 'street_lamp' } },
    ],
  });
  const s = parseSurround(text, site);
  it('takes buildings with heights, trees and lamps', () => {
    expect(s.buildings.map((b) => [b.h, !!b.guess, !!b.house])).toEqual([
      [16, false, false],
      [7, true, true],
      [12.5, false, false],
    ]);
    expect([s.trees.length, s.lamps.length]).toEqual([1, 1]);
    const p = lonLatToLocal(site, at(5, 5).lon, at(5, 5).lat);
    expect(Math.hypot(s.trees[0].x - p.x, s.trees[0].y - p.y)).toBeLessThan(0.02);
  });
  it('builds walls facing out and roofs at the right height', () => {
    const { walls, roofs } = buildingGeometry(s, { x: 0, y: 0 }, () => 0);
    walls.computeBoundingBox();
    roofs.computeBoundingBox();
    expect(walls.boundingBox!.max.z).toBeCloseTo(16, 5);
    expect(roofs.boundingBox!.max.z).toBeCloseTo(16, 5);
    // first wall of the block: west side, normal to the west or south, never into the building
    const [p, n] = [walls.attributes.position, walls.attributes.normal];
    for (let i = 0; i < 24; i += 6) expect((p.getX(i) + p.getX(i + 1)) / 2 - 25 === 0 ? 1 : ((p.getX(i) + p.getX(i + 1)) / 2 - 25) * n.getX(i) + ((p.getY(i) + p.getY(i + 1)) / 2 - 17.5) * n.getY(i)).toBeGreaterThan(0);
  });
  it('moves with the reference point and is dropped for another place', () => {
    expect(surroundOffset(s, site)).toEqual({ x: 0, y: 0 });
    expect(surroundOffset(s, { ...at(-10, 0) })!.x).toBeCloseTo(10, 1);
    expect(surroundOffset(s, { lat: 50, lon: 20 })).toBeNull();
  });
});
