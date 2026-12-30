import * as THREE from 'three';
import type { MatName } from './carBody';
import { crushDepthAt, type CrushField, fieldsOf, verticalFactor, wheelPush } from './deformation';
import { TYRE_W } from './carWheel';

type P3 = [number, number, number];
/**
 * How a part of the suspension hangs between the wheel (point a) and the body (point b):
 * - hub: fixed to the wheel carrier; body: fixed to the body;
 * - arm: reaches from one to the other; coil: the same, squeezed and stretched freely from its seat on the damper;
 * - tube / rod: the two halves of the damper, sliding into each other.
 */
export type LinkKind = 'hub' | 'body' | 'arm' | 'coil' | 'tube' | 'rod';
export interface Link {
  /** FL, FR, RL, RR. */
  wheel: number;
  kind: LinkKind;
  mat: MatName;
  geom: THREE.BufferGeometry;
  a: P3;
  b: P3;
}
export interface Hub {
  x: number;
  y: number;
  r: number;
}

/** Inner side of the wheel, as far from its middle [m]: nothing of the suspension comes nearer. */
const INNER = 0.115;
/** Room a part needs beside the wheel (its own thickness) [m]. */
const ROOM: Record<LinkKind, number> = { hub: 0, body: 0, arm: 0.03, coil: 0.085, tube: 0.085, rod: 0.085 };

interface Bound extends Link {
  l: number;
  /** Per vertex: distance along a–b, offset across it, normal. */
  t: Float32Array;
  o: Float32Array;
  n: Float32Array;
  /** Where the coil sits [m from a]. */
  seat: number;
  geomAt: number;
  mesh: number;
}
export interface Linkage {
  meshes: Array<{ mat: MatName; geom: THREE.BufferGeometry }>;
  links: Link[];
  /** `wheels`: of each wheel, in the frame of the car; `body`: of the sprung body; `mount(k)`: how far the crush moved point b of link k; `under`: keeps a point beneath the crushed skin. */
  update(wheels: THREE.Matrix4[], body: THREE.Matrix4, mount: (k: number, out: THREE.Vector3) => void, under?: (p: THREE.Vector3) => void): void;
}

