import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import dayExr from '../assets/hdri/day.exr?inline';
import duskExr from '../assets/hdri/dusk.exr?inline';
import nightExr from '../assets/hdri/night.exr?inline';
import overcastExr from '../assets/hdri/overcast.exr?inline';

import { CLOUDS } from './world';

export type Light = 'day' | 'overcast' | 'dusk' | 'night';

/** Direction to the sun (x, y, z), z up. */
export const SUN: Record<Light, THREE.Vector3> = {
  day: new THREE.Vector3(22, -16, 28).normalize(),
  overcast: new THREE.Vector3(14, -10, 34).normalize(),
  dusk: new THREE.Vector3(34, -20, 7).normalize(),
  night: new THREE.Vector3(-18, 12, 30).normalize(),
};
export const SUNLIGHT: Record<Light, { color: string; power: number; env: number }> = {
  day: { color: '#ffe8c8', power: 4, env: 0.62 },
  overcast: { color: '#eef3fa', power: 0.8, env: 0.72 },
  dusk: { color: '#ffb27c', power: 2.2, env: 0.45 },
  night: { color: '#93a9d8', power: 0.12, env: 0.35 },
};

const decode = (dataUrl: string): ArrayBuffer => {
  const b = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u.buffer;
};

/**
 * Photographic sky light (CC0 panoramas from Poly Haven via @pmndrs/assets): the sun of the panorama is turned to the
 * direction of the scene's sun, and the photographed ground is replaced by a neutral road grey.
 */
