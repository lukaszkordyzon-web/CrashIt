import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import type * as THREE from 'three';
import { PED_COLOR } from '../colors';
import { N, type PedRun } from '../pedestrian';
import { useApp } from '../store';
import { Tag } from './Tag';
import { figureOf, PersonMesh } from './personMesh';

/** A person on foot, walking and thrown, as computed (pedestrian.ts). */
export function Person3D({ run, index }: { run: PedRun; index: number }) {
  const body = useMemo(() => new PersonMesh(run.height, figureOf(run.spec.kind, index)), [run.height, run.spec.kind, index]);
  useEffect(() => () => body.dispose(), [body]);
  const pts = useMemo(() => new Float32Array(3 * N), []);
  const tag = useRef<THREE.Group>(null);
  const shown = useRef<{ t: number; run: PedRun | null; body: PersonMesh | null }>({ t: NaN, run: null, body: null });
  useFrame(() => {
    const t = useApp.getState().time;
    const s = shown.current;
    if (s.t === t && s.run === run && s.body === body) return;
    shown.current = { t, run, body };
    body.update(run.at(t, pts));
    tag.current?.position.set(pts[0], pts[1], pts[2] + 0.45);
  });
  return (
    <>
      <primitive object={body.mesh} />
      <group ref={tag}>
        <Tag text={`${index + 1}`} color={PED_COLOR} z={0} />
      </group>
    </>
  );
}
