import { cogToRear, type VehicleParams } from '@crashit/physics-core';
import { useEffect, useState } from 'react';
import * as THREE from 'three';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';

/**
 * User-supplied car models (.glb, .fbx, .obj, or a .zip as downloaded from a model site, with materials and textures). The file never leaves the browser: it is kept in IndexedDB under a content hash and
 * referenced from the case by that key. On load the model is turned Z-up, its long axis aligned with the body x axis,
 * scaled to the real dimensions of the vehicle and baked into body-frame geometry (so the crush field can displace it).
 */

const DB = 'crashit-models';
const STORE = 'glb';
const memory = new Map<string, ArrayBuffer>();

function openDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    } catch (e) {
      rej(e);
    }
  });
}

async function hashOf(buf: ArrayBuffer): Promise<string> {
  try {
    const d = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(d).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    // no SubtleCrypto (insecure context): size + sampled bytes
    const u = new Uint8Array(buf);
    let h = 2166136261;
    for (let i = 0; i < u.length; i += Math.max(1, (u.length / 4096) | 0)) h = Math.imul(h ^ u[i], 16777619);
    return `${u.length.toString(16)}-${(h >>> 0).toString(16)}`;
  }
}

/** Store a .glb, return its key. Works without IndexedDB too (kept in memory for the session). */
export async function saveModel(buf: ArrayBuffer): Promise<string> {
  await parseModel(buf); // validate before storing
  const key = await hashOf(buf);
  memory.set(key, buf);
  try {
    const db = await openDb();
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(buf, key);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch {
    /* storage unavailable (private mode, sandbox) — memory only */
  }
  return key;
}

export async function loadModel(key: string): Promise<ArrayBuffer | null> {
  const m = memory.get(key);
  if (m) return m;
  try {
    const db = await openDb();
    const buf = await new Promise<ArrayBuffer | undefined>((res, rej) => {
      const r = db.transaction(STORE).objectStore(STORE).get(key);
      r.onsuccess = () => res(r.result as ArrayBuffer | undefined);
      r.onerror = () => rej(r.error);
    });
    if (buf) memory.set(key, buf);
    return buf ?? null;
  } catch {
    return null;
  }
}

const ext = (n: string) => n.slice(n.lastIndexOf('.') + 1).toLowerCase();
const base = (n: string) => n.slice(n.replace(/\\/g, '/').lastIndexOf('/') + 1).toLowerCase();
const head = (buf: ArrayBuffer, n: number) => new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(n, buf.byteLength)));

/** Parse a model file of any supported format into a three.js scene (Y-up, as the formats define it). */
async function parseModel(buf: ArrayBuffer): Promise<THREE.Group> {
  const h = head(buf, 64);
  if (h.startsWith('PK')) return parseZip(new Uint8Array(buf));
  return parseOne(buf, sniff(buf), new THREE.LoadingManager());
}

function sniff(buf: ArrayBuffer): 'glb' | 'fbx' | 'obj' | 'gltf' {
  const h = head(buf, 2048);
  if (h.startsWith('glTF')) return 'glb';
  if (h.startsWith('Kaydara FBX Binary') || h.includes('FBXHeaderExtension')) return 'fbx';
  if (h.trimStart().startsWith('{')) return 'gltf';
  return 'obj';
}

async function parseOne(buf: ArrayBuffer, fmt: string, manager: THREE.LoadingManager, mtl?: string): Promise<THREE.Group> {
  if (fmt === 'glb' || fmt === 'gltf')
    return new Promise((res, rej) => new GLTFLoader(manager).parse(fmt === 'glb' ? buf : new TextDecoder().decode(buf), '', (g) => res(g.scene), (e) => rej(e)));
  if (fmt === 'fbx') return new FBXLoader(manager).parse(buf, '');
  const loader = new OBJLoader(manager);
  if (mtl) {
    const mats = new MTLLoader(manager).parse(mtl, '');
    mats.preload();
    loader.setMaterials(mats);
  }
  const g = loader.parse(new TextDecoder().decode(buf));
  if (!g.children.length) throw new Error('not a model');
  return g;
}

