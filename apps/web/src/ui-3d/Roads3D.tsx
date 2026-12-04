import type { Vec2 } from '@crashit/physics-core';
import { useMemo } from 'react';
import * as THREE from 'three';
import { type Road, roadCentreLines, roadEdgeLines, roadIslands, stripEdges } from '../simple/roads';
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

/** Offset a polyline to its left by d (per-vertex averaged normals). */
function offsetLeft(p: Vec2[], d: number): Vec2[] {
  return p.map((q, i) => {
    const a = p[Math.max(0, i - 1)];
    const b = p[Math.min(p.length - 1, i + 1)];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = Math.hypot(dx, dy) || 1;
    return { x: q.x - (dy / l) * d, y: q.y + (dx / l) * d };
  });
}

/**
 * The road network in 3D: grass ground, asphalt carriageways, raised pavements behind the kerbs, roundabout
 * islands, dashed centre lines and edge lines of roads without kerbs. Kerb stones themselves are drawn by the scene
 * (from the same kerbs the physics uses).
 */
export function Roads3D({ roads, snow = false, wet = false }: { roads: Road[]; snow?: boolean; wet?: boolean }) {
  const tex = useMemo(
    () => ({
      asphalt: noiseTexture(snow ? '#7d8084' : '#45484d', 0.16, 1, 7),
      grass: noiseTexture(snow ? '#e9ecef' : '#5b7146', 0.2, 160, 11),
      pavement: noiseTexture(snow ? '#dfe2e5' : '#b4b2ac', 0.07, 1, 3, 4),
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
    const edges = roadEdgeLines(roads);
    const walks = edges.filter((e) => e.kerb).map((e) => ribbon(e.pts, offsetLeft(e.pts, Math.min(3, e.depth)), e.height, e.height));
    const islands = roadIslands(roads).map((p) => {
      const sh = new THREE.Shape(p.map((q) => new THREE.Vector2(q.x, q.y)));
      return new THREE.ShapeGeometry(sh, 24);
    });
    const islandH = roads.find((r) => r.kind === 'roundabout')?.kerb ?? 0.12;
    // markings: centre dashes (3 m on, 4 m off) and edge lines of roads without kerbs
    const dashes: Array<{ x: number; y: number; a: number; l: number }> = [];
    for (const line of roadCentreLines(roads)) {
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
    return { carriage, walks, islands, islandH, dashes, edgeLines };
  }, [roads]);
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
      {geo.islands.map((g, k) => (
        <mesh key={`i${k}`} geometry={g} position={[0, 0, geo.islandH]} receiveShadow>
          <meshStandardMaterial map={tex.grass} roughness={1} />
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
