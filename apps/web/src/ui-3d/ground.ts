import * as THREE from 'three';

/**
 * Procedural ground materials with real-world scale: aggregate, joints and blades are drawn at their true size, large
 * patches of wear are added in the shader (no visible tiling). Everything is mapped by world coordinates.
 */
export type GroundKind = 'asphalt' | 'grass' | 'pavement' | 'pavers' | 'kerb' | 'marking';

const rng = (seed: number) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

const N = 1024;
/** Tile size [m]. */
const TILE: Record<GroundKind, number> = { asphalt: 2.2, grass: 3, pavement: 3, pavers: 2, kerb: 2.2, marking: 2.2 };

function draw(kind: GroundKind): { colour: HTMLCanvasElement; height: HTMLCanvasElement; bump: number } {
  const mk = () => {
    const c = document.createElement('canvas');
    c.width = c.height = N;
    return [c, c.getContext('2d', { willReadFrequently: true })!] as const;
  };
  const [colour, g] = mk();
  const [height, h] = mk();
  const r = rng(kind.length * 977 + 13);
  const px = N / TILE[kind];
  /** Draw at every wrapped position, so the tile is seamless. */
  const wrap = (x: number, y: number, R: number, f: (x: number, y: number) => void) => {
    for (const dx of [0, x < R ? N : x > N - R ? -N : 0]) for (const dy of [0, y < R ? N : y > N - R ? -N : 0]) f(x + dx, y + dy);
  };
  const base = { asphalt: '#47484c', grass: '#3c4626', pavement: '#a5a29b', pavers: '#8d7a69', kerb: '#aaa79f', marking: '#e4e4df' }[kind];
  g.fillStyle = base;
  g.fillRect(0, 0, N, N);
  h.fillStyle = '#808080';
  h.fillRect(0, 0, N, N);
  let bump = 1;
  const speck = (n: number, r0: number, r1: number, col: (v: number) => string, rise: number) => {
    for (let k = 0; k < n; k++) {
      const x = r() * N;
      const y = r() * N;
      const R = (r0 + (r1 - r0) * r() ** 2) * px;
      const v = r();
      const a = r() * 6.3;
      const q = 0.6 + 0.4 * r();
      wrap(x, y, R + 2, (X, Y) => {
        g.fillStyle = col(v);
        g.beginPath();
        g.ellipse(X, Y, R, R * q, a, 0, 6.3);
        g.fill();
        const l = Math.round(128 + rise * (0.4 + 0.6 * v));
        h.fillStyle = `rgba(${l},${l},${l},0.75)`;
        h.beginPath();
        h.ellipse(X, Y, R, R * q, a, 0, 6.3);
        h.fill();
      });
    }
  };
  if (kind === 'asphalt') {
    // 3–9 mm aggregate in bitumen
    speck(26000, 0.0016, 0.0046, (v) => `hsla(${28 + v * 25},${3 + v * 4}%,${20 + v * 26}%,0.6)`, 95);
    speck(9000, 0.001, 0.002, (v) => (v > 0.6 ? 'rgba(165,161,154,0.35)' : 'rgba(18,18,20,0.6)'), -90);
    bump = 1.5;
  } else if (kind === 'marking') {
    speck(6000, 0.002, 0.005, (v) => (v > 0.55 ? 'rgba(255,255,255,0.4)' : 'rgba(120,120,118,0.28)'), 60);
    bump = 0.8;
  } else if (kind === 'grass') {
    // blades lying in all directions, from dark soil to light tips
    speck(900, 0.02, 0.09, (v) => (v > 0.5 ? 'rgba(96,104,48,0.25)' : 'rgba(40,48,22,0.3)'), 0);
    for (let k = 0; k < 42000; k++) {
      const x = r() * N;
      const y = r() * N;
      const a = r() * 6.3;
      const L = (0.02 + 0.05 * r()) * px;
      const v = r();
      const dx = Math.cos(a) * L;
      const dy = Math.sin(a) * L;
      wrap(x, y, L, (X, Y) => {
        g.strokeStyle = `hsla(${70 + v * 32},${22 + r() * 20}%,${11 + v * 20}%,0.8)`;
        g.lineWidth = 1 + r();
        g.beginPath();
        g.moveTo(X, Y);
        g.quadraticCurveTo(X + dx * 0.5 + dy * 0.2, Y + dy * 0.5 - dx * 0.2, X + dx, Y + dy);
        g.stroke();
        const l = Math.round(70 + v * 160);
        h.strokeStyle = `rgba(${l},${l},${l},0.8)`;
        h.lineWidth = g.lineWidth;
        h.beginPath();
        h.moveTo(X, Y);
        h.lineTo(X + dx, Y + dy);
        h.stroke();
      });
    }
    bump = 2.2;
  } else {
    speck(kind === 'kerb' ? 9000 : 12000, 0.0012, 0.004, (v) => (v > 0.5 ? 'rgba(225,221,212,0.35)' : 'rgba(90,86,80,0.35)'), 26);
    // slabs 50×50 cm / setts 20×10 cm in stretcher bond, each stone with its own shade
    const [w, d] = kind === 'pavement' ? [0.5, 0.5] : kind === 'pavers' ? [0.2, 0.1] : [0, 0];
    if (w) {
      const nx = Math.round(TILE[kind] / w);
      const ny = Math.round(TILE[kind] / d);
      for (let j = 0; j < ny; j++)
        for (let i = 0; i <= nx; i++) {
          const X = (i - (kind === 'pavers' && j % 2 ? 0.5 : 0)) * w * px;
          const Y = j * d * px;
          const id = (((i % nx) + j * 31) * 7919) % 101;
          g.fillStyle = id % 2 ? `rgba(255,250,240,${(id % 17) / 130})` : `rgba(30,26,22,${(id % 19) / 110})`;
          g.fillRect(X, Y, w * px, d * px);
          for (const [c, col, lw] of [
            [g, 'rgba(48,45,40,0.85)', kind === 'pavement' ? 2.2 : 2.6],
            [h, '#101010', kind === 'pavement' ? 3 : 4],
          ] as Array<[CanvasRenderingContext2D, string, number]>) {
            c.strokeStyle = col;
            c.lineWidth = lw;
            c.strokeRect(X, Y, w * px, d * px);
          }
        }
    }
    bump = 1.3;
  }
  return { colour, height, bump };
}

