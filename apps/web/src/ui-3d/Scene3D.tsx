import { Line, OrbitControls, Sky } from '@react-three/drei';
import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber';
import { bodyCorners, type Pose, type Scenario, type SimOutcome, type VehicleParams } from '@crashit/physics-core';
import { type default as React, Suspense, useEffect, useMemo, useRef } from 'react';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import * as THREE from 'three';
import { EVIDENCE_COLOR, VEH_COLORS } from '../colors';
import { TILE_SOURCES, tilesFor } from '../map/geo';
import { crushProgress, posesAt, wheelPaths } from '../playback';
import { caseVehicleParams, damageSpec, type SimpleCase } from '../simple/case';
import { getActive, hasSolution, useActive, useApp } from '../store';
import { buildCarGeometry } from './carShape';
import { computeDisplacements, type CrushField, crushFieldFor, fieldFromDamage } from './deformation';


interface Part {
  geom: THREE.BufferGeometry;
  base: Float32Array;
  delta: Float32Array;
}

interface CarSpec {
  v: VehicleParams;
  field: CrushField | null;
  /** Fixed pose (wreck view before solving); null = animated from the active outcome. */
  staticPose: Pose | null;
}

function Car({ spec, index }: { spec: CarSpec; index: number }) {
  const color = VEH_COLORS[index];
  const geo = useMemo(() => buildCarGeometry(spec.v, new THREE.Color(color)), [spec.v, color]);
  const parts = useMemo((): Part[] => {
    return [geo.body, geo.cabin].filter((g): g is THREE.BufferGeometry => !!g).map((geom) => {
      const base = Float32Array.from(geom.attributes.position.array as Float32Array);
      const delta = spec.field ? computeDisplacements(spec.field, base, spec.v.height) : new Float32Array(base.length);
      return { geom, base, delta };
    });
  }, [geo, spec.field, spec.v.height]);
  const group = useRef<THREE.Group>(null);
  const lastProgress = useRef(-1);

  useFrame(() => {
    const st = useApp.getState();
    const act = getActive();
    const pose = spec.staticPose ?? (act ? posesAt(act.scenario, act.outcome, st.time)[index] : null);
    if (group.current && pose) {
      group.current.position.set(pose.x, pose.y, 0);
      group.current.rotation.set(0, 0, pose.psi);
    }
    const progress = spec.staticPose ? 1 : crushProgress(st.time);
    if (progress !== lastProgress.current) {
      lastProgress.current = progress;
      for (const p of parts) {
        const attr = p.geom.attributes.position as THREE.BufferAttribute;
        const arr = attr.array as Float32Array;
        for (let k = 0; k < arr.length; k++) arr[k] = p.base[k] + progress * p.delta[k];
        attr.needsUpdate = true;
        p.geom.computeVertexNormals();
      }
    }
  });

  return (
    <group ref={group}>
      <mesh geometry={parts[0].geom} castShadow receiveShadow>
        <meshPhysicalMaterial vertexColors metalness={0.35} roughness={0.32} clearcoat={1} clearcoatRoughness={0.07} />
      </mesh>
      {parts[1] && (
        <mesh geometry={parts[1].geom} castShadow>
          <meshPhysicalMaterial vertexColors metalness={0.3} roughness={0.1} clearcoat={1} clearcoatRoughness={0.04} />
        </mesh>
      )}
      {geo.lights.map((l, k) => (
        <mesh key={`l${k}`} position={[l.x, l.y, l.z]}>
          <boxGeometry args={[0.12, l.w, l.h]} />
          <meshPhysicalMaterial
            color={l.front ? '#eef3f8' : '#b3141c'}
            emissive={l.front ? '#fff8dc' : '#ff1a10'}
            emissiveIntensity={l.front ? 0.35 : 0.6}
            roughness={0.05}
            clearcoat={1}
          />
        </mesh>
      ))}
      <mesh position={[geo.grille.x, 0, geo.grille.z]}>
        <boxGeometry args={[0.08, geo.grille.w, geo.grille.h]} />
        <meshStandardMaterial color="#121315" roughness={0.5} metalness={0.4} />
      </mesh>
      {geo.plates.map((p, k) => (
        <group key={`p${k}`} position={[p.x, 0, p.z]}>
          <mesh>
            <boxGeometry args={[0.03, 0.52, 0.12]} />
            <meshStandardMaterial color="#f5f5f2" roughness={0.4} />
          </mesh>
          <mesh position={[p.front ? 0.016 : -0.016, 0.22, 0]}>
            <boxGeometry args={[0.004, 0.06, 0.11]} />
            <meshStandardMaterial color="#1d4fb8" />
          </mesh>
        </group>
      ))}
      {geo.mirrors.map((m, k) => (
        <mesh key={`m${k}`} position={[m.x, m.y, m.z]} castShadow>
          <boxGeometry args={[0.12, 0.17, 0.11]} />
          <meshPhysicalMaterial color={color} metalness={0.35} roughness={0.3} clearcoat={1} />
        </mesh>
      ))}
      {geo.wheels.map((w, k) => (
        <Wheel key={`w${k}`} x={w.x} y={w.y} r={w.r} />
      ))}
    </group>
  );
}

