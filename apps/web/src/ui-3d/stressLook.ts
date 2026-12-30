import * as THREE from 'three';
import { type CarStress, stressStep } from '../stress';
import type { MatName } from './carBody';
import type { CarFrame } from './carFrame';
import { carMaterials, tearable } from './carMaterials';

/** Colours of the stress scale from no load to the yield strength: one path from dark to light. */
export const STRESS_RAMP = ['#20245c', '#5a2a8f', '#b0327f', '#ea6a45', '#fbb13c', '#fff3a6'];

/** Sheet-metal parts that take the colours. */
export const LOADED: MatName[] = ['boron', 'steel', 'crash', 'door', 'floor'];
/** Not metal: taken out of sight while the stress is shown. */
export const SOFT = new Set<string>(['seat', 'interior']);

/** Two nearest bars of the frame and the weight of the first, for every vertex: attribute `bar`. */
export function bindBars(g: THREE.BufferGeometry, base: ArrayLike<number>, f: CarFrame): void {
  const n = base.length / 3;
  const out = new Float32Array(3 * n);
  const ids = f.bars.map((_, k) => k).filter((k) => f.member[k] >= 0);
  const A = ids.map((k) => f.nodes[f.bars[k].i]);
  const D = ids.map((k, q) => f.nodes[f.bars[k].j].map((c, a) => c - A[q][a]));
  const L = D.map((d) => d[0] ** 2 + d[1] ** 2 + d[2] ** 2);
  const seen = new Map<number, [number, number, number]>();
  const G = 0.03;
  for (let v = 0; v < n; v++) {
    const [x, y, z] = [base[3 * v], base[3 * v + 1], base[3 * v + 2]];
    // neighbouring vertices share the result
    const key = (Math.round(x / G) + 200) * 1e6 + (Math.round(y / G) + 200) * 1e3 + Math.round(z / G) + 20;
    let r = seen.get(key);
    if (!r) {
      let [i0, i1, d0, d1] = [0, 0, Infinity, Infinity];
      for (let q = 0; q < ids.length; q++) {
        const a = A[q];
        const d = D[q];
        const [px, py, pz] = [x - a[0], y - a[1], z - a[2]];
        const t = Math.max(0, Math.min(1, (px * d[0] + py * d[1] + pz * d[2]) / L[q]));
        const e = (px - t * d[0]) ** 2 + (py - t * d[1]) ** 2 + (pz - t * d[2]) ** 2;
        if (e < d0) [i1, d1, i0, d0] = [i0, d0, q, e];
        else if (e < d1) [i1, d1] = [q, e];
      }
      const [p, q] = [Math.sqrt(d0) + 0.02, Math.sqrt(d1) + 0.02];
      seen.set(key, (r = [ids[i0], ids[i1], q / (p + q)]));
    }
    out.set(r, 3 * v);
  }
  g.setAttribute('bar', new THREE.BufferAttribute(out, 3));
}

export interface StressLook {
  materials: Partial<Record<MatName, THREE.Material>>;
  /** Puts the state at replay time t on the car. */
  show: (t: number) => void;
  dispose: () => void;
}

/** Materials of one car that glow with the stress in the frame. */
export function stressLook(s: CarStress): StressLook {
  const data = new Float32Array(s.frame.bars.length);
  const tex = new THREE.DataTexture(data, data.length, 1, THREE.RedFormat, THREE.FloatType);
  const uniforms = {
    uStress: { value: tex },
    uMix: { value: 0 },
    uRamp: { value: STRESS_RAMP.map((c) => new THREE.Color(c)) },
  };
  const materials: StressLook['materials'] = {};
  for (const k of LOADED) {
    const m = tearable(carMaterials().m[k as 'steel'].clone());
    const before = m.onBeforeCompile;
    m.onBeforeCompile = (p, r) => {
      before.call(m, p, r);
      Object.assign(p.uniforms, uniforms);
      p.vertexShader = p.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 bar;\nuniform sampler2D uStress;\nvarying float vStress;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStress = mix(texelFetch(uStress, ivec2(int(bar.y + 0.5), 0), 0).r, texelFetch(uStress, ivec2(int(bar.x + 0.5), 0), 0).r, bar.z);');
      p.fragmentShader = p.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying float vStress;
          uniform float uMix;
          uniform vec3 uRamp[6];
          vec3 stressColor(float s) {
            float q = clamp(s, 0.0, 1.0) * 5.0;
            int i = int(min(q, 4.0));
            return mix(uRamp[i], uRamp[i + 1], q - float(i));
          }`,
        )
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, stressColor(vStress), 0.92 * uMix);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - 0.75 * uMix;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += stressColor(vStress) * uMix * (0.1 + 0.55 * smoothstep(0.3, 1.0, vStress) + 0.9 * smoothstep(0.95, 1.6, vStress));');
    };
    m.customProgramCacheKey = () => 'stress';
    materials[k] = m;
  }
  let now = -2;
  return {
    materials,
    show(t) {
      // before the impact plain metal; afterwards the highest stress each part has seen
      const k = t < 0 ? -1 : (stressStep(s, t) ?? s.steps);
      uniforms.uMix.value = k < 0 ? 0 : 1;
      if (k === now) return;
      now = k;
      if (k < 0) return;
      data.set(k === s.steps ? s.most : s.ratio[k]);
      tex.needsUpdate = true;
    },
    dispose() {
      tex.dispose();
      Object.values(materials).forEach((m) => m.dispose());
    },
  };
}
