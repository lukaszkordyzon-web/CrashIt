import * as THREE from 'three';
import type { Paint } from '../colors';
import type { MatName } from './carBody';

/** Unlit HDR colour for light sources: the bloom pass makes it glow. */
const glow = (hex: string, k: number) => new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), toneMapped: false });
const P = (o: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial(o);
const DS = THREE.DoubleSide;

const canvas = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true) => {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
};

/** Tread blocks and sidewall ribs as a bump map: u round the tyre, v across the profile. */
const tyreBump = () => {
  const t = canvas(
    1024,
    256,
    (g) => {
      g.fillStyle = '#808080';
      g.fillRect(0, 0, 1024, 256);
      g.strokeStyle = '#202020';
      for (let k = 0; k < 16; k++) {
        const x = k * 64;
        g.lineWidth = 7;
        g.beginPath();
        g.moveTo(x, 78);
        g.lineTo(x + 26, 116);
        g.moveTo(x + 32, 178);
        g.lineTo(x + 6, 140);
        g.stroke();
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(x + 40, 118);
        g.lineTo(x + 52, 138);
        g.stroke();
      }
      // raised lettering ring on the sidewalls
      g.fillStyle = '#c8c8c8';
      g.font = '700 26px Arial';
      for (const y of [44, 236]) for (const x of [40, 552]) g.fillText('205/55 R16 91V', x, y);
    },
    false,
  );
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(4, 1);
  return t;
};

/**
 * Torn sheet metal: the vertex attribute `tear` (0 whole … 1 gone) is cut at a ragged line inside the triangles, so
 * that the edge does not follow the mesh. Geometries without the attribute read 0.
 */