function Wheel({ x, y, r }: { x: number; y: number; r: number }) {
  const side = Math.sign(y);
  return (
    <group position={[x, y, r]}>
      <mesh castShadow>
        <cylinderGeometry args={[r, r, 0.21, 32]} />
        <meshStandardMaterial color="#141414" roughness={0.92} />
      </mesh>
      <mesh position={[0, side * 0.1, 0]}>
        <cylinderGeometry args={[r * 0.66, r * 0.66, 0.012, 32]} />
        <meshStandardMaterial color="#2b2d30" metalness={0.6} roughness={0.4} />
      </mesh>
      {[0, 1, 2, 3, 4].map((k) => {
        const a = (k * 2 * Math.PI) / 5;
        return (
          <mesh key={k} position={[Math.cos(a) * r * 0.32, side * 0.108, Math.sin(a) * r * 0.32]} rotation={[0, -a, 0]}>
            <boxGeometry args={[r * 0.62, 0.014, 0.055]} />
            <meshStandardMaterial color="#c9ced4" metalness={0.9} roughness={0.25} />
          </mesh>
        );
      })}
      <mesh position={[0, side * 0.112, 0]}>
        <cylinderGeometry args={[r * 0.14, r * 0.14, 0.02, 16]} />
        <meshStandardMaterial color="#d8dce0" metalness={0.9} roughness={0.2} />
      </mesh>
    </group>
  );
}

function Ghost({ pose, v }: { pose: Pose; v: VehicleParams }) {
  const pts = useMemo(() => {
    const c = Math.cos(pose.psi);
    const s = Math.sin(pose.psi);
    const cs = bodyCorners(v).map((p) => new THREE.Vector3(pose.x + c * p.x - s * p.y, pose.y + s * p.x + c * p.y, 0.03));
    return [...cs, cs[0]];
  }, [pose, v]);
  return <Line points={pts} color={EVIDENCE_COLOR} lineWidth={2} dashed dashSize={0.3} gapSize={0.2} />;
}

function Marks({ sc, out }: { sc: Scenario; out: SimOutcome }) {
  const lines = useMemo(() => {
    const res: Array<{ pts: THREE.Vector3[]; locked: boolean; key: string }> = [];
    [0, 1].forEach((i) => {
      wheelPaths(sc.vehicles[i], out, i).forEach((path, j) => {
        if (path.length < 2) return;
        res.push({ key: `${i}-${j}`, locked: sc.wheels[i][j].mode !== 'rolling', pts: path.map((p) => new THREE.Vector3(p.x, p.y, 0.04)) });
      });
    });
    return res;
  }, [sc, out]);
  return (
    <>
      {lines.map((l) => (
        <Line key={l.key} points={l.pts} color={l.locked ? '#050505' : '#2c2c2c'} lineWidth={l.locked ? 4 : 2} transparent opacity={0.8} />
      ))}
    </>
  );
}

