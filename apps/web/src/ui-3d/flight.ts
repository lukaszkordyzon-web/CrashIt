import { type Scenario, type SimOutcome } from '@crashit/physics-core';
import * as THREE from 'three';
import type { LoosePart } from '../loose';
import { posesAt, rollAt } from '../playback';

/** Step of the recorded motion [s]. */
const DT = 1 / 60;
const G = 9.81;

export interface Flight {
  t0: number;
  /** x, y, z of the middle and the quaternion, one row of 7 per step from t0. */
  rows: Float32Array;
  at: (t: number, p: THREE.Vector3, q: THREE.Quaternion) => void;
}

/** How a part comes to lie on the ground: turn about the body axes that brings its flat side down. */
const LIE: Array<[RegExp, [number, number, number]]> = [
  [/^bumperF|^plateF|^lamp/, [0, -Math.PI / 2, 0]],
  [/^bumperR|^plateR|^gate/, [0, Math.PI / 2, 0]],
  [/^door.L|^mirrorL|^wheel.L/, [Math.PI / 2, 0, 0]],
  [/^door.R|^mirrorR|^wheel.R/, [-Math.PI / 2, 0, 0]],
];

const seeded = (s: number) => () => (s = (s * 48271) % 2147483647) / 2147483647;

/**
 * Motion of a part that came off: thrown with the speed the car had there, it flies, falls, slides and lies down; a car
 * that runs into it pushes it along. A picture of the impact: the parts are too light to change the motion of the cars.
 * @param points outermost points of the part about its middle, as it sits on the car
 */