export const tearable = <M extends THREE.Material>(m: M): M => {
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float tear;\nvarying float vTear;\nvarying vec3 vTearP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvTear = tear;\nvTearP = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vTear;\nvarying vec3 vTearP;').replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
      if (vTear > 0.02) {
        float r = sin(vTearP.x * 61.0 + 2.0 * sin(vTearP.z * 47.0)) * sin(vTearP.y * 53.0 + 2.0 * sin(vTearP.x * 39.0)) + 0.5 * sin(vTearP.z * 151.0 + 3.0 * sin(vTearP.y * 97.0));
        if (vTear + 0.13 * r > 0.5) discard;
      }`,
    );
  };
  m.customProgramCacheKey = () => 'tearable';
  return m;
};

/** How far what lies under the skin is set back in depth [m]; 0 in the view of the structure. */
export const tuck = { value: 0.04 };
/**
 * Under the skin: where folded sheets lie against each other their triangles cross by millimetres, and the metal
 * beneath would show through the paint in patches. Set back along the line of sight it stays behind the skin; its
 * place in the picture does not change.
 */
const tucked = (m: THREE.Material): void => {
  const before = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    before.call(m, s, r);
    s.uniforms.uTuck = tuck;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTuck;').replace('#include <project_vertex>', '#include <project_vertex>\ngl_Position = projectionMatrix * vec4(mvPosition.xyz * (1.0 + uTuck / max(0.1, length(mvPosition.xyz))), 1.0);');
  };
  m.customProgramCacheKey = () => 'tucked';
};
const UNDER: Array<Exclude<MatName, 'paint' | 'plate'>> = ['steel', 'boron', 'crash', 'door', 'alloy', 'iron', 'cooler', 'spring', 'exhaust', 'tank', 'floor', 'shield', 'interior', 'seat'];

/** On the road the shell is painted; bare metal by grade of steel only in the view of the structure. */
export const coat = (mat: MatName): MatName => (mat === 'steel' || mat === 'boron' ? 'floor' : mat);

let shared: ReturnType<typeof make> | null = null;
function make() {
  const m: Record<Exclude<MatName, 'paint' | 'plate'>, THREE.Material> = {
    trim: P({ color: '#1b1c1e', roughness: 0.72, side: DS }),
    gloss: P({ color: '#08090a', roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.03, side: DS }),
    seal: P({ color: '#0a0a0b', roughness: 0.38, side: DS }),
    seam: P({ color: '#030303', roughness: 1, side: DS, envMapIntensity: 0.15 }),
    glass: P({ color: '#0b1512', roughness: 0.02, metalness: 0, transparent: true, opacity: 0.36, envMapIntensity: 1.5, specularIntensity: 1, side: DS, depthWrite: false }),
    privacy: P({ color: '#050707', roughness: 0.02, transparent: true, opacity: 0.8, envMapIntensity: 1.5, side: DS, depthWrite: false }),
    dark: P({ color: '#0a0a0b', roughness: 0.95, side: DS, envMapIntensity: 0.4 }),
    chrome: P({ color: '#d9dde1', metalness: 1, roughness: 0.14, side: DS }),
    satin: P({ color: '#9da2a7', metalness: 0.85, roughness: 0.38, side: DS }),
    lampBase: P({ color: '#3c4146', metalness: 0.9, roughness: 0.3, side: DS }),
    lens: P({ color: '#ffffff', roughness: 0.02, transparent: true, opacity: 0.13, envMapIntensity: 1.6, side: THREE.FrontSide, depthWrite: false }),
    projector: P({ color: '#8fa3b5', roughness: 0.03, metalness: 0.2, clearcoat: 1 }),
    drl: glow('#f2f7ff', 3.2),
    beam: glow('#fff0d6', 2.6),
    indicator: P({ color: '#a65a12', roughness: 0.25, clearcoat: 1, side: DS }),
    tailBase: P({ color: '#3a0406', roughness: 0.35, metalness: 0.2, side: DS }),
    tailLens: P({ color: '#a30a10', roughness: 0.04, transparent: true, opacity: 0.5, envMapIntensity: 1.4, side: THREE.FrontSide, depthWrite: false }),
    tailLed: glow('#ff2212', 1.9),
    slat: P({ color: '#101113', roughness: 0.42, clearcoat: 0.25, side: DS }),
    interior: P({ color: '#2c2e31', roughness: 0.85, side: DS }),
    seat: P({ color: '#303236', roughness: 0.95, sheen: 0.4, sheenColor: new THREE.Color('#5a5c60'), sheenRoughness: 0.6 }),
    // under the skin
    steel: P({ color: '#9aa1a7', metalness: 0.65, roughness: 0.42, side: DS }),
    boron: P({ color: '#5d6873', metalness: 0.75, roughness: 0.36, side: DS }),
    crash: P({ color: '#c3c8cc', metalness: 0.9, roughness: 0.3, side: DS }),
    door: P({ color: '#a3a9ae', metalness: 0.6, roughness: 0.45, side: DS }),
    alloy: P({ color: '#aeb2b5', metalness: 0.75, roughness: 0.45, side: DS }),
    iron: P({ color: '#33363a', metalness: 0.5, roughness: 0.55, side: DS }),
    cooler: P({ color: '#3f4347', metalness: 0.6, roughness: 0.6, side: DS }),
    spring: P({ color: '#a8322a', metalness: 0.2, roughness: 0.4 }),
    exhaust: P({ color: '#a0958a', metalness: 0.8, roughness: 0.5, side: DS }),
    tank: P({ color: '#b9bcb4', roughness: 0.45 }),
    // painted at the works, sprayed with a rubbery coat against stones
    floor: P({ color: '#6a7075', metalness: 0.15, roughness: 0.62, side: DS }),
    shield: P({ color: '#c9ccce', metalness: 0.95, roughness: 0.34, side: DS }),
    mirror: P({ color: '#dfe6ec', metalness: 1, roughness: 0.02 }),
  };
  for (const k of Object.keys(m) as Array<keyof typeof m>) if (!['glass', 'privacy', 'lens', 'tailLens', 'drl', 'tailLed', 'beam'].includes(k)) tearable(m[k]);
  const liner = tearable(P({ color: '#5c5e60', roughness: 0.95, side: THREE.BackSide, envMapIntensity: 0.5 }));
  for (const q of [liner, ...UNDER.map((k) => m[k])]) tucked(q);
  return {
    m,
    liner,
    tyre: P({ color: '#2b2b2c', roughness: 0.8, bumpMap: tyreBump(), bumpScale: 2.2 }),
    rim: P({ color: '#b4b8bd', metalness: 0.95, roughness: 0.27, clearcoat: 0.4, clearcoatRoughness: 0.1, side: DS }),
    rimDark: P({ color: '#2a2c2f', metalness: 0.8, roughness: 0.4, side: DS }),
    disc: P({ color: '#77797c', metalness: 0.95, roughness: 0.38 }),
    caliper: P({ color: '#3a3c3f', metalness: 0.5, roughness: 0.6 }),
  };
}
export const carMaterials = () => (shared ??= make());

export const paintMaterial = (p: Paint) =>
  tearable(P({
    color: p.hex,
    metalness: p.metallic ? 0.62 : 0,
    roughness: p.metallic ? 0.33 : 0.5,
    clearcoat: 1,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1.05,
    side: THREE.FrontSide,
  }));

/** Number plate P1 / P2: EU band and a neutral text (never a real registration). */
export const plateMaterial = (i: number) =>
  P({
    roughness: 0.42,
    side: DS,
    map: canvas(1024, 252, (g) => {
      // black holder, then the plate
      g.fillStyle = '#0b0b0c';
      g.fillRect(0, 0, 1024, 252);
      g.translate(19, 14);
      g.scale(0.963, 1);
      g.fillStyle = '#f3f3ef';
      g.fillRect(0, 0, 1024, 224);
      g.fillStyle = '#123f9f';
      g.fillRect(0, 0, 96, 224);
      g.fillStyle = '#fff';
      g.font = '700 56px Arial';
      g.textAlign = 'center';
      g.fillText('PL', 48, 200);
      g.fillStyle = '#f2c400';
      for (let k = 0; k < 12; k++) {
        const a = (k * Math.PI) / 6;
        g.beginPath();
        g.arc(48 + 30 * Math.cos(a), 74 + 30 * Math.sin(a), 5, 0, 7);
        g.fill();
      }
      g.fillStyle = '#111';
      g.font = '700 178px "Arial Narrow", Arial, sans-serif';
      g.fillText(`POJAZD ${i + 1}`, 560, 176, 820);
      g.strokeStyle = '#111';
      g.lineWidth = 7;
      g.strokeRect(4, 4, 1016, 216);
    }),
  });

let crack: THREE.Material | null = null;
let web: THREE.Material | null = null;
/** Cracked laminated glass: star breaks with radial and ring fractures, frosted near the centres. */
export const crackMaterial = () =>
  (crack ??= cracks([
    [330, 620, 620],
    [720, 420, 420],
    [600, 860, 380],
  ]));
/** One web of cracks, its middle in the middle of the picture. */
export const webMaterial = () => (web ??= cracks([[512, 512, 440]]));
const cracks = (at: Array<[number, number, number]>) =>
  P({
    color: '#eef4f6',
    roughness: 0.35,
    transparent: true,
    depthWrite: false,
    side: DS,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    map: canvas(1024, 1024, (g) => {
      let s = 41;
      const r = () => ((s = (s * 48271) % 2147483647) / 2147483647);
      for (const [cx, cy, R] of at) {
        const f = g.createRadialGradient(cx, cy, 4, cx, cy, R * 0.3);
        f.addColorStop(0, 'rgba(255,255,255,0.75)');
        f.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = f;
        g.fillRect(0, 0, 1024, 1024);
        const n = 26;
        const rays: number[] = [];
        for (let k = 0; k < n; k++) rays.push(((k + 0.6 * (r() - 0.5)) * 2 * Math.PI) / n);
        g.lineWidth = 1.6;
        for (const a of rays) {
          let [x, y, b] = [cx, cy, a];
          g.strokeStyle = `rgba(255,255,255,${0.35 + 0.45 * r()})`;
          g.beginPath();
          g.moveTo(x, y);
          for (let q = 0; q < R * (0.5 + 0.7 * r()); q += 24) {
            b += (r() - 0.5) * 0.22;
            x += 24 * Math.cos(b);
            y += 24 * Math.sin(b);
            g.lineTo(x, y);
          }
          g.stroke();
        }
        for (let ring = 14; ring < R * 0.75; ring *= 1.32) {
          g.strokeStyle = `rgba(255,255,255,${0.5 - (0.35 * ring) / R})`;
          for (let k = 0; k < n; k++) {
            if (r() < 0.25) continue;
            const [a, b] = [rays[k], rays[(k + 1) % n]];
            const [p, q] = [ring * (0.9 + 0.2 * r()), ring * (0.9 + 0.2 * r())];
            g.beginPath();
            g.moveTo(cx + p * Math.cos(a), cy + p * Math.sin(a));
            g.lineTo(cx + q * Math.cos(b), cy + q * Math.sin(b));
            g.stroke();
          }
        }
      }
    }),
  });

let ghost: THREE.Material | null = null;
/** The skin in the view of the structure: a thin shell through which everything is seen, lit up along its outline. */
export const ghostMaterial = () => {
  if (ghost) return ghost;
  const m = tearable(P({ color: '#a9c2d6', roughness: 0.18, transparent: true, opacity: 0.035, depthWrite: false, side: THREE.FrontSide }));
  const before = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    before.call(m, s, r);
    s.fragmentShader = s.fragmentShader.replace(
      '#include <opaque_fragment>',
      `float rim = pow(1.0 - clamp(abs(dot(normalize(vNormal), normalize(vViewPosition))), 0.0, 1.0), 2.6);
      outgoingLight += vec3(0.42, 0.72, 1.0) * rim * 0.5;
      diffuseColor.a = min(0.75, diffuseColor.a + 0.32 * rim);
      #include <opaque_fragment>`,
    );
  };
  m.customProgramCacheKey = () => 'ghost';
  return (ghost = m);
};

