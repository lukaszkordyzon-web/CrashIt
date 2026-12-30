import type { VehicleParams } from '@crashit/physics-core';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Layout } from './bodyInWhite';
import type { MatName } from './carBody';
import type { Design } from './carDesign';
import { geometry, type P3, section, type Sheet, step01 } from './pressed';

/**
 * The car seen from below, laid out as in a real one of this shape (generic, not a copy of the particular model): the
 * pressed floor, the exhaust from the turbocharger through the tunnel and past the tank to the silencer at the back,
 * heat shields, tank, lines, tray under the engine. Coordinates: X from the rear bumper, y left, z up.
 */
type Add = (mat: MatName, g: THREE.BufferGeometry, M?: THREE.Matrix4) => void;

export interface Floor {
  z: (X: number, y: number) => number;
  half: (X: number) => number;
  /** Lines of the mesh that follow the pressings: cabin, boot. */
  mesh: Array<{ xs: number[]; ys: number[] }>;
  /** Spare-wheel well: X, y, radius (0 = none). */
  well: [number, number, number];
  zf: number;
  zPan: number;
  zBoot: number;
  /** Middles of the holes with rubber plugs. */
  plugs: Array<[number, number]>;
  x0: number;
  x1: number;
}

/** Half width of a bead pressed into the floor. */
const BEAD = 0.017;

const lines = (from: number, to: number, step: number, at: number[]) => {
  const all = [...at.filter((q) => q > from && q < to), from, to].sort((a, b) => a - b);
  const out = [all[0]];
  for (let k = 1; k < all.length; k++) {
    const [a, b] = [out[out.length - 1], all[k]];
    if (b - a < 0.004) continue;
    const n = Math.max(1, Math.round((b - a) / step));
    for (let j = 1; j <= n; j++) out.push(a + ((b - a) * j) / n);
  }
  return out;
};