function normalFrom(height: HTMLCanvasElement, strength: number): THREE.DataTexture {
  const src = height.getContext('2d')!.getImageData(0, 0, N, N).data;
  const out = new Uint8Array(N * N * 4);
  const H = (x: number, y: number) => src[4 * (((y + N) % N) * N + ((x + N) % N))] / 255;
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
      // canvas rows run downwards, texture v upwards
      const dy = (H(x, y - 1) - H(x, y + 1)) * strength;
      const l = Math.hypot(dx, dy, 1);
      const k = 4 * ((N - 1 - y) * N + x);
      out[k] = 127.5 + (127.5 * -dx) / l;
      out[k + 1] = 127.5 + (127.5 * -dy) / l;
      out[k + 2] = 127.5 + 127.5 / l;
      out[k + 3] = 255;
    }
  const t = new THREE.DataTexture(out, N, N);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

const texCache = new Map<GroundKind, { map: THREE.Texture; normal: THREE.Texture }>();
function textures(kind: GroundKind) {
  let t = texCache.get(kind);
  if (!t) {
    const d = draw(kind);
    const map = new THREE.CanvasTexture(d.colour);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 16;
    texCache.set(kind, (t = { map, normal: normalFrom(d.height, d.bump) }));
  }
  return t;
}

const NOISE = /* glsl */ `
varying vec3 vWP;
float gh(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float gn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(gh(i),gh(i+vec2(1,0)),f.x),mix(gh(i+vec2(0,1)),gh(i+vec2(1,1)),f.x),f.y); }
float gf(vec2 p){ return .5*gn(p)+.27*gn(p*2.1+7.)+.15*gn(p*4.3+3.)+.08*gn(p*8.7+1.); }
`;