/** Reflections of the sky on polished surfaces are stronger than the ambient light that the same panorama gives. */
const POLISHED: MatName[] = ['glass', 'privacy', 'lens', 'tailLens', 'gloss', 'chrome', 'satin', 'mirror'];
/** Bare metal of the structure mirrors the lamps of a studio: an even sky would leave it flat. */
const BARE: MatName[] = ['steel', 'boron', 'crash', 'door', 'alloy', 'iron', 'exhaust', 'cooler', 'spring', 'shield'];
export function polish(scene: THREE.Scene, env: THREE.Texture, own: Partial<Record<MatName, THREE.Material>>): void {
  const { m } = carMaterials();
  for (const q of [...BARE.map((k) => m[k as keyof typeof m]), ...Object.values(own)] as THREE.MeshPhysicalMaterial[]) {
    if (q.envMap === env) continue;
    q.envMap = env;
    q.envMapRotation.copy(scene.environmentRotation);
    q.envMapIntensity = 0.85;
    q.needsUpdate = true;
  }
}
export function reflect(scene: THREE.Scene, paint: THREE.Material): void {
  const env = scene.environment;
  const { m, rim } = carMaterials();
  for (const q of [paint, rim, ...POLISHED.map((k) => m[k as keyof typeof m])] as THREE.MeshPhysicalMaterial[]) {
    if (q.envMap !== env) {
      q.envMap = env;
      q.envMapRotation.copy(scene.environmentRotation);
      q.needsUpdate = true;
    }
    q.envMapIntensity = scene.environmentIntensity * 2;
  }
}
