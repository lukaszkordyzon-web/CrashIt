import type { Obstacle, Vec2 } from '@crashit/physics-core';
import { useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { type Site, type TileRect, type TileSource, tilesFor } from '../map/geo';
import type { Surround } from '../simple/surround';
import { alongWall, ContactShade, type Patch, underPole, underTree } from './ContactShade';
import { photoMaterial } from './ground';
import { barkMaterial, leafMaterial, leafShadow, treeModel } from './tree';

type Z = (x: number, y: number) => number;
/** Distance from the scene to which the photo reaches [m]. */
const REACH = 170;

/** Orthophoto draped on the ground: sharp near the scene, coarser further away, following the relief. */
export function PhotoGround({ site, src, centre, z, wet, high }: { site: Site; src: TileSource; centre: Vec2; z: Z; wet: boolean; high: boolean }) {
  const [far, near] = useMemo(() => {
    const box = (r: number) => ({ x0: centre.x - r, x1: centre.x + r, y0: centre.y - r, y1: centre.y + r });
    return [tilesFor(site, src, box(REACH), 2.4, 40), tilesFor(site, src, box(high ? 34 : 24), high ? 16 : 8, 60)];
  }, [site, src, centre.x, centre.y, high]);
  return (
    <>
      <mesh position={[centre.x, centre.y, -0.25]} receiveShadow>
        <ringGeometry args={[REACH * 0.9, 900, 48]} />
        <meshStandardMaterial color="#4a5233" roughness={1} />
      </mesh>
      {far.map((t) => (
        <PhotoTile key={t.key} t={t} z={z} lift={-0.03} wet={wet} detail={0} />
      ))}
      {near.map((t) => (
        <PhotoTile key={t.key} t={t} z={z} lift={0} wet={wet} />
      ))}
    </>
  );
}

export function PhotoTile({ t, z, lift, wet, detail = 1 }: { t: TileRect; z: Z; lift: number; wet: boolean; detail?: number }) {
  const { gl, invalidate } = useThree();
  const [map, setMap] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    let live = true;
    let tex: THREE.Texture | null = null;
    // a tile that fails to load only leaves a gap
    new THREE.TextureLoader().setCrossOrigin('anonymous').load(t.url, (x) => {
      tex = x;
      if (!live) return x.dispose();
      x.colorSpace = THREE.SRGBColorSpace;
      x.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
      setMap(x);
      invalidate();
    });
    return () => {
      live = false;
      tex?.dispose();
    };
  }, [t.url, gl, invalidate]);
  const geo = useMemo(() => {
    const [w, h] = [t.x1 - t.x0, t.y1 - t.y0];
    const g = new THREE.PlaneGeometry(w, h, Math.max(1, Math.ceil(w / 5)), Math.max(1, Math.ceil(h / 5)));
    g.translate((t.x0 + t.x1) / 2, (t.y0 + t.y1) / 2, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, z(p.getX(i), p.getY(i)) + lift);
    g.computeVertexNormals();
    return g;
  }, [t, z, lift]);
  useEffect(() => () => geo.dispose(), [geo]);
  const mat = useMemo(() => map && photoMaterial(map, wet, detail), [map, wet, detail]);
  useEffect(() => () => mat?.dispose(), [mat]);
  if (!mat) return null;
  return <mesh geometry={geo} material={mat} receiveShadow />;
}

let facade: THREE.MeshStandardMaterial | null = null;
/** Wall with a window in every 3 × 3 m field (tinted by the vertex colour). */
function facadeMaterial(): THREE.MeshStandardMaterial {
  if (facade) return facade;
  const n = 256;
  const make = (paint: (g: CanvasRenderingContext2D) => void, srgb: boolean) => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = n;
    paint(cv.getContext('2d')!);
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const win: [number, number, number, number] = [78, 62, 100, 118];
  const map = make((g) => {
    g.fillStyle = '#f2f0ec';
    g.fillRect(0, 0, n, n);
    for (let i = 0; i < 1800; i++) {
      g.fillStyle = `rgba(${i % 2 ? '255,255,255' : '90,84,76'},0.05)`;
      g.fillRect((i * 97) % n, (i * 57 + ((i * i) % 31)) % n, 5, 3);
    }
    g.fillStyle = '#fbfaf8';
    g.fillRect(win[0] - 7, win[1] - 7, win[2] + 14, win[3] + 14);
    const s = g.createLinearGradient(0, win[1], 0, win[1] + win[3]);
    s.addColorStop(0, '#5c6d7c');
    s.addColorStop(1, '#222a31');
    g.fillStyle = s;
    g.fillRect(...win);
    g.fillStyle = '#eceae6';
    g.fillRect(win[0] + win[2] / 2 - 3, win[1], 6, win[3]);
    g.fillStyle = '#b9b4ab';
    g.fillRect(win[0] - 11, win[1] + win[3] + 7, win[2] + 22, 6);
  }, true);
  const rough = make((g) => {
    g.fillStyle = '#fff';
    g.fillRect(0, 0, n, n);
    g.fillStyle = 'rgb(255,30,255)';
    g.fillRect(...win);
  }, false);
  return (facade = new THREE.MeshStandardMaterial({ map, roughnessMap: rough, roughness: 0.95, vertexColors: true, side: THREE.DoubleSide }));
}
const roofMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide });

const WALL = ['#e8dfcf', '#d9d4ca', '#e6d2b0', '#cfc6bb', '#efe9dd', '#c9a98d', '#d6dcdc'].map((c) => new THREE.Color(c));
const TILE_ROOF = ['#8a4a36', '#6d4438', '#5b5d61', '#7a3d2c'].map((c) => new THREE.Color(c));
const FLAT_ROOF = ['#74767a', '#8b8b88', '#66686b'].map((c) => new THREE.Color(c));

/** Walls and roofs of all buildings, merged into two meshes. */
export function buildingGeometry(s: Surround, off: Vec2, z: Z): { walls: THREE.BufferGeometry; roofs: THREE.BufferGeometry } {
  const W = { p: [] as number[], u: [] as number[], c: [] as number[] };
  const R = { p: [] as number[], c: [] as number[] };
  s.buildings.forEach((b) => {
    const pts = b.pts.map((p) => ({ x: p.x + off.x, y: p.y + off.y }));
    const id = Math.abs(Math.round(b.pts[0].x * 13 + b.pts[0].y * 7));
    const wc = WALL[id % WALL.length];
    const base = pts.map((p) => z(p.x, p.y));
    const lo = Math.min(...base) - 0.4;
    const gable = !!b.house && pts.length === 4;
    const eaves = Math.max(...base) + (gable ? Math.max(2.6, 0.62 * b.h) : b.h);
    const floors = Math.max(1, Math.round((eaves - lo) / 3));
    pts.forEach((a, i) => {
      const q = pts[(i + 1) % pts.length];
      const L = Math.hypot(q.x - a.x, q.y - a.y);
      // whole windows only; none on walls shorter than 1.8 m
      const n = L < 1.8 ? 0.2 : Math.max(1, Math.round(L / 3));
      W.p.push(a.x, a.y, lo, q.x, q.y, lo, q.x, q.y, eaves, a.x, a.y, lo, q.x, q.y, eaves, a.x, a.y, eaves);
      W.u.push(0, 0, n, 0, n, floors, 0, 0, n, floors, 0, floors);
      for (let k = 0; k < 6; k++) W.c.push(wc.r, wc.g, wc.b);
    });
    const tri = (c: THREE.Color, ...v: number[]) => {
      R.p.push(...v);
      for (let k = 0; k < v.length / 3; k++) R.c.push(c.r, c.g, c.b);
    };
    if (gable) {
      const rc = TILE_ROOF[id % TILE_ROOF.length];
      const len = (i: number) => Math.hypot(pts[(i + 1) % 4].x - pts[i].x, pts[(i + 1) % 4].y - pts[i].y);
      const o = len(0) + len(2) >= len(1) + len(3) ? 0 : 1; // the ridge runs along the longer sides
      const P = [0, 1, 2, 3].map((k) => pts[(k + o) % 4]);
      const top = eaves + 0.38 * Math.min(len(o), len((o + 1) % 4));
      const m = (a: Vec2, b2: Vec2) => ({ x: (a.x + b2.x) / 2, y: (a.y + b2.y) / 2 });
      const [r1, r2] = [m(P[1], P[2]), m(P[3], P[0])];
      tri(rc, P[0].x, P[0].y, eaves, P[1].x, P[1].y, eaves, r1.x, r1.y, top, P[0].x, P[0].y, eaves, r1.x, r1.y, top, r2.x, r2.y, top);
      tri(rc, P[2].x, P[2].y, eaves, P[3].x, P[3].y, eaves, r2.x, r2.y, top, P[2].x, P[2].y, eaves, r2.x, r2.y, top, r1.x, r1.y, top);
      tri(wc, P[1].x, P[1].y, eaves, P[2].x, P[2].y, eaves, r1.x, r1.y, top, P[3].x, P[3].y, eaves, P[0].x, P[0].y, eaves, r2.x, r2.y, top);
    } else {
      const rc = FLAT_ROOF[id % FLAT_ROOF.length];
      const v = pts.map((p) => new THREE.Vector2(p.x, p.y));
      for (const f of THREE.ShapeUtils.triangulateShape(v, [])) tri(rc, ...f.flatMap((i) => [v[i].x, v[i].y, eaves]));
    }
  });
  const mk = (p: number[], c: number[], u?: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    if (u) g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    g.computeVertexNormals();
    return g;
  };
  return { walls: mk(W.p, W.c, W.u), roofs: mk(R.p, R.c) };
}

