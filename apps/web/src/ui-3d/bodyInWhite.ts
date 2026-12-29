import type { VehicleParams } from '@crashit/physics-core';
import * as THREE from 'three';
import type { MatName } from './carBody';
import type { Design } from './carDesign';
import { geometry, mirrored, type P3, pressed, section, type Sheet, step01 } from './pressed';
import { smax } from './skin';

type Add = (mat: MatName, g: THREE.BufferGeometry, M?: THREE.Matrix4) => void;

/** Main levels and lines of the body under the skin, shared by the drawing and by the load-bearing frame (`carFrame`). */
export function layout(d: Design) {
  const { Xr, Xf, hw, ht, wr, clear, f, L } = d;
  const van = d.style === 'van';
  /** Half width available inside the skin at (X, z), `gap` below it. */
  const inside = (X: number, z: number, gap: number) => {
    let [a, b] = [0.15, hw + 0.02];
    if (f(X, b, z) <= -gap) return b;
    for (let k = 0; k < 16; k++) {
      const m = (a + b) / 2;
      if (f(X, m, z) > -gap) b = m;
      else a = m;
    }
    return a;
  };
  /** Foremost / rearmost X inside the skin. */
  const endX = (y: number, z: number, e: 1 | -1, gap: number) => {
    let X = e > 0 ? L : 0;
    for (let k = 0; k < 40 && f(X, y, z) > -gap; k++) X -= e * 0.04;
    let [a, b] = [X, X + e * 0.04];
    for (let k = 0; k < 6; k++) {
      const m = (a + b) / 2;
      if (f(m, y, z) > -gap) b = m;
      else a = m;
    }
    return a;
  };
  const zs = clear + 0.115; // middle of the sill
  const zl = Math.max(wr + 0.12, clear + 0.27); // longitudinals
  const yl = Math.min(0.47, ht - 0.27);
  const xw = d.cowl[0] - (van ? 0.35 : 0.12); // firewall
  const xa = Xf - wr - 0.17; // hinge pillar
  const xFront = Math.min(endX(0, zl, 1, 0.09), endX(0.45, zl, 1, 0.05));
  const xRear = Math.max(endX(0, zl, -1, 0.09), endX(0.45, zl, -1, 0.05));
  const zt = Math.min(d.top(Xf, ht - 0.24) - 0.07, wr + 0.55); // strut towers
  /** Upper edge of the side frame: just under the edge of the roof, along the screen pillars. */
  const roofEdge = (X: number) => {
    const y = Math.max(0.3, inside(X, Math.max(d.belt(X), d.top(X, 0.5) - 0.12), 0.03));
    return d.top(X, y) - 0.03;
  };
  return { inside, endX, zs, zl, yl, xw, xa, xFront, xRear, zt, roofEdge };
}
export type Layout = ReturnType<typeof layout>;

/**
 * Body-in-white laid out as in a real unitary body of this shape (generic, not a copy of the particular model): side
 * frames pressed in one piece with the door openings, sills, pillars and roof rails right under the skin, floor with
 * tunnel, firewall, wheelhouses, strut towers, longitudinals with crash boxes, cross-members, roof bows, door shells.
 */
