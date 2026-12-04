import { type Obstacle, OBSTACLE_PROPS, obstacleOutline, type SimOutcome, type Scenario } from '@crashit/physics-core';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { posesAt } from '../playback';
import { useApp } from '../store';

/** Shared materials of the street furniture. */
const M = {
  steel: new THREE.MeshPhysicalMaterial({ color: '#9aa1a8', metalness: 0.85, roughness: 0.35 }),
  galv: new THREE.MeshPhysicalMaterial({ color: '#b9bfc4', metalness: 0.9, roughness: 0.28, clearcoat: 0.3 }),
  dark: new THREE.MeshStandardMaterial({ color: '#2a2d31', metalness: 0.4, roughness: 0.5 }),
  concrete: new THREE.MeshStandardMaterial({ color: '#c4c0b6', roughness: 0.92 }),
  pole: new THREE.MeshStandardMaterial({ color: '#a8a59d', roughness: 0.85 }),
  bark: new THREE.MeshStandardMaterial({ color: '#4a3624', roughness: 1 }),
  leaves: [new THREE.MeshStandardMaterial({ color: '#3d6e2f', roughness: 0.9, flatShading: true }), new THREE.MeshStandardMaterial({ color: '#4c8236', roughness: 0.9, flatShading: true })],
  glass: new THREE.MeshPhysicalMaterial({ color: '#cfe6f5', metalness: 0, roughness: 0.05, transmission: 0.6, transparent: true, opacity: 0.35, side: THREE.DoubleSide }),
  lampLit: new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff4dc').multiplyScalar(1.6), toneMapped: false }),
  red: new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2a1a').multiplyScalar(2.2), toneMapped: false }),
  lensOff: new THREE.MeshStandardMaterial({ color: '#202326', roughness: 0.3 }),
  insul: new THREE.MeshStandardMaterial({ color: '#7a4a2a', roughness: 0.4 }),
  wood: new THREE.MeshStandardMaterial({ color: '#7b5a3c', roughness: 0.8 }),
  soil: new THREE.MeshStandardMaterial({ color: '#56603a', roughness: 1 }),
  soilDark: new THREE.MeshStandardMaterial({ color: '#3f4628', roughness: 1 }),
};

