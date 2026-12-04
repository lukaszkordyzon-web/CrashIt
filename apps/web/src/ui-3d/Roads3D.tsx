import type { Vec2 } from '@crashit/physics-core';
import { useMemo } from 'react';
import * as THREE from 'three';
import { offsetLine, type Road, roadGeometry, stripEdges } from '../simple/roads';
import { noiseTexture } from './textures';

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
export function Roads3D({ roads, radii, snow = false, wet = false }: { roads: Road[]; radii?: Record<string, number>; snow?: boolean; wet?: boolean }) {
  const tex = useMemo(
    () => ({
      asphalt: noiseTexture(snow ? '#7d8084' : '#45484d', 0.16, 1, 7),
      grass: noiseTexture(snow ? '#e9ecef' : '#5b7146', 0.2, 160, 11),
      pavement: noiseTexture(snow ? '#dfe2e5' : '#b4b2ac', 0.07, 1, 3, 4),
      pavers: noiseTexture(snow ? '#e4e2df' : '#9a8a78', 0.12, 1, 5, 6),
    }),
    [snow],
  );
  const geo = useMemo(() => {
    const carriage = roads.flatMap((r) =>
      r.strips.map((s) => {
        const e = stripEdges(s);
        return ribbon(e.left, e.right, 0.004, 0.004, s.closed);
      }),
    );
    const G = roadGeometry(roads, radii);
    const edges = G.edges;
    carriage.push(...G.fills.map(flat));
    const walks = edges
      .filter((e) => e.kerb && !e.island && !e.noWalk)
      .map((e) => ribbon(e.pts, offsetLeft(e.pts, Math.min(3, e.depth, e.radius !== undefined ? e.radius * 0.9 : 3)), e.height, e.height));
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
  return (
    <group>
      <mesh position={[0, 0, -0.01]} receiveShadow>
        <planeGeometry args={[600, 600]} />
        <meshStandardMaterial map={tex.grass} roughness={1} />
      </mesh>
      {geo.carriage.map((g, k) => (
        <mesh key={`c${k}`} geometry={g} receiveShadow>
          <meshStandardMaterial map={tex.asphalt} roughness={wet ? 0.35 : 0.95} metalness={wet ? 0.15 : 0} />
        </mesh>
      ))}
      {geo.walks.map((g, k) => (
        <mesh key={`w${k}`} geometry={g} receiveShadow>
          <meshStandardMaterial map={tex.pavement} roughness={0.85} />
        </mesh>
      ))}
      {geo.islands.map((i, k) => (
        <mesh key={`i${k}`} geometry={i.g} position={[0, 0, i.h]} receiveShadow>
          <meshStandardMaterial map={tex[i.mat]} roughness={i.mat === 'grass' ? 1 : 0.85} />
        </mesh>
      ))}
      {geo.dashes.map((d, k) => (
        <mesh key={`d${k}`} position={[d.x, d.y, 0.007]} rotation={[0, 0, d.a]}>
          <planeGeometry args={[d.l, 0.12]} />
          <meshStandardMaterial color="#e9e9e9" roughness={0.6} />
        </mesh>
      ))}
      {geo.edgeLines.map((g, k) => (
        <mesh key={`e${k}`} geometry={g}>
          <meshStandardMaterial color="#e9e9e9" roughness={0.6} />
        </mesh>
      ))}
    </group>
  );
}
