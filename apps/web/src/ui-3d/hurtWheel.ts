import type { WheelDamage } from '@crashit/physics-core';
import * as THREE from 'three';
import { TYRE_W, type WheelGeometry } from './carWheel';

/** One shape changing into another as the damage happens. */
export interface Morph {
  geom: THREE.BufferGeometry;
  from: Float32Array;
  to: Float32Array;
}

/** A wheel with a flat tyre and / or a dented rim. */
export interface HurtWheel {
  tyre: Morph | null;
  rim: Morph | null;
  back: Morph | null;
  /** How far the hub sinks when the air is out [m]. */
  sag: number;
}

const morph = (g: THREE.BufferGeometry, move: (p: THREE.Vector3) => void): Morph => {
  const geom = g.clone();
  const from = Float32Array.from(g.attributes.position.array);
  const to = from.slice();
  const p = new THREE.Vector3();
  for (let k = 0; k < to.length; k += 3) {
    move(p.fromArray(from, k));
    p.toArray(to, k);
  }
  return { geom, from, to };
};

/** k = 0 … 1 of the way. */
export function setMorph(m: Morph, k: number): void {
  const a = m.geom.attributes.position as THREE.BufferAttribute;
  const p = a.array as Float32Array;
  for (let i = 0; i < p.length; i++) p[i] = m.from[i] + k * (m.to[i] - m.from[i]);
  a.needsUpdate = true;
}

/**
 * The tyre is drawn standing still (it is the same all round), so its flat side stays on the ground; the rim turns with
 * its dent, which sits where the blow was.
 * @param dent direction of the blow in the turning wheel, angle from +x towards +z [rad]
 */
export function hurtWheel(w: WheelGeometry, r: number, d: Pick<WheelDamage, 'flat' | 'rim' | 'state'>, dent: number): HurtWheel {
  const wall = r - w.rr;
  // a wheel folded under the car does not stand on its tyre
  const sag = d.flat && d.state !== 'broken' ? 0.68 * wall : 0;
  const W = TYRE_W / 2;
  let tyre: Morph | null = null;
  if (d.flat) {
    const floor = -(r - (sag || 0.2 * wall));
    tyre = morph(w.tyre, (p) => {
      const q = Math.hypot(p.x, p.z);
      const s = Math.min(1, Math.max(0, (q - w.rr) / wall));
      const below = Math.exp(-((Math.atan2(p.x, -p.z) / 0.62) ** 2));
      // the slack sidewalls bulge out over the ground, more on the outside
      p.y += Math.sign(p.y) * below * Math.sin(Math.PI * Math.min(1, s * 0.85 + 0.1)) * (p.y > 0 ? 0.042 : 0.03) * Math.min(1, Math.abs(p.y) / (0.7 * W));
      if (p.z < floor) {
        // the tread lies on the ground, pushed up in the middle
        p.z = floor + 0.004 * (1 - Math.min(1, Math.abs(p.y) / W)) * below;
        p.x *= 1.06;
      }
    });
    tyre.geom.computeVertexNormals();
    // normals of the flat shape, kept: the round part is the same
    const probe = tyre.geom.clone();
    probe.setAttribute('position', new THREE.BufferAttribute(tyre.to.slice(), 3));
    probe.computeVertexNormals();
    tyre.geom.setAttribute('normal', probe.attributes.normal);
  }
  const depth = d.rim ?? 0;
  const push = (p: THREE.Vector3) => {
    const q = Math.hypot(p.x, p.z);
    if (q < 0.3 * w.rr) return;
    const a = Math.atan2(p.z, p.x) - dent;
    const da = Math.atan2(Math.sin(a), Math.cos(a));
    const near = Math.exp(-((da / 0.4) ** 2));
    const out = q / w.rr;
    // the edge pushed in with the ends of the spokes, and the whole rim buckled like a figure eight
    const n = q - depth * near * Math.max(0, (out - 0.45) / 0.55) ** 1.5;
    p.x *= n / q;
    p.z *= n / q;
    p.y += depth * out * out * (0.35 * Math.cos(2 * da) - 0.45 * near);
  };
  const bent = depth > 0.008;
  return { tyre, rim: bent ? morph(w.rim, push) : null, back: bent ? morph(w.back, push) : null, sag };
}
