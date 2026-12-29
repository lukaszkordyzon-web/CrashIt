import { MeshReflectorMaterial } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import * as THREE from 'three';

/** Light of a photographic studio: long strips and boxes in a dark room. Their reflections draw the shape of the sheet metal. */
export function studioLight(gl: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const room = new THREE.Scene();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const shell = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.16, 0.18, 0.21), side: THREE.BackSide }));
  shell.scale.set(20, 9, 20);
  shell.position.y = 3;
  room.add(shell);
  const lamp = (x: number, y: number, z: number, w: number, h: number, d: number, k: number, tint = '#ffffff') => {
    const m = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color(tint).multiplyScalar(k) }));
    m.position.set(x, y, z);
    m.scale.set(w, h, d);
    room.add(m);
  };
  // three strips overhead, a warm and a cool wall of light, a low rim
  for (const x of [-4, 0, 4]) lamp(x, 7.2, 0, 0.7, 0.1, 13, 11);
  lamp(-9.5, 3, 2, 0.1, 3.4, 5, 5, '#ffd9b0');
  lamp(9.5, 3.4, -2, 0.1, 4, 6, 6, '#b8d8ff');
  lamp(0, 1.2, -9.5, 9, 0.5, 0.1, 5);
  lamp(0, 1.2, 9.5, 9, 0.5, 0.1, 4);
  const pm = new THREE.PMREMGenerator(gl);
  const rt = pm.fromScene(room, 0.02);
  pm.dispose();
  room.traverse((o) => ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose());
  box.dispose();
  return rt;
}

/** Dark floor in which the cars are mirrored, in place of the road; the light of the studio on everything. */
export function Studio({ x, y, high }: { x: number; y: number; high: boolean }) {
  const { gl, scene } = useThree();
  useEffect(() => {
    const rt = studioLight(gl);
    scene.environment = rt.texture;
    scene.environmentRotation.set(Math.PI / 2, 0, 0);
    scene.environmentIntensity = 0.75;
    return () => {
      scene.environment = null;
      rt.dispose();
    };
  }, [gl, scene]);
  return (
    <>
      <color attach="background" args={['#0b0d11']} />
      <fog attach="fog" args={['#0b0d11', 25, 90]} />
      <mesh position={[x, y, -0.004]} receiveShadow>
        <circleGeometry args={[120, 48]} />
        {high ? (
          <MeshReflectorMaterial resolution={1024} blur={[260, 80]} mixBlur={0.9} mixStrength={9} mirror={0.55} depthScale={0.6} minDepthThreshold={0.3} maxDepthThreshold={1.2} color="#15181d" metalness={0.5} roughness={0.75} />
        ) : (
          <meshStandardMaterial color="#1b1f25" metalness={0.4} roughness={0.35} />
        )}
      </mesh>
      <gridHelper args={[60, 30, '#2b313a', '#1d2229']} rotation={[Math.PI / 2, 0, 0]} position={[Math.round(x), Math.round(y), 0.004]} />
    </>
  );
}