/** Suspension parts that stay on the wheel and on the body, whatever happens to either. */
export function linkage(links: Link[], hubs: Hub[]): Linkage {
  const mats = [...new Set(links.map((l) => l.mat))];
  const size = mats.map(() => [0, 0]);
  const bound = links.map((l): Bound => {
    const mesh = mats.indexOf(l.mat);
    const p = l.geom.attributes.position.array;
    const e = new THREE.Vector3(...l.b).sub(new THREE.Vector3(...l.a));
    const len = e.length() || 1;
    e.divideScalar(len);
    const t = new Float32Array(p.length / 3);
    const o = new Float32Array(p.length);
    let seat = Infinity;
    for (let k = 0; k < t.length; k++) {
      const d = [p[3 * k] - l.a[0], p[3 * k + 1] - l.a[1], p[3 * k + 2] - l.a[2]];
      t[k] = d[0] * e.x + d[1] * e.y + d[2] * e.z;
      seat = Math.min(seat, t[k]);
      o[3 * k] = d[0] - t[k] * e.x;
      o[3 * k + 1] = d[1] - t[k] * e.y;
      o[3 * k + 2] = d[2] - t[k] * e.z;
    }
    const geomAt = size[mesh][0];
    size[mesh][0] += t.length;
    size[mesh][1] += l.geom.index!.count;
    return { ...l, l: len, t, o, n: Float32Array.from(l.geom.attributes.normal.array), seat: Math.max(0, seat), geomAt, mesh };
  });
  const meshes = mats.map((mat, m) => {
    const geom = new THREE.BufferGeometry();
    const pos = new Float32Array(3 * size[m][0]);
    const nrm = new Float32Array(3 * size[m][0]);
    const idx = new Uint32Array(size[m][1]);
    let i = 0;
    for (const b of bound) {
      if (b.mesh !== m) continue;
      pos.set(b.geom.attributes.position.array, 3 * b.geomAt);
      nrm.set(b.n, 3 * b.geomAt);
      for (const q of b.geom.index!.array) idx[i++] = q + b.geomAt;
    }
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geom.setIndex(new THREE.BufferAttribute(idx, 1));
    // the parts move within the car
    geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 6);
    return { mat, geom };
  });

  const [A, B, J, D, e0, e1, e2, v, v2] = Array.from({ length: 9 }, () => new THREE.Vector3());
  const [q1, q2] = [new THREE.Quaternion(), new THREE.Quaternion()];
  const back = hubs.map(() => new THREE.Matrix4());
  const rest = new THREE.Matrix4();
  const M = new THREE.Matrix4();
  /** Beside the wheel, not in it. */
  const clear = (p: THREE.Vector3, w: number, W: THREE.Matrix4, room: number) => {
    v.copy(p).applyMatrix4(back[w]);
    const s = Math.sign(hubs[w].y);
    const most = -INNER - room + 3 * Math.max(0, Math.hypot(v.x, v.z) - hubs[w].r - 0.02);
    if (s * v.y > most) p.copy(v.setY(s * most)).applyMatrix4(W);
  };
  /** What of a part still reaches into the wheel is bent flat against its inner side. */
  const press = (p: THREE.Vector3, w: number, W: THREE.Matrix4): THREE.Vector3 => {
    const m = back[w].elements;
    const y = Math.sign(hubs[w].y) * (m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13]);
    if (y <= -INNER + 0.004) return p;
    v2.copy(p).applyMatrix4(back[w]);
    if (Math.hypot(v2.x, v2.z) > hubs[w].r) return p;
    return p.copy(v2.setY(Math.sign(hubs[w].y) * (-INNER + 0.004))).applyMatrix4(W);
  };
  return {
    meshes,
    links,
    update(wheels, body, mount, under) {
      wheels.forEach((W, k) => back[k].copy(W).invert());
      bound.forEach((l, no) => {
        const pos = meshes[l.mesh].geom.attributes.position.array as Float32Array;
        const nrm = meshes[l.mesh].geom.attributes.normal.array as Float32Array;
        const p0 = l.geom.attributes.position.array;
        const h = hubs[l.wheel];
        rest.makeTranslation(-h.x, -h.y, -h.r);
        M.multiplyMatrices(wheels[l.wheel], rest);
        mount(no, D);
        if (l.kind === 'hub' || l.kind === 'body') {
          const T = l.kind === 'hub' ? M : body;
          for (let k = 0, i = 3 * l.geomAt; k < p0.length; k += 3, i += 3) {
            v.set(p0[k], p0[k + 1], p0[k + 2]);
            if (l.kind === 'body') v.add(D);
            v.applyMatrix4(T);
            under?.(v);
            if (l.kind === 'body') press(v, l.wheel, wheels[l.wheel]);
            v.toArray(pos, i);
            v.set(l.n[k], l.n[k + 1], l.n[k + 2]).transformDirection(T).toArray(nrm, i);
          }
          return;
        }
        A.set(...l.a).applyMatrix4(M);
        B.set(...l.b).add(D).applyMatrix4(body);
        clear(B, l.wheel, wheels[l.wheel], ROOM[l.kind]);
        J.lerpVectors(A, B, 0.5);
        clear(J, l.wheel, wheels[l.wheel], ROOM[l.kind]);
        const l1 = Math.max(1e-4, A.distanceTo(J));
        const len = l1 + J.distanceTo(B);
        e0.set(l.b[0] - l.a[0], l.b[1] - l.a[1], l.b[2] - l.a[2]).divideScalar(l.l);
        e1.subVectors(J, A).normalize();
        e2.subVectors(B, J);
        if (e2.lengthSq() < 1e-8) e2.copy(e1);
        else e2.normalize();
        q1.setFromUnitVectors(e0, e1);
        q2.setFromUnitVectors(e0, e2);
        // an arm drawn out further than that is torn off the body
        const k0 = Math.max(0.5, Math.min(1.12, len / l.l));
        const k1 = Math.max(0.2, (len - l.seat) / Math.max(1e-3, l.l - l.seat));
        for (let k = 0; k < l.t.length; k++) {
          const t = l.t[k];
          const s = l.kind === 'tube' ? t : l.kind === 'rod' ? len - l.l + t : l.kind === 'arm' ? t * k0 : l.seat + (t - l.seat) * k1;
          const far = s > l1;
          const i = 3 * (l.geomAt + k);
          v.set(l.o[3 * k], l.o[3 * k + 1], l.o[3 * k + 2]).applyQuaternion(far ? q2 : q1);
          if (far) v.add(J).addScaledVector(e2, s - l1);
          else v.add(A).addScaledVector(e1, s);
          under?.(v);
          press(v, l.wheel, wheels[l.wheel]).toArray(pos, i);
          v.set(l.n[3 * k], l.n[3 * k + 1], l.n[3 * k + 2]).applyQuaternion(far ? q2 : q1).toArray(nrm, i);
        }
      });
      for (const { geom } of meshes) geom.attributes.position.needsUpdate = geom.attributes.normal.needsUpdate = true;
    },
  };
}

