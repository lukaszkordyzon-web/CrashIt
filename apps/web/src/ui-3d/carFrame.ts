import { cogToRear, type FrameBar, type FrameSection, FrameSolver, type VehicleParams } from '@crashit/physics-core';
import { layout } from './bodyInWhite';
import { designOf } from './carDesign';
import type { P3 } from './pressed';

/** One load-bearing part of the body: a chain of bars of the frame. */
export interface Member {
  name: string;
  /** First bar and number of bars. */
  from: number;
  count: number;
  /** Yield strength [Pa]. */
  yield: number;
  /** Middle of the part (body frame, z from the ground). */
  mid: P3;
}

export interface CarFrame {
  /** Body frame: x forward from the centre of gravity, y left, z from the ground. */
  nodes: P3[];
  bars: FrameBar[];
  members: Member[];
  /** Member of every bar; −1 for the short joints between members. */
  member: Int16Array;
  solver: FrameSolver;
  /** Nodes that take the load of a hit on each side of the car. */
  skin: Record<'front' | 'rear' | 'left' | 'right', number[]>;
}

/** Steel grades of a present-day body: press-hardened, high-strength, mild; aluminium profile of the bumper beam. */
const GRADE = { boron: 1100e6, high: 420e6, mild: 240e6, alloy: 250e6 };
const STEEL = 210e9;
const ALU = 70e9;

const memo = new WeakMap<VehicleParams, CarFrame>();

/**
 * Load-bearing frame of the car on the lines of the drawn body: longitudinals, sills, pillars, roof rails, cross-members.
 * Sections and steel grades are typical values, not data of the particular model; panels are left out.
 */