const matCache = new Map<string, THREE.MeshStandardMaterial>();
/** Ground material; wet: darker, glossy, with puddles; snow: covered. */
export function groundMaterial(kind: GroundKind, o: { wet?: boolean; snow?: boolean } = {}): THREE.MeshStandardMaterial {
  const key = `${kind}|${!!o.wet}|${!!o.snow}`;
  const hit = matCache.get(key);
  if (hit) return hit;
  const t = textures(kind);
  const m = new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normal, roughness: kind === 'marking' ? 0.7 : 0.94, normalScale: new THREE.Vector2(1, 1), envMapIntensity: kind === 'grass' ? 0.8 : 1 });
  const wear = { asphalt: 0.34, grass: 0.55, pavement: 0.22, pavers: 0.25, kerb: 0.25, marking: 0.3 }[kind];
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP;')
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        { vec3 gw = (modelMatrix * vec4(position, 1.)).xyz; vec3 gm = mat3(modelMatrix) * normal; vWP = gw;
          vec2 gq = abs(gm.z) > .5 ? gw.xy : vec2(abs(gm.x) > abs(gm.y) ? gw.y : gw.x, gw.z);
          vMapUv = gq / ${TILE[kind].toFixed(2)}; vNormalMapUv = vMapUv; }`,
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE}`)
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float gA = gf(vWP.xy * .22), gB = gf(vWP.xy * 1.3 + 40.);
        diffuseColor.rgb *= 1. + ${wear.toFixed(2)} * (gA - .5) * 1.6 + ${(wear * 0.5).toFixed(2)} * (gB - .5);
        ${kind === 'grass' ? 'diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.35, 1.12, .7), smoothstep(.5, .72, gf(vWP.xy * .5 + 9.)));' : ''}
        ${
          kind === 'asphalt'
            ? `// patches of a newer surface
        
                float gP = smoothstep(.70, .705, gn(floor(vWP.xy * vec2(.18, .34)) * 1.37 + .5));
        diffuseColor.rgb *= 1. - .16 * gP;`
            : ''
        }
        ${kind === 'marking' ? 'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.13), .55 * smoothstep(.56, .7, gf(vWP.xy * 5.)));' : ''}
        float gW = 0.;
        ${o.wet ? `gW = ${kind === 'grass' ? '0.' : 'smoothstep(.53, .60, gf(vWP.xy * .42 + 11.))'}; diffuseColor.rgb *= mix(.58, .42, gW);` : ''}
        ${o.snow ? `float gS = ${kind === 'asphalt' || kind === 'marking' ? 'smoothstep(.36, .62, gf(vWP.xy * .55))' : 'smoothstep(.12, .3, gf(vWP.xy * .8))'}; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.86, .89, .93) * (.93 + .1 * gB), gS);` : ''}`,
      )
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${o.wet && kind !== 'grass' ? 'roughnessFactor = mix(.34, .03, gW);' : ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n normal = normalize(mix(normal, nonPerturbedNormal, max(gW, ${o.snow ? '.7' : o.wet ? '.35' : '0.'})));`);
  };
  m.customProgramCacheKey = () => key;
  matCache.set(key, m);
  return m;
}

let mark: THREE.CanvasTexture | null = null;
/** Alpha map of a tyre mark: soft edges, tread ribs and streaks along the direction of travel. */
export function tyreMarkTexture(): THREE.CanvasTexture {
  if (mark) return mark;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 1024;
  const g = c.getContext('2d')!;
  const r = rng(77);
  const im = g.createImageData(128, 1024);
  const streak = Array.from({ length: 128 }, () => 0.72 + 0.28 * r());
  for (let y = 0; y < 1024; y++)
    for (let x = 0; x < 128; x++) {
      const u = x / 127;
      const edge = Math.min(1, Math.min(u, 1 - u) / 0.09);
      const rib = [0.3, 0.5, 0.7].some((q) => Math.abs(u - q) < 0.022) ? 0.45 : 1;
      const v = 255 * edge * rib * streak[x] * (0.6 + 0.4 * r());
      im.data.set([v, v, v, 255], 4 * (y * 128 + x));
    }
  g.putImageData(im, 0, 0);
  mark = new THREE.CanvasTexture(c);
  mark.wrapT = THREE.RepeatWrapping;
  mark.anisotropy = 8;
  return mark;
}
