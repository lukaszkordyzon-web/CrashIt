import { describe, expect, it } from 'vitest';
import { BODY_PROFILES, findModel, profileAt, searchVehicles, toVehicleParams, VEHICLES, widthFactor } from '../src';

describe('vehicle catalogue', () => {
  it('has unique ids and plausible data', () => {
    expect(new Set(VEHICLES.map((v) => v.id)).size).toBe(VEHICLES.length);
    for (const v of VEHICLES) {
      expect(v.length).toBeGreaterThan(3.3);
      expect(v.length).toBeLessThan(5.5);
      expect(v.width).toBeGreaterThan(1.5);
      expect(v.wheelbase / v.length).toBeGreaterThan(0.55);
      expect(v.wheelbase / v.length).toBeLessThan(0.66);
      expect(v.mass / (v.length * v.width * v.height)).toBeGreaterThan(70); // kg/m³ of bounding box
      expect(v.mass / (v.length * v.width * v.height)).toBeLessThan(140);
    }
  });

  it('derives consistent physical parameters', () => {
    const p = toVehicleParams(findModel('skoda-octavia-3')!);
    expect(p.mass).toBe(1325);
    expect(p.lf + p.lr).toBeCloseTo(2.686, 9);
    expect(p.lf).toBeLessThan(p.lr); // front-heavy FWD car: CoG nearer the front axle
    expect(p.frontOverhang).toBeGreaterThan(0.8);
    expect(p.frontOverhang).toBeLessThan(1.1);
    expect(p.Iz).toBeGreaterThan(1800);
    expect(p.Iz).toBeLessThan(2800);
    const side = toVehicleParams(findModel('skoda-octavia-3')!, 75, 'left');
    // a whole side at a given depth takes about as much as the front: it is hit over a longer line, by less energy
    expect(side.crushB).not.toBe(p.crushB);
    // the heavier the car, the stiffer: cars are built to pass the same tests
    expect(toVehicleParams(findModel('bmw-x5-g05')!).crushB).toBeGreaterThan(toVehicleParams(findModel('fiat-500')!).crushB);
  });

  it('search ignores case and diacritics', () => {
    expect(searchVehicles('skoda octavia').length).toBeGreaterThanOrEqual(4);
    expect(searchVehicles('MEGANE')[0].model).toBe('Mégane');
    expect(searchVehicles('suv').every((v) => v.body === 'suv')).toBe(true);
  });

  it('body profiles are well formed', () => {
    for (const p of Object.values(BODY_PROFILES)) {
      expect(p.belt[0][0]).toBe(0);
      expect(p.belt[p.belt.length - 1][0]).toBe(1);
      expect(Math.max(...p.roof.map((r) => r[1]))).toBeLessThanOrEqual(1);
      // The greenhouse rises above the belt line somewhere along its span.
      const mid = (p.roof[1][0] + p.roof[p.roof.length - 2][0]) / 2;
      expect(profileAt(p.roof, mid)).toBeGreaterThan(profileAt(p.belt, mid));
      expect(widthFactor(p, 0.5)).toBe(1);
      expect(widthFactor(p, 1)).toBeCloseTo(1 - p.taperAmount, 9);
    }
  });
});
