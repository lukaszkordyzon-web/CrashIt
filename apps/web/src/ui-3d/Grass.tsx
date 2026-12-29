import type { Vec2 } from '@crashit/physics-core';
import { useMemo } from 'react';
import * as THREE from 'three';
import { windy } from './world';

/** Tufts of grass near the scene, only where the ground is grass (paved areas are rasterised into a mask). */
export function Grass({ centre, paved, snow, radius = 26 }: { centre: Vec2; paved: THREE.BufferGeometry[]; snow: boolean; radius?: number }) {
  const mesh = useMemo(() => {
    const n = 512;
    const cv = document.createElement('canvas');
    cv.width = cv.height = n;
    const g = cv.getContext('2d', { willReadFrequently: true })!;
    const k = n / (2 * radius);
    const px = (x: number, y: number): [number, number] => [(x - centre.x + radius) * k, (y - centre.y + radius) * k];
    g.fillStyle = g.strokeStyle = '#fff';
    g.lineWidth = 0.35 * k; // margin for kerbs
    for (const geo of paved) {
      const p = geo.attributes.position;
      const ix = geo.index;
      const m = ix ? ix.count : p.count;
      for (let t = 0; t < m; t += 3) {
        g.beginPath();
        for (let c = 0; c < 3; c++) {
          const i = ix ? ix.getX(t + c) : t + c;
          g.lineTo(...px(p.getX(i), p.getY(i)));
        }
        g.closePath();
        g.fill();
        g.stroke();
      }
    }
    const mask = g.getImageData(0, 0, n, n).data;
    // one tuft: seven curved blades
    const pos: number[] = [];
    const nor: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    let s = 17;
    const r = () => ((s = (s * 48271) % 2147483647) / 2147483647);
    for (let b = 0; b < 7; b++) {
      const a = r() * 6.28;
      const [x, y] = [(r() - 0.5) * 0.16, (r() - 0.5) * 0.16];
      const h = 0.035 + 0.05 * r();
      const w = 0.004;
      const lean = 0.02 + 0.05 * r();
      const base = pos.length / 3;
      for (const [t, ww] of [
        [0, 1],
        [0.55, 0.8],
        [1, 0],
      ]) {
        const [bx, by] = [x + Math.cos(a) * lean * t * t, y + Math.sin(a) * lean * t * t];
        for (const q of ww ? [-1, 1] : [0]) {
          pos.push(bx - Math.sin(a) * w * ww * q, by + Math.cos(a) * w * ww * q, h * t);
          nor.push(Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0.95);
          const l = 0.45 + 0.75 * t;
          col.push(l, l, l);
        }
      }
      idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    const mats: THREE.Matrix4[] = [];
    const cols: THREE.Color[] = [];
    for (let i = 0; i < 60000 && mats.length < 20000; i++) {
      // denser near the centre
      const R = radius * r() ** 0.75;
      const a = r() * 6.2832;
      const [x, y] = [centre.x + R * Math.cos(a), centre.y + R * Math.sin(a)];
      const [u, v] = px(x, y);
      if (mask[4 * ((v | 0) * n + (u | 0))] > 0) continue;
      const q = 0.7 + 0.8 * r();
      mats.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y, -0.01), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), r() * 6.28), new THREE.Vector3(q, q, q * (0.8 + 0.5 * r()))));
      cols.push(new THREE.Color().setHSL(0.2 + 0.07 * r(), 0.26 + 0.18 * r(), snow ? 0.55 : 0.2 + 0.1 * r()));
    }
    const m = new THREE.InstancedMesh(geo, windy(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.9, envMapIntensity: 0.7 }), 'grass'), Math.max(1, mats.length));
    m.count = mats.length;
    mats.forEach((q, i) => (m.setMatrixAt(i, q), m.setColorAt(i, cols[i])));
    m.receiveShadow = true;
    m.frustumCulled = false;
    return m;
  }, [centre.x, centre.y, paved, snow, radius]); // eslint-disable-line react-hooks/exhaustive-deps
  return <primitive object={mesh} />;
}
