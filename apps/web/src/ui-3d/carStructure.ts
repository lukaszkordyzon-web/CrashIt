import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { VehicleParams } from '@crashit/physics-core';
import type { MatName } from './carBody';
import type { Design } from './carDesign';

type P3 = [number, number, number];
type Add = (mat: MatName, g: THREE.BufferGeometry, M?: THREE.Matrix4) => void;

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
 * copy of the particular model): the safety cage, longitudinals and crash boxes, front and rear end panels, engine and
 * gearbox (across for front-wheel drive, lengthways for rear-wheel drive), cooling, steering, suspension, exhaust, tank.
 * Coordinates: X from the rear bumper, y left, z up.
 */
export function structure(d: Design, v: VehicleParams, add: Add, seatZ: number): void {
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
  /** Half width available inside the skin. */
  const inside = (X: number, z: number, gap: number) => {
    let y = hw;
    while (y > 0.2 && f(X, y, z) > -gap) y -= 0.01;
    return y;
  };
  /** Foremost / rearmost X inside the skin. */
  const endX = (y: number, z: number, e: 1 | -1, gap: number) => {
    let X = e > 0 ? d.L : 0;
    for (let k = 0; k < 160 && f(X, y, z) > -gap; k++) X -= e * 0.01;
    return X;
  };
  const under = (X: number, y: number, gap: number) => d.top(X, y) - gap;

  const zs = clear + 0.13; // sill
  const zl = Math.max(wr + 0.12, clear + 0.27); // longitudinals
  const yl = Math.min(0.47, ht - 0.27);
  const xw = d.cowl[0] - (van ? 0.35 : 0.12); // firewall
  const xFront = Math.min(endX(0, zl, 1, 0.09), endX(0.45, zl, 1, 0.05));
  const xRear = Math.max(endX(0, zl, -1, 0.09), endX(0.45, zl, -1, 0.05));

  // ---- safety cage and underbody
  for (const g of [1, -1]) {
    const y0 = inside(d.Xb, zs, 0.05);
    add('steel', beam([[Xr + wr + 0.12, g * y0, zs], [Xf - wr - 0.12, g * y0, zs]], 0.09, 0.13));
    const pillar = (pts: Array<[number, number]>, w: number, t: number) => add('steel', beam(pts.map(([X, z]) => [X, g * inside(X, z, 0.045), z] as P3), t, w));
    const roofZ = (X: number) => {
      const y = inside(X, d.belt(X) + 0.6 * (d.top(X, 0) - d.belt(X)), 0.05);
      return Math.min(d.top(X, 0) - 0.09, d.top(X, y * 0.9) - 0.07);
    };
    const xa = Xf - wr - 0.17;
    pillar([[xa, zs], [xa, d.belt(xa) - 0.12]], 0.09, 0.05); // hinge pillar
    pillar([[xa, d.belt(xa) - 0.12], [d.cowl[0] - 0.22, d.cowl[1] + 0.02], [d.header[0] - 0.04, roofZ(d.header[0] - 0.12)]], 0.05, 0.05);
    pillar([[d.Xb, zs], [d.Xb - 0.02, d.belt(d.Xb)], [d.Xb - 0.05, roofZ(d.Xb)]], 0.1, 0.04);
    const xc = Math.max(Xr + 0.05, van ? 0.25 : 0.4);
    const xq = Math.max(d.roofEnd[0] + 0.06, 0.2);
    pillar([[xc, zl + 0.1], [Math.max(0.25, xq - (d.upright ? 0 : 0.28)), d.belt(Xr) - 0.02], [xq, roofZ(xq)]], 0.07, 0.05);
    const rail: P3[] = [];
    for (let k = 0; k <= 8; k++) {
      const X = d.header[0] - 0.04 + ((xq - d.header[0] + 0.04) * k) / 8;
      rail.push([X, g * inside(X, roofZ(X), 0.045), roofZ(X)]);
    }
    add('steel', beam(rail, 0.05, 0.06));
    // side impact beams in the doors
    const doors: Array<[number, number]> = van ? [[d.Xb + 0.08, xa - 0.05]] : [[d.Xb + 0.08, xa - 0.05], [Math.max(Xr + wr + 0.1, d.Xc), d.Xb - 0.08]];
    for (const [a, b] of doors) if (b - a > 0.25) add('iron', rod([a, g * (inside(a, zs + 0.3, 0.05) - 0.01), zs + 0.3], [b, g * (inside(b, zs + 0.42, 0.05) - 0.01), zs + 0.42], 0.018));
    // longitudinals with the crash boxes, wheelhouses and strut towers
    add('steel', beam([[Xf - wr - 0.45, g * yl, clear + 0.08], [Xf - wr - 0.12, g * yl, clear + 0.14], [Xf - 0.05, g * yl, zl], [xFront - 0.17, g * yl, zl]], 0.07, 0.11));
    add('alloy', beam([[xFront - 0.17, g * yl, zl], [xFront - 0.03, g * yl, zl]], 0.085, 0.1, 0.025));
    add('steel', beam([[Xr + 0.5, g * yl, clear + 0.08], [Xr + 0.15, g * yl, zl], [xRear + 0.16, g * yl, zl]], 0.07, 0.1));
    add('alloy', beam([[xRear + 0.16, g * yl, zl], [xRear + 0.03, g * yl, zl]], 0.08, 0.09, 0.025));
    const zt = Math.min(under(Xf, ht - 0.24, 0.07), wr + 0.55);
    add('steel', slab(0.3, 0.16, 0.012), at(Xf - 0.02, g * (ht - 0.25), zt));
    add('steel', slab(0.3, 0.012, zt - zl), at(Xf - 0.02, g * (ht - 0.33), (zt + zl) / 2));
    add('steel', beam([[xw, g * inside(xw, zt, 0.07), zt - 0.02], [Xf, g * (ht - 0.13), zt - 0.02], [xFront - 0.1, g * Math.min(ht - 0.12, inside(xFront - 0.1, zt - 0.12, 0.05)), zt - 0.12]], 0.05, 0.06));
  }
  for (const X of [d.header[0] - 0.06, d.Xb - 0.05, Math.max(d.roofEnd[0] + 0.08, 0.22)]) {
    const line: P3[] = [];
    for (let k = -5; k <= 5; k++) {
      const y = (k / 5) * (hw - 0.27);
      line.push([X, y, d.top(X, y) - 0.05]);
    }
    add('steel', beam(line, 0.09, 0.03));
  }
  const cabin = xw - (Xr + 0.35);
  add('steel', slab(cabin, 2 * (hw - 0.16), 0.012), at(Xr + 0.35 + cabin / 2, 0, clear + 0.09)); // floor
  add('steel', slab(cabin - 0.2, 0.22, 0.15), at(Xr + 0.35 + cabin / 2, 0, clear + 0.16)); // tunnel
  for (const X of [d.Xb - 0.05, d.Xb + 0.42]) add('steel', beam([[X, -(hw - 0.17), clear + 0.12], [X, hw - 0.17, clear + 0.12]], 0.1, 0.07));
  add('steel', slab(0.012, 2 * (hw - 0.2), under(xw, 0.4, 0.1) - clear - 0.09), at(xw, 0, (under(xw, 0.4, 0.1) + clear + 0.09) / 2)); // firewall
  add('steel', slab(Math.max(0.3, Xr + 0.35 - xRear - 0.1), 1.0, 0.012), at((Xr + 0.35 + xRear + 0.1) / 2, 0, drv === 'FWD' ? clear + 0.17 : Math.max(clear + 0.17, wr + 0.1))); // boot floor
  if (!van) add('steel', new THREE.CylinderGeometry(0.31, 0.27, 0.15, 28, 3), at(xRear + 0.48, 0, clear + 0.12, Math.PI / 2)); // spare wheel well

  // ---- front end: bumper beam, end panel (upper and lower rail), cooling pack
  const bumper = (e: 1 | -1, x: number) => {
    const line: P3[] = [];
    for (let k = -8; k <= 8; k++) {
      const y = (k / 8) * (hw - 0.2);
      line.push([Math[e > 0 ? 'min' : 'max'](x - e * 0.09 * (y / (hw - 0.2)) ** 2, endX(y, zl, e, 0.04)), y, zl]);
    }
    return beam(line, 0.045, 0.12);
  };
  add('alloy', bumper(1, xFront));
  add('alloy', bumper(-1, xRear));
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
    // front: strut, wishbone, hub carrier, track rod, drive shaft
    const top: P3 = [Xf - 0.05, g * (yh - 0.13), Math.min(under(Xf, yh - 0.12, 0.08), wr + 0.54)];
    const low: P3 = [Xf, g * (yh - 0.01), wr + 0.05];
    add('iron', rod(low, mix(low, top, 0.55), 0.027));
    add('chrome', rod(mix(low, top, 0.5), top, 0.012));
    add('alloy', cyl(0.085, 0.014, 24), at(...mix(low, top, 0.42), Math.PI / 2));
    add('spring', coil(mix(low, top, 0.43), mix(low, top, 0.95), 0.066));
    add('iron', cyl(0.06, 0.03, 24), at(...top, Math.PI / 2));
    add('iron', box(0.09, 0.05, 0.24, 0.02), at(Xf, g * yh, wr - 0.01));
    const ball: P3 = [Xf + 0.01, g * (yh - 0.02), wr - 0.13];
    for (const X of [0.12, -0.24]) add('iron', beam([ball, [Xf + X, g * (yl - 0.05), clear + 0.09]], 0.045, 0.028, 0.08));
    add('iron', rod([Xf - 0.13, g * (yh - 0.02), wr - 0.02], [Xf - 0.17, g * 0.3, clear + 0.17], 0.009)); // track rod
    add('interior', new THREE.CylinderGeometry(0.03, 0.022, 0.12, 14), at(Xf - 0.17, g * 0.32, clear + 0.17));
    add('iron', rod([Xf + 0.13, g * (yh - 0.06), wr + 0.02], [Xf + 0.11, g * (yl - 0.02), clear + 0.12], 0.009)); // anti-roll bar end
    if (drv !== 'RWD') {
      add('iron', rod([Xf, g * (yh - 0.02), wr], [Xf - 0.04, g * 0.24, z0 + 0.26 * he], 0.014));
      for (const p of [[Xf, g * (yh - 0.06), wr], [Xf - 0.035, g * 0.28, z0 + 0.27 * he]] as P3[]) add('interior', new THREE.CylinderGeometry(0.045, 0.03, 0.09, 16), at(...p));
    }
    // rear: damper and spring, trailing arm or links, hub
    const rt: P3 = [Xr + 0.1, g * (yh - 0.13), Math.min(wr + 0.42, d.belt(Xr) - 0.12)];
    const rl: P3 = [Xr - 0.1, g * (yh - 0.05), wr - 0.06];
    add('iron', rod(rl, mix(rl, rt, 0.6), 0.025));
    add('chrome', rod(mix(rl, rt, 0.55), rt, 0.01));
    add('spring', coil([Xr + 0.12, g * (yh - 0.17), wr - 0.06], [Xr + 0.12, g * (yh - 0.17), wr + 0.2], 0.06, 4.5));
    add('iron', box(0.09, 0.05, 0.18, 0.02), at(Xr, g * yh, wr));
    add('iron', beam([[Xr, g * (yh - 0.03), wr - 0.03], [Xr + 0.2, g * (yh - 0.06), wr - 0.09], [Xr + 0.42, g * (yh - 0.1), clear + 0.14]], 0.05, 0.07));
    if (drv !== 'FWD' || d.style === 'suv') {
      for (const X of [-0.13, 0.1]) add('iron', beam([[Xr + X * 0.6, g * (yh - 0.02), wr - 0.1], [Xr + X, g * 0.3, clear + 0.14]], 0.04, 0.025, 0.08));
    }
    if (drv !== 'FWD') add('iron', rod([Xr, g * yh, wr], [Xr + 0.02, g * 0.12, wr - 0.03], 0.014));
  }
  add('iron', tube([[Xf + 0.11, -yl + 0.02, clear + 0.12], [Xf - 0.1, -yl + 0.08, clear + 0.13], [Xf - 0.1, yl - 0.08, clear + 0.13], [Xf + 0.11, yl - 0.02, clear + 0.12]], 0.011)); // anti-roll bar
  add('alloy', cyl(0.028, 0.6, 18), at(Xf - 0.17, 0, clear + 0.17)); // steering rack
  add('iron', beam([[Xf - 0.24, -yl, clear + 0.07], [Xf - 0.24, yl, clear + 0.07]], 0.1, 0.06)); // subframe
  add('iron', beam([[Xf + 0.14, -yl, clear + 0.07], [Xf + 0.14, yl, clear + 0.07]], 0.08, 0.05));
  for (const g of [1, -1]) add('iron', beam([[Xf - 0.24, g * (yl - 0.04), clear + 0.07], [Xf + 0.14, g * (yl - 0.04), clear + 0.07]], 0.08, 0.05));
  if (drv === 'FWD' && d.style !== 'suv') add('iron', beam([[Xr + 0.2, -(ht - 0.2), wr - 0.09], [Xr + 0.2, ht - 0.2, wr - 0.09]], 0.07, 0.08)); // torsion beam
  else for (const X of [0.18, -0.16]) add('iron', beam([[Xr + X, -0.36, clear + 0.15], [Xr + X, 0.36, clear + 0.15]], 0.07, 0.06));
  if (drv !== 'FWD') {
    add('alloy', new THREE.SphereGeometry(0.12, 24, 16), at(Xr + 0.03, 0, wr - 0.03));
    const xg = lengthways ? xw - 0.58 : xe - 0.2;
    add('iron', rod([xg, 0, clear + 0.2], [Xr + 0.14, 0, wr - 0.03], 0.03));
  }

  // ---- exhaust, tank, lines
  const zx = clear + 0.055;
  const xm = xRear + 0.24;
  const yx = -0.12;
  const pipe: P3[] = [[tb[0] - 0.02, tb[1], tb[2] - 0.04], [xw + 0.05, yx, zx + 0.06], [xw - 0.3, yx, zx], [Xf - 1.4, yx, zx], [Xr + 0.75, yx, zx], [Xr + 0.25, yx - 0.1, wr - 0.13], [xm + 0.1, -0.35, clear + 0.12]];
  add('exhaust', tube(pipe, 0.026, 110, 10));
  add('exhaust', new THREE.CapsuleGeometry(0.062, 0.2, 6, 20), at(xw - 0.02, yx, zx + 0.04, 0, 0, Math.PI / 2 + 0.12)); // catalyst
  add('exhaust', new THREE.CapsuleGeometry(0.066, 0.28, 6, 20), at(d.Xb - 0.1, yx, zx, 0, 0, Math.PI / 2)); // front silencer
  add('exhaust', box(0.22, 0.52, 0.16, 0.07), at(xm, -0.36, clear + 0.13)); // rear silencer
  add('chrome', tube([[xm - 0.05, -0.55, clear + 0.12], [xRear + 0.06, -0.58, clear + 0.11], [Math.max(0.02, xRear - 0.06), -0.58, clear + 0.1]], 0.026, 12, 14));
  add('iron', box(0.44, 0.44, 0.2, 0.05), at(Xr + 0.55, 0.2, clear + 0.19)); // fuel tank
  for (const y of [0.13, 0.155]) add('iron', tube([[Xr + 0.7, y, clear + 0.07], [d.Xb, y, clear + 0.065], [xw - 0.1, y, clear + 0.07], [Xf - 0.25, y, clear + 0.18]], 0.005, 30, 6));
  // ---- rear end panel: lower sheet, sill of the boot with the lock, posts beside the lamps
  const xt = xRear + 0.12;
  const zk = Math.min(d.belt(Xr) - 0.25, zl + 0.3);
  const yt = Math.min(hw - 0.2, inside(xt, zk, 0.06));
  add('steel', slab(0.012, 2 * yt - 0.06, zk - clear - 0.17), at(xt, 0, (zk + clear + 0.17) / 2));
  add('steel', beam([[xt, -yt, zk], [xt, yt, zk]], 0.07, 0.05));
  add('iron', box(0.05, 0.09, 0.06, 0.01), at(xt, 0, zk + 0.04));
  for (const g of [1, -1]) {
    const zp = Math.min(d.belt(Xr) - 0.06, zk + 0.35);
    const xz = Math.max(xt, endX(0.55, zp, -1, 0.06));
    add('steel', beam([[xt, g * yt, clear + 0.17], [xt, g * yt, zk], [xz, g * inside(xz, zp, 0.06), zp]], 0.06, 0.05));
    for (const z of [0.3, 0.7]) add('steel', slab(0.02, 0.34, 0.03), at(xt - 0.012, g * yt * 0.5, clear + 0.17 + z * (zk - clear - 0.17))); // pressed ribs
  }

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
      add('interior', slab(b - a, 0.014, zt - zs - 0.08), at(xm, g * y, (zt + zs + 0.08) / 2));
      add('seat', box(0.55 * (b - a), 0.05, 0.05, 0.02), at(xm, g * (y - 0.03), zt - 0.2));
      add('iron', cyl(0.075, 0.012, 28), at(b - 0.14, g * (y - 0.008), zs + 0.2));
      add('iron', beam([[a + 0.1, g * (y + 0.025), zs + 0.18], [b - 0.12, g * (y + 0.025), zt - 0.04]], 0.012, 0.025));
      add('iron', beam([[b - 0.12, g * (y + 0.025), zs + 0.18], [a + 0.1, g * (y + 0.025), zt - 0.04]], 0.012, 0.025));
    }
  }

  // brake pedal box and seat rails
  for (const y of [0.3, 0.42]) add('iron', box(0.02, 0.05, 0.16, 0.008), at(xw - 0.1, y, clear + 0.25, 0, 0.4));
  for (const g of [1, -1]) for (const y of [-0.17, 0.17]) add('iron', beam([[d.Xb + 0.1, g * Math.min(0.38, hw - 0.52) + y, seatZ - 0.03], [d.Xb + 0.58, g * Math.min(0.38, hw - 0.52) + y, seatZ - 0.03]], 0.03, 0.03));
}
