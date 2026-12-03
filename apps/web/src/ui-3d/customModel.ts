import { cogToRear, type VehicleParams } from '@crashit/physics-core';
import { useEffect, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * User-supplied car models (.glb). The file never leaves the browser: it is kept in IndexedDB under a content hash and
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
  await parseGlb(buf); // validate before storing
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

function parseGlb(buf: ArrayBuffer): Promise<THREE.Group> {
  return new Promise((res, rej) => new GLTFLoader().parse(buf, '', (g) => res(g.scene), (e) => rej(e)));
}

export interface PreparedModel {
  meshes: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] }>;
}

/** Bake a glTF scene into body-frame meshes fitted to the vehicle's length, width and height. */
export async function prepareModel(buf: ArrayBuffer, v: VehicleParams, flip: boolean): Promise<PreparedModel> {
  const scene = await parseGlb(buf);
  // glTF is Y-up: turn to Z-up, then put the long horizontal axis on x
  const root = new THREE.Group();
  const orient = new THREE.Group();
  root.add(orient);
  orient.add(scene);
  scene.rotation.x = Math.PI / 2;
  root.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  if (size.y > size.x) orient.rotation.z = Math.PI / 2;
  if (flip) orient.rotation.z += Math.PI;
  root.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(root);
  const s = box.getSize(new THREE.Vector3());
  const fit = new THREE.Matrix4()
    .makeTranslation(-cogToRear(v), 0, 0)
    .multiply(new THREE.Matrix4().makeScale(v.length / s.x, v.width / s.y, v.height / s.z))
    .multiply(new THREE.Matrix4().makeTranslation(-box.min.x, -(box.min.y + box.max.y) / 2, -box.min.z));
  const meshes: PreparedModel['meshes'] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    const g = m.geometry.clone();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(fit, m.matrixWorld));
    g.computeVertexNormals();
    meshes.push({ geometry: g, material: m.material });
  });
  if (!meshes.length) throw new Error('Plik nie zawiera siatek 3D.');
  return { meshes };
}

/** React hook: prepared custom model for a vehicle, or null (still loading / none / failed). */
export function useCustomModel(ref: { key: string; flip: boolean } | undefined, v: VehicleParams): PreparedModel | null {
  const [m, setM] = useState<PreparedModel | null>(null);
  const key = ref?.key;
  const flip = ref?.flip ?? false;
  useEffect(() => {
    let live = true;
    setM(null);
    if (!key) return;
    loadModel(key)
      .then((buf) => (buf ? prepareModel(buf, v, flip) : null))
      .then((pm) => live && setM(pm))
      .catch(() => live && setM(null));
    return () => {
      live = false;
    };
  }, [key, flip, v]);
  return m;
}
