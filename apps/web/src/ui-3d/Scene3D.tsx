import { Line, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame } from '@react-three/fiber';
import { bodyCorners, cogToFront, cogToRear, type Pose, type VehicleParams, wheelPositions } from '@crashit/physics-core';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { EVIDENCE_COLOR, VEH_COLORS } from '../colors';
import { posesAt, wheelPaths } from '../playback';
import { useApp } from '../store';
import { computeDisplacements, crushFieldFor } from './deformation';

/** Deformation reaches its final shape over this time after t = 0 (impulse model has no duration). */
const CRUSH_RAMP = 0.12;

interface Part {
  geom: THREE.BufferGeometry;
  base: Float32Array;
  delta: Float32Array;
}

function makeBox(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, seg: [number, number, number]): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0, ...seg);
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return g;
}

function useCarParts(v: VehicleParams, index: number): Part[] {
  const { scenario, outcome } = useApp();
  return useMemo(() => {
    const f = cogToFront(v);
    const r = cogToRear(v);
    const w = v.width / 2;
    const zb = 0.28;
    const zm = zb + (v.height - zb) * 0.5;
    const L = f + r;
    const lower = makeBox(-r, f, -w, w, zb, zm, [48, 18, 8]);
    const cabin = makeBox(-r + 0.22 * L, f - 0.33 * L, -w * 0.86, w * 0.86, zm, v.height, [24, 16, 6]);
    const im = outcome.impact;
    const S = im.S;
    const force = index === 0 ? { x: -S.x, y: -S.y } : S;
    const field =
      outcome.status !== 'NO_CONTACT'
        ? crushFieldFor(v, scenario.poi[index], outcome.contactPoint, force, outcome.energy[index])
        : null;
    return [lower, cabin].map((geom) => {
      const base = Float32Array.from(geom.attributes.position.array as Float32Array);
      const delta = field ? computeDisplacements(field, base, v.height) : new Float32Array(base.length);
      return { geom, base, delta };
    });
  }, [v, index, scenario.poi, outcome]);
}

function Car({ index }: { index: number }) {
  const v = useApp((s) => s.scenario.vehicles[index]);
  const parts = useCarParts(v, index);
  const group = useRef<THREE.Group>(null);
  const lastProgress = useRef(-1);
  const wheels = useMemo(() => wheelPositions(v), [v]);

  useFrame(() => {
    const { scenario, outcome, time } = useApp.getState();
    const pose = posesAt(scenario, outcome, time)[index];
    if (group.current) {
      group.current.position.set(pose.x, pose.y, 0);
      group.current.rotation.set(0, 0, pose.psi);
    }
    const progress = Math.max(0, Math.min(1, time / CRUSH_RAMP));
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

  const color = VEH_COLORS[index];
  return (
    <group ref={group}>
      {parts.map((p, k) => (
        <mesh key={k} geometry={p.geom} castShadow receiveShadow>
          <meshStandardMaterial color={color} metalness={0.25} roughness={0.55} flatShading={k === 0} transparent={k === 1} opacity={k === 1 ? 0.9 : 1} />
        </mesh>
      ))}
      {wheels.map((w, k) => (
        <mesh key={k} position={[w.a, w.b, 0.31]} castShadow>
          <cylinderGeometry args={[0.31, 0.31, 0.22, 20]} />
          <meshStandardMaterial color="#1b1b1b" roughness={0.9} />
        </mesh>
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

function Marks() {
  const { scenario, outcome } = useApp();
  const lines = useMemo(() => {
    const res: Array<{ pts: THREE.Vector3[]; locked: boolean; key: string }> = [];
    [0, 1].forEach((i) => {
      wheelPaths(scenario.vehicles[i], outcome, i).forEach((path, j) => {
        if (path.length < 2) return;
        res.push({
          key: `${i}-${j}`,
          locked: scenario.wheels[i][j].mode !== 'rolling',
          pts: path.map((p) => new THREE.Vector3(p.x, p.y, 0.012)),
        });
      });
    });
    return res;
  }, [scenario, outcome]);
  return (
    <>
      {lines.map((l) => (
        <Line key={l.key} points={l.pts} color={l.locked ? '#050505' : '#2c2c2c'} lineWidth={l.locked ? 4 : 2} transparent opacity={0.8} />
      ))}
    </>
  );
}

function Ground() {
  return (
    <>
      <mesh receiveShadow position={[0, 0, 0]}>
        <planeGeometry args={[400, 400]} />
        <meshStandardMaterial color="#5a5e66" roughness={0.95} />
      </mesh>
      <gridHelper args={[120, 24, '#7a7f88', '#6a6f77']} rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.005]} />
    </>
  );
}

export function Scene3D() {
  const { scenario, outcome } = useApp();
  const center = useMemo(() => {
    const xs = [...scenario.poi, ...outcome.rest].map((p) => p.x);
    const ys = [...scenario.poi, ...outcome.rest].map((p) => p.y);
    return new THREE.Vector3((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, 0);
  }, [scenario.poi, outcome.rest]);
  const P = outcome.contactPoint;

  return (
    <Canvas shadows camera={{ position: [center.x - 9, center.y - 13, 10], up: [0, 0, 1], fov: 45, near: 0.1, far: 1000 }} data-testid="scene3d">
      <color attach="background" args={['#1d2024']} />
      <fog attach="fog" args={['#1d2024', 35, 90]} />
      <hemisphereLight args={['#dfe8ff', '#45443e', 1.1]} />
      <directionalLight position={[center.x + 15, center.y - 10, 25]} intensity={1.6} castShadow shadow-mapSize={[2048, 2048]}>
        <orthographicCamera attach="shadow-camera" args={[-40, 40, 40, -40, 1, 100]} />
      </directionalLight>
      <Ground />
      <Marks />
      {scenario.evidence.rest.map((r, i) => r && <Ghost key={i} pose={r} v={scenario.vehicles[i]} />)}
      <mesh position={[P.x, P.y, 0.05]}>
        <cylinderGeometry args={[0.12, 0.12, 0.1, 16]} />
        <meshBasicMaterial color="#ffd54a" />
      </mesh>
      <Car index={0} />
      <Car index={1} />
      <OrbitControls target={center} makeDefault maxPolarAngle={Math.PI / 2 - 0.05} />
    </Canvas>
  );
}
