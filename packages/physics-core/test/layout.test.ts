import { describe, expect, it } from 'vitest';
import { damagePoint, defaultVehicle, faceInward, type ImpactLayout, layoutGeometry, NEUTRAL_VALUES } from '../src';

const v1 = defaultVehicle('A');
const v2 = defaultVehicle('B', { length: 4.1, width: 1.75 });
const toWorld = (p: { x: number; y: number; psi: number }, b: { x: number; y: number }) => ({
  x: p.x + Math.cos(p.psi) * b.x - Math.sin(p.psi) * b.y,
  y: p.y + Math.sin(p.psi) * b.x + Math.cos(p.psi) * b.y,
});

describe('impact layout → POI geometry', () => {
  // P1 heading east hits with its front the left side of P2 heading north.
  const layout: ImpactLayout = {
    point: { x: 2, y: -1 },
    heading: [0, Math.PI / 2],
    damage: [
      { face: 'front', center: 0, width: 1.2, depth: 0.3 },
      { face: 'left', center: 0.5, width: 1.5, depth: 0.4 },
    ],
  };

  it('places each damage centre (at mid-crush depth) on the impact point', () => {
    const g = layoutGeometry([v1, v2], layout, NEUTRAL_VALUES);
    [v1, v2].forEach((v, i) => {
      const d = layout.damage[i];
      const c = damagePoint(v, d);
      const inw = faceInward(d.face);
      const w = toWorld(g.poi[i], { x: c.x + (inw.x * d.depth) / 2, y: c.y + (inw.y * d.depth) / 2 });
      expect(w.x).toBeCloseTo(2, 12);
      expect(w.y).toBeCloseTo(-1, 12);
    });
    expect(g.poi[0].psi).toBe(0);
    expect(g.poi[1].psi).toBe(Math.PI / 2);
    // Contact tangent runs north–south (along the struck side of P2).
    expect(Math.abs(Math.cos(g.angle))).toBeLessThan(1e-12);
  });

  it('applies impact-point and heading corrections from the parameters', () => {
    const g = layoutGeometry([v1, v2], layout, { ...NEUTRAL_VALUES, impactDx: 0.5, impactDy: -0.3, psi1Off: 0.1, contactAngle: 0.05 });
    expect(g.point.x).toBeCloseTo(2.5, 12);
    expect(g.point.y).toBeCloseTo(-1.3, 12);
    expect(g.poi[0].psi).toBeCloseTo(0.1, 12);
  });

  it('frontal offset impact: tangent perpendicular to the travel direction', () => {
    const g = layoutGeometry(
      [v1, v2],
      { point: { x: 0, y: 0 }, heading: [0, Math.PI], damage: [{ face: 'front', center: 0.5, width: 0.9, depth: 0.4 }, { face: 'front', center: 0.5, width: 0.9, depth: 0.4 }] },
      NEUTRAL_VALUES,
    );
    expect(Math.abs(Math.cos(g.angle))).toBeLessThan(1e-12);
    expect(g.poi[0].x).toBeLessThan(0);
    expect(g.poi[1].x).toBeGreaterThan(0);
    // Overlap on the drivers' (left) sides: P1 sits right of P, P2 (facing west) left of P → y offsets of opposite sign.
    expect(g.poi[0].y).toBeLessThan(0);
    expect(g.poi[1].y).toBeGreaterThan(0);
  });
});
