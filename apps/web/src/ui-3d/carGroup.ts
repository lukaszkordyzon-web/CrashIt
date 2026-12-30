import type { VehicleParams } from '@crashit/physics-core';
import * as THREE from 'three';
import type { Paint } from '../colors';
import { carBody } from './carBody';
import { carMaterials, coat } from './carMaterials';
import { wheelGeometry } from './carWheel';
import { linkage } from './linkage';

/** Static car for previews (body shop page, thumbnails); the animated one lives in Car3D. */
export function carGroup(v: VehicleParams, paint: THREE.Material, plate: THREE.Material): THREE.Group {
  const b = carBody(v);
  const M = carMaterials();
  const g = new THREE.Group();
  for (const p of b.parts) {
    const mesh = new THREE.Mesh(p.geom, p.mat === 'paint' ? paint : p.mat === 'plate' ? plate : M.m[coat(p.mat) as keyof typeof M.m]);
    mesh.userData.mat = p.mat;
    mesh.castShadow = !['glass', 'lens', 'tailLens'].includes(p.mat);
    mesh.receiveShadow = true;
    g.add(mesh);
    if (p.mat === 'paint') {
      const liner = new THREE.Mesh(p.geom, M.liner);
      liner.userData.mat = 'liner';
      g.add(liner);
    }
  }
  for (const l of linkage(b.links, b.wheels).meshes) g.add(Object.assign(new THREE.Mesh(l.geom, M.m[l.mat as keyof typeof M.m]), { receiveShadow: true, userData: { mat: l.mat } }));
  for (const w of b.wheels) {
    const wg = wheelGeometry(w.r, b.wheelStyle, b.lowProfile);
    const k = new THREE.Group();
    k.position.set(w.x, w.y, w.r);
    if (w.y < 0) k.rotation.z = Math.PI;
    for (const [geo, mat] of [[wg.tyre, M.tyre], [wg.rim, M.rim], [wg.back, M.rimDark], [wg.disc, M.disc], [wg.caliper, M.caliper]] as Array<[THREE.BufferGeometry, THREE.Material]>) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      k.add(mesh);
    }
    g.add(k);
  }
  return g;
}
export type { Paint };
