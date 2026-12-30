import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { VehicleParams } from '@crashit/physics-core';
import { bodyInWhite, layout } from './bodyInWhite';
import type { MatName } from './carBody';
import type { Link, LinkKind } from './linkage';
import type { Design } from './carDesign';
import { section } from './pressed';
import { underbody } from './underbody';

type P3 = [number, number, number];
type Add = (mat: MatName, g: THREE.BufferGeometry, M?: THREE.Matrix4) => void;
type AddLink = (l: Link) => void;

/** Box section swept along a line, cut every few centimetres so that it can buckle. */
export function beam(line: P3[], w: number, h: number, step = 0.05): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let k = 0; k < line.length - 1; k++) {
    const a = new THREE.Vector3(...line[k]);
    const b = new THREE.Vector3(...line[k + 1]);
    const n = Math.max(1, Math.ceil(a.distanceTo(b) / step));
    for (let j = 0; j < n; j++) pts.push(a.clone().lerp(b, j / n));
  }
  pts.push(new THREE.Vector3(...line[line.length - 1]));
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  const N = pts.length;
  const ring = pts.map((p, k) => {
    const t = pts[Math.min(N - 1, k + 1)].clone().sub(pts[Math.max(0, k - 1)]).normalize();
    const side = new THREE.Vector3().crossVectors(Math.abs(t.z) > 0.8 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1), t).normalize();
    const up = new THREE.Vector3().crossVectors(t, side);
    return { p, side, up, t };
  });
  const corner = (r: (typeof ring)[0], a: number, b: number) => r.p.clone().addScaledVector(r.side, (a * w) / 2).addScaledVector(r.up, (b * h) / 2);
  const faces: Array<[number, number, number, number]> = [
    [1, -1, 1, 1],
    [1, 1, -1, 1],
    [-1, 1, -1, -1],
    [-1, -1, 1, -1],
  ];
  for (const [a0, b0, a1, b1] of faces) {
    const k0 = pos.length / 3;
    ring.forEach((r, k) => {
      const m = r.side.clone().multiplyScalar((a0 + a1) / 2).addScaledVector(r.up, (b0 + b1) / 2);
      for (const c of [corner(r, a0, b0), corner(r, a1, b1)]) pos.push(c.x, c.y, c.z), nrm.push(m.x, m.y, m.z);
      if (k < N - 1) {
        const q = k0 + 2 * k;
        idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2);
      }
    });
  }
  for (const [r, s] of [
    [ring[0], -1],
    [ring[N - 1], 1],
  ] as const) {
    const k0 = pos.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const c = corner(r, a, b);
      pos.push(c.x, c.y, c.z);
      nrm.push(s * r.t.x, s * r.t.y, s * r.t.z);
    }
    idx.push(k0, k0 + 1, k0 + 2, k0, k0 + 2, k0 + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}

/**
 * What is under the skin, laid out as in a real car of this shape (generic parts, sized from the car's dimensions, not a
 * copy of the particular model): the body-in-white (`bodyInWhite`), front end panel, engine and
 * gearbox (across for front-wheel drive, lengthways for rear-wheel drive), cooling, steering, suspension, exhaust, tank.
 * Coordinates: X from the rear bumper, y left, z up.
 */
