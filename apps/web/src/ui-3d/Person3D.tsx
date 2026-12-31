import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import type * as THREE from 'three';
import { PED_COLOR } from '../colors';
import { headOf, N, type PedRun } from '../pedestrian';
import { useApp } from '../store';
import { Tag } from './Tag';
import { LOOKS, PersonMesh } from './personMesh';

/** A person on foot, walking and thrown, as computed (pedestrian.ts). */
export function Person3D({ run, index }: { run: PedRun; index: number }) {
  const mesh = useMemo(() => new PersonMesh(run.height, headOf(run.spec.kind), LOOKS[index % LOOKS.length]), [run.height, run.spec.kind, index]);
  useEffect(() => () => mesh.geometry.dispose(), [mesh]);
  const pts = useMemo(() => new Float32Array(3 * N), []);
  const tag = useRef<THREE.Group>(null);
  const shown = useRef<{ t: number; run: PedRun | null; mesh: PersonMesh | null }>({ t: NaN, run: null, mesh: null });
  useFrame(() => {
    const t = useApp.getState().time;
    const s = shown.current;
    if (s.t === t && s.run === run && s.mesh === mesh) return;
    shown.current = { t, run, mesh };
    mesh.update(run.at(t, pts));
    tag.current?.position.set(pts[0], pts[1], pts[2] + 0.45);
  });
  return (
    <>
      <mesh geometry={mesh.geometry} castShadow receiveShadow frustumCulled={false}>
        <meshStandardMaterial vertexColors roughness={0.86} metalness={0} />
      </mesh>
      <group ref={tag}>
        <Tag text={`${index + 1}`} color={PED_COLOR} z={0} />
      </group>
    </>
  );
}