/* ----------------------------- ground ----------------------------- */

/** Small deterministic noise texture (asphalt, grass, pavement) — no downloads. */
function noiseTexture(base: string, spread: number, repeat: number, seed: number, tiles = 0): THREE.CanvasTexture {
  const n = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const g = cv.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, n, n);
  let st = seed >>> 0 || 1;
  const rnd = () => ((st = (st * 1664525 + 1013904223) >>> 0) / 4294967296);
  const img = g.getImageData(0, 0, n, n);
  for (let i = 0; i < img.data.length; i += 4) {
    const d = (rnd() - 0.5) * spread * 255;
    img.data[i] += d;
    img.data[i + 1] += d;
    img.data[i + 2] += d;
  }
  g.putImageData(img, 0, 0);
  if (tiles) {
    g.strokeStyle = 'rgba(0,0,0,0.18)';
    g.lineWidth = 2;
    for (let k = 0; k <= n; k += n / tiles) {
      g.beginPath();
      g.moveTo(k, 0);
      g.lineTo(k, n);
      g.moveTo(0, k);
      g.lineTo(n, k);
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function useGroundTextures() {
  return useMemo(
    () => ({
      asphalt: noiseTexture('#4a4d52', 0.18, 120, 7),
      grass: noiseTexture('#4f7a3a', 0.22, 160, 11),
      pavement: noiseTexture('#a9a9a4', 0.08, 300, 3, 4),
    }),
    [],
  );
}

function GridGround() {
  const tex = useGroundTextures();
  return (
    <>
      <mesh receiveShadow>
        <planeGeometry args={[600, 600]} />
        <meshStandardMaterial map={tex.asphalt} roughness={0.95} />
      </mesh>
      <gridHelper args={[120, 24, '#8a8f98', '#6a6f77']} rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.01]} />
    </>
  );
}

const flat = (x0: number, x1: number, y0: number, y1: number, z: number, color: string, key: string) => (
  <mesh key={key} position={[(x0 + x1) / 2, (y0 + y1) / 2, z]} receiveShadow>
    <planeGeometry args={[x1 - x0, y1 - y0]} />
    <meshStandardMaterial color={color} roughness={0.8} />
  </mesh>
);

