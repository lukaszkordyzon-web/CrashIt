import { Line, OrbitControls, RoundedBox, Sky } from '@react-three/drei';
import { Bloom, EffectComposer, N8AO } from '@react-three/postprocessing';
import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber';
import { bodyCorners, cogHeightOf, type Curb, type Obstacle, type WheelDamage, groundHeight, type Pose, rollCogHeight, type Scenario, type SimOutcome, type VehicleParams } from '@crashit/physics-core';
import { type default as React, Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { EVIDENCE_COLOR, type Paint, paintOf, VEH_COLORS } from '../colors';
import { TILE_SOURCES, tilesFor } from '../map/geo';
import { crushProgress, posesAt, replayStart, rollAt, staticAttitude, suspensionTrack, wheelPaths } from '../playback';
import { caseCurbs, caseVehicleParams, damageSpec, type SimpleCase } from '../simple/case';
import { getActive, hasSolution, PRE_IMPACT_T, useActive, useApp } from '../store';
import { useCustomModel } from './customModel';
import { type LampMat, buildCarGeometry } from './carShape';
import { RoadObjects3D } from './RoadObjects3D';
import { noiseTexture } from './textures';
import { Roads3D } from './Roads3D';
import { computeDisplacements, type CrushField, crushFieldFor, fieldFromDamage, fieldFromProfile } from './deformation';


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
  paint: Paint;
  model3d?: { key: string; flip: boolean; part?: number };
  /** Wheels bent / jammed by the crush (replay only). */
  wheelDmg?: WheelDamage[];
  /** Outcome being replayed (crush grows with the contact phase of the detailed model). */
  outcome?: SimOutcome;
  /** Roll of a wreck shown at rest (on its side / roof) [rad]. */
  staticRoll?: number;
}

/** Physically based materials shared by all procedural cars (paint is per car). */
const MAT = {
  trim: new THREE.MeshPhysicalMaterial({ color: '#16171a', roughness: 0.62, metalness: 0 }),
  well: new THREE.MeshStandardMaterial({ color: '#060607', roughness: 0.95 }),
  head: new THREE.MeshPhysicalMaterial({ color: '#cfd6de', metalness: 0.9, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.02, emissive: new THREE.Color('#fff6e0'), emissiveIntensity: 0.12 }),
  tail: new THREE.MeshPhysicalMaterial({ color: '#7a0a10', metalness: 0.1, roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.02, emissive: new THREE.Color('#ff1208'), emissiveIntensity: 0.18 }),
  seam: new THREE.MeshStandardMaterial({ color: '#08090a', roughness: 0.8 }),
  grille: new THREE.MeshPhysicalMaterial({ color: '#0c0d0f', metalness: 0.2, roughness: 0.35, clearcoat: 0.6 }),
  glass: new THREE.MeshPhysicalMaterial({ color: '#16202a', metalness: 0, roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0, envMapIntensity: 1.6, reflectivity: 0.6 }),
  gloss: new THREE.MeshPhysicalMaterial({ color: '#0d0e10', metalness: 0.1, roughness: 0.12, clearcoat: 1 }),
  tyre: new THREE.MeshStandardMaterial({ color: '#1a1b1d', roughness: 0.88 }),
  rim: new THREE.MeshPhysicalMaterial({ color: '#c3c8ce', metalness: 1, roughness: 0.22, clearcoat: 0.5 }),
  disc: new THREE.MeshStandardMaterial({ color: '#5a5c60', metalness: 0.8, roughness: 0.45 }),
  hub: new THREE.MeshStandardMaterial({ color: '#2a2c30', metalness: 0.6, roughness: 0.5 }),
  plate: new THREE.MeshStandardMaterial({ color: '#f2f2ee', roughness: 0.45 }),
  plateEu: new THREE.MeshStandardMaterial({ color: '#1d4fb8', roughness: 0.5 }),
};

