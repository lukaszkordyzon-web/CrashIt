import { describe, expect, it } from 'vitest';
import { roofShape } from '../ui-3d/deformation';
import { emptyCase } from './case';
import { espCompare, laterText, runFree } from './freerun';

const crossing = () => {
  const c = emptyCase();
  c.vehicles[0].modelId = 'skoda-octavia-3';
  c.vehicles[1].modelId = 'toyota-yaris-4';
  c.vehicles[0].path = [{ x: -30, y: 0 }, { x: 30, y: 0 }];
  c.vehicles[1].path = [{ x: 0, y: -30 }, { x: 0, y: 30 }];
  c.vehicles.forEach((v) => (v.drive = { speed: 50, brakeAt: null, brake: 'abs' }));
  return c;
};

describe('what the free run says about the time after the impact', () => {
  it('names the second blow with its time', () => {
    const t = laterText(runFree(crossing())!.outcome);
    expect(t[0]).toMatch(/^Kolejne uderzenie po \d+,\d s/);
  });
  it('compares the run with and without ESP and leaves the case as it was', () => {
    const c = crossing();
    const was = JSON.stringify(c);
    expect(espCompare(c, 0)).toMatch(/ESP/);
    expect(JSON.stringify(c)).toBe(was);
  });
  it('the roof goes down on the side it was hit, the sills stay', () => {
    const d = roofShape([0, 0.6, 1.4, 0, -0.6, 1.4, 0, 0.8, 0.3], 1.45, 1.8, 'left', -1, 1);
    expect(d[2]).toBeLessThan(-0.5);
    expect(Math.abs(d[5])).toBeLessThan(0.3 * Math.abs(d[2]));
    expect([d[6], d[7], d[8]]).toEqual([0, 0, 0]);
  });
});