export function floorOf(d: Design, v: VehicleParams, K: Layout): Floor {
  const { Xr, Xf, ht, clear, wr, archR } = d;
  const { inside, zs, xw, xRear, yl } = K;
  const van = d.style === 'van';
  const awd = (v.drive ?? 'FWD') !== 'FWD';
  const zf = clear + 0.075;
  const zBoot = awd ? Math.max(clear + 0.17, wr + 0.1) : clear + 0.2;
  const zPan = Math.min(zBoot, clear + 0.2);
  const [x0, x1] = [xRear + 0.07, xw + 0.03];
  const R = van ? 0 : Math.min(0.28, (Xr - 0.06 - xRear - 0.16) / 2);
  const well: Floor['well'] = R < 0.17 ? [0, 0, 0] : [xRear + 0.16 + R, 0.1, R];
  const cab = inside(d.Xb, zs, 0.1);
  const nar = Math.min(cab, ht - 0.16);
  const half = (X: number) => cab + (nar - cab) * step01((Xr + archR + 0.08 - X) / 0.08) - 0.05 * step01((x0 + 0.1 - X) / 0.1);

  const bead = (q: number) => step01(1.25 * (1 - Math.abs(q) / BEAD));
  const span = (X: number, a: number, b: number) => step01((X - a) / 0.04) * step01((b - X) / 0.04);
  // the seats stand on two members: the footwells are pressed in front of, between and behind them
  const heel = Xr + 0.9;
  const fields: Array<[number, number]> = [[d.Xb + 0.52, xw - 0.32], [d.Xb + 0.09, d.Xb + 0.37], [heel, d.Xb - 0.05]].filter(([a, b]) => b - a > 0.16) as Array<[number, number]>;
  const longs = [0.215, 0.275, 0.335].filter((y) => y < yl - 0.1);
  const outer = yl + 0.05;
  const cross: number[] = [];
  for (const [a, b] of fields) for (let n = Math.round((b - a) / 0.13), k = 0; k < n; k++) cross.push(a + ((k + 0.5) * (b - a)) / n);
  const seat = [0.2, 0.32, 0.44].map((q) => Xr + q + 0.12); // under the back seat
  const boot: number[] = [];
  for (const y of [-0.42, -0.34, -0.26, 0.4, 0.47]) boot.push(y);
  const vanBeads: number[] = [];
  if (van) for (let y = 0.06; y < 0.9; y += 0.12) vanBeads.push(y);
  const plugs = fields.flatMap(([a, b], k) => (k === 1 ? [] : [[(a + b) / 2, 0.305], [(a + b) / 2, -0.305]])) as Array<[number, number]>;

  const z = (X: number, y: number) => {
    const w = Math.abs(y);
    const pan = step01((heel - 0.06 - X) / 0.13);
    const back = zPan === zBoot ? pan : step01((Xr + 0.34 - X) / 0.16);
    let q = zf + (zPan - zf) * pan + (zBoot - zPan) * back;
    const tun = step01((0.16 - w) / 0.075);
    q += 0.17 * tun * (1 - pan);
    // toe board
    q += 0.34 * step01((X - (xw - 0.26)) / 0.3) * (1 - 0.4 * step01((0.16 - w) / 0.08));
    if (tun < 1 && pan < 1 && !vanBeads.length) {
      for (const [a, b] of fields) {
        const s = span(X, a, b);
        if (!s) continue;
        for (const l of longs) q += 0.01 * bead(w - l) * s;
      }
      const o = step01((w - outer) / 0.03) * step01((half(X) - 0.03 - w) / 0.03);
      if (o) for (const c of cross) q += 0.009 * bead(X - c) * o;
      for (const [a, b] of plugs) q -= 0.005 * step01((0.05 - Math.hypot(X - a, y - b)) / 0.015);
    } else if (vanBeads.length && X < d.Xb - 0.2) for (const l of vanBeads) q += 0.011 * bead(w - l) * step01((d.Xb - 0.25 - X) / 0.05) * step01((X - x0 - 0.08) / 0.04);
    if (!van && pan > 0.9 && X > Xr + 0.24) for (const c of seat) q += 0.009 * bead(X - c) * step01((0.44 - w) / 0.04);
    if (!van && X < Xr) {
      const r = well[2] ? Math.hypot(X - well[0], y - well[1]) : 9;
      // the well: a raised collar, sloping wall, a ring and a boss for the screw of the wheel
      q -= Math.min(0.13, zBoot - clear - 0.05) * step01((well[2] - r) / 0.07);
      q += 0.008 * step01(1.2 * (1 - Math.abs(r - well[2] - 0.034) / 0.042));
      if (well[2]) q += 0.012 * step01(1.3 * (1 - Math.abs(r - 0.6 * well[2]) / 0.036)) + 0.03 * step01((0.075 - r) / 0.05);
      const clearOf = step01((r - well[2] - 0.075) / 0.02);
      for (const l of boot) q += 0.009 * bead(y - l) * clearOf * step01((Xr - 0.06 - X) / 0.03) * step01((X - x0 - 0.1) / 0.03);
    }
    return q;
  };
  const around = (c: number) => [-1, -0.55, 0, 0.55, 1].map((q) => c + q * BEAD);
  const ring = (c: number) => (well[2] ? lines(c - well[2] - 0.05, c + well[2] + 0.05, 0.017, []) : []);
  const wall = [0.085, 0.104, 0.1225, 0.141, 0.16];
  const front = lines(Xr, x1, 0.06, [...cross.flatMap(around), ...(van ? [] : seat.flatMap(around)), ...lines(heel - 0.19, heel - 0.06, 0.026, []), ...lines(xw - 0.26, x1, 0.045, [])]);
  const rear = lines(x0, Xr, 0.06, ring(well[0]));
  const side = [...wall, ...(van ? vanBeads : longs).flatMap(around), outer, outer + 0.015, outer + 0.03];
  const mirror = [0, ...side, ...side.map((q) => -q)];
  const mesh = [
    { xs: front, ys: lines(-d.hw, d.hw, 0.07, mirror) },
    { xs: rear, ys: lines(-d.hw, d.hw, 0.07, van ? mirror : [...ring(well[1]), ...boot.flatMap(around)]) },
  ];
  return { z, half, mesh, well, zf, zPan, zBoot, plugs, x0, x1 };
}

/** A sheet over the plan of the car: heights `z` on the given lines, `half` wide at each X. */
export function plate(xs: number[], ys: number[], z: (X: number, y: number) => number, edge: (X: number) => [number, number], face: 1 | -1): THREE.BufferGeometry {
  const s: Sheet = { pos: [], nrm: [], idx: [] };
  const W = ys.length;
  const e = 2e-3;
  for (const X of xs) {
    const [a, b] = edge(X);
    for (const y0 of ys) {
      const y = Math.max(a, Math.min(b, y0));
      s.pos.push(X, y, z(X, y));
      const [gx, gy] = [(z(X + e, y) - z(X - e, y)) / (2 * e), (z(X, y + e) - z(X, y - e)) / (2 * e)];
      const l = face / Math.hypot(gx, gy, 1);
      s.nrm.push(-gx * l, -gy * l, l);
    }
  }
  for (let i = 0; i + 1 < xs.length; i++) {
    const [[a0, b0], [a1, b1]] = [edge(xs[i]), edge(xs[i + 1])];
    for (let j = 0; j + 1 < W; j++) {
      if (ys[j + 1] <= Math.min(a0, a1) || ys[j] >= Math.max(b0, b1)) continue;
      const q = i * W + j;
      const t = face > 0 ? [q, q + W, q + 1, q + 1, q + W, q + W + 1] : [q, q + 1, q + W, q + 1, q + W + 1, q + W];
      for (let k = 0; k < 6; k += 3) {
        // squeezed flat against the edge
        const [A, B, C] = t.slice(k, k + 3).map((n) => 3 * n);
        if (Math.abs((s.pos[B] - s.pos[A]) * (s.pos[C + 1] - s.pos[A + 1]) - (s.pos[C] - s.pos[A]) * (s.pos[B + 1] - s.pos[A + 1])) > 1e-7) s.idx.push(...t.slice(k, k + 3));
      }
    }
  }
  return geometry(s);
}