/** Lamp materials: lit parts are HDR (not tone-mapped) so that the bloom pass makes them glow. */
const glow = (hex: string, k: number) => new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), toneMapped: false });
const LAMP: Record<LampMat, THREE.Material> = {
  // chrome reflector bowl behind a clear lens
  housing: new THREE.MeshPhysicalMaterial({ color: '#b8c2cc', metalness: 1, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0 }),
  drl: glow('#eef6ff', 4),
  beam: glow('#fff1d2', 2.4),
  indicator: new THREE.MeshPhysicalMaterial({ color: '#d98a1c', roughness: 0.2, clearcoat: 1, emissive: new THREE.Color('#ff8a00'), emissiveIntensity: 0.25 }),
  tail: new THREE.MeshPhysicalMaterial({ color: '#5c070b', roughness: 0.12, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0, emissive: new THREE.Color('#ff1a10'), emissiveIntensity: 0.55 }),
  tailLed: glow('#ff2414', 3.2),
  grille: new THREE.MeshPhysicalMaterial({ color: '#0b0c0e', metalness: 0.3, roughness: 0.28, clearcoat: 0.8 }),
  intake: new THREE.MeshStandardMaterial({ color: '#0a0a0b', roughness: 0.7 }),
};

const paintMaterial = (p: Paint) =>
  new THREE.MeshPhysicalMaterial({
    color: p.hex,
    metalness: p.metallic ? 0.55 : 0.05,
    roughness: p.metallic ? 0.34 : 0.42,
    clearcoat: 1,
    clearcoatRoughness: 0.035,
  });

const crushParts = (geoms: THREE.BufferGeometry[], field: CrushField | null, height: number): Part[] =>
  geoms.map((geom) => {
    const base = Float32Array.from(geom.attributes.position.array as Float32Array);
    const delta = field ? computeDisplacements(field, base, height) : new Float32Array(base.length);
    return { geom, base, delta };
  });

