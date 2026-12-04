/** Dev-only body-shape preview (npm run dev → /carlab.html?type=van&az=30&el=12). Not part of the app build. */
import { findModel, toVehicleParams } from '@crashit/vehicle-db';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildCarGeometry, type LampMat } from '../ui-3d/carShape';
import { prepareModel } from '../ui-3d/customModel';

const q = new URLSearchParams(location.search);
const ids = (q.get('ids') ?? 'generic-van').split(',');
const az = (Number(q.get('az') ?? 35) * Math.PI) / 180;
const el = (Number(q.get('el') ?? 12) * Math.PI) / 180;
const dist = Number(q.get('d') ?? 9);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#b9c3cc');
const pm = new THREE.PMREMGenerator(renderer);
scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
const sun = new THREE.DirectionalLight('#fff', 2.2);
sun.position.set(6, -4, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15 });
scene.add(sun, new THREE.HemisphereLight('#dfe8f0', '#555', 0.6));
const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: '#6d7075', roughness: 0.9 }));
ground.receiveShadow = true;
scene.add(ground);

const paints = ['#c0441c', '#2a5ca8', '#d8d8d4', '#222428', '#7b8c3a'];
const M = (o: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial(o);
const glow = (hex: string, k: number) => new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), toneMapped: false });
const trim = M({ color: '#16171a', roughness: 0.62 });
const LAMP: Record<LampMat, THREE.Material> = {
  housing: M({ color: '#b8c2cc', metalness: 1, roughness: 0.08 }),
  drl: glow('#eef6ff', 4),
  beam: glow('#fff1d2', 2.4),
  indicator: M({ color: '#d98a1c', roughness: 0.2 }),
  tail: M({ color: '#5c070b', roughness: 0.12, emissive: new THREE.Color('#ff1a10'), emissiveIntensity: 0.55 }),
  tailLed: glow('#ff2414', 3.2),
  grille: M({ color: '#0b0c0e', metalness: 0.3, roughness: 0.28 }),
  intake: M({ color: '#0a0a0b', roughness: 0.7 }),
};
let x0 = 0;
const file = q.get('file');
if (file) {
  const parts = (q.get('parts') ?? '0').split(',').map(Number);
  const id = ids[0];
  const buf = await (await fetch(file)).arrayBuffer();
  for (const [n, part] of parts.entries()) {
    const v = toVehicleParams(findModel(q.get('veh') ?? id)!);
    const pm = await prepareModel(buf, v, q.get('flip') === '1', part);
    const car = new THREE.Group();
    const paint = M({ color: paints[n % paints.length], metalness: 0.3, roughness: 0.38, clearcoat: 1 });
    for (const m of pm.meshes) {
      const mesh = new THREE.Mesh(m.geometry, q.get('paint') ? paint : m.material);
      mesh.castShadow = true;
      car.add(mesh);
    }
    car.position.y = x0;
    x0 -= v.width + 1.2;
    scene.add(car);
  }
}
(file ? [] : ids).forEach((id, n) => {
  const v = toVehicleParams(findModel(id)!);
  const g = buildCarGeometry(v);
  const paint = M({ color: paints[n % paints.length], metalness: 0.3, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.04 });
  const car = new THREE.Group();
  const body = new THREE.Mesh(g.body, [paint, trim, M({ color: '#060607', roughness: 1 }), trim, trim, M({ color: '#08090a' }), trim]);
  body.castShadow = true;
  car.add(body);
  if (g.cabin) {
    const c = new THREE.Mesh(g.cabin, [paint, M({ color: '#16202a', roughness: 0.03, clearcoat: 1, envMapIntensity: 1.6 }), M({ color: '#0d0e10', roughness: 0.12, clearcoat: 1 })]);
    c.castShadow = true;
    car.add(c);
  }
  for (const l of g.lamps) car.add(new THREE.Mesh(l.geom, LAMP[l.mat]));
  for (const w of g.wheels) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(w.r, w.r, 0.21, 40), M({ color: '#1a1b1d', roughness: 0.9 }));
    t.position.set(w.x, w.y, w.r);
    t.castShadow = true;
    car.add(t);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(w.r * 0.64, w.r * 0.64, 0.215, 32), M({ color: '#c3c8ce', metalness: 1, roughness: 0.25 }));
    rim.position.copy(t.position);
    car.add(rim);
  }
  for (const m of g.mirrors) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.12), paint);
    b.position.set(m.x, m.y, m.z);
    car.add(b);
  }
  car.position.y = x0;
  x0 -= v.width + 1.2;
  scene.add(car);
});
const cy = x0 / 2 + 0.6;
const cam = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.1, 200);
cam.up.set(0, 0, 1);
cam.position.set(Math.cos(az) * Math.cos(el) * dist, cy - Math.sin(az) * Math.cos(el) * dist, 0.8 + Math.sin(el) * dist);
cam.lookAt(0, cy, 0.8);
renderer.render(scene, cam);
(window as unknown as { __done: boolean }).__done = true;
