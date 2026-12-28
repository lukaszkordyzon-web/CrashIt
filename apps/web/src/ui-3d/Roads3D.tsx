import type { Obstacle, Vec2 } from '@crashit/physics-core';
import { useMemo } from 'react';
import * as THREE from 'three';
import { offsetLine, type Road, roadGeometry, stripPatches } from '../simple/roads';
import { Grass } from './Grass';
import { groundMaterial } from './ground';

/** Triangle strip between two polylines of equal length at heights za / zb; uv = world metres / 5. */
function ribbon(a: Vec2[], b: Vec2[], za: number, zb: number, closed = false): THREE.BufferGeometry {
  const n = a.length;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    pos.push(a[i].x, a[i].y, za, b[i].x, b[i].y, zb);
    uv.push(a[i].x / 5, a[i].y / 5, b[i].x / 5, b[i].y / 5);
  }
  const m = closed ? n : n - 1;
  // wind every triangle counter-clockwise seen from above (faces up, lit from the sky)
  const tri = (p: number, q: number, r: number) => {
    const P = (k: number) => [pos[3 * k], pos[3 * k + 1]];
    const [ax, ay] = P(p);
    const [bx, by] = P(q);
    const [cx, cy] = P(r);
    if ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax) >= 0) idx.push(p, q, r);
    else idx.push(p, r, q);
  };
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % n;
    tri(2 * i, 2 * j, 2 * i + 1);
    tri(2 * i + 1, 2 * j, 2 * j + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const offsetLeft = offsetLine;

/** Convex pieces (counter-clockwise) as one flat geometry. */
function patches(list: Vec2[][], z: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  for (const p of list) {
    const k = pos.length / 3;
    for (const q of p) pos.push(q.x, q.y, z), uv.push(q.x / 5, q.y / 5), nrm.push(0, 0, 1);
    for (let i = 1; i + 1 < p.length; i++) idx.push(k, k + i, k + i + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Flat polygon (any orientation) as a mesh geometry. */
function flat(p: Vec2[]): THREE.BufferGeometry {
  const g = new THREE.ShapeGeometry(new THREE.Shape(p.map((q) => new THREE.Vector2(q.x, q.y))), 1);
  const uv: number[] = [];
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) uv.push(pos.getX(i) / 5, pos.getY(i) / 5);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/**
 * The road network in 3D: grass ground, asphalt carriageways, raised pavements behind the kerbs, roundabout
 * islands, dashed centre lines and edge lines of roads without kerbs. Kerb stones themselves are drawn by the scene
 * (from the same kerbs the physics uses).
 */
export function Roads3D({ roads, radii, snow = false, wet = false, grass, obstacles }: { roads: Road[]; radii?: Record<string, number>; snow?: boolean; wet?: boolean; grass?: Vec2 | null; obstacles?: Obstacle[] }) {
  const o = { wet, snow };
  const geo = useMemo(() => {
    const carriage = roads.flatMap((r) => r.strips.map((s) => patches(stripPatches(s), 0.004)));
    const G = roadGeometry(roads, radii);
    const edges = G.edges;
    carriage.push(...G.fills.map(flat));
    const walks = G.walks.map((w) => ribbon(w.a, w.b, w.height, w.height));
    const ring = roads.find((r) => r.kind === 'roundabout')?.opts;
    const islands = [
      ...G.discs.map((p) => ({ g: flat(p.pts), h: (p.kind === 'apron' ? (ring?.apronKerb ?? 0.05) : (ring?.islandKerb ?? 0.15)) + 0.004, mat: p.kind === 'apron' ? 'pavers' : 'grass' })),
      ...G.islands.map((p) => ({ g: flat(p.pts), h: p.height + 0.002, mat: p.kind === 'splitter' ? 'pavement' : 'grass' })),
    ] as Array<{ g: THREE.BufferGeometry; h: number; mat: 'pavers' | 'grass' | 'pavement' }>;
    // markings: centre dashes (3 m on, 4 m off) and edge lines of roads without kerbs
    const dashes: Array<{ x: number; y: number; a: number; l: number }> = [];
    for (const line of G.centre) {
      let carry = 0;
      for (let i = 0; i + 1 < line.length; i++) {
        const a = line[i];
        const b = line[i + 1];
        const L = Math.hypot(b.x - a.x, b.y - a.y);
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        for (let s = carry; s < L; s += 7) {
          const l = Math.min(3, L - s);
          if (l > 0.3) dashes.push({ x: a.x + Math.cos(ang) * (s + l / 2), y: a.y + Math.sin(ang) * (s + l / 2), a: ang, l });
          carry = s + 7 - L;
        }
      }
    }
    const edgeLines = edges.filter((e) => !e.kerb).map((e) => ribbon(offsetLeft(e.pts, -0.15), offsetLeft(e.pts, -0.3), 0.007, 0.007));
    return { carriage, walks, islands, dashes, edgeLines };
  }, [roads, radii]);
  const paved = useMemo(() => [...geo.carriage, ...geo.walks, ...geo.islands.map((i) => i.g)], [geo]);
  return (
    <group>
      <mesh position={[0, 0, -0.01]} receiveShadow material={groundMaterial('grass', o)}>
        <planeGeometry args={[600, 600]} />
      </mesh>
      {grass && !obstacles?.some((q) => q.kind === 'ditch') && <Grass centre={grass} paved={paved} snow={snow} />}
      {geo.carriage.map((g, k) => (
        <mesh key={`c${k}`} geometry={g} receiveShadow material={groundMaterial('asphalt', o)} />
      ))}
      {geo.walks.map((g, k) => (
        <mesh key={`w${k}`} geometry={g} receiveShadow material={groundMaterial('pavement', o)} />
      ))}
      {geo.islands.map((i, k) => (
        <mesh key={`i${k}`} geometry={i.g} position={[0, 0, i.h]} receiveShadow material={groundMaterial(i.mat, o)} />
      ))}
      {geo.dashes.map((d, k) => (
        <mesh key={`d${k}`} position={[d.x, d.y, 0.007]} rotation={[0, 0, d.a]} receiveShadow material={groundMaterial('marking', o)}>
          <planeGeometry args={[d.l, 0.12]} />
        </mesh>
      ))}
      {geo.edgeLines.map((g, k) => (
        <mesh key={`e${k}`} geometry={g} receiveShadow material={groundMaterial('marking', o)} />
      ))}
    </group>
  );
}
