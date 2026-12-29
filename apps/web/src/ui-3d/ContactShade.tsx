import type { Obstacle, Vec2 } from '@crashit/physics-core';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';

/** A soft dark patch on the ground: a rectangle of half-size hx × hy that fades out over `soft` metres. */
export interface Patch {
  x: number;
  y: number;
  z: number;
  turn?: number;
  hx: number;
  hy: number;
  soft: number;
  dark: number;
}

let mat: THREE.ShaderMaterial | null = null;
const material = () =>
  (mat ??= new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
    vertexShader: /* glsl */ `
      attribute vec4 patch4; varying vec2 vP; varying vec4 vB; varying float vD;
      void main(){ vec2 e = patch4.xy + patch4.z; vP = position.xy * e; vB = patch4;
        vec4 q = modelViewMatrix * instanceMatrix * vec4(vP, 0., 1.); vD = length(q.xyz); gl_Position = projectionMatrix * q; }`,
    fragmentShader: /* glsl */ `
      varying vec2 vP; varying vec4 vB; varying float vD;
      void main(){ vec2 q = abs(vP) - vB.xy; float d = length(max(q, 0.)) / vB.z;
        float a = 1. - min(d, 1.); gl_FragColor = vec4(.012, .014, .02, vB.w * a * a * exp(-vD * .008)); }`,
  }));

/** Darkening where things meet the ground, in one draw call. */
export function patchMesh(list: Patch[]): THREE.InstancedMesh {
  const g = new THREE.PlaneGeometry(2, 2);
  g.setAttribute('patch4', new THREE.InstancedBufferAttribute(Float32Array.from(list.flatMap((p) => [p.hx, p.hy, p.soft, p.dark])), 4));
  const m = new THREE.InstancedMesh(g, material(), list.length);
  const up = new THREE.Vector3(0, 0, 1);
  const one = new THREE.Vector3(1, 1, 1);
  list.forEach((p, i) => m.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z + 0.012), new THREE.Quaternion().setFromAxisAngle(up, p.turn ?? 0), one)));
  m.frustumCulled = false;
  m.renderOrder = -1;
  return m;
}

export function ContactShade({ list }: { list: Patch[] }) {
  const mesh = useMemo(() => (list.length ? patchMesh(list) : null), [list]);
  useEffect(
    () => () => {
      mesh?.geometry.dispose();
      mesh?.dispose();
    },
    [mesh],
  );
  return mesh && <primitive object={mesh} />;
}

const spot = (p: Vec2, z: number, r: number, soft: number, dark: number): Patch => ({ x: p.x, y: p.y, z, hx: r, hy: r, soft, dark });
/** A tree: dark round the trunk, faint under the whole crown. */
export const underTree = (p: Vec2, z: number): Patch[] => [spot(p, z, 0.1, 0.9, 0.62), spot(p, z, 0.6, 3, 0.3)];
export const underPole = (p: Vec2, z: number): Patch => spot(p, z, 0.05, 0.5, 0.6);
/** Foot of a wall or a barrier from a to b. */
export function alongWall(a: Vec2, b: Vec2, z: number, half: number, soft: number, dark: number): Patch {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z, turn: Math.atan2(b.y - a.y, b.x - a.x), hx: Math.hypot(b.x - a.x, b.y - a.y) / 2, hy: half, soft, dark };
}

/** Patches under the objects entered in the case. */
export function underObstacles(list: Obstacle[], z: (p: Vec2) => number): Patch[] {
  return list.flatMap((o): Patch[] => {
    const h = z(o.a);
    if (o.kind === 'tree') return underTree(o.a, h);
    if (o.kind === 'lamp' || o.kind === 'signal' || o.kind === 'utility') return [underPole(o.a, h)];
    if (o.kind === 'guardrail' && o.b) return [alongWall(o.a, o.b, h, 0.1, 0.45, 0.4)];
    if (o.kind === 'concrete' && o.b) return [alongWall(o.a, o.b, h, 0.28, 0.45, 0.7)];
    return [];
  });
}
