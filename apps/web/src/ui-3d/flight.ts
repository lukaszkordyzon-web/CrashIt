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

/** Steps of the contact with the ground within one recorded step. */
const SUB = 8;
/** Friction of sheet metal and plastic lying flat on asphalt, and of an edge or corner that digs into it. */
const MU_FLAT = 0.6;
const MU_EDGE = 0.95;
/** Bounce of a crumpled panel. */
const BOUNCE = 0.25;

/** Where the part was held or pushed, as a share of its length, width and height from its middle: the throw turns it about there. */
const LEVER: Array<[RegExp, [number, number, number]]> = [
  [/^bonnet/, [0.3, 0, 0]], // hinged at the back, thrown up by its front edge
  [/^gate/, [0, 0, -0.3]], // hinged at the top
  [/^door/, [-0.3, 0, 0.12]], // hinged at the front
];

const seeded = (s: number) => () => (s = (s * 48271) % 2147483647) / 2147483647;

/**
 * Motion of a part that came off: thrown with the speed the car had there and turned by the throw, it moves as a rigid
 * body with air drag, strikes the road with its edges and corners, tumbles over them as long as it has the speed for it,
 * and comes to lie as it falls; a car that runs into it pushes it along. A picture of the impact: the parts are too light
 * to change the motion of the cars.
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
  // rigid body: a plate or bar of the size of the part
  const size = [0, 1, 2].map((a) => {
    let [lo, hi] = [0, 0];
    for (let k = a; k < points.length; k += 3) (lo = Math.min(lo, points[k])), (hi = Math.max(hi, points[k]));
    return Math.max(0.04, hi - lo);
  });
  const m = part.mass;
  const inv = new THREE.Vector3(...[0, 1, 2].map((a) => 12 / (m * (size[(a + 1) % 3] ** 2 + size[(a + 2) % 3] ** 2 + 0.02))));
  const back = new THREE.Quaternion();
  /** Turn given by an angular impulse (world), for the part as it is turned now. */
  const spun = (l: THREE.Vector3) => l.applyQuaternion(back.copy(q).invert()).multiply(inv).applyQuaternion(q);
  // the throw acts off the middle, so the part starts to turn: the faster, the harder it was thrown
  const lever = LEVER.find(([k]) => k.test(key))?.[1] ?? [0, 0, 0];
  const w = new THREE.Vector3(...lever.map((l, a) => (l + 0.2 * (r() - 0.5)) * size[a]))
    .applyQuaternion(q)
    .cross(new THREE.Vector3(kick * out[0], kick * out[1], v.z).multiplyScalar(m));
  spun(w).clampLength(0, under ? 3 : 14);
  w.z += om;
  // air: a thin panel is braked and turned by it, a compact part hardly
  const thin = size.indexOf(Math.min(...size));
  const area = size[(thin + 1) % 3] * size[(thin + 2) % 3];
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
  let calm = 0;
  let fell = 0; // step from which a wheel no longer rolls
  let rolling = wheel;
  let spin = 0;
  let still = false;
  let flat = false; // so low that a car passes over it
  const arm = new THREE.Vector3();
  const u3 = new THREE.Vector3();
  const T = new THREE.Vector3();
  /** Speed that a unit impulse along `d` gives the point at `arm`, along `d`. */
  const yields = (d: THREE.Vector3) => 1 / m + spun(T.crossVectors(arm, d)).cross(arm).dot(d);
  const strike = (d: THREE.Vector3, j: number) => {
    v.addScaledVector(d, j / m);
    w.add(spun(T.crossVectors(arm, d)).multiplyScalar(j));
  };
  /** One step of the rigid body; true: it touches the ground. */
  const tumble = (h: number): boolean => {
    // air on the broad side, ahead of the middle on the side that leads
    e.set(0, 0, 0).setComponent(thin, 1).applyQuaternion(q);
    const speed = v.length();
    const push = -0.5 * 1.2 * 1.2 * area * v.dot(e) * speed * h;
    if (speed > 1) {
      arm.copy(v).addScaledVector(e, -v.dot(e)).multiplyScalar((0.12 * Math.sqrt(area)) / speed);
      const j = Math.sign(push) * Math.min(Math.abs(push), 0.5 * m * Math.abs(v.dot(e)));
      strike(e, j);
    }
    w.multiplyScalar(1 - 0.15 * h);
    v.z -= G * h;
    p.addScaledVector(v, h);
    const rate = w.length();
    if (rate > 1e-6) q.premultiply(turn.setFromAxisAngle(e.copy(w).divideScalar(rate), rate * h)).normalize();
    const low = lowest(q);
    if (p.z + low > 0) return false;
    p.z = -low;
    // flat on the road it slides, on an edge it digs in
    e.set(0, 0, 0).setComponent(thin, 1).applyQuaternion(q);
    const mu = MU_FLAT + (MU_EDGE - MU_FLAT) * Math.min(1, 2 * Math.sqrt(Math.max(0, 1 - e.z * e.z)));
    for (let pass = 0; pass < 4; pass++)
      for (let k = 0; k < points.length; k += 3) {
        arm.fromArray(points, k).applyQuaternion(q);
        if (p.z + arm.z > 0.004) continue;
        u3.crossVectors(w, arm).add(v);
        if (u3.z >= 0) continue;
        const jn = (-u3.z * (pass === 0 && u3.z < -0.8 ? 1 + BOUNCE : 1)) / yields(Z);
        strike(Z, jn);
        u3.crossVectors(w, arm).add(v).setZ(0);
        const slip = u3.length();
        if (slip < 1e-4) continue;
        u3.divideScalar(-slip);
        strike(u3, Math.min(mu * jn, slip / yields(u3)));
      }
    w.multiplyScalar(1 - 1.2 * h); // bending of the sheet
    return true;
  };
  for (let k = 0; k < n; k++) {
    rows.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w], 7 * k);
    const t = t0 + (k + 1) * DT;
    // a car on its way through takes the part with it, pushing at the corner that is deepest in its body
    if (p.z < 1.6 && !(landed >= 0 && flat))
      posesAt(sc, o, t).forEach((b, j) => {
        if (Math.abs(rollAt(o, t, j)) > 0.5) return; // rolls over it
        const [cb, sb] = [Math.cos(b.psi), Math.sin(b.psi)];
        const [dx, dy] = [p.x - b.x, p.y - b.y];
        if (Math.hypot(dx, dy) > 5) return;
        let gap: ReturnType<typeof exitOf> = null;
        const own = j === i && t - t0 < 0.4; // still leaving its place on the car
        arm.set(0, 0, 0);
        for (let c = -3; c < (own || rolling ? 0 : points.length); c += 3) {
          if (c < 0) e.set(0, 0, 0);
          else e.fromArray(points, c).applyQuaternion(q);
          if (p.z + e.z > 0.9) continue;
          const [x, y] = [dx + e.x, dy + e.y];
          const g = exitOf(crushed[j], cb * x + sb * y, -sb * x + cb * y);
          if (g && (!gap || g.d > gap.d)) (gap = g), arm.copy(e);
        }
        if (!gap) return;
        const was = posesAt(sc, o, t - DT)[j];
        const wb = (b.psi - was.psi) / DT;
        const [vx, vy] = [(b.x - was.x) / DT - wb * (dy + arm.y), (b.y - was.y) / DT + wb * (dx + arm.x)];
        const N = new THREE.Vector3(cb * gap.nx - sb * gap.ny, sb * gap.nx + cb * gap.ny, 0);
        const rel = u3.crossVectors(w, arm).add(v).dot(N) - vx * N.x - vy * N.y;
        if (still && rel > -0.3) return;
        p.addScaledVector(N, Math.min(gap.d, 4 * DT));
        if (rel < 0) strike(N, -rel / yields(N));
        w.multiplyScalar(1 - 5 * DT); // rubs on the car
        if (rel < -0.3) (still = false), (calm = 0);
      });
    if (still) continue;
    if (rolling) {
      p.addScaledVector(v, DT);
      v.z -= G * DT;
      const speed = Math.hypot(v.x, v.y);
      if (landed < 0) q.premultiply(turn.setFromAxisAngle(e.copy(w).normalize(), w.length() * DT));
      else {
        // upright, turned into its way
        spin += (speed / Math.max(0.2, part.c[2])) * DT;
        rest.setFromAxisAngle(Z, Math.atan2(v.y, v.x)).multiply(turn.setFromAxisAngle(e.set(0, 1, 0), spin));
        q.slerp(rest, Math.min(1, 12 * DT));
      }
      const low = lowest(q);
      if (p.z + low <= 0) {
        p.z = -low;
        if (landed < 0) landed = t;
        v.z = v.z < -1.2 ? -0.28 * v.z : 0;
        const f = Math.max(0, speed - 3 * DT) / (speed || 1);
        v.x *= f;
        v.y *= f;
      }
      // too slow to stay up, or it came down on its side: from here it falls over like any other part
      const side = e.set(0, 1, 0).applyQuaternion(q).z;
      if (landed >= 0 && (speed < 2.5 || Math.abs(side) > 0.7)) {
        rolling = false;
        fell = k;
        w.set(-v.y, v.x, 0).divideScalar(Math.max(0.2, part.c[2]));
        w.addScaledVector(e.set(v.x, v.y, 0).normalize(), 2.4 * (r() < 0.5 ? -1 : 1));
      }
      continue;
    }
    if (wheel && landed >= 0) {
      // the tread is rounded: a wheel that no longer rolls does not stay up on it
      const lean = e.set(0, 1, 0).applyQuaternion(q).z;
      if (Math.abs(lean) < 0.45) w.addScaledVector(e.setZ(0).normalize().cross(Z), (lean < 0 ? -16 : 16) * DT);
    }
    for (let u = 0; u < SUB; u++) if (tumble(DT / SUB) && landed < 0) landed = t;
    let top = 0;
    for (let c = 0; c < points.length; c += 3) top = Math.max(top, p.z + e.fromArray(points, c).applyQuaternion(q).z);
    flat = top < 0.15;
    calm = landed >= 0 && v.length() < 0.12 && w.length() < 0.35 ? calm + DT : 0;
    // at rest, or wedged between the cars: it only trembles on the spot
    const from = 7 * (k - 30);
    if (calm > 0.25 || (landed >= 0 && k > fell + 30 && e.fromArray(rows, from).distanceTo(p) < 0.04 && turn.fromArray(rows, from + 3).angleTo(q) < 0.12)) still = true;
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
export function exitOf(P: Array<{ x: number; y: number }>, x: number, y: number): { d: number; nx: number; ny: number } | null {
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
