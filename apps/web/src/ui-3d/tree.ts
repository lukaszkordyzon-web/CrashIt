import * as THREE from 'three';
import { windy } from './world';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Deciduous tree: branching trunk and cards with leaf clusters. Three shapes are built once and shared. */
export interface TreeModel {
  wood: THREE.BufferGeometry;
  leaves: THREE.BufferGeometry;
}

const cache: TreeModel[] = [];

export function treeModel(k: number): TreeModel {
  const i = Math.abs(Math.floor(k)) % 3;
  return (cache[i] ??= build(i));
}

function build(variant: number): TreeModel {
  let s = 97 + 1013 * variant;
  const r = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  const wood: THREE.BufferGeometry[] = [];
  const tips: Array<{ p: THREE.Vector3; size: number }> = [];
  const up = new THREE.Vector3(0, 1, 0);
  const limb = (a: THREE.Vector3, dir: THREE.Vector3, len: number, rad: number, depth: number) => {
    const b = a.clone().addScaledVector(dir, len);
    const g = new THREE.CylinderGeometry(rad * (depth ? 0.62 : 0.72), rad, len * 1.03, depth === 0 ? 14 : depth === 1 ? 8 : 5, 1, true);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    wood.push(g);
    if (depth >= 2) tips.push({ p: b, size: 1 });
    if (depth >= 1) tips.push({ p: a.clone().lerp(b, 0.6), size: 0.8 });
    if (depth === 3) return;
    const n = depth === 0 ? 6 : 4;
    const turn = r() * 6.28;
    for (let q = 0; q < n; q++) {
      const az = turn + (q * 6.283) / n + (r() - 0.5) * 0.6;
      const tilt = depth === 0 ? 0.45 + 0.55 * r() : 0.4 + 0.6 * r();
      const side = new THREE.Vector3(Math.cos(az), Math.sin(az), 0);
      const d = dir.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(side, Math.sin(tilt)).addScaledVector(new THREE.Vector3(0, 0, 1), 0.12).normalize();
      limb(q === 0 || depth === 0 ? b.clone().addScaledVector(dir, -0.12 * len * r()) : a.clone().lerp(b, 0.55 + 0.45 * r()), d, len * (depth === 0 ? 0.62 : 0.68) * (0.8 + 0.4 * r()), rad * 0.55, depth + 1);
    }
    if (depth === 0) limb(b, new THREE.Vector3((r() - 0.5) * 0.15, (r() - 0.5) * 0.15, 1).normalize(), len * 0.7, rad * 0.65, 1);
  };
  limb(new THREE.Vector3(0, 0, -0.1), new THREE.Vector3((r() - 0.5) * 0.06, (r() - 0.5) * 0.06, 1).normalize(), 2.7, 0.17, 0);

  const c = new THREE.Vector3();
  for (const t of tips) c.add(t.p);
  c.divideScalar(tips.length);
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const m = new THREE.Matrix4();
  for (const t of tips)
    for (let q = 0; q < 3; q++) {
      const w = (0.42 + 0.28 * r()) * t.size;
      const p = t.p.clone().add(new THREE.Vector3((r() - 0.5) * 0.6, (r() - 0.5) * 0.6, (r() - 0.5) * 0.5));
      m.makeRotationFromEuler(new THREE.Euler(r() * 6.28, r() * 6.28, r() * 6.28));
      // normals point out of the crown, so that it is shaded as one volume
      const out = p.clone().sub(c);
      const depth = Math.min(1, out.length() / 2.6);
      out.normalize().addScaledVector(new THREE.Vector3(0, 0, 1), 0.35).normalize();
      const tint = (0.45 + 0.55 * depth) * (0.85 + 0.3 * r());
      const base = pos.length / 3;
      for (const [x, y] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const v = new THREE.Vector3(x * w, y * w, 0).applyMatrix4(m).add(p);
        pos.push(v.x, v.y, v.z);
        nor.push(out.x, out.y, out.z);
        uv.push(x / 2 + 0.5, y / 2 + 0.5);
        col.push(tint, tint, tint * 0.92);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  leaves.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  leaves.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  leaves.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  leaves.setIndex(idx);
  return { wood: mergeGeometries(wood)!, leaves };
}

let leafMat: THREE.MeshStandardMaterial | null = null;
let leafDepth: THREE.MeshDepthMaterial | null = null;
/** The same leaves as the sun sees them: their shadow moves with them. */
export const leafShadow = (): THREE.MeshDepthMaterial => (leafMaterial(), leafDepth!);
export const barkMaterial = windy(new THREE.MeshStandardMaterial({ color: '#6f5946', roughness: 1 }), 'tree');
/** Clusters of small leaves on a transparent card. */
export function leafMaterial(): THREE.MeshStandardMaterial {
  if (leafMat) return leafMat;
  const n = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const g = cv.getContext('2d')!;
  let s = 7;
  const r = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  for (let k = 0; k < 190; k++) {
    const R = n * 0.43 * Math.sqrt(r());
    const a = r() * 6.283;
    g.save();
    g.translate(n / 2 + R * Math.cos(a), n / 2 + R * Math.sin(a));
    g.rotate(r() * 6.283);
    const l = 19 + 13 * r();
    g.fillStyle = `hsl(${80 + 22 * r()},${32 + 18 * r()}%,${19 + 15 * r()}%)`;
    g.beginPath();
    g.moveTo(-l, 0);
    g.quadraticCurveTo(0, -l * 0.72, l, 0);
    g.quadraticCurveTo(0, l * 0.72, -l, 0);
    g.fill();
    g.strokeStyle = 'rgba(190,205,140,0.35)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(-l, 0);
    g.lineTo(l, 0);
    g.stroke();
    g.restore();
  }
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  leafDepth = windy(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.4, side: THREE.DoubleSide }), 'tree', 'leaves');
  return (leafMat = windy(new THREE.MeshStandardMaterial({ map, color: new THREE.Color(1.7, 1.65, 1.4), envMapIntensity: 1.5, alphaTest: 0.4, side: THREE.DoubleSide, vertexColors: true, roughness: 0.75 }), 'tree', 'leaves'));
}