/** A .zip as downloaded from a model site: pick the model file, resolve its materials and textures from the archive. */
async function parseZip(data: Uint8Array): Promise<THREE.Group> {
  const files = unzipSync(data);
  const byName = new Map<string, Uint8Array>();
  for (const [n, d] of Object.entries(files)) if (d.length && !n.includes('__MACOSX')) byName.set(base(n), d);
  const pref = ['glb', 'gltf', 'fbx', 'obj'];
  const models = [...byName.keys()].filter((n) => pref.includes(ext(n)));
  if (!models.length) throw new Error('no model in the archive');
  models.sort((a, b) => pref.indexOf(ext(a)) - pref.indexOf(ext(b)) || byName.get(b)!.length - byName.get(a)!.length);
  const main = models[0];
  const urls: string[] = [];
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    const d = byName.get(base(decodeURIComponent(url)));
    if (!d) return url;
    const u = URL.createObjectURL(new Blob([d as BlobPart]));
    urls.push(u);
    return u;
  });
  const bytes = byName.get(main)!;
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  let mtl: string | undefined;
  if (ext(main) === 'obj') {
    const lib = /^mtllib\s+(.+)$/m.exec(new TextDecoder().decode(bytes))?.[1]?.trim();
    const m = (lib && byName.get(base(lib))) ?? [...byName.entries()].find(([n]) => ext(n) === 'mtl')?.[1];
    if (m) mtl = new TextDecoder().decode(m);
  }
  const g = await parseOne(buf, ext(main), manager, mtl);
  // textures load asynchronously through the blob URLs: release them once the manager is idle
  manager.onLoad = () => setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 5000);
  return g;
}

/** One object of a file (packs hold many vehicles side by side): a cluster of meshes whose boxes touch. */
export interface ModelPart {
  label: string;
  /** Size in model units after turning Z-up: long, short horizontal, height. */
  size: [number, number, number];
  meshes: THREE.Mesh[];
}

/** Turn a parsed scene Z-up and split it into separate objects. */
function partsOf(scene: THREE.Group): { root: THREE.Group; parts: ModelPart[] } {
  const root = new THREE.Group();
  root.add(scene);
  scene.rotation.x = Math.PI / 2;
  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => (o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry && meshes.push(o as THREE.Mesh));
  const boxes = meshes.map((m) => new THREE.Box3().setFromObject(m));
  // union-find on touching (slightly grown) boxes
  const up = meshes.map((_, i) => i);
  const find = (i: number): number => (up[i] === i ? i : (up[i] = find(up[i])));
  const grown = boxes.map((b) => {
    const s = b.getSize(new THREE.Vector3());
    return b.clone().expandByScalar(0.02 * Math.max(s.x, s.y, s.z));
  });
  if (meshes.length <= 400)
    for (let i = 0; i < meshes.length; i++) for (let j = i + 1; j < meshes.length; j++) if (grown[i].intersectsBox(grown[j])) up[find(i)] = find(j);
  const groups = new Map<number, number[]>();
  meshes.forEach((_, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), i]));
  const parts: ModelPart[] = [...groups.values()].map((ix) => {
    const b = new THREE.Box3();
    ix.forEach((i) => b.union(boxes[i]));
    const s = b.getSize(new THREE.Vector3());
    // name: the nearest named ancestor of the biggest mesh
    const big = ix.reduce((a, i) => (boxes[i].getSize(new THREE.Vector3()).lengthSq() > boxes[a].getSize(new THREE.Vector3()).lengthSq() ? i : a), ix[0]);
    let o: THREE.Object3D | null = meshes[big];
    let label = '';
    while (o && !label) {
      label = o.name;
      o = o.parent;
    }
    return { label: label || 'obiekt', size: [Math.max(s.x, s.y), Math.min(s.x, s.y), s.z], meshes: ix.map((i) => meshes[i]) };
  });
  parts.sort((a, b) => b.size[0] * b.size[1] * b.size[2] - a.size[0] * a.size[1] * a.size[2]);
  return { root, parts };
}