/** Schematic four-arm intersection: textured asphalt, raised kerbs and pavements, grass, markings, zebra crossings. */
function SchemaGround() {
  const tex = useGroundTextures();
  const E = 300;
  const half = 3.5;
  const walk = 3;
  const curb = 0.035; // low kerb: the motion model has no kerbs, cars must not sink into a raised pavement
  const off = half + 1.5;
  const marks: React.ReactElement[] = [];
  for (let s = off + 6; s < 150; s += 9) {
    for (const sg of [-1, 1]) {
      marks.push(flat(sg * s - 1.5, sg * s + 1.5, -0.07, 0.07, 0.012, '#ececec', `dx${s}${sg}`));
      marks.push(flat(-0.07, 0.07, sg * s - 1.5, sg * s + 1.5, 0.012, '#ececec', `dy${s}${sg}`));
    }
  }
  for (const sg of [-1, 1]) {
    for (let y = -half + 0.25; y < half; y += 1) {
      const x0 = sg * off;
      marks.push(flat(Math.min(x0, x0 + sg * 4), Math.max(x0, x0 + sg * 4), y, y + 0.5, 0.012, '#f0f0f0', `zx${sg}${y}`));
      marks.push(flat(y, y + 0.5, Math.min(x0, x0 + sg * 4), Math.max(x0, x0 + sg * 4), 0.012, '#f0f0f0', `zy${sg}${y}`));
    }
  }
  // stop lines (right-hand traffic)
  marks.push(flat(-off - 4.9, -off - 4.5, -half, 0, 0.012, '#f0f0f0', 's1'));
  marks.push(flat(off + 4.5, off + 4.9, 0, half, 0.012, '#f0f0f0', 's2'));
  marks.push(flat(0, half, -off - 4.9, -off - 4.5, 0.012, '#f0f0f0', 's3'));
  marks.push(flat(-half, 0, off + 4.5, off + 4.9, 0.012, '#f0f0f0', 's4'));
  const blocks: React.ReactElement[] = [];
  for (const [qx, qy] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ]) {
    const cx = qx * (half + (E - half) / 2);
    const cy = qy * (half + (E - half) / 2);
    blocks.push(
      <mesh key={`pv${qx}${qy}`} position={[cx, cy, curb / 2]} receiveShadow castShadow>
        <boxGeometry args={[E - half, E - half, curb]} />
        <meshStandardMaterial map={tex.pavement} roughness={0.9} />
      </mesh>,
    );
    const g0 = half + walk;
    blocks.push(
      <mesh key={`gr${qx}${qy}`} position={[qx * (g0 + (E - g0) / 2), qy * (g0 + (E - g0) / 2), curb + 0.004]} receiveShadow>
        <planeGeometry args={[E - g0, E - g0]} />
        <meshStandardMaterial map={tex.grass} roughness={1} />
      </mesh>,
    );
  }
  return (
    <>
      <mesh receiveShadow>
        <planeGeometry args={[2 * E, 2 * E]} />
        <meshStandardMaterial map={tex.asphalt} roughness={0.92} />
      </mesh>
      {blocks}
      {marks}
    </>
  );
}

/** drei's Sky assumes y-up; this scene is z-up. */
function ZUpSky() {
  const ref = useRef<THREE.Mesh>(null);
  useEffect(() => {
    const m = ref.current?.material as THREE.ShaderMaterial | undefined;
    m?.uniforms.up?.value.set(0, 0, 1);
  }, []);
  return <Sky ref={ref as never} distance={4500} sunPosition={[22, -16, 30]} turbidity={6} rayleigh={1.2} mieCoefficient={0.004} mieDirectionalG={0.85} />;
}

/** Image-based lighting from a procedural studio room — gives the paint and glass their reflections. */
function EnvLight() {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pm = new THREE.PMREMGenerator(gl);
    const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    scene.environmentIntensity = 0.55;
    return () => {
      scene.environment = null;
      env.dispose();
      pm.dispose();
    };
  }, [gl, scene]);
  return null;
}

function TileGround({ c }: { c: SimpleCase }) {
  const src = TILE_SOURCES[c.basemap as 'osm' | 'satellite'];
  const tiles = useMemo(() => tilesFor(c.site, src, { x0: -120, x1: 120, y0: -120, y1: 120 }, 4, 64), [c.site, src]);
  return (
    <>
      <mesh position={[0, 0, -0.01]}>
        <planeGeometry args={[600, 600]} />
        <meshStandardMaterial color="#4b4f55" />
      </mesh>
      <Suspense fallback={null}>
        {tiles.map((t) => (
          <Tile key={t.key} url={t.url} x0={t.x0} x1={t.x1} y0={t.y0} y1={t.y1} />
        ))}
      </Suspense>
    </>
  );
}

function Tile({ url, x0, x1, y0, y1 }: { url: string; x0: number; x1: number; y0: number; y1: number }) {
  const tex = useLoader(THREE.TextureLoader, url, (l) => l.setCrossOrigin('anonymous'));
  tex.colorSpace = THREE.SRGBColorSpace;
  return (
    <mesh position={[(x0 + x1) / 2, (y0 + y1) / 2, 0]} receiveShadow>
      <planeGeometry args={[x1 - x0, y1 - y0]} />
      <meshStandardMaterial map={tex} roughness={1} />
    </mesh>
  );
}