/** Turned body along the line a–b, oval across (`w` × `h` half axes): radius given by a profile [way 0…1, scale]; sharp rims. */
function can(a: P3, b: P3, w: number, h: number, profile: Array<[number, number]>, n = 28): THREE.BufferGeometry {
  const [A, B] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
  const t = B.clone().sub(A);
  const len = t.length();
  t.normalize();
  const side = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 0, 1), t).normalize();
  const up = new THREE.Vector3().crossVectors(t, side);
  const s: Sheet = { pos: [], nrm: [], idx: [] };
  const e = 0.78; // between an ellipse and a box
  const pow = (q: number) => Math.sign(q) * Math.abs(q) ** (w === h ? 1 : e);
  for (let k = 0; k + 1 < profile.length; k++) {
    const [[u0, r0], [u1, r1]] = [profile[k], profile[k + 1]];
    const c = s.pos.length / 3;
    const [dl, dr] = [(u1 - u0) * len, (r1 - r0) * Math.min(w, h)];
    const l = Math.hypot(dl, dr) || 1;
    for (let j = 0; j <= n; j++) {
      const q = (2 * Math.PI * j) / n;
      const [x, y] = [pow(Math.cos(q)), pow(Math.sin(q))];
      const nx = Math.sign(Math.cos(q)) * Math.abs(Math.cos(q)) ** (2 - (w === h ? 1 : e)) / w;
      const ny = Math.sign(Math.sin(q)) * Math.abs(Math.sin(q)) ** (2 - (w === h ? 1 : e)) / h;
      const m = Math.hypot(nx, ny) || 1;
      for (const [u, r] of [[u0, r0], [u1, r1]]) {
        const p = A.clone().addScaledVector(t, u * len).addScaledVector(side, r * w * x).addScaledVector(up, r * h * y);
        const o = side.clone().multiplyScalar((nx / m) * (dl / l)).addScaledVector(up, (ny / m) * (dl / l)).addScaledVector(t, -dr / l);
        s.pos.push(p.x, p.y, p.z);
        s.nrm.push(o.x, o.y, o.z);
      }
      if (j < n) s.idx.push(c + 2 * j, c + 2 * j + 2, c + 2 * j + 1, c + 2 * j + 1, c + 2 * j + 2, c + 2 * j + 3);
    }
  }
  return geometry(s);
}

export interface Exhaust {
  /** From the turbocharger into the catalyst, from there through the tunnel to the joint, from the joint into the silencer. */
  cat: [P3, P3];
  flex: [P3, P3];
  pipe: P3[];
  middle: [P3, P3];
  silencer: [P3, P3];
  /** Half axes of the silencer. */
  half: [number, number];
  tips: P3[][];
  /** X of the clamp behind the flexible pipe and of the one in front of the silencer. */
  xFlex: number;
  xJoint: number;
}

