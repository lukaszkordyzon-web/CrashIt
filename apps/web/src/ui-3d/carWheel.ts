import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Wheel with its axis on y, outer face towards +y (mirror for the right side). */
export interface WheelGeometry {
  tyre: THREE.BufferGeometry;
  rim: THREE.BufferGeometry;
  /** Dark parts behind the spokes. */
  back: THREE.BufferGeometry;
  /** Parts fixed to the hub carrier (do not spin). */
  disc: THREE.BufferGeometry;
  caliper: THREE.BufferGeometry;
  /** Radius of the rim's edge [m]. */
  rr: number;
}
export const TYRE_W = 0.215;
const cache = new Map<string, WheelGeometry>();
const strip = (g: THREE.BufferGeometry) => {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal') n.deleteAttribute(k);
  return n;
};
const lathe = (pts: Array<[number, number]>, seg = 64) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);

/** Spoke: trapezoid section swept from the hub to the rim along a dished line; side skews it (V-spokes). */
function spoke(r0: number, r1: number, w0: number, w1: number, face: (r: number) => number, skew: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const n = 10;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const r = r0 + (r1 - r0) * t;
    const w = w0 + (w1 - w0) * t;
    const c = skew * (t - 0.0);
    const y = face(r);
    for (const [dz, dy] of [
      [-0.62, -0.042],
      [-0.5, -0.006],
      [-0.36, 0],
      [0.36, 0],
      [0.5, -0.006],
      [0.62, -0.042],
    ])
      pos.push(r, y + dy, c + dz * w);
  }
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 5; k++) {
      const a = i * 6 + k;
      idx.push(a, a + 1, a + 6, a + 1, a + 7, a + 6);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const f = g.toNonIndexed();
  f.computeVertexNormals();
  return f;
}

/** `low`: low-profile tyres on larger rims. */
export function wheelGeometry(r: number, style: number, low = false): WheelGeometry {
  const key = `${r.toFixed(3)}|${style}|${low}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const W = TYRE_W / 2;
  const rr = r * (style === 3 ? 0.62 : low ? 0.74 : 0.695);
  // tyre: beads, bulged sidewall with a rim protector, rounded shoulder, four circumferential grooves
  const p: Array<[number, number]> = [[rr - 0.004, W - 0.02], [rr + 0.006, W - 0.006], [rr + 0.016, W + 0.001], [rr + 0.022, W - 0.001]];
  const sh = r - 0.016;
  for (let k = 1; k <= 8; k++) {
    const t = k / 8;
    p.push([rr + 0.022 + (sh - rr - 0.022) * t, W - 0.001 + 0.004 * Math.sin(Math.PI * t) - 0.012 * t * t]);
  }
  for (let k = 1; k <= 5; k++) {
    const a = (k / 5) * (Math.PI / 2);
    p.push([sh + 0.0145 * Math.sin(a), W - 0.013 - 0.016 * (1 - Math.cos(a))]);
  }
  const half: Array<[number, number]> = [];
  for (const g of [0.052, 0.018]) half.push([r - 0.001, g + 0.0055], [r - 0.0085, g + 0.004], [r - 0.0085, g - 0.004], [r, g - 0.0055]);
  const outer = [...p, ...half];
  const tyrePts = [...outer, ...outer.slice().reverse().map(([a, b]) => [a, -b] as [number, number])];
  const tyre = lathe(tyrePts.reverse(), 72);
  // sideways tread blocks as fine radial cuts in the shoulder come from the bump map
  const lip = W - 0.012;
  const rimParts: THREE.BufferGeometry[] = [];
  rimParts.push(strip(lathe([[rr - 0.03, lip - 0.05], [rr - 0.018, lip - 0.012], [rr - 0.012, lip - 0.002], [rr - 0.002, lip + 0.002], [rr + 0.006, lip - 0.002], [rr + 0.004, lip - 0.012]].reverse() as Array<[number, number]>)));
  const face = (q: number) => lip - 0.016 - 0.022 * Math.sin(Math.PI * Math.min(1, Math.max(0, (q - 0.05) / (rr - 0.05)))) ** 0.8;
  const N = [5, 10, 5, 8, 7][style];
  for (let k = 0; k < N; k++) {
    const M = new THREE.Matrix4().makeRotationY((k * 2 * Math.PI) / N);
    if (style === 0) for (const s of [-1, 1]) rimParts.push(spoke(0.045, rr - 0.012, 0.03, 0.021, face, s * 0.052).applyMatrix4(M));
    else if (style === 1) rimParts.push(spoke(0.045, rr - 0.012, 0.024, 0.023, face, 0).applyMatrix4(M));
    else if (style === 2) rimParts.push(spoke(0.045, rr - 0.012, 0.05, 0.085, face, 0).applyMatrix4(M));
    else if (style === 4) for (const s of [-1, 1]) rimParts.push(spoke(0.045, rr - 0.012, 0.026, 0.016, face, s * 0.036 + 0.02).applyMatrix4(M));
    else rimParts.push(spoke(0.06, rr - 0.012, 0.055, 0.085, face, 0).applyMatrix4(M));
  }
  // hub with cap and wheel bolts
  rimParts.push(strip(lathe([[0.001, face(0) + 0.004], [0.026, face(0) + 0.004], [0.03, face(0)], [0.034, face(0) - 0.003], [0.068, face(0) - 0.006], [0.074, face(0) - 0.012], [0.074, face(0) - 0.05]].reverse() as Array<[number, number]>, 40)));
  const rim = mergeGeometries(rimParts)!;
  const backParts = [strip(lathe([[rr - 0.004, -W + 0.015], [rr - 0.022, -W + 0.04], [rr - 0.026, lip - 0.05]], 48))];
  for (let k = 0; k < 5; k++) {
    const a = ((k + 0.5) * 2 * Math.PI) / 5;
    backParts.push(strip(new THREE.CylinderGeometry(0.0095, 0.0095, 0.012, 6).translate(0.052 * Math.cos(a), face(0) - 0.002, 0.052 * Math.sin(a))));
  }
  const back = mergeGeometries(backParts)!;
  const rd = rr * 0.76;
  const disc = mergeGeometries([strip(new THREE.CylinderGeometry(rd, rd, 0.022, 56).translate(0, 0.018, 0)), strip(new THREE.CylinderGeometry(rd * 0.52, rd * 0.56, 0.05, 40).translate(0, 0.03, 0))])!;
  // caliper: a block over the rear edge of the disc
  const cal = new THREE.BoxGeometry(0.075, 0.075, 0.17, 1, 1, 6);
  const cp = cal.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < cp.count; i++) {
    const a = cp.getZ(i) / rd;
    const q = rd - 0.022 + cp.getX(i);
    cp.setXYZ(i, -q * Math.cos(a), cp.getY(i) + 0.018, q * Math.sin(a));
  }
  const caliper = strip(cal);
  caliper.computeVertexNormals();
  const g = { tyre, rim, back, disc, caliper, rr };
  cache.set(key, g);
  return g;
}