/** Keeps points above the wheel (z over `z0`) inside of the pushed-in skin; `k`: share of each field reached so far. */
export function underSkin(fields: Array<{ f: CrushField; k: number }>, height: number, z0: number): (p: THREE.Vector3) => void {
  const all = fields.flatMap(({ f, k }) => fieldsOf(f).map((q) => ({ q, k })));
  return (p) => {
    if (p.z < z0) return;
    for (let i = 0; i < all.length; i++) {
      const { q } = all[i];
      const { x, y } = q.outward;
      const s = -p.x * y + p.y * x;
      // the same face after the first and after the later impacts: in between
      let deep = 0;
      for (const o of all) if (o.q.face === q.face) deep += o.k * crushDepthAt(o.q, s);
      if (deep < 0.03) continue;
      const lack = deep * verticalFactor(p.z, height) + 0.05 * Math.min(1, (p.z - z0) / 0.1) - (q.offset - (p.x * x + p.y * y));
      if (lack > 0) {
        p.x -= lack * x;
        p.y -= lack * y;
      }
    }
  };
}

/** How far the crush moved the body at each link's point b: displacement of the nearest vertex of the structure. */
export function mountsMoved(links: Link[], parts: Array<{ base: ArrayLike<number>; delta: ArrayLike<number> | null; first: ArrayLike<number> | null }>): { delta: Float32Array; first: Float32Array } {
  const delta = new Float32Array(3 * links.length);
  const first = new Float32Array(3 * links.length);
  const best = links.map(() => Infinity);
  for (const p of parts)
    for (let q = 0; q < p.base.length; q += 3) {
      const [x, y, z] = [p.base[q], p.base[q + 1], p.base[q + 2]];
      for (let k = 0; k < links.length; k++) {
        const b = links[k].b;
        const dx = x - b[0];
        if (dx > 0.3 || dx < -0.3) continue;
        const d = dx * dx + (y - b[1]) ** 2 + (z - b[2]) ** 2;
        if (d >= best[k]) continue;
        best[k] = d;
        for (let c = 0; c < 3; c++) (delta[3 * k + c] = p.delta?.[q + c] ?? 0), (first[3 * k + c] = p.first?.[q + c] ?? 0);
      }
    }
  return { delta, first };
}

/** Where the crush leaves a wheel: driven back with the body, turned and leaning (frame of the car). */
export function wheelAt(h: Hub, field: CrushField | null | undefined, d: { toe: number; camber: number } | undefined): THREE.Matrix4 {
  const p = new THREE.Vector3(h.x, h.y, h.r);
  if (d && field)
    for (const f of fieldsOf(field)) {
      const push = wheelPush(f, h.x, h.y, h.r);
      p.x -= f.outward.x * push;
      p.y -= f.outward.y * push;
    }
  return new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromEuler(new THREE.Euler(d?.camber ?? 0, 0, d?.toe ?? 0)), new THREE.Vector3(1, 1, 1));
}
/** Crushed sheet metal and wheel arches lie round the wheels: points that ended up in a wheel go out the shortest way. Returns how many. */
export function roundWheels(base: ArrayLike<number>, delta: Float32Array, hubs: Hub[], wheels: THREE.Matrix4[]): number {
  let moved = 0;
  const p = new THREE.Vector3();
  const W = TYRE_W / 2 + 0.012;
  hubs.forEach((h, j) => {
    const back = wheels[j].clone().invert();
    const c = new THREE.Vector3().setFromMatrixPosition(wheels[j]);
    const R = h.r + 0.012;
    const reach = R + W;
    for (let k = 0; k < base.length; k += 3) {
      const x = base[k] + delta[k] - c.x;
      if (x > reach || x < -reach || !(delta[k] || delta[k + 1] || delta[k + 2])) continue;
      const y = base[k + 1] + delta[k + 1] - c.y;
      if (y > reach || y < -reach) continue;
      p.set(base[k] + delta[k], base[k + 1] + delta[k + 1], base[k + 2] + delta[k + 2]).applyMatrix4(back);
      const q = Math.hypot(p.x, p.z);
      if (q >= R || Math.abs(p.y) >= W) continue;
      if (R - q < W - Math.abs(p.y) && q > 0.05) (p.x *= (R + 5e-4) / q), (p.z *= (R + 5e-4) / q);
      else p.y = Math.sign(p.y || 1) * (W + 5e-4);
      p.applyMatrix4(wheels[j]);
      delta[k] = p.x - base[k];
      delta[k + 1] = p.y - base[k + 1];
      delta[k + 2] = p.z - base[k + 2];
      moved++;
    }
  });
  return moved;
}