const pole = new THREE.MeshStandardMaterial({ color: '#8b9198', metalness: 0.6, roughness: 0.45 });

/** Buildings, trees and street lamps round the scene. Trees and lamps entered as obstacles of the case are left out here. */
export function Surroundings3D({ s, off, z, obstacles }: { s: Surround; off: Vec2; z: Z; obstacles: Obstacle[] }) {
  const b = useMemo(() => buildingGeometry(s, off, z), [s, off, z]);
  useEffect(
    () => () => {
      b.walls.dispose();
      b.roofs.dispose();
    },
    [b],
  );
  const free = (list: Vec2[]) => list.map((p) => ({ x: p.x + off.x, y: p.y + off.y })).filter((p) => !obstacles.some((o) => Math.hypot(o.a.x - p.x, o.a.y - p.y) < 1));
  const trees = useMemo(() => free(s.trees), [s, off, obstacles]); // eslint-disable-line react-hooks/exhaustive-deps
  const lamps = useMemo(() => free(s.lamps), [s, off, obstacles]); // eslint-disable-line react-hooks/exhaustive-deps
  const shade = useMemo((): Patch[] => {
    const walls = s.buildings.flatMap((h) =>
      h.pts.flatMap((p, i) => {
        const q = h.pts[(i + 1) % h.pts.length];
        const [a, e] = [{ x: p.x + off.x, y: p.y + off.y }, { x: q.x + off.x, y: q.y + off.y }];
        const [za, zm, zb] = [z(a.x, a.y), z((a.x + e.x) / 2, (a.y + e.y) / 2), z(e.x, e.y)];
        // a flat patch would sink into a slope
        return Math.max(za, zm, zb) - Math.min(za, zm, zb) > 0.25 ? [] : [alongWall(a, e, Math.max(za, zm, zb), 0.02, 1.5, 0.55)];
      }),
    );
    return [...walls, ...trees.flatMap((p) => underTree(p, z(p.x, p.y))), ...lamps.map((p) => underPole(p, z(p.x, p.y)))];
  }, [s, off, z, trees, lamps]);
  return (
    <>
      <mesh geometry={b.walls} material={facadeMaterial()} castShadow receiveShadow />
      <mesh geometry={b.roofs} material={roofMaterial} castShadow receiveShadow />
      {[0, 1, 2].map((k) => (
        <Trees key={k} kind={k} at={trees.filter((_, i) => i % 3 === k)} z={z} />
      ))}
      <Poles at={lamps} z={z} />
      <ContactShade list={shade} />
    </>
  );
}

const instance = (p: Vec2, z: number, turn: number, scale: number) =>
  new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), turn), new THREE.Vector3(scale, scale, scale));

function Trees({ kind, at, z }: { kind: number; at: Vec2[]; z: Z }) {
  const wood = useRef<THREE.InstancedMesh>(null);
  const leaves = useRef<THREE.InstancedMesh>(null);
  const t = treeModel(kind);
  useEffect(() => {
    at.forEach((p, i) => {
      const r = Math.abs(Math.sin(p.x * 12.9 + p.y * 78.2));
      const m = instance(p, z(p.x, p.y), r * 6.28, 0.75 + 0.55 * r);
      wood.current?.setMatrixAt(i, m);
      leaves.current?.setMatrixAt(i, m);
    });
    for (const q of [wood.current, leaves.current]) if (q) q.instanceMatrix.needsUpdate = true;
  }, [at, z]);
  if (!at.length) return null;
  return (
    <group key={at.length}>
      <instancedMesh ref={wood} args={[t.wood, barkMaterial, at.length]} castShadow frustumCulled={false} />
      <instancedMesh ref={leaves} args={[t.leaves, leafMaterial(), at.length]} customDepthMaterial={leafShadow()} castShadow receiveShadow frustumCulled={false} />
    </group>
  );
}

function Poles({ at, z }: { at: Vec2[]; z: Z }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => new THREE.CylinderGeometry(0.05, 0.09, 8, 10).rotateX(Math.PI / 2).translate(0, 0, 4), []);
  useEffect(() => {
    at.forEach((p, i) => ref.current?.setMatrixAt(i, instance(p, z(p.x, p.y), 0, 1)));
    if (ref.current) ref.current.instanceMatrix.needsUpdate = true;
  }, [at, z]);
  if (!at.length) return null;
  return <instancedMesh key={at.length} ref={ref} args={[geo, pole, at.length]} castShadow frustumCulled={false} />;
}