export function structure(d: Design, v: VehicleParams, add: Add, seatZ: number, link: AddLink): void {
  const { Xr, Xf, hw, H, ht, wr, clear, f } = d;
  const van = d.style === 'van';
  const drv = v.drive ?? 'FWD';
  const lengthways = drv === 'RWD';
  const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
  const box = (a: number, b: number, c: number, r = 0.015) => new RoundedBoxGeometry(a, b, c, 2, Math.min(r, a / 2.1, b / 2.1, c / 2.1));
  const slab = (a: number, b: number, c: number) => new THREE.BoxGeometry(a, b, c, Math.max(1, Math.ceil(a / 0.06)), Math.max(1, Math.ceil(b / 0.06)), Math.max(1, Math.ceil(c / 0.06)));
  const cyl = (r: number, l: number, seg = 20) => new THREE.CylinderGeometry(r, r, l, seg);
  /** Cylinder with its axis along y. */
  const tube = (pts: P3[], r: number, seg = 40, round = 8) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, 'centripetal'), seg, r, round);
  /** Rod between two points. */
  const rod = (a: P3, b: P3, r: number) => tube([a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], b], r, 8, 8);
  const under = (X: number, y: number, gap: number) => d.top(X, y) - gap;

  const K = layout(d);
  const { inside, zs, zl, yl, xw, xFront } = K;
  bodyInWhite(d, v, add);

  // ---- front end: bumper beam, end panel (upper and lower rail), cooling pack
  const xp = xFront - 0.2; // end panel
  const zu = Math.min(under(xp, 0.3, 0.07), under(xp, 0, 0.07), H * 0.52);
  const yp = Math.min(0.58, inside(xp, zu, 0.06));
  add('interior', beam([[xp - 0.08, -yp, zu - 0.03], [xp, -0.35, zu], [xp, 0.35, zu], [xp - 0.08, yp, zu - 0.03]], 0.08, 0.05));
  add('interior', beam([[xp, -0.5, clear + 0.06], [xp, 0.5, clear + 0.06]], 0.07, 0.05));
  for (const y of [-0.42, 0.42]) add('interior', beam([[xp, y, clear + 0.06], [xp, y, zu]], 0.05, 0.04));
  const [zr0, zr1] = [clear + 0.1, zu - 0.05];
  const hr = zr1 - zr0;
  for (const [dx, w, t] of [[0.02, 0.7, 0.018], [-0.03, 0.74, 0.03]]) {
    add('cooler', slab(t, w, hr), at(xp + dx, 0, (zr0 + zr1) / 2));
    for (const g of [1, -1]) add('interior', slab(t + 0.02, 0.04, hr), at(xp + dx, g * (w / 2 + 0.02), (zr0 + zr1) / 2));
  }
  for (let z = zr0 + 0.015; z < zr1; z += 0.024) add('alloy', slab(0.004, 0.68, 0.005), at(xp + 0.031, 0, z));
  const rf = Math.min(0.16, hr / 2 - 0.02);
  for (const y of [-0.17, 0.17]) {
    add('interior', new THREE.TorusGeometry(rf, 0.018, 8, 32), at(xp - 0.075, y, (zr0 + zr1) / 2, 0, Math.PI / 2));
    add('interior', cyl(0.045, 0.06), at(xp - 0.08, y, (zr0 + zr1) / 2, 0, 0, Math.PI / 2));
    for (let k = 0; k < 7; k++) {
      const a = (k * 2 * Math.PI) / 7;
      add('interior', new THREE.BoxGeometry(0.008, 0.055, rf - 0.04), new THREE.Matrix4().makeTranslation(xp - 0.075, y, (zr0 + zr1) / 2).multiply(new THREE.Matrix4().makeRotationX(a)).multiply(at(0, 0, rf / 2 + 0.02, 0, 0, 0.5)));
    }
  }
  // horns, washer bottle
  add('iron', cyl(0.045, 0.03), at(xp + 0.07, 0.4, zl + 0.12, 0, 0, Math.PI / 2));
  add('tank', box(0.14, 0.1, 0.2, 0.02), at(xp - 0.1, -Math.min(0.62, yp), zl + 0.02));

  // ---- engine and gearbox: one casting each, so that they move as a block
  const free = xp - 0.1 - (xw + 0.04);
  const zTop = Math.min(under(xp - 0.12, 0, 0.06), under(xw + 0.2, 0, 0.07));
  const z0 = clear + 0.05;
  const he = Math.max(0.3, zTop - z0);
  const [ex, ey] = lengthways ? [Math.min(0.62, free - 0.05), 0.4] : [Math.min(0.42, free - 0.03), 0.52];
  const xe = lengthways ? xw + 0.05 + ex / 2 : Math.min(xp - 0.12 - ex / 2, Xf + 0.08);
  const yc = lengthways ? 0 : -0.16;
  // coordinates of the engine: a along the crankshaft, c across it
  const E = (a: number, c: number, z: number): P3 => (lengthways ? [xe + a, yc + c, z0 + z * he] : [xe + c, yc + a, z0 + z * he]);
  const len = lengthways ? ex : ey;
  const wid = lengthways ? ey : ex;
  const eb = (mat: MatName, a: number, c: number, z: number, la: number, lc: number, lz: number, r = 0.02) => {
    const p = E(a, c, z);
    add(mat, lengthways ? box(la, lc, lz * he, r) : box(lc, la, lz * he, r), at(...p));
  };
  eb('iron', 0, 0, 0.4, len * 0.94, wid * 0.6, 0.34);
  eb('alloy', 0, 0, 0.12, len * 0.86, wid * 0.52, 0.2, 0.03); // oil pan
  eb('alloy', 0, 0, 0.66, len * 0.96, wid * 0.62, 0.2); // head
  eb('interior', 0, 0, 0.87, len * 0.98, wid * 0.72, 0.18, 0.035); // cover
  for (const q of [-0.3, -0.1, 0.1, 0.3]) {
    eb('iron', q * len, 0, 0.975, 0.05, wid * 0.5, 0.03, 0.006);
    // manifold runners: plastic intake at the front, exhaust at the back
    const [i0, i1, i2] = [E(q * len, wid * 0.28, 0.68), E(q * len, wid * 0.47, 0.72), E(q * len, wid * 0.44, 0.42)];
    add('interior', tube([i0, i1, i2], 0.024, 12));
    const [x0, x1, x2] = [E(q * len, -wid * 0.28, 0.64), E(q * len * 0.8, -wid * 0.42, 0.6), E(q * len * 0.3, -wid * 0.44, 0.4)];
    add('exhaust', tube([x0, x1, x2], 0.019, 12));
    // ribs of the block
    eb('iron', q * len, 0, 0.4, 0.018, wid * 0.66, 0.3, 0.004);
  }
  eb('interior', 0, wid * 0.44, 0.42, len * 0.8, 0.09, 0.2, 0.03); // plenum
  // belt drive at the free end of the crankshaft
  const end = -len / 2 - 0.02;
  const pulleys: Array<[number, number, number]> = [[0, 0.24, 0.075], [wid * 0.24, 0.5, 0.05], [-wid * 0.2, 0.62, 0.055], [0.02, 0.76, 0.045]];
  for (const [c, z, r] of pulleys) {
    const p = E(end, c, z);
    add('iron', cyl(r, 0.035, 28), at(...p, 0, 0, lengthways ? Math.PI / 2 : 0));
    add('alloy', cyl(r * 0.55, 0.045, 20), at(...p, 0, 0, lengthways ? Math.PI / 2 : 0));
  }
  const loop = pulleys.map(([c, z, r]) => E(end, c + Math.sign(c || 0.01) * r, z));
  add('interior', new THREE.TubeGeometry(new THREE.CatmullRomCurve3([loop[0], loop[1], loop[3], loop[2]].map((p) => new THREE.Vector3(...p)), true), 48, 0.008, 6));
  const alt = E(-len * 0.36, wid * 0.4, 0.5);
  add('alloy', cyl(0.065, 0.13, 24), at(...alt, 0, 0, lengthways ? Math.PI / 2 : 0)); // alternator
  const tb = E(len * 0.12, -wid * 0.46, 0.44);
  add('exhaust', new THREE.TorusGeometry(0.052, 0.03, 12, 28), at(...tb, 0, lengthways ? 0 : 0.3, 0)); // turbocharger
  add('alloy', cyl(0.05, 0.07, 20), at(tb[0], tb[1] - (lengthways ? 0 : 0.06), tb[2]));
  // gearbox
  if (lengthways) {
    add('alloy', new THREE.CylinderGeometry(0.17, 0.11, 0.3, 24), at(xw - 0.05, 0, clear + 0.22, 0, 0, -Math.PI / 2 + Math.PI));
    add('alloy', new THREE.CylinderGeometry(0.1, 0.07, 0.4, 20), at(xw - 0.38, 0, clear + 0.21, 0, 0, Math.PI / 2));
  } else {
    const yg = yc + ey / 2 + 0.12;
    add('alloy', new THREE.CylinderGeometry(0.17, 0.13, 0.22, 24), at(xe - 0.02, yg, z0 + 0.32 * he));
    add('alloy', box(0.26, 0.16, 0.2, 0.05), at(xe - 0.12, yg + 0.02, z0 + 0.24 * he));
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      add('alloy', box(0.02, 0.2, 0.02, 0.004), at(xe - 0.02 + 0.155 * Math.cos(a), yg, z0 + 0.32 * he + 0.155 * Math.sin(a)));
    }
  }
  // battery, air filter, coolant and brake fluid
  const zb = Math.min(zl + 0.17, zTop - 0.12);
  const yb = Math.min(ht - 0.4, 0.42);
  add('iron', box(0.26, 0.17, 0.18, 0.01), at(xe + (lengthways ? 0.05 : 0), lengthways ? -yb : yb - 0.02, zb));
  for (const [q, mat] of [[-0.09, 'spring'], [0.09, 'iron']] as Array<[number, MatName]>) add(mat, cyl(0.012, 0.03, 12), at(xe + q + (lengthways ? 0.05 : 0), lengthways ? -yb : yb - 0.02, zb + 0.1, Math.PI / 2));
  add('interior', box(0.24, 0.2, 0.16, 0.03), at(xp - 0.28, yb, Math.min(zb, zTop - 0.09)));
  add('interior', tube([[xp - 0.28, yb - 0.08, zb + 0.03], [xp - 0.22, yb - 0.22, zTop - 0.06], E(len * 0.3, wid * 0.42, 0.55)], 0.034, 20, 10));
  add('interior', tube([[xp - 0.03, -0.3, zr1 - 0.04], [xp - 0.12, -0.34, zTop - 0.05], E(-len * 0.2, wid * 0.34, 0.8)], 0.018, 20)); // coolant hoses
  add('interior', tube([[xp - 0.03, 0.3, zr0 + 0.05], [xp - 0.14, 0.26, zr0 + 0.08], E(len * 0.2, wid * 0.32, 0.3)], 0.018, 20));
  add('tank', box(0.12, 0.12, 0.13, 0.025), at(xw + 0.14, -(yl + 0.02), Math.min(zTop - 0.05, zl + 0.3)));
  add('iron', new THREE.CylinderGeometry(0.12, 0.12, 0.08, 28), at(xw + 0.07, 0.38, Math.min(zTop - 0.1, zl + 0.26), 0, 0, Math.PI / 2)); // brake servo
  add('tank', box(0.09, 0.06, 0.06, 0.02), at(xw + 0.17, 0.38, Math.min(zTop - 0.04, zl + 0.32)));

  // ---- suspension, steering, drive shafts
  const coil = (a: P3, b: P3, r: number, turns = 5.5) => {
    const pts: THREE.Vector3[] = [];
    const A = new THREE.Vector3(...a);
    const ax = new THREE.Vector3(...b).sub(A);
    const u = new THREE.Vector3(1, 0, 0).cross(ax).normalize();
    const w = ax.clone().cross(u).normalize();
    for (let k = 0; k <= turns * 12; k++) {
      const q = (k / 12) * 2 * Math.PI;
      pts.push(A.clone().addScaledVector(ax, k / (turns * 12)).addScaledVector(u, r * Math.cos(q)).addScaledVector(w, r * Math.sin(q)));
    }
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), turns * 14, 0.0075, 6);
  };
  const mix = (a: P3, b: P3, t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  for (const g of [1, -1]) {
    const yh = ht - 0.13; // inner face of the hub carrier
    let wheel = g > 0 ? 0 : 1;
    // the parts between the wheel and the body: from a point on the wheel carrier to a point on the body
    const hang = (kind: LinkKind, mat: MatName, a: P3, b: P3, geom: THREE.BufferGeometry, M?: THREE.Matrix4) => {
      const q = M ? geom.applyMatrix4(M) : geom;
      if (!q.index) q.setIndex([...Array(q.attributes.position.count).keys()]);
      link({ wheel, kind, mat, a, b, geom: q });
    };
    const arm = (mat: MatName, a: P3, b: P3, geom: THREE.BufferGeometry) => hang('arm', mat, a, b, geom);
    // front: strut, wishbone, hub carrier, track rod, drive shaft
    const top: P3 = [Xf - 0.05, g * (yh - 0.13), Math.min(under(Xf, yh - 0.12, 0.08), wr + 0.54)];
    const low: P3 = [Xf, g * (yh - 0.04), wr + 0.05];
    hang('tube', 'iron', low, top, rod(low, mix(low, top, 0.55), 0.027));
    hang('rod', 'chrome', low, top, rod(mix(low, top, 0.5), top, 0.012));
    hang('tube', 'alloy', low, top, cyl(0.07, 0.014, 24), at(...mix(low, top, 0.42), Math.PI / 2));
    hang('coil', 'spring', low, top, coil(mix(low, top, 0.43), mix(low, top, 0.95), 0.062));
    hang('body', 'iron', low, top, cyl(0.06, 0.03, 24), at(...top, Math.PI / 2));
    const hub: P3 = [Xf, g * yh, wr];
    hang('hub', 'iron', hub, hub, box(0.09, 0.05, 0.24, 0.02), at(Xf, g * (yh - 0.01), wr - 0.01));
    const ball: P3 = [Xf + 0.01, g * (yh - 0.03), wr - 0.13];
    for (const X of [0.12, -0.24]) {
      const b: P3 = [Xf + X, g * (yl - 0.05), clear + 0.09];
      arm('iron', ball, b, beam([ball, b], 0.045, 0.028, 0.08));
    }
    const t0: P3 = [Xf - 0.13, g * (yh - 0.03), wr - 0.02];
    const t1: P3 = [Xf - 0.17, g * 0.3, clear + 0.17];
    arm('iron', t0, t1, rod(t0, t1, 0.009)); // track rod
    hang('body', 'interior', t0, t1, new THREE.CylinderGeometry(0.03, 0.022, 0.12, 14), at(Xf - 0.17, g * 0.32, clear + 0.17));
    const s0: P3 = [Xf + 0.13, g * (yh - 0.06), wr + 0.02];
    const s1: P3 = [Xf + 0.11, g * (yl - 0.02), clear + 0.12];
    arm('iron', s0, s1, rod(s0, s1, 0.009)); // anti-roll bar end
    if (drv !== 'RWD') {
      const a: P3 = [Xf, g * (yh - 0.02), wr];
      const b: P3 = [Xf - 0.04, g * 0.24, z0 + 0.26 * he];
      arm('iron', a, b, rod(a, b, 0.014));
      hang('hub', 'interior', a, b, new THREE.CylinderGeometry(0.045, 0.03, 0.09, 16), at(Xf, g * (yh - 0.06), wr));
      hang('body', 'interior', a, b, new THREE.CylinderGeometry(0.045, 0.03, 0.09, 16), at(Xf - 0.035, g * 0.28, z0 + 0.27 * he));
    }
    // rear: damper and spring, trailing arm or links, hub
    wheel += 2;
    const rt: P3 = [Xr + 0.1, g * (yh - 0.13), Math.min(wr + 0.42, d.belt(Xr) - 0.12)];
    const rl: P3 = [Xr - 0.1, g * (yh - 0.05), wr - 0.06];
    hang('tube', 'iron', rl, rt, rod(rl, mix(rl, rt, 0.6), 0.025));
    hang('rod', 'chrome', rl, rt, rod(mix(rl, rt, 0.55), rt, 0.01));
    const c0: P3 = [Xr + 0.12, g * (yh - 0.17), wr - 0.06];
    const c1: P3 = [Xr + 0.12, g * (yh - 0.17), wr + 0.2];
    hang('coil', 'spring', c0, c1, coil(c0, c1, 0.06, 4.5));
    const rh: P3 = [Xr, g * yh, wr];
    hang('hub', 'iron', rh, rh, box(0.09, 0.05, 0.18, 0.02), at(Xr, g * (yh - 0.01), wr));
    const r0: P3 = [Xr, g * (yh - 0.045), wr - 0.03];
    const r1: P3 = [Xr + 0.42, g * (yh - 0.1), clear + 0.14];
    arm('iron', r0, r1, beam([r0, [Xr + 0.2, g * (yh - 0.075), wr - 0.09], r1], 0.05, 0.07));
    if (drv !== 'FWD' || d.style === 'suv')
      for (const X of [-0.13, 0.1]) {
        const a: P3 = [Xr + X * 0.6, g * (yh - 0.03), wr - 0.1];
        const b: P3 = [Xr + X, g * 0.3, clear + 0.14];
        arm('iron', a, b, beam([a, b], 0.04, 0.025, 0.08));
      }
    if (drv !== 'FWD') {
      const b: P3 = [Xr + 0.02, g * 0.12, wr - 0.03];
      arm('iron', rh, b, rod(rh, b, 0.014));
    }
  }
  add('iron', tube([[Xf + 0.11, -yl + 0.02, clear + 0.12], [Xf - 0.1, -yl + 0.08, clear + 0.13], [Xf - 0.1, yl - 0.08, clear + 0.13], [Xf + 0.11, yl - 0.02, clear + 0.12]], 0.011)); // anti-roll bar
  add('alloy', cyl(0.028, 0.6, 18), at(Xf - 0.17, 0, clear + 0.17)); // steering rack
  add('iron', section([[Xf - 0.24, -yl, clear + 0.075], [Xf - 0.25, 0, clear + 0.066], [Xf - 0.24, yl, clear + 0.075]], 0.11, 0.056, { r: 0.02, lip: 0.012 })); // subframe
  add('iron', section([[Xf + 0.14, -yl, clear + 0.07], [Xf + 0.17, 0, clear + 0.07], [Xf + 0.14, yl, clear + 0.07]], 0.075, 0.05, { r: 0.018 }));
  for (const g of [1, -1]) add('iron', section([[Xf - 0.26, g * (yl - 0.03), clear + 0.072], [Xf - 0.05, g * (yl - 0.055), clear + 0.07], [Xf + 0.17, g * (yl - 0.03), clear + 0.07]], 0.085, 0.052, { r: 0.018, lip: 0.01 }));
  if (drv === 'FWD' && d.style !== 'suv') add('iron', section([[Xr + 0.2, -(ht - 0.2), wr - 0.09], [Xr + 0.2, 0, wr - 0.09], [Xr + 0.2, ht - 0.2, wr - 0.09]], 0.085, 0.076, { r: 0.03, scale: (t) => [1 + 0.25 * Math.abs(2 * t - 1) ** 3, 1] })); // torsion beam
  else for (const X of [0.18, -0.16]) add('iron', section([[Xr + X, -0.37, clear + 0.155], [Xr + X, 0, clear + 0.15], [Xr + X, 0.37, clear + 0.155]], 0.075, 0.058, { r: 0.02, lip: 0.01 }));
  if (drv !== 'FWD') {
    // final drive: casing, nose with the flange, cover with screws, stubs of the half shafts
    const zd = wr - 0.03;
    add('alloy', new THREE.SphereGeometry(0.105, 28, 18), at(Xr + 0.01, 0, zd).multiply(new THREE.Matrix4().makeScale(0.95, 1.12, 0.95)));
    add('alloy', new THREE.CylinderGeometry(0.045, 0.078, 0.13, 22), at(Xr + 0.12, 0, zd, 0, 0, -Math.PI / 2));
    add('alloy', new THREE.CylinderGeometry(0.1, 0.1, 0.022, 28), at(Xr - 0.055, 0, zd, 0, 0, Math.PI / 2));
    for (let k = 0; k < 8; k++) add('iron', cyl(0.007, 0.03, 8), at(Xr - 0.058, 0.09 * Math.cos((k * Math.PI) / 4), zd + 0.09 * Math.sin((k * Math.PI) / 4), 0, 0, Math.PI / 2));
    for (const k of [-0.5, 0, 0.5]) add('alloy', slab(0.13, 0.008, 0.05), at(Xr + 0.03, 0.13 * k, zd - 0.09));
    add('iron', cyl(0.055, 0.014, 24), at(Xr + 0.18, 0, zd, 0, 0, Math.PI / 2));
    for (const g of [1, -1]) add('iron', cyl(0.042, 0.05, 20), at(Xr + 0.015, g * 0.13, zd));
    const xg = lengthways ? xw - 0.58 : xe - 0.2;
    add('iron', rod([xg, 0, clear + 0.2], [Xr + 0.14, 0, wr - 0.03], 0.03));
  }

  underbody(d, v, K, add, tb);
  // ---- front seats: side bolsters, belts with buckles; door trims with armrest, speaker and window lifter
  const ys = Math.min(0.38, hw - 0.52);
  const xs = d.Xb + 0.32;
  for (const g of [1, -1]) {
    for (const e of [-0.2, 0.2]) {
      add('seat', new THREE.CapsuleGeometry(0.035, 0.34, 6, 14), at(xs + 0.01, g * ys + e, seatZ + 0.18, 0, 0, Math.PI / 2 + 0.05));
      add('seat', new THREE.CapsuleGeometry(0.035, 0.36, 6, 14), at(xs - 0.25, g * ys + e, seatZ + 0.42, Math.PI / 2, 0, 0).multiply(new THREE.Matrix4().makeRotationZ(-0.32)));
    }
    const yo = g * (ys + 0.19); // outer side of the seat
    const yi = g * (ys - 0.25);
    const zr = Math.min(d.belt(d.Xb) + 0.12, seatZ + 0.85);
    const yb2 = g * (inside(d.Xb, zr, 0.05) - 0.05);
    add('interior', beam([[d.Xb, yb2, zr], [xs - 0.3, yo, seatZ + 0.72], [xs - 0.14, g * (ys + 0.02), seatZ + 0.45], [xs - 0.08, yi, seatZ + 0.2]], 0.045, 0.004));
    add('interior', beam([[d.Xb, yb2, zr], [d.Xb, g * (inside(d.Xb, zs + 0.12, 0.05) - 0.06), zs + 0.12]], 0.045, 0.004));
    add('iron', box(0.07, 0.03, 0.12, 0.01), at(d.Xb, g * (inside(d.Xb, zs + 0.12, 0.05) - 0.07), zs + 0.12)); // reel
    add('spring', box(0.03, 0.02, 0.05, 0.006), at(xs - 0.08, yi, seatZ + 0.2)); // buckle
    const xa = Xf - wr - 0.17;
    const doors: Array<[number, number]> = van ? [[d.Xb + 0.1, xa - 0.06]] : [[d.Xb + 0.1, xa - 0.06], [Math.max(Xr + wr + 0.14, d.Xc), d.Xb - 0.1]];
    for (const [a, b] of doors) {
      if (b - a < 0.3) continue;
      const xm = (a + b) / 2;
      const zt = d.belt(xm) - 0.06;
      const y = Math.min(...[a, xm, b].flatMap((X) => [zs + 0.1, zt].map((z) => inside(X, z, 0.1))));
      add('seat', box(0.55 * (b - a), 0.05, 0.05, 0.02), at(xm, g * (y - 0.03), zt - 0.2));
      add('iron', cyl(0.075, 0.012, 28), at(b - 0.14, g * (y - 0.008), zs + 0.2));
    }
  }

  // brake pedal box and seat rails
  for (const y of [0.3, 0.42]) add('iron', box(0.02, 0.05, 0.16, 0.008), at(xw - 0.1, y, clear + 0.25, 0, 0.4));
  for (const g of [1, -1]) for (const y of [-0.17, 0.17]) add('iron', beam([[d.Xb + 0.1, g * Math.min(0.38, hw - 0.52) + y, seatZ - 0.03], [d.Xb + 0.58, g * Math.min(0.38, hw - 0.52) + y, seatZ - 0.03]], 0.03, 0.03));
}