export function bodyInWhite(d: Design, _v: VehicleParams, add: Add): void {
  const { Xr, Xf, hw, ht, wr, clear, archR } = d;
  const K = layout(d);
  const { inside, endX, zs, zl, yl, xw, xa, xFront, xRear, zt } = K;
  const van = d.style === 'van';
  const both = (mat: MatName, s: Sheet) => {
    add(mat, geometry(s));
    add(mat, geometry(mirrored(s)));
  };
  const pair = (mat: MatName, make: (g: 1 | -1) => THREE.BufferGeometry) => {
    add(mat, make(1));
    add(mat, make(-1));
  };
  /** Splits a panel between two grades of steel. */
  const split = (s: Sheet, hard: (x: number, z: number) => boolean): [Sheet, Sheet] => {
    const parts = [0, 1].map(() => ({ pos: [] as number[], nrm: [] as number[], idx: [] as number[], map: new Map<number, number>() }));
    for (let t = 0; t < s.idx.length; t += 3) {
      const tri = s.idx.slice(t, t + 3);
      const [cx, cz] = [0, 2].map((c) => (s.pos[3 * tri[0] + c] + s.pos[3 * tri[1] + c] + s.pos[3 * tri[2] + c]) / 3);
      const p = parts[hard(cx, cz) ? 0 : 1];
      for (const q of tri) {
        let k = p.map.get(q);
        if (k === undefined) {
          p.map.set(q, (k = p.pos.length / 3));
          p.pos.push(...s.pos.slice(3 * q, 3 * q + 3));
          p.nrm.push(...s.nrm.slice(3 * q, 3 * q + 3));
        }
        p.idx.push(k);
      }
    }
    return [parts[0], parts[1]];
  };

  // ---- side frame: everything between the outline and the openings, X–z plane
  const E: Array<number> = [];
  const X0 = Math.min(0.02, xRear);
  const EDGE = 0.02;
  for (let X = X0 - 0.1; X <= d.L; X += EDGE) E.push(K.roofEdge(X));
  const edge = (X: number) => {
    const q = Math.max(0, Math.min(E.length - 1.001, (X - X0 + 0.1) / EDGE));
    const i = Math.floor(q);
    return E[i] + (E[i + 1] - E[i]) * (q - i);
  };
  /** Distance above (+) or below (−) the roof edge. */
  const over = (X: number, z: number) => {
    const s = (edge(X + 0.05) - edge(X - 0.05)) / 0.1;
    return (z - edge(X)) / Math.sqrt(1 + s * s);
  };
  const sillTop = clear + 0.205;
  const arch = (X: number, z: number, x0: number, r: number) => r - Math.hypot(X - x0, z - wr);
  const beltAt = (X: number) => d.belt(X);
  // edges of the pillars; the B-pillar widens towards the sill
  const flare = (z: number) => 0.055 * step01((sillTop + 0.28 - z) / 0.28);
  const bw = 0.062;
  const lean = (z: number) => 0.05 * step01((z - beltAt(d.Xb)) / 0.4);
  const frontDoor = (X: number, z: number) =>
    smax(smax(smax(X - (xa - 0.055 - flare(z) * 0.8), d.Xb - lean(z) + bw + flare(z) - X, 0.05), sillTop - z, 0.07), over(X, z) + (van ? 0.09 : 0.062), 0.07);
  const cEdge = (z: number) => Math.max(d.Xc, Xr + 0.06) + d.slant * 0.8 * Math.max(0, z - beltAt(d.Xc));
  const rearDoor = (X: number, z: number) =>
    smax(smax(smax(X - (d.Xb - lean(z) - bw - flare(z)), Math.max(cEdge(z) + 0.02 - X, arch(X, z, Xr, archR + 0.075)), 0.05), sillTop - z, 0.07), over(X, z) + 0.062, 0.07);
  const quarter = (X: number, z: number) => smax(smax(X - (cEdge(z) - 0.075), d.Xd + 0.04 - X + 0.3 * (z - beltAt(X)), 0.05), smax(beltAt(X) + 0.045 - z, over(X, z) + 0.07, 0.05), 0.05);
  const holes = (X: number, z: number) => {
    let q = frontDoor(X, z);
    if (!van) q = Math.min(q, rearDoor(X, z));
    if (d.hasQuarter) q = Math.min(q, quarter(X, z));
    return q;
  };
  const front = (X: number, z: number) => {
    // hinge pillar up to the belt line, then the windscreen pillar
    const low = X - (xa + 0.055);
    const high = X - (xa + 0.055 + 2.2 * Math.max(0, z - (beltAt(xa) - 0.16)));
    return Math.min(low, Math.max(high, low - 0.5));
  };
  /** Half width of the skin at (X, z), from tables (each value is a root search). */
  const table = (gx: number, gz: number, value: (X: number, z: number) => number) => {
    const memo = new Map<number, number>();
    const at = (a: number, b: number) => {
      const k = (a + 50) * 1000 + b;
      let y = memo.get(k);
      if (y === undefined) memo.set(k, (y = value(a * gx, b * gz)));
      return y;
    };
    return (X: number, z: number) => {
      const [i, j] = [Math.floor(X / gx), Math.floor(z / gz)];
      const [p, q] = [X / gx - i, z / gz - j];
      return (at(i, j) * (1 - p) + at(i + 1, j) * p) * (1 - q) + (at(i, j + 1) * (1 - p) + at(i + 1, j + 1) * p) * q;
    };
  };
  const flank = table(0.03, 0.02, (X, z) => inside(X, Math.min(z, edge(X) - 0.004), 0.012));
  // under the edge of the roof the skin turns in quickly: that part follows the edge
  const rim = table(0.04, 0.015, (X, s) => inside(X, edge(X) - 0.004 - s, 0.012));
  const wide = (X: number, z: number) => {
    const s = edge(X) - z;
    const w = step01((s - 0.12) / 0.12);
    return (w > 0 ? w * flank(X, z) : 0) + (w < 1 ? (1 - w) * rim(X, Math.max(0, s)) : 0);
  };
  const xT = xRear + 0.07;
  const tail = (X: number, z: number) => {
    const h = Math.min(z, edge(0.3) - 0.02);
    return Math.max(xT, endX(Math.min(0.6, wide(Xr + 0.3, h) - 0.08), h, -1, 0.05)) - X;
  };
  const tails = new Map<number, number>();
  const tailC = (X: number, z: number) => {
    const at = (k: number) => {
      let q = tails.get(k);
      if (q === undefined) tails.set(k, (q = tail(0, k / 50)));
      return q;
    };
    const k = Math.floor(z * 50);
    return at(k) + (at(k + 1) - at(k)) * (z * 50 - k) - X;
  };
  const low = (X: number, z: number) => clear + 0.02 + 0.2 * step01((Xr + 0.1 - X) / 0.25) - z;
  const frame = (X: number, z: number) =>
    Math.max(smax(smax(over(X, z) + 0.04, front(X, z), 0.04), Math.max(low(X, z), tailC(X, z)), 0.04), -holes(X, z), arch(X, z, Xr, archR + 0.012));
  const isSill = (X: number, z: number) => step01((sillTop - z) / 0.03) * step01((X - Xr - archR) / 0.1);
  const range = { u: [X0, xw + 0.35] as [number, number], v: [clear, d.H] as [number, number], step: 0.03 };
  // outer pressing, with a rib along the sill
  const outer = pressed({
    ...range,
    sd: frame,
    at: (X, z, h) => [X, wide(X, z) - 0.028 + h, z],
    depth: (X, z) => 0.022 - 0.01 * isSill(X, z) * step01(1 - Math.abs(z - zs) / 0.018),
    face: [0, 1, 0],
  });
  // inner reinforcement: closes the section, deep at the sill, with lightening holes in the pillars and the quarter
  const dots: P3[] = [];
  for (const z of [0.36, 0.48]) dots.push([xa, sillTop + z * 0.6, 0.017], [d.Xb - 0.0, sillTop + z * 0.85, 0.02]);
  for (let X = Xr + archR + 0.25; X < xa - 0.1; X += 0.21) dots.push([X, zs, 0.018]);
  dots.push([d.Xb - 0.02, beltAt(d.Xb) + 0.12, 0.013], [d.Xb - 0.03, beltAt(d.Xb) + 0.24, 0.011]);
  const drilled = (X: number, z: number) => {
    let q = frame(X, z);
    for (const [a, b, r] of dots) q = Math.max(q, r - Math.hypot(X - a, z - b));
    return q;
  };
  const inner = pressed({
    ...range,
    sd: drilled,
    at: (X, z, h) => [X, wide(X, z) - 0.03 - h, z],
    depth: (X, z) => 0.05 + 0.055 * isSill(X, z),
    flange: 0.011,
    wall: 0.018,
    face: [0, -1, 0],
  });
  const cage = (x: number, z: number) => x > cEdge(z) + 0.0 - 0.02 && x > Xr + archR - 0.05;
  for (const s of [outer, inner]) {
    const [hard, soft] = split(s, cage);
    both('boron', hard);
    both('steel', soft);
  }

  // roof rail and windscreen pillar in one tube, from the scuttle to the tailgate, bent under the edge of the roof
  const rail: P3[] = [];
  const railEnd = xw + 0.12;
  const railBack = d.upright ? Math.max(xRear + 0.16, d.roofEnd[0] + 0.12) : Math.max(d.deck[0] - 0.05, xRear + 0.3);
  for (let k = 0; k <= 30; k++) {
    const X = railBack + ((railEnd - railBack) * k) / 30;
    let [z, y] = [0, 0];
    for (const q of [-0.06, -0.03, 0, 0.03, 0.06]) (z += edge(X + q) / 5), (y += wide(X + q, edge(X + q) - 0.034) / 5);
    rail.push([X, y - 0.026, z - 0.034]);
  }
  pair('boron', (g) => section(rail.map(([a, b, c]) => [a, g * b, c]), 0.058, 0.062, { r: 0.02, step: 0.05, lip: 0.012, lipAt: -1 }));

  // ---- door shells inside the openings: pressed inner panel with access holes, window frame, impact beams
  const shell = (open: (X: number, z: number) => number, x0: number, x1: number, r0: number) => {
    const xm = (x0 + x1) / 2;
    const zc = (sillTop + beltAt(xm)) / 2 - 0.02;
    const hh = (beltAt(xm) - sillTop) / 2 - 0.12;
    const wx = (x1 - x0) / 2 - 0.16;
    const slot = (X: number, z: number, cx: number, w: number) => {
      const qx = Math.abs(X - cx) - w + 0.05;
      const qz = Math.abs(z - zc) - hh + 0.05;
      return Math.hypot(Math.max(0, qx), Math.max(0, qz)) + Math.min(0, Math.max(qx, qz)) - 0.05;
    };
    const sd = (X: number, z: number) => {
      let q = Math.max(open(X, z) + 0.012, z - beltAt(X) - 0.005);
      if (wx > 0.12) q = Math.max(q, -smax(slot(X, z, xm + wx * 0.52, wx * 0.44), open(X, z) + 0.1, 0.03), -smax(slot(X, z, xm - wx * 0.52, wx * 0.44), open(X, z) + 0.1, 0.03));
      return q;
    };
    // window frame: a thin rolled section along the upper edge of the opening
    const xc = r0 > 0 ? x0 + 0.3 * (x1 - x0) : xm;
    const zw = beltAt(xc) + 0.12;
    const bow: P3[] = [];
    for (let k = 0; k <= 26; k++) {
      const a = ((-28 + (236 * k) / 26) * Math.PI) / 180;
      const [c, sn] = [Math.cos(a), Math.sin(a)];
      let [lo, hi] = [0, 1.6];
      for (let i = 0; i < 14; i++) {
        const m = (lo + hi) / 2;
        const z = zw + m * sn;
        if (open(xc + m * c, z) < -0.026 && z > beltAt(xc + m * c) - 0.03) lo = m;
        else hi = m;
      }
      const [X, z] = [xc + lo * c, zw + lo * sn];
      bow.push([X, wide(X, z) - 0.055, z]);
    }
    pair('door', (g) => section(bow.map(([a, b, c]) => [a, g * b, c]), 0.03, 0.032, { r: 0.008, step: 0.04 }));
    both('door', pressed({ u: [x0 - 0.1, x1 + 0.1], v: [sillTop - 0.02, d.H], step: 0.03, sd, at: (X, z, h) => [X, wide(X, z) - 0.05 - h, z], depth: () => 0.022, flange: 0.01, wall: 0.016, face: [0, 1, 0] }));
    const beamAt = (X: number, z: number): P3 => [X, wide(X, z) - 0.026, z];
    pair('boron', (g) => {
      const l = [0, 0.5, 1].map((t) => beamAt(x0 + 0.05 + (x1 - x0 - 0.1) * t, zc + hh * (0.55 - 0.75 * t)));
      return section(l.map(([a, b, c]) => [a, g * b, c]), 0.032, 0.032, { r: 0.015 });
    });
  };
  shell(frontDoor, d.Xb + bw, xa - 0.055, 1);
  if (!van) shell(rearDoor, Math.max(d.Xc, Xr + 0.1), d.Xb - bw, 0);

  // ---- floor in one panel: tunnel, ribs, kick-up over the rear axle, boot floor with the spare-wheel well
  const zf = clear + 0.075;
  const awd = (_v.drive ?? 'FWD') !== 'FWD';
  const zBoot = awd ? Math.max(clear + 0.17, wr + 0.1) : clear + 0.2;
  const well: [number, number] = [xRear + 0.46, 0.29];
  const floorZ = (X: number, y: number) => {
    const back = step01((Xr + 0.55 - X) / 0.22);
    let z = zf + (zBoot - zf) * back;
    const tun = 0.17 * step01((0.16 - Math.abs(y)) / 0.075) * (1 - back);
    z += tun;
    // toe board
    z += 0.34 * step01((X - (xw - 0.26)) / 0.3) * (1 - 0.4 * step01((0.16 - Math.abs(y)) / 0.08));
    for (const q of [0.27, 0.37, 0.57, 0.67]) z += 0.009 * step01(1 - Math.abs(Math.abs(y) - q) / 0.016) * step01((X - Xr - 0.65) / 0.06) * step01((xw - 0.34 - X) / 0.06);
    if (!van) z -= 0.13 * step01((well[1] - Math.hypot(X - well[0], y)) / 0.08);
    if (van) z += 0.012 * step01(1.6 * Math.cos(y * 38) - 0.4) * step01((d.Xb - 0.3 - X) / 0.05);
    return z;
  };
  const halfFloor = (X: number) => {
    const cab = inside(d.Xb, zs, 0.1);
    const nar = Math.min(cab, ht - 0.16);
    return cab + (nar - cab) * step01((Xr + archR + 0.08 - X) / 0.08) - 0.05 * step01((xT + 0.1 - X) / 0.1);
  };
  add('steel', geometry(pressed({ u: [xT, xw + 0.03], v: [-hw, hw], step: 0.034, sd: (X, y) => Math.max(Math.abs(y) - halfFloor(X), X - xw - 0.02, xT - X), at: (X, y) => [X, y, floorZ(X, y)], depth: () => 0, face: [0, 0, 1] })));

  // ---- firewall with ribs and the opening of the steering column, up to the cowl
  const zw1 = Math.min(d.top(xw + 0.05, 0.5), d.cowl[1]) - 0.06;
  const zw0 = floorZ(xw + 0.02, 0.4) - 0.02;
  add('steel', geometry(pressed({
    u: [-hw, hw], v: [clear, zw1 + 0.02], step: 0.032,
    sd: (y, z) => Math.max(smax(Math.abs(y) - inside(xw, Math.max(z, zs), 0.075), z - zw1, 0.08), zw0 - 0.18 * step01((0.17 - Math.abs(y)) / 0.05) * 0 - z, 0.035 - Math.hypot(y - 0.36, z - zw0 - 0.16)),
    at: (y, z, h) => [xw + 0.02 + h - 0.05 * (y / hw) ** 2, y, z],
    depth: (y, z) => 0.022 * step01(1.5 * Math.cos(y * 17) + 0.1) * step01((z - zw0 - 0.08) / 0.05),
    face: [1, 0, 0],
  })));

  // ---- wheelhouses: rear inner shells; front aprons with strut towers, open towards the wheel
  const shellOf = (X: number, y0: number, y1: number, R: number, a0: number, a1: number): Sheet =>
    pressed({
      u: [a0, a1], v: [0, y1 - y0 + 0.12], step: 0.036,
      sd: (a, s) => Math.max((a0 - a) * R, (a - a1) * R, -s, s - (y1 - y0 + 0.12)),
      // s runs up the inner wall, round the corner and outwards along the arch
      at: (a, s) => {
        const c = 0.07;
        const wallL = 0.12;
        const t = Math.min(1, s / wallL);
        const r = R - (1 - t) * wallL + (s > wallL ? 0 : 0);
        const y = y0 + (s > wallL ? s - wallL : 0) + c * 0.35 * step01((s - wallL + 0.03) / 0.06) - c * 0.35;
        return [X + r * Math.cos(a), y, wr + r * Math.sin(a)];
      },
      depth: () => 0, face: [0, -0.2, 1],
    });
  both('steel', shellOf(Xr, ht - 0.17, inside(Xr, wr + archR + 0.03, 0.05), archR + 0.012, -0.05, Math.PI + 0.05));
  pair('steel', (g) => {
    // tower: a pressed cup, its open side to the wheel
    const [xt, yt] = [Xf - 0.05, ht - 0.26];
    const zb = Math.max(zl - 0.04, wr + 0.12);
    const s = pressed({
      u: [Math.PI * 0.86, Math.PI * 2.14], v: [0, 1.0], step: 0.075,
      sd: (a, t) => Math.max(Math.PI * 0.86 - a, a - Math.PI * 2.14, -t, t - 1),
      at: (a, t) => {
        // t: 0 hole of the top mount … 0.3 shoulder … 1 foot
        const r = t < 0.3 ? 0.032 + 0.055 * (t / 0.3) : 0.087 + 0.055 * step01((t - 0.3) / 0.25) + 0.06 * ((t - 0.3) / 0.7) ** 2;
        const z = t < 0.3 ? zt - 0.006 * (t / 0.3) : zt - 0.006 - (zt - zb) * ((t - 0.3) / 0.7) ** 1.15;
        return [xt + r * Math.cos(a), yt + r * Math.sin(a), z];
      },
      depth: () => 0, face: [0, 0, 1],
    });
    // finer along the height: the parameter t is not a length
    return geometry(g > 0 ? s : mirrored(s));
  });
  const apron = (X: number, z: number) => {
    const topZ = Math.min(zt - 0.03 - 0.1 * step01((X - Xf - 0.1) / 0.4), d.top(X, ht - 0.2) - 0.06);
    return smax(Math.max(arch(X, z, Xf, archR + 0.0), zl - 0.02 - z, xw - 0.02 - X, X - (xFront - 0.2)), z - topZ, 0.03);
  };
  both('steel', pressed({ u: [xw - 0.02, xFront], v: [clear, zt + 0.02], step: 0.028, sd: apron, at: (X, z, h) => [X, ht - 0.35 + 0.05 * step01((z - zl) / 0.25) - h, z], depth: () => 0.012, face: [0, -1, 0] }));

  // ---- longitudinals: from the crash boxes under the floor to the rear, one line on each side
  const lipped = { lip: 0.016, r: 0.014 };
  pair('steel', (g) => section([[xFront - 0.17, g * yl, zl], [Xf + 0.12, g * yl, zl], [Xf - 0.1, g * yl, zl - 0.02], [Xf - wr * 0.7 - 0.1, g * yl, clear + 0.19], [xw - 0.32, g * (yl - 0.02), clear + 0.055], [xw - 0.6, g * (yl - 0.02), clear + 0.045], [d.Xb - 0.1, g * (yl - 0.02), clear + 0.045]], 0.068, 0.12, { ...lipped, scale: (t) => [1, 1 - 0.5 * step01((t - 0.45) / 0.25)] }));
  const zrr = Math.min(zBoot - 0.05, zl + 0.02);
  pair('steel', (g) => section([[d.Xb - 0.05, g * (yl - 0.02), clear + 0.045], [Xr + 0.62, g * yl, clear + 0.06], [Xr + 0.28, g * (yl + 0.02), Math.max(clear + 0.13, zrr - 0.02)], [Xr - 0.05, g * (yl + 0.02), zrr], [xRear + 0.16, g * (yl + 0.02), Math.max(zrr, zl - 0.05)]], 0.066, 0.09, lipped));
  // crash boxes with folding beads
  const bead = (t: number): [number, number] => {
    const q = 1 - 0.09 * (0.5 - 0.5 * Math.cos(t * 6 * Math.PI));
    return [q, q];
  };
  pair('crash', (g) => section([[xFront - 0.175, g * yl, zl], [xFront - 0.1, g * yl, zl], [xFront - 0.02, g * yl, zl]], 0.085, 0.115, { step: 0.0075, scale: bead }));
  pair('crash', (g) => section([[xRear + 0.165, g * (yl + 0.02), Math.max(zrr, zl - 0.05)], [xRear + 0.1, g * (yl + 0.01), zl - 0.02], [xRear + 0.02, g * yl, zl]], 0.08, 0.1, { step: 0.0075, scale: bead }));
  for (const [e, X] of [[1, xFront], [-1, xRear]] as Array<[1 | -1, number]>) {
    const line: P3[] = [];
    for (let k = -8; k <= 8; k++) {
      const y = (k / 8) * (hw - 0.2);
      line.push([Math[e > 0 ? 'min' : 'max'](X - e * 0.09 * (y / (hw - 0.2)) ** 2, endX(y, zl, e, 0.04)), y, zl]);
    }
    // extruded profile of two chambers with a groove between them
    for (const dz of [-0.033, 0.033]) add('crash', section(line.map(([a, b, c]) => [a, b, c + dz]), 0.042, 0.06, { r: 0.008, step: 0.05 }));
    add('crash', section(line.map(([a, b, c]) => [a - e * 0.012, b, c]), 0.018, 0.03, { r: 0.003, step: 0.05 }));
  }
  // upper rails: from the hinge pillars over the wheels down to the front end
  pair('steel', (g) => section([[xa + 0.04, g * (inside(xa + 0.04, zt, 0.055) - 0.01), Math.min(zt + 0.02, beltAt(xa) - 0.13)], [Xf - 0.12, g * (ht - 0.1), zt - 0.015], [Xf + 0.2, g * (ht - 0.11), zt - 0.035], [xFront - 0.22, g * Math.min(ht - 0.12, inside(xFront - 0.22, zt - 0.14, 0.05)), zt - 0.13], [xFront - 0.15, g * (yl + 0.05), zl + 0.06]], 0.05, 0.075, { ...lipped, lipAt: 1 }));

  // ---- cross-members: seats, heel board, cowl, behind the rear axle; tube under the dashboard
  const across = (X: number, half: number, lift: number, w: number, h: number, mat: MatName = 'steel') => {
    const line: P3[] = [];
    for (let k = -14; k <= 14; k++) {
      const y = (k / 14) * half;
      line.push([X, y, floorZ(X, y) + lift]);
    }
    add(mat, section(line, w, h, { ...lipped, flat: true }));
  };
  const cab = inside(d.Xb, zs, 0.12);
  for (const X of [d.Xb + 0.02, d.Xb + 0.44]) across(X, cab, 0.03, 0.09, 0.06, 'boron');
  if (!van) across(Xr + 0.5, Math.min(cab, ht - 0.18), 0.0, 0.08, 0.08);
  add('steel', section([[Xr + 0.02, -yl, zrr], [Xr + 0.02, 0, zrr], [Xr + 0.02, yl, zrr]], 0.07, 0.07, lipped));
  const zc = Math.min(d.top(xw + 0.1, 0) - 0.05, zw1 + 0.03);
  const yc = inside(xw + 0.02, zc - 0.05, 0.08);
  add('steel', section([-1, -0.5, 0, 0.5, 1].map((t) => [xw + 0.09 - 0.12 * t * t, t * yc, zc - 0.03 * t * t] as P3), 0.13, 0.055, { r: 0.018 }));
  const yd = inside(xa, beltAt(xa) - 0.2, 0.09);
  add('iron', section([[xa - 0.02, -yd, beltAt(xa) - 0.2], [xa - 0.06, 0, beltAt(xa) - 0.18], [xa - 0.02, yd, beltAt(xa) - 0.2]], 0.05, 0.05, { r: 0.023 }));

  // ---- roof bows under the skin, from one roof rail to the other
  const xq = Math.max(d.roofEnd[0] + 0.07, 0.2);
  const bows: Array<[number, number, MatName]> = [[d.header[0] - 0.05, 0.1, 'boron'], [d.Xb - 0.05, 0.085, 'boron'], [xq, 0.1, 'steel']];
  const n = van ? 3 : 1;
  for (let k = 1; k <= n; k++) bows.push([d.Xb - 0.05 + ((xq - d.Xb + 0.05) * k) / (n + 1), 0.05, 'steel']);
  bows.push([(d.header[0] + d.Xb) / 2 - 0.05, 0.05, 'steel']);
  for (const [X, w, mat] of bows) {
    const ye = inside(X, edge(X) - 0.02, 0.045);
    const line: P3[] = [];
    for (let k = -10; k <= 10; k++) {
      const y = (k / 10) * ye;
      line.push([X - 0.05 * (y / hw) ** 2 * (X > d.Xb ? 1 : 0), y, Math.min(d.top(X, y) - 0.032, edge(X) + 0.2)]);
    }
    add(mat, section(line, w, 0.024, { r: 0.007, flat: true, lip: 0.012, lipAt: 1 }));
  }

  // ---- rear end: panel with ribs under the boot opening, posts up to the roof or to the deck
  const zk = Math.min(beltAt(Xr) - 0.25, zl + 0.3);
  const faceR = (y: number, z: number) => Math.max(xRear + 0.05, endX(Math.abs(y), z, -1, 0.05));
  add('steel', geometry(pressed({
    u: [-hw, hw], v: [clear + 0.1, zk + 0.02], step: 0.034,
    sd: (y, z) => smax(Math.abs(y) - Math.min(hw - 0.16, inside(xT, z, 0.06)), Math.max(clear + 0.16 - z, z - zk), 0.05),
    at: (y, z, h) => [faceR(0.3, zl) + 0.02 + 0.07 * (y / hw) ** 2 - h, y, z],
    depth: (y, z) => 0.03 * step01((0.075 - Math.abs(z - zk + 0.06)) / 0.02) + 0.016 * step01(0.5 + 0.8 * Math.cos(y * 15)) * step01((zk - 0.16 - z) / 0.03),
    face: [-1, 0, 0],
  })));
  pair('steel', (g) => {
    const up: P3[] = [];
    const z1 = d.upright ? edge(xq) - 0.04 : beltAt(Xr) - 0.05;
    for (let k = 0; k <= 6; k++) {
      const z = zk - 0.05 + ((z1 - zk + 0.05) * k) / 6;
      const X = Math.max(faceR(0.55, z) + 0.03, d.upright && k === 6 ? xq - 0.02 : 0);
      up.push([X, g * (inside(Math.max(X, 0.1), z, 0.06) - 0.02), z]);
    }
    return section(up, 0.06, 0.05, { r: 0.014 });
  });
  if (!d.upright) {
    // saloon and liftback: shelf behind the rear seat ties the C-pillars
    const X = Math.max(Xr - 0.05, d.deck[0] + 0.25);
    const z = beltAt(X) - 0.05;
    const y = inside(X, z, 0.07);
    add('steel', section([[X, -y, z], [X, 0, z], [X, y, z]], 0.16, 0.03, { r: 0.01, ...{ lip: 0.02 } }));
  }
}