export function carFrame(v: VehicleParams): CarFrame {
  const hit = memo.get(v);
  if (hit) return hit;
  const d = designOf(v);
  const K = layout(d);
  const { Xr, Xf, ht, wr, clear, archR } = d;
  const { inside, zs, zl, yl, xw, xa, xFront, xRear, zt, roofEdge } = K;
  const x0 = -cogToRear(v);
  const nodes: P3[] = [];
  const bars: FrameBar[] = [];
  const members: Member[] = [];
  const member: number[] = [];
  const skin: CarFrame['skin'] = { front: [], rear: [], left: [], right: [] };
  const dist = (a: P3, b: P3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  /** Adds a part along a line; its ends (and `ties`) are welded to the nearest nodes that are already there. */
  const part = (name: string, line: P3[], s: FrameSection, grade: number, o: { ends?: [boolean, boolean]; side?: keyof CarFrame['skin'] } = {}) => {
    const old = nodes.length;
    const pts: P3[] = [line[0]];
    for (let k = 1; k < line.length; k++) {
      const n = Math.max(1, Math.round(dist(line[k - 1], line[k]) / 0.24));
      for (let q = 1; q <= n; q++) pts.push(line[k - 1].map((c, a) => c + ((line[k][a] - c) * q) / n) as P3);
    }
    const ids = pts.map((p) => {
      nodes.push([p[0] + x0, p[1], p[2]]);
      return nodes.length - 1;
    });
    const from = bars.length;
    for (let k = 1; k < ids.length; k++) {
      bars.push({ i: ids[k - 1], j: ids[k], ...s });
      member.push(members.length);
    }
    const m = nodes[ids[ids.length >> 1]];
    members.push({ name, from, count: ids.length - 1, yield: grade, mid: [...m] });
    if (o.side) skin[o.side].push(...ids);
    const ends = o.ends ?? [true, true];
    [ids[0], ids[ids.length - 1]].forEach((id, e) => {
      if (!ends[e] || !old) return;
      let best = 0;
      for (let k = 1; k < old; k++) if (dist(nodes[k], nodes[id]) < dist(nodes[best], nodes[id])) best = k;
      weld(id, best);
    });
    return ids;
  };
  /** Gusset between two nodes: short and stout. */
  const weld = (a: number, b: number) => {
    if (dist(nodes[a], nodes[b]) < 0.005) nodes[a][0] += 0.01;
    bars.push({ i: a, j: b, b: 0.12, h: 0.12, t: 0.003, E: STEEL });
    member.push(-1);
  };

  const rail = { b: 0.068, h: 0.12, t: 0.0022, E: STEEL };
  const floor = { b: 0.068, h: 0.07, t: 0.0018, E: STEEL };
  const zk = clear + 0.055;
  const upright = d.upright;
  const roofBack = upright ? Math.max(xRear + 0.16, d.roofEnd[0] + 0.12) : Math.max(d.deck[0] - 0.05, xRear + 0.3);
  const roof = (X: number, g: number): P3 => {
    const z = roofEdge(X) - 0.034;
    return [X, g * (inside(X, z, 0.012) - 0.026), z];
  };
  const zTie = Math.min(zl + 0.05, clear + 0.3);
  const cEdge = Math.max(d.Xc, Xr + 0.06);

  // both sides: g = 1 left, −1 right
  for (const g of [1, -1] as const) {
    const [m, f] = g > 0 ? ['lewy', 'lewa'] : ['prawy', 'prawa'];
    const side = g > 0 ? 'left' : 'right';
    const at = (X: number, z: number, gap = 0.05): P3 => [X, g * inside(X, z, gap), z];
    const sill0 = Xr + archR + 0.02;
    // sill, then the pillars standing on it
    part(`próg ${m}`, [at(xa, zs), at(d.Xb, zs), at(sill0, zs)], { b: 0.1, h: 0.13, t: 0.0024, E: STEEL }, GRADE.boron, { ends: [false, false], side });
    part(`słupek A dolny ${m}`, [at(xa, zs + 0.02), at(xa, d.belt(xa) - 0.05)], { b: 0.09, h: 0.11, t: 0.0022, E: STEEL }, GRADE.boron, { ends: [true, false], side });
    part(`słupek A ${m}`, [roof(xw + 0.05, g), roof((xw + 0.05 + d.header[0]) / 2, g), roof(d.header[0], g)], { b: 0.055, h: 0.062, t: 0.0024, E: STEEL }, GRADE.boron, { ends: [true, false] });
    part(`rama dachu ${f}`, [roof(d.header[0], g), roof(d.Xb, g), roof((d.Xb + roofBack) / 2, g), roof(roofBack, g)], { b: 0.055, h: 0.062, t: 0.0024, E: STEEL }, GRADE.boron, { ends: [true, false] });
    const zr = roofEdge(d.Xb) - 0.08;
    part(`słupek B ${m}`, [at(d.Xb, zs + 0.02), at(d.Xb, d.belt(d.Xb)), at(d.Xb - 0.04, zr)], { b: 0.12, h: 0.065, t: 0.0024, E: STEEL }, GRADE.boron, { side });
    const zc = d.belt(cEdge);
    const cTop = Math.max(roofBack + 0.05, cEdge - 0.05 + d.slant * 0.4);
    part(`słupek C ${m}`, [at(sill0, zs + 0.02), at(cEdge, wr + archR + 0.03), at(cEdge - 0.02, zc), roof(cTop, g)], { b: 0.1, h: 0.06, t: 0.0014, E: STEEL }, GRADE.high, { side });
    // door beams
    part(`belka drzwi przednich ${f}`, [at(xa - 0.03, zs + 0.42), at(d.Xb + 0.04, zs + 0.27)], { b: 0.034, h: 0.034, t: 0.0024, E: STEEL }, GRADE.boron, { side });
    if (d.style !== 'van') part(`belka drzwi tylnych ${f}`, [at(d.Xb - 0.04, zs + 0.42), at(sill0 + 0.05, zs + 0.3)], { b: 0.034, h: 0.034, t: 0.0024, E: STEEL }, GRADE.boron, { side });
    // longitudinals
    const front = part(`podłużnica przednia ${f}`, [[xw - 0.32, g * (yl - 0.02), zk], [Xf - wr * 0.7 - 0.1, g * yl, clear + 0.19], [Xf - 0.1, g * yl, zl - 0.02], [xFront - 0.17, g * yl, zl]], rail, GRADE.high, { ends: [false, false] });
    const under = part(`podłużnica podłogi ${f}`, [[xw - 0.32, g * (yl - 0.02), zk], [d.Xb, g * (yl - 0.02), clear + 0.045], [Xr + 0.6, g * yl, clear + 0.06]], floor, GRADE.high, { ends: [false, false] });
    weld(front[0], under[0]);
    const zrr = Math.max(clear + 0.13, zl - 0.03);
    const back = part(`podłużnica tylna ${f}`, [[Xr + 0.6, g * yl, clear + 0.06], [Xr + 0.28, g * (yl + 0.02), zrr], [xRear + 0.16, g * (yl + 0.02), zrr]], { b: 0.066, h: 0.09, t: 0.0018, E: STEEL }, GRADE.high, { ends: [true, false] });
    part(`crash box przedni ${m}`, [[xFront - 0.17, g * yl, zl], [xFront - 0.02, g * yl, zl]], { b: 0.085, h: 0.115, t: 0.0018, E: STEEL }, GRADE.mild, { ends: [true, false] });
    part(`crash box tylny ${m}`, [[xRear + 0.16, g * (yl + 0.02), zrr], [xRear + 0.02, g * yl, zl]], { b: 0.08, h: 0.1, t: 0.0016, E: STEEL }, GRADE.mild, { ends: [true, false] });
    // ties of the longitudinals to the sill at the toe board and before the rear axle
    part(`wspornik progu przedni ${m}`, [[xw - 0.34, g * (yl - 0.02), zk + 0.01], at(xa - 0.12, zs - 0.02, 0.07)], { b: 0.12, h: 0.09, t: 0.0018, E: STEEL }, GRADE.high);
    part(`wspornik progu tylny ${m}`, [[Xr + 0.55, g * yl, clear + 0.08], at(sill0 + 0.02, zs, 0.07)], { b: 0.12, h: 0.09, t: 0.0018, E: STEEL }, GRADE.high);
    part(`nadkole tylne ${tail(g)}`, [[Xr, g * (yl + 0.02), zrr], [Xr, g * (ht - 0.17), wr + archR], at(cEdge - 0.02, zc - 0.1, 0.06)], { b: 0.2, h: 0.03, t: 0.0011, E: STEEL }, GRADE.mild);
    // strut tower and the upper rail over the front wheel
    part(`wieżyczka amortyzatora ${f}`, [[Xf - 0.05, g * yl, zl], [Xf - 0.05, g * (ht - 0.26), zt]], { b: 0.17, h: 0.15, t: 0.0022, E: STEEL }, GRADE.high, { ends: [true, false] });
    part(`podłużnica górna ${f}`, [at(xa + 0.02, Math.min(zt + 0.02, d.belt(xa) - 0.13)), [Xf - 0.05, g * (ht - 0.1), zt - 0.02], [xFront - 0.2, g * Math.min(ht - 0.12, inside(xFront - 0.22, zt - 0.14, 0.05)), zt - 0.13], [xFront - 0.16, g * (yl + 0.05), zl + 0.06]], { b: 0.05, h: 0.075, t: 0.0015, E: STEEL }, GRADE.high);
    let [a, b] = [-1, -1];
    nodes.forEach((p, k) => {
      if (Math.sign(p[1]) !== g) return;
      if (dist(p, [Xf - 0.05 + x0, g * (ht - 0.26), zt]) < 0.02) a = k;
      if (dist(p, [Xf - 0.05 + x0, g * (ht - 0.1), zt - 0.02]) < 0.02) b = k;
    });
    if (a >= 0 && b >= 0) weld(a, b);
    void back;
  }
  // across the car
  const beam = (name: string, X: number, z: number, y: number, e: 1 | -1, side: 'front' | 'rear') =>
    part(name, [-1, -0.6, 0, 0.6, 1].map((t) => [X - e * 0.09 * t * t, t * y, z] as P3), { b: 0.05, h: 0.12, t: 0.003, E: ALU }, GRADE.alloy, { ends: [false, false], side });
  const near = (p: P3, not: number[]) => {
    let best = -1;
    nodes.forEach((q, k) => !not.includes(k) && (best < 0 || dist(q, p) < dist(nodes[best], p)) && (best = k));
    return best;
  };
  for (const [name, X, e, side] of [['belka zderzaka przedniego', xFront, 1, 'front'], ['belka zderzaka tylnego', xRear, -1, 'rear']] as const) {
    const ids = beam(name, X, zl, Math.max(yl + 0.12, d.hw - 0.2), e, side);
    for (const g of [1, -1]) {
      const box = near([X - e * 0.02 + x0, g * yl, zl], ids);
      weld(ids.reduce((a, b) => (dist(nodes[a], nodes[box]) < dist(nodes[b], nodes[box]) ? a : b)), box);
    }
  }
  const cross = (name: string, X: number, y: number, z: number, s: FrameSection, grade: number, lift = 0) =>
    part(name, [[X, -y, z], [X, 0, z + lift], [X, y, z]], s, grade);
  const ys = (X: number) => inside(X, zs, 0.1);
  cross('poprzeczka pod fotelami przednia', Math.min(d.Xb + 0.44, xa - 0.2), ys(d.Xb), zk + 0.05, { b: 0.09, h: 0.06, t: 0.002, E: STEEL }, GRADE.boron);
  cross('poprzeczka pod fotelami tylna', d.Xb + 0.02, ys(d.Xb), zk + 0.05, { b: 0.09, h: 0.06, t: 0.002, E: STEEL }, GRADE.boron);
  cross('poprzeczka pod kanapą', Xr + 0.5, yl, clear + 0.12, { b: 0.08, h: 0.08, t: 0.0016, E: STEEL }, GRADE.high);
  cross('poprzeczka osi tylnej', Xr + 0.02, yl, Math.max(clear + 0.13, zl - 0.03), { b: 0.07, h: 0.07, t: 0.0018, E: STEEL }, GRADE.high);
  cross('ściana grodziowa', xw - 0.05, yl, zTie, { b: 0.05, h: 0.3, t: 0.0012, E: STEEL }, GRADE.high);
  cross('podszybie', xw + 0.05, inside(xw + 0.02, d.belt(xw) - 0.1, 0.08), Math.min(d.top(xw + 0.1, 0) - 0.05, d.belt(xw) + 0.02), { b: 0.13, h: 0.055, t: 0.0014, E: STEEL }, GRADE.high);
  cross('belka deski rozdzielczej', xa - 0.03, inside(xa, d.belt(xa) - 0.2, 0.09), d.belt(xa) - 0.2, { b: 0.05, h: 0.05, t: 0.002, E: STEEL }, GRADE.mild);
  part('tunel środkowy', [[xw - 0.12, 0, zTie], [xw - 0.5, 0, clear + 0.2], [d.Xb, 0, clear + 0.2], [Xr + 0.5, 0, clear + 0.12]], { b: 0.24, h: 0.13, t: 0.0012, E: STEEL }, GRADE.high);
  for (const [name, X] of [['belka dachu przednia', d.header[0] - 0.05], ['belka dachu środkowa', d.Xb - 0.05], ['belka dachu tylna', Math.max(roofBack + 0.02, d.roofEnd[0] + 0.07)]] as const) {
    const p = roof(X, 1);
    cross(name, X, p[1] - 0.04, p[2], { b: 0.09, h: 0.028, t: 0.0016, E: STEEL }, GRADE.high, 0.03);
  }
  cross('pas tylny', xRear + 0.17, yl + 0.1, Math.min(d.belt(Xr) - 0.3, zl + 0.24), { b: 0.05, h: 0.24, t: 0.0012, E: STEEL }, GRADE.mild);
  if (upright)
    for (const g of [1, -1]) {
      const z0 = Math.min(d.belt(Xr) - 0.3, zl + 0.24);
      const X = (z: number) => Math.max(xRear + 0.1, K.endX(0.5, z, -1, 0.06) + 0.03);
      const zm = d.belt(Xr);
      part(`słupek D ${g > 0 ? 'lewy' : 'prawy'}`, [[X(z0), g * (inside(X(z0), z0, 0.06) - 0.02), z0], [X(zm), g * (inside(X(zm), zm, 0.06) - 0.02), zm], roof(roofBack, g)], { b: 0.06, h: 0.05, t: 0.0014, E: STEEL }, GRADE.high);
    }

  // masses: engine on the front longitudinals, people and seats on the floor, the rest evenly along the bars
  const mass = new Float64Array(nodes.length);
  const lump = (share: number, on: (p: P3) => boolean) => {
    const ids = nodes.map((_, k) => k).filter((k) => on([nodes[k][0] - x0, nodes[k][1], nodes[k][2]]));
    for (const k of ids) mass[k] += (share * v.mass) / ids.length;
    return ids.length > 0;
  };
  let even = 1;
  if (lump(0.24, (p) => Math.abs(p[0] - Xf) < 0.35 && Math.abs(Math.abs(p[1]) - yl) < 0.06 && p[2] < zl + 0.06)) even -= 0.24;
  if (lump(0.2, (p) => p[2] < clear + 0.2 && p[0] > Xr + 0.4 && p[0] < xw - 0.3 && Math.abs(p[1]) < yl + 0.05)) even -= 0.2;
  const len = bars.map((b) => dist(nodes[b.i], nodes[b.j]));
  const all = len.reduce((a, b) => a + b, 0);
  bars.forEach((b, k) => {
    mass[b.i] += (even * v.mass * len[k]) / all / 2;
    mass[b.j] += (even * v.mass * len[k]) / all / 2;
  });
  const r: CarFrame = { nodes, bars, members, member: Int16Array.from(member), solver: new FrameSolver(nodes, bars, mass), skin };
  memo.set(v, r);
  return r;
}
const tail = (g: number) => (g > 0 ? 'lewe' : 'prawe');