/** Geometry of a profile (lateral, height) swept straight along a→b. */
function sweep(a: { x: number; y: number }, b: { x: number; y: number }, profile: Array<[number, number]>, closed: boolean): THREE.BufferGeometry {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L = Math.hypot(dx, dy) || 1;
  const ex = dx / L;
  const ey = dy / L;
  const nx = -ey;
  const ny = ex;
  const pos: number[] = [];
  const idx: number[] = [];
  const P = profile.length;
  for (const t of [0, L])
    for (const [lat, z] of profile) pos.push(a.x + ex * t + nx * lat, a.y + ey * t + ny * lat, z);
  const segs = closed ? P : P - 1;
  for (let k = 0; k < segs; k++) {
    const k2 = (k + 1) % P;
    idx.push(k, k2, P + k, k2, P + k2, P + k);
  }
  if (closed) {
    // end caps (convex profiles: fan)
    for (let k = 1; k < P - 1; k++) {
      idx.push(0, k + 1, k);
      idx.push(P, P + k, P + k + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  // flat-ish shading for the hard edges of the profiles
  const ng = g.toNonIndexed();
  ng.computeVertexNormals();
  return ng;
}

/** Concrete "New Jersey" safety-shape profile. */
const NJ: Array<[number, number]> = [
  [-0.3, 0],
  [0.3, 0],
  [0.3, 0.075],
  [0.2, 0.33],
  [0.075, 0.81],
  [-0.075, 0.81],
  [-0.2, 0.33],
  [-0.3, 0.075],
];
/** W-beam guardrail profile (3 mm sheet shown 2 cm thick), 0.31 m high, centre at 0.6 m. */
const WBEAM: Array<[number, number]> = (() => {
  const top: Array<[number, number]> = [];
  for (let k = 0; k <= 16; k++) {
    const f = k / 16;
    const z = 0.45 + 0.31 * f;
    top.push([0.04 * Math.cos(2 * Math.PI * f) + 0.05, z]);
  }
  return [...top, ...top.slice().reverse().map(([y, z]) => [y - 0.02, z] as [number, number])];
})();

function Lamp({ o, toward }: { o: Obstacle; toward: number }) {
  const H = OBSTACLE_PROPS.lamp.height;
  return (
    <group rotation={[0, 0, toward]}>
      <mesh position={[0, 0, H / 2]} rotation={[Math.PI / 2, 0, 0]} material={M.steel} castShadow>
        <cylinderGeometry args={[0.055, 0.1, H, 14]} />
      </mesh>
      <mesh position={[0, 0, 0.35]} material={M.dark} castShadow>
        <boxGeometry args={[0.26, 0.26, 0.7]} />
      </mesh>
      <mesh position={[0.8, 0, H - 0.0]} rotation={[0, 0, -Math.PI / 2 + 0.08]} material={M.steel} castShadow>
        <cylinderGeometry args={[0.035, 0.045, 1.65, 10]} />
      </mesh>
      <mesh position={[1.62, 0, H + 0.04]} material={M.dark} castShadow>
        <boxGeometry args={[0.7, 0.26, 0.1]} />
      </mesh>
      <mesh position={[1.62, 0, H - 0.015]} material={M.lampLit}>
        <boxGeometry args={[0.55, 0.18, 0.02]} />
      </mesh>
      {void o}
    </group>
  );
}

function Utility() {
  const H = OBSTACLE_PROPS.utility.height;
  return (
    <group>
      <mesh position={[0, 0, H / 2]} material={M.pole} castShadow>
        <boxGeometry args={[0.22, 0.3, H]} />
      </mesh>
      <mesh position={[0, 0, H - 0.6]} material={M.galv} castShadow>
        <boxGeometry args={[0.1, 2.0, 0.1]} />
      </mesh>
      {[-0.85, 0, 0.85].map((y) => (
        <mesh key={y} position={[0, y, H - 0.4]} rotation={[Math.PI / 2, 0, 0]} material={M.insul}>
          <cylinderGeometry args={[0.05, 0.07, 0.3, 10]} />
        </mesh>
      ))}
    </group>
  );
}

function Signal({ toward }: { toward: number }) {
  const H = OBSTACLE_PROPS.signal.height;
  return (
    <group rotation={[0, 0, toward]}>
      <mesh position={[0, 0, H / 2]} rotation={[Math.PI / 2, 0, 0]} material={M.dark} castShadow>
        <cylinderGeometry args={[0.06, 0.08, H, 12]} />
      </mesh>
      <group position={[0.16, 0, H - 0.55]}>
        <mesh material={M.dark} castShadow>
          <boxGeometry args={[0.22, 0.32, 1.0]} />
        </mesh>
        {[0.3, 0, -0.3].map((z, k) => (
          <mesh key={z} position={[0.115, 0, z]} rotation={[0, 0, -Math.PI / 2]} material={k === 0 ? M.red : M.lensOff}>
            <cylinderGeometry args={[0.1, 0.1, 0.02, 20]} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

function Tree({ seed }: { seed: number }) {
  const r = (k: number) => {
    const x = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  return (
    <group rotation={[0, 0, r(0) * 6.28]}>
      <mesh position={[0, 0, 1.6]} rotation={[Math.PI / 2, 0, 0]} material={M.bark} castShadow>
        <cylinderGeometry args={[0.13, 0.22, 3.2, 10]} />
      </mesh>
      {[0, 1, 2, 3].map((k) => (
        <mesh key={k} position={[(r(k + 1) - 0.5) * 1.6, (r(k + 5) - 0.5) * 1.6, 4.2 + r(k + 9) * 2]} material={M.leaves[k % 2]} castShadow>
          <icosahedronGeometry args={[1.4 + r(k + 13) * 0.9, 1]} />
        </mesh>
      ))}
    </group>
  );
}

function Shelter({ o }: { o: Obstacle }) {
  const d = o.b ? { x: o.b.x - o.a.x, y: o.b.y - o.a.y } : { x: 1, y: 0 };
  const ang = Math.atan2(d.y, d.x);
  const H = OBSTACLE_PROPS.shelter.height;
  return (
    <group rotation={[0, 0, ang]}>
      {[-1.95, 1.95].flatMap((x) =>
        [-0.7, 0.7].map((y) => (
          <mesh key={`${x}${y}`} position={[x, y, H / 2]} material={M.galv} castShadow>
            <boxGeometry args={[0.08, 0.08, H]} />
          </mesh>
        )),
      )}
      <mesh position={[0, 0, H + 0.05]} material={M.galv} castShadow>
        <boxGeometry args={[4.3, 1.75, 0.1]} />
      </mesh>
      <mesh position={[0, -0.7, H / 2 + 0.1]} material={M.glass}>
        <boxGeometry args={[3.85, 0.02, H - 0.3]} />
      </mesh>
      {[-1.95, 1.95].map((x) => (
        <mesh key={x} position={[x, 0, H / 2 + 0.1]} material={M.glass}>
          <boxGeometry args={[0.02, 1.35, H - 0.3]} />
        </mesh>
      ))}
      <mesh position={[0, -0.45, 0.45]} material={M.wood} castShadow>
        <boxGeometry args={[2.4, 0.4, 0.06]} />
      </mesh>
    </group>
  );
}

function Guardrail({ o }: { o: Obstacle }) {
  const geo = useMemo(() => sweep(o.a, o.b!, WBEAM, true), [o]);
  const posts = useMemo(() => {
    const L = Math.hypot(o.b!.x - o.a.x, o.b!.y - o.a.y);
    const out: Array<[number, number]> = [];
    for (let s = 0; s <= L + 1e-6; s += 2) out.push([o.a.x + ((o.b!.x - o.a.x) * s) / (L || 1), o.a.y + ((o.b!.y - o.a.y) * s) / (L || 1)]);
    return out;
  }, [o]);
  const ang = Math.atan2(o.b!.y - o.a.y, o.b!.x - o.a.x);
  return (
    <group>
      <mesh geometry={geo} material={M.galv} castShadow receiveShadow />
      {posts.map(([x, y], k) => (
        <mesh key={k} position={[x - Math.sin(ang) * -0.08, y + Math.cos(ang) * -0.08, 0.38]} rotation={[0, 0, ang]} material={M.galv} castShadow>
          <boxGeometry args={[0.1, 0.14, 0.76]} />
        </mesh>
      ))}
    </group>
  );
}

function Concrete({ o }: { o: Obstacle }) {
  const geo = useMemo(() => sweep(o.a, o.b!, NJ, true), [o]);
  return <mesh geometry={geo} material={M.concrete} castShadow receiveShadow />;
}

function Ditch({ o }: { o: Obstacle }) {
  const W = o.width ?? 2;
  const D = o.depth ?? 0.8;
  const geo = useMemo(
    () =>
      sweep(
        o.a,
        o.b!,
        [
          [-W / 2, 0.002],
          [-W / 4, -D],
          [W / 4, -D],
          [W / 2, 0.002],
        ].reverse() as Array<[number, number]>,
        false,
      ),
    [o, W, D],
  );
  // drawn without the depth test right after the ground, so the trough shows "through" the ground plane
  return <mesh geometry={geo} material={DITCH_MAT} renderOrder={-1} receiveShadow />;
}
const DITCH_MAT = new THREE.MeshStandardMaterial({ color: '#4e5a30', roughness: 1, depthTest: false, side: THREE.FrontSide });

/**
 * Street furniture in 3D; objects broken off in the replay fall over away from the car that hit them.
 */
export function RoadObjects3D({ obstacles, focus, active }: { obstacles: Obstacle[]; focus: { x: number; y: number }; active: { scenario: Scenario; outcome: SimOutcome } | null }) {
  const falls = useMemo(() => {
    const out = new Map<number, { t: number; dir: number }>();
    if (!active?.outcome.post) return out;
    for (const ev of active.outcome.post.obstacleEvents) {
      if (!ev.broken || out.has(ev.obstacle)) continue;
      const o = obstacles[ev.obstacle];
      if (!o) continue;
      // tip over in the direction the car was moving
      const a = posesAt(active.scenario, active.outcome, ev.t)[ev.vehicle];
      const b = posesAt(active.scenario, active.outcome, ev.t + 0.05)[ev.vehicle];
      out.set(ev.obstacle, { t: ev.t, dir: Math.atan2(b.y - a.y, b.x - a.x) });
    }
    return out;
  }, [active, obstacles]);
  const refs = useRef<Array<THREE.Group | null>>([]);
  useFrame(() => {
    const t = useApp.getState().time;
    falls.forEach((f, k) => {
      const g = refs.current[k];
      if (!g) return;
      const s = Math.max(0, Math.min(1, (t - f.t) / 1.1));
      const tilt = s * s * (Math.PI / 2 - 0.06);
      // rotate about the horizontal axis perpendicular to the fall direction, at the base
      g.quaternion.setFromAxisAngle(new THREE.Vector3(-Math.sin(f.dir), Math.cos(f.dir), 0), tilt);
    });
  });
  return (
    <>
      {obstacles.map((o, k) => {
        const toward = Math.atan2(focus.y - o.a.y, focus.x - o.a.x);
        let body: React.ReactNode = null;
        if (o.kind === 'lamp') body = <Lamp o={o} toward={toward} />;
        else if (o.kind === 'utility') body = <Utility />;
        else if (o.kind === 'signal') body = <Signal toward={toward} />;
        else if (o.kind === 'tree') body = <Tree seed={k + 1} />;
        if (body)
          return (
            <group key={k} position={[o.a.x, o.a.y, 0]}>
              <group ref={(g) => void (refs.current[k] = g)}>{body}</group>
            </group>
          );
        if (o.kind === 'shelter')
          return (
            <group key={k} position={[o.a.x, o.a.y, 0]}>
              <group ref={(g) => void (refs.current[k] = g)}>
                <Shelter o={o} />
              </group>
            </group>
          );
        if (!o.b) return null;
        if (o.kind === 'guardrail') return <Guardrail key={k} o={o} />;
        if (o.kind === 'concrete') return <Concrete key={k} o={o} />;
        if (o.kind === 'ditch') return <Ditch key={k} o={o} />;
        return null;
      })}
      {void obstacleOutline}
    </>
  );
}