function Car({ spec, index, tStart }: { spec: CarSpec; index: number; tStart: number }) {
  const geo = useMemo(() => buildCarGeometry(spec.v), [spec.v]);
  const paint = useMemo(() => paintMaterial(spec.paint), [spec.paint]);
  const custom = useCustomModel(spec.model3d, spec.v);
  const parts = useMemo(
    () =>
      crushParts(
        custom ? custom.meshes.map((m) => m.geometry) : [geo.body, geo.cabin ?? new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([], 3)), ...geo.lamps.map((l) => l.geom)],
        spec.field,
        spec.v.height,
      ),
    [geo, custom, spec.field, spec.v.height],
  );
  const simpleCase = useApp((s) => (s.mode === 'simple' ? s.caseData : null));
  const curbs = useMemo(() => (simpleCase ? caseCurbs(simpleCase) : undefined), [simpleCase]);
  const active = useActive();
  const susp = useMemo(() => {
    if (spec.staticPose) return null;
    return active ? suspensionTrack(active.scenario, active.outcome, index, tStart) : null;
  }, [spec.staticPose, active, index, tStart]);
  const still = useMemo(() => (spec.staticPose ? staticAttitude(spec.v, spec.staticPose, curbs) : null), [spec.staticPose, spec.v, curbs]);
  const group = useRef<THREE.Group>(null);
  const rollG = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  // cross-section used by the roll-over physics (same as in the post-impact model)
  const rollGeom = useMemo(() => ({ b: spec.v.track / 2 + 0.08, h: cogHeightOf(spec.v), br: 0.36 * spec.v.width, H: spec.v.height }), [spec.v]);
  const wheels = useRef<Array<THREE.Group | null>>([]);
  const lastProgress = useRef(-1);
  const hc = cogHeightOf(spec.v);

  useFrame(() => {
    const st = useApp.getState();
    const act = getActive();
    const pose = spec.staticPose ?? (act ? posesAt(act.scenario, act.outcome, st.time)[index] : null);
    if (group.current && pose) {
      group.current.position.set(pose.x, pose.y, 0);
      group.current.rotation.set(0, 0, pose.psi);
    }
    // roll-over: the whole car (wheels included) turns about its CoG, resting on the lowest corner of its section
    const phi = spec.staticPose ? (spec.staticRoll ?? 0) : act ? rollAt(act.outcome, st.time, index) : 0;
    if (rollG.current) {
      rollG.current.position.z = phi ? rollCogHeight(rollGeom, phi) : hc;
      rollG.current.rotation.x = phi;
    }
    const att = still ?? susp?.(st.time);
    if (att && body.current) {
      body.current.position.set(0, 0, hc + att.z);
      body.current.rotation.set(att.roll, att.pitch, 0, 'YXZ');
      wheels.current.forEach((w, j) => w && (w.position.z = geo.wheels[j].r + att.wheelZ[j]));
    }
    const progress = spec.staticPose ? 1 : crushProgress(st.time, spec.outcome);
    if (spec.wheelDmg)
      wheels.current.forEach((w, j) => {
        const d = spec.wheelDmg![j];
        if (w && d) w.rotation.set(d.camber * progress, 0, d.toe * progress);
      });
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

  const bodyMats = [paint, MAT.trim, MAT.well, MAT.head, MAT.tail, MAT.seam, MAT.grille];
  const cabinMats = [paint, MAT.glass, MAT.gloss];
  return (
    <group ref={group}>
      <group ref={rollG} position={[0, 0, hc]}>
      <group position={[0, 0, -hc]}>
      {/* sprung mass: rotates about the CoG */}
      <group ref={body} position={[0, 0, hc]}>
        <group position={[0, 0, -hc]}>
          {custom ? (
            custom.meshes.map((m, k) => <mesh key={k} geometry={parts[k].geom} material={m.paintable ? paint : m.material} castShadow receiveShadow />)
          ) : (
            <>
              <mesh geometry={parts[0].geom} material={bodyMats} castShadow receiveShadow />
              {geo.cabin && <mesh geometry={parts[1].geom} material={cabinMats} castShadow />}
              {geo.lamps.map((l, k) => (
                <mesh key={`l${k}`} geometry={parts[2 + k].geom} material={LAMP[l.mat]} />
              ))}
              {geo.plates.map((p, k) => (
                <group key={`p${k}`} position={[p.x, 0, p.z]}>
                  <mesh material={MAT.plate}>
                    <boxGeometry args={[0.02, 0.52, 0.115]} />
                  </mesh>
                  <mesh position={[p.front ? 0.011 : -0.011, 0.225, 0]} material={MAT.plateEu}>
                    <boxGeometry args={[0.002, 0.06, 0.11]} />
                  </mesh>
                </group>
              ))}
              {geo.mirrors.map((m, k) => (
                <group key={`m${k}`} position={[m.x, m.y, m.z]}>
                  <RoundedBox args={[0.1, 0.2, 0.12]} radius={0.035} smoothness={3} material={paint} castShadow />
                  <mesh position={[-0.051, 0, 0]} material={MAT.gloss}>
                    <boxGeometry args={[0.004, 0.16, 0.08]} />
                  </mesh>
                </group>
              ))}
              {geo.handles.map((h, k) => (
                <RoundedBox key={`h${k}`} args={[0.17, 0.028, 0.032]} radius={0.012} smoothness={2} position={[h.x, h.y, h.z]} material={paint} />
              ))}
              {geo.rails &&
                [1, -1].map((sg) => (
                  <mesh key={`r${sg}`} position={[(geo.rails!.x0 + geo.rails!.x1) / 2, sg * geo.rails!.y, geo.rails!.z]} material={MAT.trim} castShadow>
                    <boxGeometry args={[geo.rails!.x1 - geo.rails!.x0, 0.035, 0.035]} />
                  </mesh>
                ))}
            </>
          )}
        </group>
      </group>
      {!custom &&
        geo.wheels.map((w, k) => (
          <group key={`w${k}`} ref={(g) => void (wheels.current[k] = g)} position={[w.x, w.y, w.r]}>
            <Wheel r={w.r} side={Math.sign(w.y)} />
          </group>
        ))}
      </group>
      </group>
      <CarTag index={index} z={spec.v.height + 0.6} />
    </group>
  );
}

/** Floating "P1"/"P2" tag (canvas sprite, constant screen size, always on top). */
function CarTag({ index, z }: { index: number; z: number }) {
  const tex = useMemo(() => {
    const cv = document.createElement('canvas');
    cv.width = 128;
    cv.height = 56;
    const g = cv.getContext('2d')!;
    g.fillStyle = 'rgba(20,22,26,0.82)';
    g.strokeStyle = VEH_COLORS[index];
    g.lineWidth = 4;
    g.beginPath();
    g.roundRect(4, 4, 120, 48, 24);
    g.fill();
    g.stroke();
    g.fillStyle = VEH_COLORS[index];
    g.beginPath();
    g.arc(34, 28, 8, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#f1f3f5';
    g.font = '600 28px system-ui, sans-serif';
    g.textBaseline = 'middle';
    g.fillText(`P${index + 1}`, 52, 29);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [index]);
  return (
    <sprite position={[0, 0, z]} scale={[0.06, 0.026, 1]} renderOrder={10}>
      <spriteMaterial map={tex} sizeAttenuation={false} depthTest={false} transparent toneMapped={false} />
    </sprite>
  );
}

/** Tyre (lathe profile with rounded shoulders) + multi-spoke alloy rim + brake disc. */
const wheelGeoCache = new Map<number, { tyre: THREE.BufferGeometry; rim: THREE.BufferGeometry; spoke: THREE.BufferGeometry }>();
function wheelGeometry(r: number) {
  const key = Math.round(r * 1000);
  let g = wheelGeoCache.get(key);
  if (g) return g;
  const w = 0.205;
  const rr = r * 0.66; // rim radius (≈ 16–17")
  const prof: THREE.Vector2[] = [];
  // lathe: x = radius, y = axial (wheel axis)
  const sh = 0.035;
  prof.push(new THREE.Vector2(rr, -w / 2 + 0.01));
  for (let k = 0; k <= 6; k++) {
    const a = (k / 6) * (Math.PI / 2);
    prof.push(new THREE.Vector2(r - sh + Math.sin(a) * sh, -w / 2 + sh - Math.cos(a) * sh));
  }
  for (let k = 0; k <= 6; k++) {
    const a = (k / 6) * (Math.PI / 2);
    prof.push(new THREE.Vector2(r - sh + Math.cos(a) * sh, w / 2 - sh + Math.sin(a) * sh));
  }
  prof.push(new THREE.Vector2(rr, w / 2 - 0.01));
  const tyre = new THREE.LatheGeometry(prof, 48);
  // rim: barrel + lip + shallow dish
  const rp = [new THREE.Vector2(rr * 0.98, -w / 2 + 0.02), new THREE.Vector2(rr, w / 2 - 0.012), new THREE.Vector2(rr * 1.02, w / 2 - 0.004), new THREE.Vector2(rr * 0.94, w / 2 - 0.006), new THREE.Vector2(rr * 0.9, w / 2 - 0.03)];
  const rim = new THREE.LatheGeometry(rp, 48);
  const spoke = new THREE.BoxGeometry(0.026, 0.02, rr * 0.82);
  spoke.translate(0, 0, rr * 0.45);
  g = { tyre, rim, spoke };
  wheelGeoCache.set(key, g);
  return g;
}

function Wheel({ r, side }: { r: number; side: number }) {
  const g = wheelGeometry(r);
  const face = side * (0.205 / 2 - 0.035);
  return (
    <group>
      <mesh geometry={g.tyre} material={MAT.tyre} castShadow />
      <mesh geometry={g.rim} material={MAT.rim} />
      <mesh position={[0, side * 0.0, 0]} material={MAT.disc}>
        <cylinderGeometry args={[r * 0.5, r * 0.5, 0.03, 32]} />
      </mesh>
      <mesh position={[0, face - side * 0.02, 0]} material={MAT.hub}>
        <cylinderGeometry args={[r * 0.6, r * 0.6, 0.01, 40]} />
      </mesh>
      {Array.from({ length: 10 }, (_, k) => {
        const a = (k * 2 * Math.PI) / 10 + (k % 2 ? 0.1 : -0.1);
        return <mesh key={k} geometry={g.spoke} material={MAT.rim} position={[0, face, 0]} rotation={[0, a, 0]} />;
      })}
      <mesh position={[0, face + side * 0.008, 0]} material={MAT.rim}>
        <cylinderGeometry args={[r * 0.15, r * 0.17, 0.03, 24]} />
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
  return <Line points={pts} color={EVIDENCE_COLOR} lineWidth={1.5} dashed dashSize={0.25} gapSize={0.2} transparent opacity={0.7} />;
}

/** Tyre marks as flat ribbons on the ground (darker for locked / braked wheels). */
function Marks({ sc, out }: { sc: Scenario; out: SimOutcome }) {
  const geoms = useMemo(() => {
    const res: Array<{ g: THREE.BufferGeometry; locked: boolean; key: string }> = [];
    [0, 1].forEach((i) => {
      wheelPaths(sc.vehicles[i], out, i).forEach((path, j) => {
        if (path.length < 2) return;
        const pos: number[] = [];
        const idx: number[] = [];
        const hw = 0.1;
        path.forEach((p, k) => {
          const q = path[Math.min(path.length - 1, k + 1)];
          const o = path[Math.max(0, k - 1)];
          let dx = q.x - o.x;
          let dy = q.y - o.y;
          const L = Math.hypot(dx, dy) || 1;
          dx /= L;
          dy /= L;
          const z = groundHeight(sc.curbs, p) + 0.012;
          pos.push(p.x - dy * hw, p.y + dx * hw, z, p.x + dy * hw, p.y - dx * hw, z);
          if (k) idx.push(2 * k - 2, 2 * k - 1, 2 * k, 2 * k - 1, 2 * k + 1, 2 * k);
        });
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setIndex(idx);
        res.push({ key: `${i}-${j}`, locked: sc.wheels[i][j].mode !== 'rolling' || out.damage?.[i].wheels[j].state === 'jammed', g });
      });
    });
    return res;
  }, [sc, out]);
  return (
    <>
      {geoms.map((l) => (
        <mesh key={l.key} geometry={l.g} renderOrder={1}>
          <meshBasicMaterial color="#060606" transparent opacity={l.locked ? 0.62 : 0.28} depthWrite={false} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-2} />
        </mesh>
      ))}
    </>
  );
}

/* ----------------------------- ground ----------------------------- */

function useGroundTextures() {
  return useMemo(
    () => ({
      asphalt: noiseTexture('#45484d', 0.16, 120, 7),
      grass: noiseTexture('#5b7146', 0.2, 160, 11),
      pavement: noiseTexture('#b4b2ac', 0.07, 300, 3, 4),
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

/** Schematic four-arm intersection: textured asphalt, pavements on kerbs of the case's kerb height, grass, markings. */
function SchemaGround({ curbH }: { curbH: number }) {
  const tex = useGroundTextures();
  const E = 300;
  const half = 3.5;
  const walk = 3;
  const curb = Math.max(0.004, curbH);
  const off = half + 1.5;
  const marks: React.ReactElement[] = [];
  for (let s = off + 6; s < 150; s += 9) {
    for (const sg of [-1, 1]) {
      marks.push(flat(sg * s - 1.5, sg * s + 1.5, -0.07, 0.07, 0.006, '#e8e8e4', `dx${s}${sg}`));
      marks.push(flat(-0.07, 0.07, sg * s - 1.5, sg * s + 1.5, 0.006, '#e8e8e4', `dy${s}${sg}`));
    }
  }
  for (const sg of [-1, 1]) {
    for (let y = -half + 0.25; y < half; y += 1) {
      const x0 = sg * off;
      marks.push(flat(Math.min(x0, x0 + sg * 4), Math.max(x0, x0 + sg * 4), y, y + 0.5, 0.006, '#ecece8', `zx${sg}${y}`));
      marks.push(flat(y, y + 0.5, Math.min(x0, x0 + sg * 4), Math.max(x0, x0 + sg * 4), 0.006, '#ecece8', `zy${sg}${y}`));
    }
  }
  // stop lines (right-hand traffic)
  marks.push(flat(-off - 4.9, -off - 4.5, -half, 0, 0.006, '#ecece8', 's1'));
  marks.push(flat(off + 4.5, off + 4.9, 0, half, 0.006, '#ecece8', 's2'));
  marks.push(flat(0, half, -off - 4.9, -off - 4.5, 0.006, '#ecece8', 's3'));
  marks.push(flat(-half, 0, off + 4.5, off + 4.9, 0.006, '#ecece8', 's4'));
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
    // kerb stones along both faces of the quadrant
    for (const along of ['x', 'y'] as const) {
      const len = 60;
      const px = along === 'x' ? qx * (half + len / 2) : qx * (half + 0.075);
      const py = along === 'x' ? qy * (half + 0.075) : qy * (half + len / 2);
      blocks.push(
        <mesh key={`kb${qx}${qy}${along}`} position={[px, py, curb / 2 + 0.002]} receiveShadow castShadow>
          <boxGeometry args={along === 'x' ? [len, 0.15, curb + 0.004] : [0.15, len, curb + 0.004]} />
          <meshStandardMaterial color="#cfccc4" roughness={0.85} />
        </mesh>,
      );
    }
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

/** Kerb stones of user-drawn kerbs (on map tiles / grid): a concrete strip on the raised side of each face. */
function KerbStones({ curbs }: { curbs: Curb[] }) {
  return (
    <>
      {curbs.map((c, k) => {
        const dx = c.b.x - c.a.x;
        const dy = c.b.y - c.a.y;
        const len = Math.min(200, Math.hypot(dx, dy));
        const ang = Math.atan2(dy, dx);
        const nx = -Math.sin(ang);
        const ny = Math.cos(ang);
        const mx = c.a.x + Math.cos(ang) * (len / 2) + nx * 0.075;
        const my = c.a.y + Math.sin(ang) * (len / 2) + ny * 0.075;
        return (
          <mesh key={k} position={[mx, my, c.height / 2]} rotation={[0, 0, ang]} castShadow receiveShadow>
            <boxGeometry args={[len, 0.15, c.height]} />
            <meshStandardMaterial color="#cfccc4" roughness={0.85} />
          </mesh>
        );
      })}
    </>
  );
}

/** Ground meshes render first (a ditch is drawn over them without the depth test, everything else after it). */
function GroundFirst({ children }: { children: React.ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => ref.current?.traverse((o) => void (o.renderOrder = -2)));
  return <group ref={ref}>{children}</group>;
}

/** drei's Sky assumes y-up; this scene is z-up. */
function ZUpSky({ dusk = false }: { dusk?: boolean }) {
  const ref = useRef<THREE.Mesh>(null);
  useEffect(() => {
    const m = ref.current?.material as THREE.ShaderMaterial | undefined;
    m?.uniforms.up?.value.set(0, 0, 1);
  }, []);
  return dusk ? (
    <Sky ref={ref as never} distance={4500} sunPosition={[40, -30, 2]} turbidity={8} rayleigh={2.5} mieCoefficient={0.006} mieDirectionalG={0.9} />
  ) : (
    <Sky ref={ref as never} distance={4500} sunPosition={[22, -16, 30]} turbidity={4} rayleigh={0.9} mieCoefficient={0.003} mieDirectionalG={0.82} />
  );
}

/**
 * Outdoor image-based lighting: a procedural sky dome (bright horizon, blue zenith, dark ground) with a low skyline
 * of buildings and a sun spot, filtered to a PMREM — gives car paint and glass the horizon reflection of a street.
 */
function EnvLight({ dim = 0.85 }: { dim?: number }) {
  const { gl, scene } = useThree();
  useEffect(() => {
    const env = new THREE.Scene();
    const dome = new THREE.SphereGeometry(50, 48, 24);
    dome.rotateX(Math.PI / 2); // poles on z
    const col: number[] = [];
    const p = dome.attributes.position;
    const zen = new THREE.Color('#5d8cc8');
    const hor = new THREE.Color('#e9eef2');
    const gnd = new THREE.Color('#3b3b38');
    for (let i = 0; i < p.count; i++) {
      const z = p.getZ(i) / 50;
      const c = z >= 0 ? hor.clone().lerp(zen, Math.pow(z, 0.6)) : hor.clone().lerp(gnd, Math.min(1, -z * 6));
      col.push(c.r, c.g, c.b);
    }
    dome.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    env.add(new THREE.Mesh(dome, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    // skyline
    let seed = 5;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const bmat = new THREE.MeshBasicMaterial({ color: '#59606a' });
    for (let k = 0; k < 28; k++) {
      const a = (k / 28) * Math.PI * 2 + rnd() * 0.1;
      const h = 4 + rnd() * 9;
      const b = new THREE.Mesh(new THREE.BoxGeometry(6 + rnd() * 6, 4, h), bmat);
      b.position.set(Math.cos(a) * 40, Math.sin(a) * 40, h / 2 - 1);
      b.rotation.z = a;
      env.add(b);
    }
    const sunM = new THREE.Mesh(new THREE.SphereGeometry(3, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(14, 13, 12) }));
    sunM.position.set(26, -19, 34);
    env.add(sunM);
    const pm = new THREE.PMREMGenerator(gl);
    const tex = pm.fromScene(env, 0.02).texture;
    scene.environment = tex;
    scene.environmentIntensity = dim;
    return () => {
      scene.environment = null;
      tex.dispose();
      pm.dispose();
      env.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    };
  }, [gl, scene, dim]);
  return null;
}

/** Night: street lamps near the scene light the road (warm pools), the rest is dark. */
function NightLights({ obstacles, focus, lit }: { obstacles: Obstacle[]; focus: { x: number; y: number }; lit: boolean }) {
  const lamps = lit
    ? obstacles
        .filter((o) => o.kind === 'lamp')
        .sort((a, b) => Math.hypot(a.a.x - focus.x, a.a.y - focus.y) - Math.hypot(b.a.x - focus.x, b.a.y - focus.y))
        .slice(0, 6)
    : [];
  return (
    <>
      {lamps.map((o, k) => (
        <pointLight key={k} position={[o.a.x, o.a.y, 7.6]} intensity={160} distance={30} decay={2} color="#ffd59a" />
      ))}
      {/* without lamps: a weak moonlight-like fill, plus generic street lighting when the scene is lit but no lamp was placed */}
      {lit && lamps.length === 0 && <pointLight position={[focus.x, focus.y, 9]} intensity={260} distance={45} decay={2} color="#ffd59a" />}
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
        const dmg = out.damage?.[i];
        if (dmg?.profile) field = fieldFromProfile(sc.vehicles[i], dmg);
        else if (sc.layout) field = fieldFromDamage(sc.vehicles[i], sc.layout.damage[i]);
        else if (out.status !== 'NO_CONTACT') {
          const S = out.impact.S;
          field = crushFieldFor(sc.vehicles[i], out.poi[i], out.contactPoint, i === 0 ? { x: -S.x, y: -S.y } : S, out.energy[i]);
        }
        const cv = simple ? c.vehicles[i] : undefined;
        return { v: sc.vehicles[i], field, staticPose: null, paint: paintOf(cv?.paint, i), model3d: cv?.model3d, wheelDmg: out.damage?.[i].wheels, outcome: out };
      });
    }
    return c.vehicles.map((cv, i) => {
      const v = caseVehicleParams(cv);
      if (!v || !cv.rest) return null;
      const d = damageSpec(cv);
      // a wreck lying on its side / roof (rotation about the forward axis: + lifts the left side)
      const staticRoll = cv.restAttitude === 'roof' ? Math.PI : cv.restAttitude === 'right' ? Math.PI / 2 : cv.restAttitude === 'left' ? -Math.PI / 2 : 0;
      return { v, field: d ? fieldFromDamage(v, d) : null, staticPose: cv.rest, paint: paintOf(cv.paint, i), model3d: cv.model3d, staticRoll };
    });
  }, [replay, active, c.vehicles, simple]);
  const curbs = simple ? caseCurbs(c) : (active?.scenario.curbs ?? []);
  const roads = simple ? (c.roads ?? []) : [];
  const wx = simple ? c.weather : undefined;
  const night = wx?.light === 'night' || wx?.light === 'nightLit';
  const dusk = wx?.light === 'dusk';
  const overcast = wx?.sky === 'cloudy' || wx?.sky === 'rain' || wx?.sky === 'heavyRain' || wx?.sky === 'snow' || wx?.sky === 'fog';
  const fogFar = wx?.sky === 'fog' ? Math.max(25, (wx.visibility ?? 100) * 1.3) : wx?.sky === 'heavyRain' ? 160 : wx?.sky === 'snow' ? 200 : 380;
  const fogNear = wx?.sky === 'fog' ? 4 : wx?.sky === 'heavyRain' ? 30 : 110;
  const fogColor = night ? '#0b0e14' : wx?.sky === 'fog' ? '#c7ccd1' : overcast ? '#aeb5bd' : '#d3dde6';
  const schemaKerb = curbs.filter((k) => Math.hypot(k.b.x - k.a.x, k.b.y - k.a.y) > 100);
  const drawnKerbs = curbs.filter((k) => !schemaKerb.includes(k));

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
      gl={{ antialias: true, toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 1.0 }}
      camera={{ position: [center.x - 0.5 * d, center.y - 0.85 * d, 0.48 * d], up: [0, 0, 1], fov: 40, near: 0.1, far: 2000 }}
      data-testid="scene3d"
    >
      {night ? <color attach="background" args={['#0b0e14']} /> : overcast ? <color attach="background" args={[fogColor]} /> : <ZUpSky dusk={dusk} />}
      <fog attach="fog" args={[fogColor, fogNear, fogFar]} />
      <EnvLight dim={night ? 0.12 : overcast ? 0.6 : dusk ? 0.55 : 0.85} />
      <hemisphereLight args={[night ? '#3a4a6a' : '#e6efff', '#4a4a44', night ? 0.25 : overcast ? 0.6 : 0.35]} />
      {night && <NightLights obstacles={c.obstacles ?? []} focus={focus} lit={wx?.light === 'nightLit'} />}
      <directionalLight position={sun} intensity={night ? 0.15 : overcast ? 1.1 : dusk ? 1.6 : 2.6} color={night ? '#9db4ff' : dusk ? '#ffb27a' : '#fff4e6'} castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0003} shadow-normalBias={0.02}>
        <orthographicCamera attach="shadow-camera" args={[-45, 45, 45, -45, 1, 140]} />
      </directionalLight>
      <GroundFirst>
      {roads.length > 0 ? (
        <Roads3D roads={roads} radii={c.corners} snow={c.surface === 'snow' || wx?.sky === 'snow'} wet={c.surface === 'wet' || wx?.sky === 'rain' || wx?.sky === 'heavyRain'} />
      ) : basemap === 'schema' ? <SchemaGround curbH={schemaKerb.length ? Math.max(...schemaKerb.map((k) => k.height)) : 0} /> : basemap === 'osm' || basemap === 'satellite' ? <TileGround c={c} /> : <GridGround />}
      </GroundFirst>
      <RoadObjects3D obstacles={(simple ? c.obstacles : active?.scenario.obstacles) ?? []} focus={focus} active={replay ? active : null} />
      {(basemap !== 'schema' ? curbs : drawnKerbs).length > 0 && <KerbStones curbs={basemap !== 'schema' ? curbs : drawnKerbs} />}
      {replay && active && <Marks sc={active.scenario} out={active.outcome} />}
      {replay && active && active.scenario.evidence.rest.map((r, i) => r && <Ghost key={i} pose={r} v={active.scenario.vehicles[i]} />)}
      {replay && active && (
        <mesh position={[active.outcome.contactPoint.x, active.outcome.contactPoint.y, 0.02]}>
          <ringGeometry args={[0.16, 0.22, 32]} />
          <meshBasicMaterial color="#ffd54a" transparent opacity={0.9} depthWrite={false} />
        </mesh>
      )}
      {specs.map((s, i) => s && <Car key={`${i}-${replay}`} spec={s} index={i} tStart={active ? replayStart(active.scenario, active.outcome) : -PRE_IMPACT_T} />)}
      <EffectComposer multisampling={4}>
        <N8AO aoRadius={0.9} intensity={2.2} distanceFalloff={0.6} halfRes quality="medium" />
        <Bloom luminanceThreshold={1.2} luminanceSmoothing={0.2} intensity={0.9} mipmapBlur radius={0.55} />
      </EffectComposer>
      <OrbitControls target={center} makeDefault maxPolarAngle={Math.PI / 2 - 0.08} minDistance={3} maxDistance={150} enableDamping />
    </Canvas>
  );
}