/** Way of the exhaust: down behind the engine, through the tunnel, to the right of the tank, past the rear axle. */
export function exhaustOf(d: Design, v: VehicleParams, K: Pick<Layout, 'xRear' | 'xw' | 'yl'>, turbo?: P3): Exhaust {
  const { Xr, Xf, clear, wr } = d;
  const { xRear, xw, yl } = K;
  const drv = v.drive ?? 'FWD';
  const awd = drv !== 'FWD';
  const zx = clear + (awd ? 0.066 : 0.1);
  const tb = turbo ?? [Xf - 0.1, -0.1, clear + 0.27];
  const cat: Exhaust['cat'] =
    drv === 'RWD'
      ? [[tb[0] - 0.08, -0.25, clear + 0.2], [xw - 0.06, -0.24, clear + 0.13]]
      : [[Math.min(tb[0] - 0.06, Xf - 0.16), awd ? -0.15 : -0.08, Math.max(clear + 0.27, tb[2] - 0.02)], [Xf - 0.47, awd ? -0.14 : -0.04, clear + 0.165]];
  const xk = cat[1][0];
  const yt = awd ? -0.05 : 0;
  const flex: Exhaust['flex'] = [[xk - 0.07, drv === 'RWD' ? -0.2 : awd ? -0.11 : -0.02, drv === 'RWD' ? clear + 0.095 : clear + 0.125], [xk - 0.21, awd ? -0.09 : 0, zx + (drv === 'RWD' ? 0 : 0.008)]];
  const ys = -(yl - 0.155);
  // what crosses under the boot floor: a torsion beam, passed above, or a subframe, passed below
  const beam = !awd && d.style !== 'suv';
  const x1 = Xr - (beam ? 0.07 : 0.21);
  const x0 = Math.max(xRear + 0.1, x1 - 0.46);
  const zm = clear + 0.1;
  const xJoint = x1 + 0.05;
  const over: P3[] = beam ? [[Xr + 0.3, -0.17, wr - 0.02], [Xr + 0.2, -0.21, wr - 0.012], [Xr + 0.09, -0.265, clear + 0.105]] : [[Xr + 0.24, -0.19, clear + 0.085], [Xr + 0.02, -0.24, clear + 0.082]];
  const xm = Math.max(Xr + 1.36, (xk + Xr + 1.05) / 2 + 0.1);
  const middle: Exhaust['middle'] = [[xm, yt, zx], [xm - 0.42, yt, zx]];
  const pipe: P3[] = [flex[1], [flex[1][0] - 0.16, yt, zx], [(flex[1][0] + xm) / 2 - 0.05, yt, zx], middle[0], middle[1], [Math.max(Xr + 0.86, (Xr + 0.8 + xm - 0.42) / 2), yt, zx], [Xr + 0.7, yt - 0.035, zx + 0.01], [Xr + 0.5, -0.13, beam ? clear + 0.13 : clear + 0.09], ...over, [xJoint, ys, zm]];
  const tip = Math.max(0.015, xRear - 0.065);
  const two = drv === 'RWD' || d.style === 'suv';
  const tips = (two ? [-0.11, -0.025] : [-0.075]).map((o): P3[] => [[x0 + 0.02, ys + (two ? 0.6 * o + 0.01 : -0.03), zm], [(x0 + tip) / 2 + 0.03, ys + o, zm - 0.01], [tip, ys + o, zm - 0.012]]);
  return { cat, flex, pipe, middle, silencer: [[x1, ys, zm], [x0, ys, zm]], half: [0.122, 0.07], tips, xFlex: flex[1][0] - 0.015, xJoint };
}

/** Half width of the tray under the engine: between the front wheels. */
export const trayWidth = (d: Design) => Math.min(0.55, d.ht - 0.19);

