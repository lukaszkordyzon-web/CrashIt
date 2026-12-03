import { Line, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useLoader } from '@react-three/fiber';
import { bodyCorners, type Pose, type Scenario, type SimOutcome, type VehicleParams } from '@crashit/physics-core';
import { type default as React, Suspense, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { EVIDENCE_COLOR, VEH_COLORS } from '../colors';
import { TILE_SOURCES, tilesFor } from '../map/geo';
import { posesAt, wheelPaths } from '../playback';
import { caseVehicleParams, damageSpec, type SimpleCase } from '../simple/case';
import { getActive, hasSolution, useActive, useApp } from '../store';
import { buildCarGeometry } from './carShape';
import { computeDisplacements, type CrushField, crushFieldFor, fieldFromDamage } from './deformation';

/** Deformation reaches its final shape over this time after t = 0 (impulse model has no duration). */
const CRUSH_RAMP = 0.12;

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
    const progress = spec.staticPose ? 1 : Math.max(0, Math.min(1, st.time / CRUSH_RAMP));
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
        <meshStandardMaterial color={color} metalness={0.15} roughness={0.42} />
      </mesh>
      {parts[1] && (
        <mesh geometry={parts[1].geom} castShadow>
          <meshStandardMaterial vertexColors metalness={0.1} roughness={0.2} />
        </mesh>
      )}
      {geo.lights.map((l, k) => (
        <mesh key={`l${k}`} position={[l.x, l.y, l.z]}>
          <boxGeometry args={[0.06, 0.32, 0.09]} />
          <meshStandardMaterial color={l.front ? '#f4f4ea' : '#c0201a'} emissive={l.front ? '#ffffe0' : '#ff2010'} emissiveIntensity={0.5} />
        </mesh>
      ))}
      {geo.wheels.map((w, k) => (
        <group key={`w${k}`} position={[w.x, w.y, w.r]}>
          <mesh castShadow>
            <cylinderGeometry args={[w.r, w.r, 0.21, 24]} />
            <meshStandardMaterial color="#151515" roughness={0.9} />
          </mesh>
          <mesh position={[0, Math.sign(w.y) * 0.106, 0]}>
            <cylinderGeometry args={[w.r * 0.62, w.r * 0.62, 0.005, 20]} />
            <meshStandardMaterial color="#b8bcc2" metalness={0.8} roughness={0.3} />
          </mesh>
        </group>
      ))}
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

function GridGround() {
  return (
    <>
      <mesh receiveShadow>
        <planeGeometry args={[400, 400]} />
        <meshStandardMaterial color="#5a5e66" roughness={0.95} />
      </mesh>
      <gridHelper args={[120, 24, '#7a7f88', '#6a6f77']} rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.005]} />
    </>
  );
}

function SchemaGround() {
  const E = 300;
  const half = 3.5;
  const walk = 3;
  const rect = (x0: number, x1: number, y0: number, y1: number, z: number, color: string, key: string) => (
    <mesh key={key} position={[(x0 + x1) / 2, (y0 + y1) / 2, z]} receiveShadow>
      <planeGeometry args={[x1 - x0, y1 - y0]} />
      <meshStandardMaterial color={color} roughness={0.95} />
    </mesh>
  );
  const dashes: React.ReactElement[] = [];
  for (let s = 9; s < 150; s += 9) {
    for (const sg of [-1, 1]) {
      dashes.push(rect(sg * s - 1.5, sg * s + 1.5, -0.07, 0.07, 0.03, '#e9e9e9', `dx${s}${sg}`));
      dashes.push(rect(-0.07, 0.07, sg * s - 1.5, sg * s + 1.5, 0.03, '#e9e9e9', `dy${s}${sg}`));
    }
  }
  return (
    <>
      {rect(-E, E, -E, E, 0, '#3b5a3c', 'grass')}
      {rect(-E, E, -half - walk, half + walk, 0.01, '#8a8f96', 'swx')}
      {rect(-half - walk, half + walk, -E, E, 0.011, '#8a8f96', 'swy')}
      {rect(-E, E, -half, half, 0.02, '#43474d', 'rx')}
      {rect(-half, half, -E, E, 0.021, '#43474d', 'ry')}
      {dashes}
    </>
  );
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
  const center = new THREE.Vector3((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, 0);
  const span = Math.max(22, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const basemap = simple ? c.basemap : 'none';

  return (
    <Canvas shadows camera={{ position: [center.x - 0.45 * span, center.y - 0.75 * span, 0.6 * span], up: [0, 0, 1], fov: 45, near: 0.1, far: 1500 }} data-testid="scene3d">
      <color attach="background" args={['#a9c2dc']} />
      <fog attach="fog" args={['#a9c2dc', 80, 260]} />
      <hemisphereLight args={['#eaf1ff', '#4a4a40', 1.5]} />
      <ambientLight intensity={0.5} />
      <directionalLight position={[center.x + 20, center.y - 14, 30]} intensity={1.8} castShadow shadow-mapSize={[2048, 2048]}>
        <orthographicCamera attach="shadow-camera" args={[-50, 50, 50, -50, 1, 120]} />
      </directionalLight>
      {basemap === 'schema' ? <SchemaGround /> : basemap === 'osm' || basemap === 'satellite' ? <TileGround c={c} /> : <GridGround />}
      {replay && active && <Marks sc={active.scenario} out={active.outcome} />}
      {replay && active && active.scenario.evidence.rest.map((r, i) => r && <Ghost key={i} pose={r} v={active.scenario.vehicles[i]} />)}
      {replay && active && (
        <mesh position={[active.outcome.contactPoint.x, active.outcome.contactPoint.y, 0.05]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.15, 0.15, 0.1, 16]} />
          <meshBasicMaterial color="#ffd54a" />
        </mesh>
      )}
      {specs.map((s, i) => s && <Car key={`${i}-${replay}`} spec={s} index={i} />)}
      <OrbitControls target={center} makeDefault maxPolarAngle={Math.PI / 2 - 0.05} />
    </Canvas>
  );
}
