import { describe, expect, it } from 'vitest';
import { localToLonLat, lonLatToLocal } from '../map/geo';
import { emptyCase } from './case';
import { demoCase } from './demo';
import { boxFilter, clipToBox, osmToRoadsBox } from './osm';
import { anchorAt, areaOf, bringFar, contents, dropFar, farThings, moveTo } from './place';
import { makeRoad } from './roads';

const box = { x0: -100, x1: 100, y0: -50, y1: 50 };

describe('area on the screen', () => {
  it('covers what is visible, at least 150 m across, and refuses too much', () => {
    expect(areaOf({ x0: 1000, x1: 1400, y0: 0, y1: 200 })).toMatchObject({ box: { x0: 1000, x1: 1400, y0: 0, y1: 200 }, tooBig: false, widened: false });
    expect(areaOf({ x0: 10, x1: 30, y0: 0, y1: 20 })).toMatchObject({ box: { x0: -55, x1: 95, y0: -65, y1: 85 }, widened: true });
    expect(areaOf({ x0: 0, x1: 5000, y0: 0, y1: 3000 }).tooBig).toBe(true);
  });
  it('asks for south, west, north, east', () => {
    const [s, w, n, e] = boxFilter({ lat: 52, lon: 21 }, box).split(',').map(Number);
    expect(s).toBeLessThan(52);
    expect(n).toBeGreaterThan(52);
    expect(w).toBeLessThan(21);
    expect(e).toBeGreaterThan(21);
  });
  it('cuts lines at the edge, also when both ends are outside', () => {
    expect(clipToBox([{ x: -300, y: 0 }, { x: 300, y: 0 }], box)).toEqual([[{ x: -100, y: 0 }, { x: 100, y: 0 }]]);
    expect(clipToBox([{ x: -300, y: 80 }, { x: 300, y: 80 }], box)).toEqual([]);
    expect(clipToBox([{ x: 0, y: 0 }, { x: 0, y: 90 }, { x: 50, y: 90 }, { x: 50, y: 0 }], box)).toHaveLength(2);
  });
  it('a long straight road crossing the screen is not lost', () => {
    const site = { lat: 52, lon: 21 };
    const g = (x: number, y: number) => localToLonLat(site, x, y);
    const roads = osmToRoadsBox([{ tags: { highway: 'residential' }, pts: [g(-400, 10), g(400, 10)] }], site, box);
    expect(roads).toHaveLength(1);
    expect(roads[0].ctrl[0].x).toBeCloseTo(-100, 0);
    expect(roads[0].ctrl.at(-1)!.x).toBeCloseTo(100, 0);
  });
});

describe('moving to another place', () => {
  it('things stay where they were on the ground', () => {
    const c = demoCase();
    const before = localToLonLat(c.site, c.impact!.x, c.impact!.y);
    anchorAt(c, { x: 120.3, y: -40.1 }, 'x');
    const after = localToLonLat(c.site, c.impact!.x, c.impact!.y);
    const d = lonLatToLocal(c.site, before.lon, before.lat);
    expect(Math.hypot(d.x - c.impact!.x, d.y - c.impact!.y)).toBeLessThan(0.02);
    expect(after.lat).toBeCloseTo(before.lat, 6);
  });
  it('another address: the old cars and roads are reported, and can be removed or brought here', () => {
    const c = demoCase();
    c.roads = [makeRoad('straight', [{ x: -20, y: 0 }, { x: 20, y: 0 }], { width: 6, kerb: 0.12 })!];
    expect(farThings(c)).toBeNull();
    moveTo(c, { lat: 50.06, lon: 19.94 }, 'Kraków');
    expect(c.site.lat).toBeCloseTo(50.06, 4);
    expect(farThings(c)!.text).toContain('drogi: 1');
    const here = structuredClone(c);
    // a road of the new place is not touched by either
    const fresh = makeRoad('straight', [{ x: 0, y: -30 }, { x: 0, y: 30 }], { width: 6, kerb: 0 })!;
    here.roads!.push(fresh);
    const gone = structuredClone(here);
    bringFar(here);
    expect(farThings(here)).toBeNull();
    expect(here.roads![1]).toEqual(fresh);
    const d0 = demoCase();
    expect(here.vehicles[0].rest!.x - here.impact!.x).toBeCloseTo(d0.vehicles[0].rest!.x - d0.impact!.x, 6);
    dropFar(gone);
    expect(farThings(gone)).toBeNull();
    expect(gone.impact).toBeNull();
    expect(gone.roads).toEqual([fresh]);
    expect(gone.vehicles[0].modelId).toBe(d0.vehicles[0].modelId);
    expect(gone.vehicles[0].rest).toMatchObject({ x: -4, y: -2 });
  });
  it('an empty case has nothing to clear', () => {
    expect(contents(emptyCase())).toBe('');
    expect(contents(demoCase())).toContain('auta: 2');
  });
});