export function panorama(kind: Light): THREE.DataTexture {
  const raw = new EXRLoader().parse(decode({ day: dayExr, overcast: overcastExr, dusk: duskExr, night: nightExr }[kind])) as unknown as { data: Uint16Array; width: number; height: number };
  const { width: w, height: h, data } = raw;
  // compression left negative values round the sun: reflected in the paint they gave black and white specks
  const f = Float32Array.from(data, (x) => Math.max(0, THREE.DataUtils.fromHalfFloat(x)));
  const row = (y: number) => {
    let s = 0;
    for (let x = 0; x < w; x++) s += f[4 * (y * w + x) + 1];
    return s / w;
  };
  // rows from the bottom up in this loader; detect it rather than assume
  let lowFirst = 0;
  for (let y = 0; y < h / 2; y++) lowFirst += row(h - 1 - y) - row(y);
  const up = lowFirst > 0;
  const at = (y: number) => (up ? y : h - 1 - y); // y = 0 → nadir
  let best = -1;
  let bx = 0;
  let sky = 0;
  for (let y = h / 2; y < h; y++)
    for (let x = 0; x < w; x++) {
      const l = f[4 * (at(y) * w + x) + 1];
      sky += Math.min(l, 4);
      if (l > best) [best, bx] = [l, x];
    }
  sky /= (w * h) / 2;
  const s = SUN[kind];
  const want = Math.round((Math.atan2(-s.y, s.x) / (2 * Math.PI) + 0.5) * w);
  const shift = kind === 'overcast' ? 0 : bx - want;
  const out = new Uint16Array(4 * w * h);
  const H = THREE.DataUtils.toHalfFloat;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const q = 4 * (at(y) * w + ((x + shift + 2 * w) % w));
      const k = 4 * (y * w + x);
      const e = y / h - 0.5;
      const g = Math.min(1, Math.max(0, (0.004 - e) / 0.03));
      const lum = 0.3 * f[q] + 0.59 * f[q + 1] + 0.11 * f[q + 2];
      for (let c = 0; c < 3; c++) {
        // a little less colour: the blue of a clear sky would tint the whole scene
        const v = Math.min(60, 0.72 * f[q + c] + 0.28 * lum);
        out[k + c] = H(v * (1 - g) + g * sky * [0.2, 0.195, 0.18][c]);
      }
      out[k + 3] = H(1);
    }
  const t = new THREE.DataTexture(out, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.LinearSRGBColorSpace;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export function SkyLight({ light, dim = 1 }: { light: Light; dim?: number }) {
  const { gl, scene } = useThree();
  useEffect(() => {
    const src = panorama(light);
    const pm = new THREE.PMREMGenerator(gl);
    const rt = pm.fromEquirectangular(src);
    scene.environment = rt.texture;
    scene.environmentRotation.set(Math.PI / 2, 0, 0);
    scene.environmentIntensity = SUNLIGHT[light].env * dim;
    return () => {
      scene.environment = null;
      rt.dispose();
      pm.dispose();
      src.dispose();
    };
  }, [gl, scene, light, dim]);
  return null;
}

const LOOK: Record<Light, { zenith: string; horizon: string; cloudLit: string; cloudDark: string; cover: number; k: number }> = {
  day: { zenith: '#2f62a8', horizon: '#b9cfe2', cloudLit: '#ffffff', cloudDark: '#a8b4c4', cover: 0.5, k: 1.15 },
  overcast: { zenith: '#a3abb5', horizon: '#c9ced3', cloudLit: '#dfe3e7', cloudDark: '#8d96a1', cover: 0.12, k: 0.72 },
  dusk: { zenith: '#3f5a8c', horizon: '#f0b183', cloudLit: '#ffc39a', cloudDark: '#7a6a80', cover: 0.45, k: 0.85 },
  night: { zenith: '#05070d', horizon: '#141a26', cloudLit: '#1c2230', cloudDark: '#0a0d14', cover: 0.5, k: 1 },
};
export const HORIZON = (l: Light) => LOOK[l].horizon;

/** Sky dome with drifting procedural clouds and the sun; follows the camera. */
export function SkyDome({ light, fog }: { light: Light; fog?: string }) {
  const ref = useRef<THREE.Mesh>(null);
  const mat = useMemo(() => {
    const L = LOOK[light];
    const c = (h: string) => new THREE.Color(h).multiplyScalar(L.k);
    return new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        zen: { value: c(L.zenith) }, hor: { value: fog ? new THREE.Color(fog) : c(L.horizon) }, lit: { value: c(L.cloudLit) }, drk: { value: c(L.cloudDark) }, cover: { value: L.cover }, sun: { value: SUN[light] },
        glow: { value: light === 'day' ? 1 : light === 'dusk' ? 0.8 : light === 'overcast' ? 0.12 : 0 }, stars: { value: light === 'night' ? 1 : 0 }, thick: { value: fog ? 1 : 0 }, drift: { value: new THREE.Vector2() },
      },
      vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = (projectionMatrix * modelViewMatrix * vec4(position, 1.)).xyww; }',
      fragmentShader: /* glsl */ `
        varying vec3 d; uniform vec3 zen, hor, lit, drk, sun; uniform float cover, glow, stars, thick; uniform vec2 drift;
        float h(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
        float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
        float fbm(vec2 p){ float a=.5,s=0.; mat2 r=mat2(.8,.6,-.6,.8); for(int i=0;i<6;i++){ s+=a*n(p); p=r*p*2.03+3.1; a*=.5; } return s; }
        void main(){
          vec3 v = normalize(d); float z = max(v.z, 0.);
          vec3 col = mix(hor, zen, pow(z, .55));
          float mu = max(dot(v, sun), 0.);
          vec2 p = v.xy / (z + .12) * 1.25 - drift;
          float c = fbm(p + 4.);
          float dens = smoothstep(cover, cover + .28, c) * smoothstep(.015, .16, z);
          float sh = fbm(p + sun.xy * .22 + 4.);
          vec3 cc = mix(lit, drk, clamp((sh - cover) * 2.1, 0., 1.));
          cc += lit * glow * .5 * pow(mu, 8.) * (1. - dens);
          col = mix(col, cc, dens * .92);
          col += glow * vec3(1., .9, .75) * (pow(mu, 900.) * 18. * (1. - dens) + pow(mu, 40.) * .35);
          vec2 q = v.xy / (z + .3) * 90.; float s = h(floor(q)); vec2 o = fract(q) - .5;
          col += stars * step(.985, s) * smoothstep(.12, .0, length(o)) * vec3(.8) * (1. - dens);
          col = mix(col, hor, thick * (1. - smoothstep(.0, .55, z)));
          gl_FragColor = vec4(col, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
  }, [light, fog]);
  useEffect(() => () => mat.dispose(), [mat]);
  useFrame(({ camera }) => {
    ref.current?.position.copy(camera.position);
    // the same wind that carries their shadows over the ground
    mat.uniforms.drift.value.set(CLOUDS[0], CLOUDS[1]).multiplyScalar(0.0028);
  });
  return (
    <mesh ref={ref} material={mat} renderOrder={-10} frustumCulled={false}>
      <sphereGeometry args={[800, 48, 24]} />
    </mesh>
  );
}

/** Tree line on the horizon (backdrop only, ≈ 230 m away): hides the edge of the world, not part of the scene of the accident. */
export function Horizon({ light }: { light: Light }) {
  const { geo, mat } = useMemo(() => {
    const W = 4096;
    const H = 256;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const g = cv.getContext('2d')!;
    let s = 31;
    const r = () => ((s = (s * 48271) % 2147483647) / 2147483647);
    for (const [layer, col] of [
      [0, [128, 142, 132]],
      [1, [92, 106, 80]],
      [2, [66, 80, 50]],
    ] as Array<[number, number[]]>) {
      const top = [95, 60, 34][layer];
      for (let k = 0; k < 520; k++) {
        const x = r() * W;
        const big = 0.5 + 0.5 * Math.sin(x * ((2 * Math.PI) / W) * (3 + layer) + layer * 2) + 0.4 * r();
        const hh = top * (0.45 + 0.6 * big);
        const n = 70;
        for (let j = 0; j < n; j++) {
          const v = 0.62 + 0.55 * r();
          g.fillStyle = `rgb(${col.map((c) => Math.round(c * v)).join(',')})`;
          const y = H - hh * (0.2 + 0.8 * r());
          const px = x + (r() - 0.5) * hh * 1.1 * (1.1 - (H - y) / hh * 0.6);
          for (const dx of [0, px < 40 ? W : px > W - 40 ? -W : 0]) {
            g.beginPath();
            g.ellipse(px + dx, y, 1.5 + hh * 0.05 * r(), 1.2 + hh * 0.035 * r(), 0, 0, 6.3);
            g.fill();
          }
        }
        g.fillStyle = `rgb(${col.map((c) => Math.round(c * 0.75)).join(',')})`;
        g.fillRect(x - hh * 0.4, H - hh * 0.4, hh * 0.8, hh * 0.4);
      }
    }
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.repeat.set(3, 1);
    t.anisotropy = 4;
    const geo = new THREE.CylinderGeometry(230, 230, 26, 96, 1, true).rotateX(Math.PI / 2).translate(0, 0, 12.6);
    const mat = new THREE.MeshBasicMaterial({ map: t, side: THREE.BackSide, alphaTest: 0.35, color: new THREE.Color({ day: '#c9cfc6', overcast: '#8f9698', dusk: '#8a7268', night: '#0c1016' }[light]) });
    return { geo, mat };
  }, [light]);
  return <mesh geometry={geo} material={mat} />;
}