export function flight(sc: Scenario, o: SimOutcome, i: number, part: LoosePart, mid: THREE.Vector3, points: Float32Array, crushed: Array<Array<{ x: number; y: number }>>, end: number): Flight {
  const key = part.key;
  const wheel = key.startsWith('wheel');
  const r = seeded([...key].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 99991, 7 + i * 131));
  const t0 = part.t0;
  const pose = posesAt(sc, o, t0)[i];
  const next = posesAt(sc, o, t0 + 0.02)[i];
  const [c, s] = [Math.cos(pose.psi), Math.sin(pose.psi)];
  const world = (x: number, y: number) => [c * x - s * y, s * x + c * y];
  const [rx, ry] = world(mid.x, mid.y);
  const om = (next.psi - pose.psi) / 0.02;
  const p = new THREE.Vector3(pose.x + rx, pose.y + ry, mid.z);
  // away from the car, the harder the more its mounting was overloaded
  const spare = Math.min(2.5, part.force / (part.by === 'press' ? part.press : part.pull));
  const under = key === 'silencer' || key === 'exhaust'; // drops from below the floor
  const kick = (wheel ? 2.2 : under ? 0.4 : 1.2) * spare;
  const out = world(Math.abs(part.c[0]) > 1.4 ? Math.sign(part.c[0]) * 0.6 : 0, Math.abs(part.c[1]) > 0.3 ? Math.sign(part.c[1]) : r() - 0.5);
  const v = new THREE.Vector3((next.x - pose.x) / 0.02 - om * ry + kick * out[0], (next.y - pose.y) / 0.02 + om * rx + kick * out[1], under ? -0.4 : (key === 'bonnet' ? 2.6 : wheel ? 1.2 : 0.7 + r()) * Math.sqrt(spare));
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), pose.psi);
  const w = new THREE.Vector3(3 * (r() - 0.5), 3 * (r() - 0.5), om + 5 * (r() - 0.5));
  const lie = new THREE.Quaternion().setFromEuler(new THREE.Euler(...(LIE.find(([k]) => k.test(key))?.[1] ?? [0, 0, 0])));
  const n = Math.max(2, Math.ceil((end - t0) / DT) + 1);
  const rows = new Float32Array(7 * n);
  const e = new THREE.Vector3();
  const lowest = (a: THREE.Quaternion) => {
    let z = Infinity;
    for (let k = 0; k < points.length; k += 3) z = Math.min(z, e.fromArray(points, k).applyQuaternion(a).z);
    return z;
  };
  const rest = new THREE.Quaternion();
  const turn = new THREE.Quaternion();
  const Z = new THREE.Vector3(0, 0, 1);
  let landed = -1;
  let rolling = wheel;
  let spin = 0;
  let still = false;
  let flat = false; // so low that a car passes over it
  for (let k = 0; k < n; k++) {
    rows.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w], 7 * k);
    const t = t0 + (k + 1) * DT;
    // a car on its way through takes the part with it
    if (p.z < 0.9 && !(landed >= 0 && flat))
      posesAt(sc, o, t).forEach((b, j) => {
        if (Math.abs(rollAt(o, t, j)) > 0.5) return; // rolls over it
        const [cb, sb] = [Math.cos(b.psi), Math.sin(b.psi)];
        const [dx, dy] = [p.x - b.x, p.y - b.y];
        const [lx, ly] = [cb * dx + sb * dy, -sb * dx + cb * dy];
        const gap = exitOf(crushed[j], lx, ly);
        if (!gap) return;
        const was = posesAt(sc, o, t - DT)[j];
        const wb = (b.psi - was.psi) / DT;
        const [vx, vy] = [(b.x - was.x) / DT - wb * dy, (b.y - was.y) / DT + wb * dx];
        const [nx, ny] = [cb * gap.nx - sb * gap.ny, sb * gap.nx + cb * gap.ny];
        const step = Math.min(gap.d, 4 * DT);
        p.x += nx * step;
        p.y += ny * step;
        const rel = (v.x - vx) * nx + (v.y - vy) * ny;
        if (rel < 0) {
          v.x -= rel * nx;
          v.y -= rel * ny;
          still = false;
        }
      });
    if (still) continue;
    p.x += v.x * DT;
    p.y += v.y * DT;
    p.z += v.z * DT;
    v.z -= G * DT;
    const speed = Math.hypot(v.x, v.y);
    if (landed < 0) {
      turn.setFromAxisAngle(e.copy(w).normalize(), w.length() * DT);
      q.premultiply(turn);
    } else if (rolling) {
      // upright, turned into its way
      const yaw = Math.atan2(v.y, v.x);
      spin += (speed / Math.max(0.2, part.c[2])) * DT;
      rest.setFromAxisAngle(Z, yaw).multiply(turn.setFromAxisAngle(e.set(0, 1, 0), spin));
      q.slerp(rest, Math.min(1, 12 * DT));
      if (speed < 1.6) (rolling = false), (landed = t);
    } else {
      // lies down while it slides
      e.set(1, 0, 0).applyQuaternion(q);
      const across = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
      const yaw = Math.abs(e.z) < 0.7 ? Math.atan2(e.y, e.x) : Math.atan2(-across.x, across.y);
      rest.setFromAxisAngle(Z, yaw + w.z * DT).multiply(lie);
      q.slerp(rest, Math.min(1, 7 * DT));
      w.z *= 1 - 3 * DT;
    }
    const low = lowest(q);
    flat = low > -0.12;
    if (p.z + low <= 0) {
      p.z = -low;
      if (landed < 0) landed = t;
      // a dull bounce, then friction with the ground
      v.z = v.z < -1.2 ? -0.28 * v.z : 0;
      const a = rolling ? 1.6 : 0.55 * G;
      const f = Math.max(0, speed - a * DT) / (speed || 1);
      v.x *= f;
      v.y *= f;
      if (!rolling && f === 0 && v.z === 0 && t - landed > 1.2) still = true;
    }
  }
  return {
    t0,
    rows,
    at(t, P, Q) {
      const u = Math.max(0, Math.min(n - 1, (t - t0) / DT));
      const k = Math.min(n - 2, Math.floor(u));
      P.fromArray(rows, 7 * k).lerp(e.fromArray(rows, 7 * k + 7), u - k);
      Q.fromArray(rows, 7 * k + 3).slerp(turn.fromArray(rows, 7 * k + 10), u - k);
    },
  };
}

/** Way out of the outline for a point inside it: distance and direction; null: it is outside. */
function exitOf(P: Array<{ x: number; y: number }>, x: number, y: number): { d: number; nx: number; ny: number } | null {
  let inside = false;
  let d = Infinity;
  let [nx, ny] = [0, 0];
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [a, b] = [P[j], P[i]];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    const [ex, ey] = [b.x - a.x, b.y - a.y];
    const u = Math.max(0, Math.min(1, ((x - a.x) * ex + (y - a.y) * ey) / (ex * ex + ey * ey || 1)));
    const [qx, qy] = [a.x + u * ex - x, a.y + u * ey - y];
    const l = Math.hypot(qx, qy);
    if (l < d) (d = l), ([nx, ny] = [qx / (l || 1), qy / (l || 1)]);
  }
  return inside && d > 1e-3 ? { d, nx, ny } : null;
}