/** Index of the part whose proportions best match the vehicle (a pack holds tyres, trucks, cars…). */
function bestPart(parts: ModelPart[], v: VehicleParams): number {
  let best = 0;
  let score = Infinity;
  parts.forEach((p, i) => {
    if (p.size[1] <= 0 || p.size[2] <= 0) return;
    const e = Math.log(p.size[0] / p.size[1] / (v.length / v.width)) ** 2 + Math.log(p.size[0] / p.size[2] / (v.length / v.height)) ** 2;
    if (e < score) (score = e), (best = i);
  });
  return best;
}

/** Objects in a stored model file, for the picker; `auto` is the one chosen when none is set. */
export async function modelParts(key: string, v: VehicleParams): Promise<{ parts: Array<{ label: string; size: [number, number, number] }>; auto: number } | null> {
  const buf = await loadModel(key);
  if (!buf) return null;
  const { parts } = partsOf(await parseModel(buf));
  return { parts: parts.map((p) => ({ label: p.label, size: p.size })), auto: bestPart(parts, v) };
}

export interface PreparedModel {
  /** paintable: no texture and a plain white/grey material (e.g. an .obj without its .mtl) → drawn in the chosen paint. */
  meshes: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[]; paintable: boolean }>;
}

const plain = (mat: THREE.Material) => {
  const m = mat as THREE.MeshStandardMaterial;
  if (m.map) return false;
  const c = m.color;
  return !c || (Math.abs(c.r - c.g) < 0.02 && Math.abs(c.g - c.b) < 0.02 && c.r > 0.5);
};

/** Bake one object of a model file into body-frame meshes fitted to the vehicle's length, width and height. */
export async function prepareModel(buf: ArrayBuffer, v: VehicleParams, flip: boolean, part?: number): Promise<PreparedModel> {
  const { root, parts } = partsOf(await parseModel(buf));
  if (!parts.length) throw new Error('Plik nie zawiera siatek 3D.');
  const pick = parts[part !== undefined && part < parts.length ? part : bestPart(parts, v)];
  const box = new THREE.Box3();
  pick.meshes.forEach((m) => box.union(new THREE.Box3().setFromObject(m)));
  const sz = box.getSize(new THREE.Vector3());
  const c = box.getCenter(new THREE.Vector3());
  // long horizontal axis on x, then optionally turned round
  const turn = new THREE.Matrix4().makeRotationZ((sz.y > sz.x ? Math.PI / 2 : 0) + (flip ? Math.PI : 0));
  const centre = new THREE.Matrix4().makeTranslation(-c.x, -c.y, -box.min.z);
  const lx = Math.max(sz.x, sz.y);
  const ly = Math.min(sz.x, sz.y);
  const fit = new THREE.Matrix4()
    .makeTranslation(-cogToRear(v) + v.length / 2, 0, 0)
    .multiply(new THREE.Matrix4().makeScale(v.length / lx, v.width / ly, v.height / sz.z))
    .multiply(turn)
    .multiply(centre);
  const meshes: PreparedModel['meshes'] = [];
  for (const m of pick.meshes) {
    const g = m.geometry.clone();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(fit, m.matrixWorld));
    g.computeVertexNormals();
    meshes.push({ geometry: g, material: m.material, paintable: (Array.isArray(m.material) ? m.material : [m.material]).every(plain) });
  }
  void root;
  return { meshes };
}

/** React hook: prepared custom model for a vehicle, or null (still loading / none / failed). */
export function useCustomModel(ref: { key: string; flip: boolean; part?: number } | undefined, v: VehicleParams): PreparedModel | null {
  const [m, setM] = useState<PreparedModel | null>(null);
  const key = ref?.key;
  const flip = ref?.flip ?? false;
  const part = ref?.part;
  useEffect(() => {
    let live = true;
    setM(null);
    if (!key) return;
    loadModel(key)
      .then((buf) => (buf ? prepareModel(buf, v, flip, part) : null))
      .then((pm) => live && setM(pm))
      .catch(() => live && setM(null));
    return () => {
      live = false;
    };
  }, [key, flip, part, v]);
  return m;
}