export function underbody(d: Design, v: VehicleParams, K: Layout, add: Add, turbo: P3): void {
  const { Xr, Xf, L, ht, clear, archR, f } = d;
  const { inside, zs, yl, xw } = K;
  const awd = (v.drive ?? 'FWD') !== 'FWD';
  const van = d.style === 'van';
  const F = floorOf(d, v, K);
  const E = exhaustOf(d, v, K, turbo);
  const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z);
  const curve = (p: P3[]) => new THREE.CatmullRomCurve3(p.map((q) => new THREE.Vector3(...q)), false, 'centripetal');
  const tube = (p: P3[], r: number, step = 0.045, round = 12) => {
    const c = curve(p);
    return new THREE.TubeGeometry(c, Math.max(4, Math.ceil(c.getLength() / step)), r, round);
  };
  const box = (a: number, b: number, c: number, r = 0.01) => new RoundedBoxGeometry(a, b, c, 1, Math.min(r, a / 2.1, b / 2.1, c / 2.1));

  // ---- floor from below, lining above it, rubber plugs, welded edge of the sills
  const edge = (X: number): [number, number] => [-F.half(X), F.half(X)];
  for (const { xs, ys } of F.mesh) add('floor', plate(xs, ys, F.z, edge, 1));
  const lining = (X: number, y: number) => {
    const r = F.well[2] && X < Xr ? Math.hypot(X - F.well[0], y - F.well[1]) : 9;
    return (r < F.well[2] + 0.05 || (!van && X < Xr - 0.05) ? F.zBoot + 0.012 : F.z(X, y)) + 0.014;
  };
  const inner = (X: number): [number, number] => [-F.half(X) + 0.02, F.half(X) - 0.02];
  const ly = lines(-d.hw, d.hw, 0.1, [0.085, 0.12, 0.16, -0.085, -0.12, -0.16, 0]);
  add('interior', plate(lines(F.x0 + 0.05, xw - 0.03, 0.09, lines(Xr + 0.7, Xr + 0.84, 0.035, [])), ly, lining, inner, 1));
  for (const [X, y] of F.plugs) add('interior', new THREE.CylinderGeometry(0.026, 0.026, 0.008, 18), at(X, y, F.z(X, y) - 0.004, Math.PI / 2));
  if (F.well[2]) add('interior', new THREE.CylinderGeometry(0.022, 0.022, 0.008, 18), at(F.well[0] - 0.4 * F.well[2], F.well[1], F.z(F.well[0] - 0.4 * F.well[2], F.well[1]) - 0.004, Math.PI / 2));
  const xs0 = Xr + archR + 0.09;
  const xs1 = Xf - archR - 0.07;
  for (const g of [1, -1]) {
    const seam = (X: number): P3 => [X, g * (inside(X, zs, 0.012) - 0.125), clear + 0.022];
    add('floor', section([0, 0.33, 0.67, 1].map((t) => seam(xs0 + (xs1 - xs0) * t)), 0.004, 0.036, { r: 0.0015 }));
    // where the jack goes
    for (const X of [xs0 + 0.1, xs1 - 0.1]) add('floor', box(0.09, 0.028, 0.03, 0.006), at(seam(X)[0], seam(X)[1], clear + 0.036));
  }

  // ---- exhaust
  const add3 = (a: P3, b: P3, t: number): P3 => [0, 1, 2].map((c) => a[c] + (b[c] - a[c]) * t) as P3;
  const R = 0.027;
  /** Clamp round the pipe at a point, along t: sleeve with two beads and the screw. */
  const clamp = (p: P3, q: P3, r = R) => {
    const u = new THREE.Vector3(...q).sub(new THREE.Vector3(...p)).normalize().multiplyScalar(0.03);
    const [a, b]: P3[] = [[p[0] - u.x, p[1] - u.y, p[2] - u.z], [p[0] + u.x, p[1] + u.y, p[2] + u.z]];
    add('exhaust', can(a, b, r + 0.006, r + 0.006, [[0, 0.82], [0.02, 1], [0.12, 1.1], [0.24, 1], [0.76, 1], [0.88, 1.1], [0.98, 1], [1, 0.82]], 18));
    add('exhaust', box(0.012, 0.012, 0.03, 0.003), at(p[0], p[1] + r + 0.014, p[2], 0.3));
  };
  /** Flange of two plates with screws. */
  const flange = (p: P3, r = 0.046) => {
    for (const o of [-0.006, 0.006]) add('exhaust', new THREE.CylinderGeometry(r, r, 0.009, 24), at(p[0] + o, p[1], p[2], 0, 0, Math.PI / 2));
    for (const k of [0, 1, 2]) {
      const a = 0.5 + (k * 2 * Math.PI) / 3;
      add('exhaust', new THREE.CylinderGeometry(0.0055, 0.0055, 0.034, 8), at(p[0], p[1] + (r - 0.01) * Math.cos(a), p[2] + (r - 0.01) * Math.sin(a), 0, 0, Math.PI / 2));
    }
  };
  // down from the turbocharger, catalyst with its cones, sensors
  const [c0, c1] = E.cat;
  add('exhaust', tube([[turbo[0] - 0.02, turbo[1], turbo[2]], [(turbo[0] + c0[0]) / 2 - 0.02, (turbo[1] + c0[1]) / 2, Math.max(turbo[2], c0[2]) + 0.012], c0], 0.03, 0.02));
  add('exhaust', can(c0, c1, 0.062, 0.062, [[0, 0.46], [0.2, 0.97], [0.21, 1.03], [0.24, 1.03], [0.25, 1], [0.48, 1], [0.49, 1.03], [0.53, 1.03], [0.54, 1], [0.77, 1], [0.78, 1.03], [0.81, 1.03], [0.82, 0.97], [1, 0.46]], 26));
  for (const t of [0.12, 0.9]) {
    const p = add3(c0, c1, t);
    add('chrome', new THREE.CylinderGeometry(0.008, 0.01, 0.05, 10), at(p[0], p[1] - 0.05, p[2] + 0.015, 0, 0, 0));
    add('interior', tube([[p[0], p[1] - 0.075, p[2] + 0.015], [p[0] + 0.03, p[1] - 0.12, p[2] + 0.06], [p[0] + 0.06, p[1] - 0.1, p[2] + 0.14]], 0.004, 0.03, 6));
  }
  add('exhaust', tube([c1, add3(c1, E.flex[0], 0.5), E.flex[0]], R, 0.02));
  // braided flexible pipe
  const folds: Array<[number, number]> = [[0, 0.68], [0.02, 0.95], [0.12, 0.95]];
  for (let k = 0; k < 9; k++) folds.push([0.13 + k * 0.082, 0.86], [0.13 + (k + 0.5) * 0.082, 1.02]);
  folds.push([0.87, 0.86], [0.88, 0.95], [0.98, 0.95], [1, 0.68]);
  add('exhaust', can(E.flex[0], E.flex[1], 0.041, 0.041, folds, 16));
  // main pipe in two pieces, the second ends at the silencer; a sleeve on each joint
  const path = curve([...E.pipe.slice(0, -1), E.pipe[E.pipe.length - 1]]);
  const len = path.getLength();
  const pts = path.getSpacedPoints(Math.ceil(len / 0.03));
  const between = (a: number, b: number) => pts.filter((p) => p.x <= a && p.x >= b).map((p): P3 => [p.x, p.y, p.z]);
  const [m0, m1] = E.middle;
  add('exhaust', tube([E.flex[1], ...between(E.flex[1][0] - 0.02, m0[0] - 0.02)], R));
  add('exhaust', tube([...between(m1[0] + 0.02, E.xJoint + 0.004), [E.xJoint, E.pipe[E.pipe.length - 1][1], E.pipe[E.pipe.length - 1][2]]], R));
  flange([E.flex[1][0] - 0.03, E.flex[1][1], E.flex[1][2] - 0.001]);
  const shell: Array<[number, number]> = [[0, 0.3], [0.004, 0.62], [0.05, 0.9], [0.052, 1.045], [0.075, 1.045], [0.077, 1], [0.34, 1], [0.345, 1.02], [0.36, 1.02], [0.365, 1], [0.635, 1], [0.64, 1.02], [0.655, 1.02], [0.66, 1], [0.923, 1], [0.925, 1.045], [0.948, 1.045], [0.95, 0.9], [0.996, 0.62], [1, 0.3]];
  add('exhaust', can(m0, m1, 0.078, awd ? 0.044 : 0.056, shell, 26));
  for (const [p, q] of [[[m0[0] + 0.12, m0[1], m0[2]], [m0[0] + 0.2, m0[1], m0[2]]], [[m1[0] - 0.09, m1[1], m1[2]], [m1[0] - 0.2, m1[1], m1[2]]]] as Array<[P3, P3]>) clamp(p, q);
  // silencer with its inlet and tailpipes
  const [s0, s1] = E.silencer;
  const [w, h] = E.half;
  add('exhaust', can(s0, s1, w, h, shell, 34));
  add('exhaust', tube([[E.xJoint - 0.002, s0[1], s0[2]], [(E.xJoint + s0[0]) / 2, s0[1], s0[2]], [s0[0] - 0.01, s0[1], s0[2]]], R, 0.01));
  clamp([E.xJoint - 0.034, s0[1], s0[2]], [E.xJoint - 0.1, s0[1], s0[2]]);
  for (const t of E.tips) {
    const c = curve(t);
    const cut = c.getPointAt(0.42);
    add('exhaust', tube([t[0], [cut.x, cut.y, cut.z]], 0.022, 0.03));
    const end = [0.36, 0.7, 1].map((q) => c.getPointAt(q)).map((p): P3 => [p.x, p.y, p.z]);
    add('chrome', tube(end, 0.029, 0.03, 20));
    add('chrome', new THREE.TorusGeometry(0.0285, 0.0028, 8, 24), at(end[2][0], end[2][1], end[2][2], 0, Math.PI / 2));
  }
  /** Hanger: hook on the exhaust, rubber, hook on the floor. */
  const hang = (X: number, y: number, z: number, out: number) => {
    const top = Math.min(F.z(X, y + out) - 0.004, z + 0.09);
    add('exhaust', tube([[X, y, z], [X, y + 0.7 * out, z + 0.003], [X, y + out, z + 0.004], [X + 0.03, y + out, z + 0.004]], 0.0055, 0.02, 8));
    const zr = (z + top) / 2;
    const long = Math.max(0.016, (top - z) / 2 - 0.004);
    add('interior', new THREE.TorusGeometry(0.014, 0.0075, 6, 12), new THREE.Matrix4().multiplyMatrices(at(X + 0.018, y + out, zr, 0, Math.PI / 2), new THREE.Matrix4().makeScale(long / 0.014, 1, 1.3)));
    add('steel', box(0.05, 0.035, 0.006, 0.002), at(X + 0.012, y + out, top));
  };
  hang(m0[0] + 0.2, m0[1], m0[2] + 0.01, 0.075);
  hang(m1[0] - 0.17, m1[1], m1[2] + 0.01, -0.075);
  for (const X of [s0[0] - 0.07, s1[0] + 0.07]) hang(X, s0[1] + w - 0.01, s0[2] + 0.02, 0.045);

  // ---- heat shields: dimpled aluminium in the tunnel and over the silencer
  const sx = lines(Math.max(Xr + 0.86, m1[0] - 0.45), xw - 0.22, 0.05, []);
  add('shield', plate(sx, lines(-0.15, 0.15, 0.02, [0, 0.085, -0.085]), (X, y) => F.z(X, y) - 0.012 + 0.004 * step01(1.5 * Math.cos(X * 26) - 0.5), () => [-0.142, 0.142], -1));
  const [xa, xb] = [s1[0] - 0.02, s0[0] + 0.05];
  const over = (X: number, y: number) => Math.min(F.z(X, y) - 0.012, s0[2] + h + 0.022) - 0.05 * step01((Math.abs(y - s0[1]) - w + 0.01) / 0.03);
  add('shield', plate(lines(xa, xb, 0.05, []), lines(s0[1] - w - 0.02, s0[1] + w + 0.02, 0.022, []), over, () => [s0[1] - w - 0.02, s0[1] + w + 0.02], -1));
  for (const X of [sx[1], sx[Math.floor(sx.length / 2)], sx[sx.length - 2]]) for (const y of [-0.132, 0.132]) add('iron', new THREE.CylinderGeometry(0.011, 0.011, 0.006, 12), at(X, y, F.z(X, y) - 0.017, Math.PI / 2));
  // plates across the tunnel keep it from opening
  for (const X of [m0[0] + 0.32, m1[0] - 0.3]) {
    if (X < Xr + 0.92 || X > xw - 0.34) continue;
    const zc = E.middle[0][2] - R - 0.02;
    add('steel', section([[X, -0.21, F.zf - 0.006], [X, -0.17, F.zf - 0.006], [X, -0.1, zc], [X, 0.1, zc], [X, 0.17, F.zf - 0.006], [X, 0.21, F.zf - 0.006]], 0.06, 0.005, { r: 0.002, step: 0.03 }));
    for (const y of [-0.19, 0.19]) add('iron', new THREE.CylinderGeometry(0.009, 0.009, 0.012, 6), at(X, y, F.zf - 0.012, Math.PI / 2));
  }

  // ---- fuel tank under the back seat: two halves on both sides of the exhaust, a seam, straps, filler pipe
  const [t0, t1] = [Xr + (awd || d.style === 'suv' ? 0.3 : 0.29), Xr + 0.75];
  const yo = yl - 0.06;
  const zt = F.zPan - 0.014;
  const zb = clear + 0.035;
  const lobe = (y0: number, y1: number, top: number) => {
    const [ym, wy, xm, wx] = [(y0 + y1) / 2, y1 - y0, (t0 + t1) / 2, t1 - t0];
    add('iron', new RoundedBoxGeometry(wx, wy, top - zb, 3, Math.min(0.035, wy / 2.2)), at(xm, ym, (top + zb) / 2));
    add('iron', box(wx + 0.016, wy + 0.016, 0.006, 0.003), at(xm, ym, zb + 0.55 * (top - zb)));
    // pressings of the bottom
    for (const q of [-0.28, 0, 0.28]) add('iron', box(0.028, wy * 0.62, 0.014, 0.006), at(xm + q * wx, ym, zb));
    for (const q of [-0.15, 0.15]) {
      const X = xm + q * wx;
      add('steel', section([[X, y0 - 0.012, top], [X, y0 - 0.012, zb + 0.02], [X, y0 + 0.02, zb - 0.01], [X, y1 - 0.02, zb - 0.01], [X, y1 + 0.012, zb + 0.02], [X, y1 + 0.012, top]], 0.026, 0.003, { r: 0.001, step: 0.02 }));
    }
  };
  const mid = awd ? 0.055 : 0.014;
  lobe(mid, yo, zt);
  if (awd && yo > 0.36) lobe(-yo, -0.2, zt);
  add('interior', tube([[t0 + 0.06, -yo + 0.02, zt - 0.05], [Xr + 0.24, -yo, zt - 0.03], [Xr + 0.16, -(ht - 0.2), clear + 0.3], [Xr + 0.1, -(ht - 0.2), clear + 0.45]], 0.021, 0.03, 10));

  // ---- brake and fuel lines in clips, cables of the parking brake
  for (const [k, y] of [0.178, 0.19, 0.202].entries()) {
    const run: P3[] = [[xw + 0.02, y + 0.02, clear + 0.3], [xw - 0.12, y, F.z(xw - 0.12, y) - 0.014]];
    for (let X = xw - 0.3; X > Xr + 0.95; X -= 0.25) run.push([X, y, F.z(X, y) - 0.011]);
    run.push([Xr + 0.88, y, F.zf - 0.014], k === 0 ? [Xr + 0.76, y, zb + 0.06] : [Xr + 0.8, yo + 0.03, F.zf - 0.016]);
    if (k) run.push([Xr + 0.3, yo + 0.028 + 0.012 * k, clear + 0.03], [Xr + 0.1, yl + 0.06, clear + 0.09]);
    add('iron', tube(run, 0.0035, 0.09, 5));
  }
  for (let X = xw - 0.42; X > Xr + 1; X -= 0.32) add('interior', box(0.022, 0.05, 0.014, 0.003), at(X, 0.19, F.z(X, 0.19) - 0.012));
  for (const g of [1, -1]) add('interior', tube([[Xr + 1.15, g * 0.05, F.z(Xr + 1.15, 0) - 0.02], [Xr + 0.95, g * 0.15, F.zf - 0.012], [Xr + 0.8, g * (yo + 0.02), F.zf - 0.03], [Xr + 0.42, g * (yl + 0.075), clear + 0.055], [Xr + 0.08, g * (ht - 0.2), clear + 0.12]], 0.006, 0.04, 8));

  // ---- plastic tray under the engine, from the lip of the bumper to the subframe: ribs, louvres, screws
  const ytr = trayWidth(d);
  const lip = (y: number) => {
    let X = L;
    while (X > Xf && f(X, y, clear + 0.22) > -0.1) X -= 0.01;
    return X;
  };
  const [tx0, tx1] = [Xf + 0.2, lip(0)];
  if (tx1 - tx0 > 0.15) {
    const louvres = [0.3, 0.42, 0.54].map((t) => tx0 + t * (tx1 - tx0));
    const ribs = [0.13, 0.26, 0.39];
    const tray = (X: number, y: number) => {
      let q = clear + 0.014;
      for (const r of ribs) q += 0.008 * bead01(Math.abs(y) - r) * step01((X - tx0 - 0.03) / 0.03) * step01((lip(Math.abs(y)) - 0.05 - X) / 0.04);
      for (const l of louvres) q -= 0.012 * step01((X - l + 0.03) / 0.03) * step01((l + 0.006 - X) / 0.006) * step01((0.1 - Math.abs(y)) / 0.01);
      return q + 0.03 * step01((tx0 + 0.03 - X) / 0.03);
    };
    // rows run from the subframe to the lip, which is curved: X stretched between them
    const [us, ws] = [lines(0, 1, 0.09, louvres.flatMap((l) => [-0.03, -0.015, 0, 0.006].map((o) => (l + o - tx0) / (tx1 - tx0)))), lines(-ytr, ytr, 0.05, [0.09, 0.1, -0.09, -0.1, ...ribs.flatMap((r) => [-1, -0.5, 0, 0.5, 1].flatMap((o) => [r + o * 0.014, -r - o * 0.014]))])];
    const ends = ws.map((y) => lip(Math.abs(y)));
    const g = plate(us, ws, () => 0, () => [-ytr, ytr], -1);
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    for (let k = 0; k < p.count; k++) {
      const y = p.getY(k);
      const u = p.getX(k);
      const X = tx0 + u * (tx1 - tx0) - step01((u - 0.55) / 0.45) * (tx1 - ends[k % ws.length]);
      p.setXYZ(k, X, y, tray(X, y));
      const e = 2e-3;
      const nn = new THREE.Vector3((tray(X + e, y) - tray(X - e, y)) / (2 * e), (tray(X, y + e) - tray(X, y - e)) / (2 * e), -1).normalize();
      n.setXYZ(k, nn.x, nn.y, nn.z);
    }
    add('trim', g);
    for (const y of [-ytr + 0.03, -0.2, 0.2, ytr - 0.03]) add('chrome', new THREE.CylinderGeometry(0.01, 0.01, 0.005, 12), at(tx0 + 0.05, y, clear + 0.011, Math.PI / 2));
  }
}
const bead01 = (q: number) => step01(1.25 * (1 - Math.abs(q) / 0.014));