/* ----------------------------- scene ----------------------------- */

export function Scene3D() {
  const app = useApp();
  const active = useActive();
  const simple = app.mode === 'simple';
  const replay = !simple || hasSolution(app);
  const c = app.caseData;

  const specs = useMemo((): Array<CarSpec | null> => {
    if (replay && active) {
      const { scenario: sc, outcome: out } = active;
      return [0, 1].map((i) => {
        let field: CrushField | null = null;
        if (sc.layout) field = fieldFromDamage(sc.vehicles[i], sc.layout.damage[i]);
        else if (out.status !== 'NO_CONTACT') {
          const S = out.impact.S;
          field = crushFieldFor(sc.vehicles[i], out.poi[i], out.contactPoint, i === 0 ? { x: -S.x, y: -S.y } : S, out.energy[i]);
        }
        return { v: sc.vehicles[i], field, staticPose: null };
      });
    }
    return c.vehicles.map((cv) => {
      const v = caseVehicleParams(cv);
      if (!v || !cv.rest) return null;
      const d = damageSpec(cv);
      return { v, field: d ? fieldFromDamage(v, d) : null, staticPose: cv.rest };
    });
  }, [replay, active, c.vehicles]);

  const pts = replay && active ? [...active.outcome.poi, ...active.outcome.rest] : c.vehicles.flatMap((v) => (v.rest ? [v.rest] : []));
  if (c.impact && simple) pts.push({ ...c.impact, psi: 0 });
  if (!pts.length) pts.push({ x: 0, y: 0, psi: 0 });
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const span = Math.max(10, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  // look at the impact (where the action is), framed to include the rest positions
  const focus = replay && active ? active.outcome.contactPoint : c.impact ?? { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  const mid = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  const center = new THREE.Vector3(0.65 * focus.x + 0.35 * mid.x, 0.65 * focus.y + 0.35 * mid.y, 0.4);
  const d = Math.min(40, Math.max(16, span * 1.05));
  const basemap = simple ? c.basemap : 'none';
  const sun: [number, number, number] = [center.x + 22, center.y - 16, 30];

  return (
    <Canvas
      shadows="soft"
      dpr={[1, 2]}
      gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
      camera={{ position: [center.x - 0.5 * d, center.y - 0.85 * d, 0.48 * d], up: [0, 0, 1], fov: 40, near: 0.1, far: 2000 }}
      data-testid="scene3d"
    >
      <ZUpSky />
      <fog attach="fog" args={['#c9d8e6', 90, 320]} />
      <EnvLight />
      <hemisphereLight args={['#e6efff', '#5a5a4a', 0.7]} />
      <directionalLight position={sun} intensity={2.4} castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004}>
        <orthographicCamera attach="shadow-camera" args={[-45, 45, 45, -45, 1, 140]} />
      </directionalLight>
      {basemap === 'schema' ? <SchemaGround /> : basemap === 'osm' || basemap === 'satellite' ? <TileGround c={c} /> : <GridGround />}
      {replay && active && <Marks sc={active.scenario} out={active.outcome} />}
      {replay && active && active.scenario.evidence.rest.map((r, i) => r && <Ghost key={i} pose={r} v={active.scenario.vehicles[i]} />)}
      {replay && active && (
        <mesh position={[active.outcome.contactPoint.x, active.outcome.contactPoint.y, 0.03]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.18, 0.18, 0.02, 24]} />
          <meshBasicMaterial color="#ffd54a" transparent opacity={0.85} />
        </mesh>
      )}
      {specs.map((s, i) => s && <Car key={`${i}-${replay}`} spec={s} index={i} />)}
      <OrbitControls target={center} makeDefault maxPolarAngle={Math.PI / 2 - 0.08} minDistance={3} maxDistance={150} enableDamping />
    </Canvas>
  );
}
