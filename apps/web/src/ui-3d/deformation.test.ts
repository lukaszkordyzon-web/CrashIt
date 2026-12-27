import { cogToFront, cogToRear, damageFromProfile, defaultVehicle, simulateDeformable } from '@crashit/physics-core';
import { describe, expect, it } from 'vitest';
import { computeDisplacements, crushDepthAt, crushFieldFor, fieldFromProfile, tornAt, wheelPush } from './deformation';

/** Synthetic dense box mesh in the body frame. */
function boxMesh(v: ReturnType<typeof defaultVehicle>, n = 40): Float32Array {
  const pts: number[] = [];
  const f = cogToFront(v);
  const r = cogToRear(v);
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= n; j++)
      for (const k of [0.3, 0.6, 0.9, 1.2]) {
        const x = -r + ((f + r) * i) / n;
        const y = -v.width / 2 + (v.width * j) / n;
        // keep only surface points
        if (i === 0 || i === n || j === 0 || j === n) pts.push(x, y, k);
      }
  return Float32Array.from(pts);
}

describe('vertex-displacement crush', () => {
  const v = defaultVehicle('V', { damageWidth: 1.4 });
  const pose = { x: 2, y: 1, psi: 0.7 };
  const toWorld = (lx: number, ly: number) => ({
    x: pose.x + Math.cos(pose.psi) * lx - Math.sin(pose.psi) * ly,
    y: pose.y + Math.sin(pose.psi) * lx + Math.cos(pose.psi) * ly,
  });

  it('detects the struck face and sets peak depth from the CRASH3 inverse', () => {
    const P = toWorld(cogToFront(v), 0.2);
    const backwards = { x: -Math.cos(pose.psi), y: -Math.sin(pose.psi) }; // force from the front
    const f = crushFieldFor(v, pose, P, backwards, 60_000)!;
    expect(f.face).toBe('front');
    expect(f.alpha).toBeCloseTo(0, 9);
    expect(f.sCenter).toBeCloseTo(0.2, 9);
    expect(f.peak).toBeCloseTo(f.mean / 0.75, 9);
    expect(crushDepthAt(f, 0.2)).toBeCloseTo(f.peak, 12);
    expect(crushDepthAt(f, 0.2 + 0.71)).toBe(0);

    const left = crushFieldFor(v, pose, toWorld(-0.3, v.width / 2), { x: Math.sin(pose.psi), y: -Math.cos(pose.psi) }, 30_000)!;
    expect(left.face).toBe('left');
  });

  it('maximum inward displacement equals the peak crush depth (±2 cm)', () => {
    const P = toWorld(cogToFront(v), 0);
    const f = crushFieldFor(v, pose, P, { x: -Math.cos(pose.psi), y: -Math.sin(pose.psi) }, 80_000)!;
    const pos = boxMesh(v);
    const d = computeDisplacements(f, pos, v.height, false);
    let maxIn = 0;
    for (let i = 0; i < d.length / 3; i++) maxIn = Math.max(maxIn, -d[3 * i]); // inward = −x for the front face
    expect(Math.abs(maxIn - f.peak)).toBeLessThan(0.02);
    // Vertices far from the zone do not move.
    for (let i = 0; i < pos.length / 3; i++) if (pos[3 * i] < 0) expect(d[3 * i]).toBe(0);
  });

  it('does not fold the surface: depth after displacement is monotonic along the inward axis', () => {
    const P = toWorld(cogToFront(v), 0);
    const f = crushFieldFor(v, pose, P, { x: -Math.cos(pose.psi), y: -Math.sin(pose.psi) }, 150_000)!;
    const xs = Array.from({ length: 200 }, (_, i) => cogToFront(v) - i * 0.01);
    const pos = Float32Array.from(xs.flatMap((x) => [x, 0, 0.6]));
    const d = computeDisplacements(f, pos, v.height, false);
    for (let i = 1; i < xs.length; i++) expect(xs[i] + d[3 * i]).toBeLessThanOrEqual(xs[i - 1] + d[3 * (i - 1)] + 1e-6);
  });

  it('no energy → no field', () => {
    expect(crushFieldFor(v, pose, { x: 0, y: 0 }, { x: 1, y: 0 }, 0)).toBeNull();
  });
});

describe('heavy frontal damage', () => {
  const run = (kmh: number) => {
    const v = defaultVehicle('a');
    const x = cogToFront(v);
    const u = kmh / 3.6;
    const r = simulateDeformable([v, v], [{ x: -x, y: 0, psi: 0, vx: u, vy: 0, omega: 0 }, { x, y: 0, psi: Math.PI, vx: -u, vy: 0, omega: 0 }], { e: 0.1, muC: 0.4 })!;
    return { v, f: fieldFromProfile(v, damageFromProfile(v, r.profile[0], { x: -1, y: 0 }, 0))! };
  };
  it('a full-width head-on at 2×100 km/h takes the corners back too, tears the skin and drives the front wheels back', () => {
    const { v, f } = run(100);
    expect(f.peak).toBeGreaterThan(0.75);
    for (const s of [-1, 1]) expect(crushDepthAt(f, s * (v.width / 2 - 0.02))).toBeGreaterThan(0.5 * f.peak);
    expect(wheelPush(f, v.lf, v.track / 2, 0.31)).toBeGreaterThan(0.05);
    expect(wheelPush(f, -v.lr, v.track / 2, 0.31)).toBe(0);
    let n = 0;
    for (let y = -0.8; y <= 0.8; y += 0.05) for (let z = 0.2; z < 0.7; z += 0.05) if (tornAt(f, cogToFront(v), y, z, v.height) > 0.5) n++;
    expect(n).toBeGreaterThan(20);
  });
  it('a light one leaves the skin whole and the wheels in place', () => {
    const { v, f } = run(25);
    expect(f.peak).toBeLessThan(0.45);
    expect(wheelPush(f, v.lf, v.track / 2, 0.31)).toBe(0);
    expect(tornAt(f, cogToFront(v), 0.2, 0.4, v.height)).toBe(0);
  });
});
