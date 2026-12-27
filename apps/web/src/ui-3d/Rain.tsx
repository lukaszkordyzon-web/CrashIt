import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';

/** Falling rain streaks or snowflakes in a box round the camera. */
export function Rain({ kind, center }: { kind: 'rain' | 'heavyRain' | 'snow'; center: THREE.Vector3 }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const snow = kind === 'snow';
  const n = kind === 'heavyRain' ? 3200 : 1500;
  const S = 26;
  const seeds = useMemo(() => {
    let s = 5;
    const r = () => ((s = (s * 48271) % 2147483647) / 2147483647);
    return Float32Array.from({ length: 4 * n }, () => r());
  }, [n]);
  useFrame(({ camera, clock }) => {
    const m = ref.current;
    if (!m) return;
    const t = clock.elapsedTime;
    const M = new THREE.Matrix4();
    const wrap = (v: number, c: number) => c + ((((v - c) % S) + 1.5 * S) % S) - S / 2;
    for (let i = 0; i < n; i++) {
      const [a, b, c, d] = [seeds[4 * i], seeds[4 * i + 1], seeds[4 * i + 2], seeds[4 * i + 3]];
      const v = snow ? 1.1 + d : 8 + 2 * d;
      const z = 12 - ((c * 12 + v * t) % 12);
      M.makeScale(1, 1, 1);
      M.setPosition(wrap(a * S + (snow ? Math.sin(t + 9 * d) * 0.4 : 0.06 * z), camera.position.x), wrap(b * S, camera.position.y), z);
      m.setMatrixAt(i, M);
    }
    m.instanceMatrix.needsUpdate = true;
  });
  void center;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, n]} frustumCulled={false} renderOrder={6}>
      {snow ? <icosahedronGeometry args={[0.012, 0]} /> : <boxGeometry args={[0.0025, 0.0025, 0.34]} />}
      <meshBasicMaterial color={snow ? '#ffffff' : '#c6d0d8'} transparent opacity={snow ? 0.9 : 0.24} depthWrite={false} />
    </instancedMesh>
  );
}
