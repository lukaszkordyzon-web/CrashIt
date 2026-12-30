import { cogToRear, type VehicleParams } from '@crashit/physics-core';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { LooseKey } from '../loose';
import { type Design, designOf } from './carDesign';
import { fillet, type Finish, type Line, lineDist, polyDist, type Pt, segDist } from './carLook';
import { structure } from './carStructure';
import { type Hub, type Link } from './linkage';
import { layout } from './bodyInWhite';
import { exhaustOf, trayWidth } from './underbody';
import { extract, type Field, grad, Mesh3, smax, type Soup, soup, walls } from './skin';

export const MATS = [
  'paint', 'trim', 'gloss', 'seal', 'seam', 'glass', 'privacy', 'dark', 'chrome', 'lampBase', 'lens', 'projector', 'drl', 'beam', 'indicator', 'tailBase', 'tailLens', 'tailLed', 'slat',
  'interior', 'seat', 'mirror', 'plate', 'satin',
  'steel', 'boron', 'crash', 'door', 'alloy', 'iron', 'cooler', 'spring', 'exhaust', 'tank', 'floor', 'shield',
] as const;
export type MatName = (typeof MATS)[number];

export interface CarBody {
  /** One merged geometry per material, body frame (x forward from the CoG, y left, z up). */
  parts: Array<{ mat: MatName; geom: THREE.BufferGeometry }>;
  wheels: Hub[];
  /** Suspension between the wheels and the body. */
  links: Link[];
  /** Eye point of the driver (left-hand drive). */
  eye: { x: number; y: number; z: number };
  wheelStyle: number;
  lowProfile: boolean;
  triangles: number;
  /** Does a point of the undeformed body (body frame) belong to a part that can come off? */
  inPart: (key: LooseKey, mat: MatName, x: number, y: number, z: number) => boolean;
}

const T = { SKIN: 0, CUT: 1, SEAL: 2, GLASS: 3, SEAM: 4, LAMP: 5, DRL: 6, GRILLE: 7, SLAT: 8, TAIL: 9, TAILLED: 10, TRIM: 11, PRIVACY: 12, IND: 13, GLOSS: 14, REV: 15, PLASTIC: 16, CHROME: 17, SATIN: 18, BAR: 19 } as const;

/** Rounded box / superellipsoid centred at the origin. */
function blob(a: number, b: number, c: number, e = 0.55, n = 18): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, n * 2, n);
  const p = g.attributes.position as THREE.BufferAttribute;
  const q = (v: number) => Math.sign(v) * Math.abs(v) ** e;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, a * q(p.getX(i)), b * q(p.getY(i)), c * q(p.getZ(i)));
  g.computeVertexNormals();
  // pole vertices outside any triangle get no normal
  const nn = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) if (!nn.getX(i) && !nn.getY(i) && !nn.getZ(i)) nn.setXYZ(i, 0, Math.sign(p.getY(i)) || 1, 0);
  return g;
}

function build(v: VehicleParams): CarBody {
  const d: Design = designOf(v);
  const { L, H, hw, Xr, Xf, wr, archR, ht, style } = d;
  const van = style === 'van';
  const suv = style === 'suv';
  const f = d.f;
  const look = d.look;
  const out = new Map<MatName, Soup>();
  const S = (m: MatName) => {
    let s = out.get(m);
    if (!s) out.set(m, (s = soup()));
    return s;
  };
  const m = Mesh3.nets(f, -0.09, L + 0.09, hw + 0.08, d.clear - 0.08, H + 0.08, 0.03);
  const cache = new Map<number, [number, number, number]>();
  const normal = (x: number, y: number, z: number): [number, number, number] => {
    const k = x * 73856.093 + y * 1934.6631 + z * 83.492791;
    let n = cache.get(k);
    if (!n) {
      const g = grad(f, x, y, z);
      const l = Math.hypot(...g) || 1;
      cache.set(k, (n = [g[0] / l, g[1] / l, g[2] / l]));
    }
    return n;
  };

  // the mesh follows the creases, so that they stay sharp whatever their slope
  for (const c of d.creases) for (const o of [-0.012, 0, 0.012]) m.split((x, _y, z) => c(x, z) - o, (_t, x, y, z) => Math.abs(y) > hw * 0.8 && Math.abs(c(x, z) - o) < 0.09);

  // ---- wheel arches: the skin inside the arch circle is removed
  const nearW = (X: number) => (Math.abs(X - Xf) < Math.abs(X - Xr) ? Xf : Xr);
  const dArch: Field = (X, _y, z) => Math.hypot(X - nearW(X), z - wr) - archR;
  const outer = (_t: number, _x: number, y: number) => Math.abs(y) > ht - 0.2;
  m.split(dArch, outer);
  m.split((_x, y) => Math.abs(y) - ht + 0.2, (_t, x, _y, z) => z < d.clear + 0.05 && dArch(x, 0, z) < 0.06);
  m.mark(T.CUT, (x, y, z) => Math.abs(y) > ht - 0.2 && dArch(x, y, z) < 0);
  // plastic lower edge; SUVs carry cladding round the arches
  const clad = look ? (look.cladding ?? 0) : suv ? 0.055 : 0;
  const sill = d.clear + (suv ? (look ? 0.09 : 0.13) : van ? 0.1 : 0.05);
  m.split((_x, _y, z) => z - sill, (t) => t === T.SKIN);
  m.mark(T.PLASTIC, (_x, _y, z, o) => o === T.SKIN && z < sill);
  // open from below, between the sills and the bumpers: there is the floor with all that hangs under it
  const open: Field = (x, y, z) => Math.max(f(x, y, d.clear + 0.22) + 0.13, z - d.clear - 0.045, x > Xf ? Math.abs(y) - trayWidth(d) + 0.012 : -1);
  m.split(open, (t, _x, _y, z) => t === T.PLASTIC && z < d.clear + 0.05);
  m.mark(T.CUT, (x, y, z, o) => o === T.PLASTIC && open(x, y, z) < 0);
  if (clad) {
    m.split((x, y, z) => dArch(x, y, z) - clad, (t, _x, y) => t === T.SKIN && Math.abs(y) > hw * 0.75);
    m.mark(T.PLASTIC, (x, y, z, o) => o === T.SKIN && Math.abs(y) > hw * 0.75 && dArch(x, y, z) < clad);
  }

  // ---- windows
  const dTop: Field = (X, y, z) => (z - d.top(X, Math.abs(y))) / Math.hypot(1, d.topSlope(X, Math.abs(y)));
  const inset: Field = (X, y, z) => d.side(X, z) - Math.abs(y);
  const { slant } = d;
  const sideWin: Field = (X, y, z) => {
    let q = smax(d.belt(X) + 0.014 - z, dTop(X, y, z) + (van ? 0.13 : look ? 0.06 : 0.075), 0.03);
    q = smax(q, (van ? d.Xb + 0.08 : d.Xd + slant * (z - d.belt(X))) - X, 0.07);
    // the lower rear corner swept up
    if (d.kink) q = smax(q, (d.Xd + 0.02 + d.kink * 0.3 - (z - d.belt(X)) * 1.5 - X) / 1.8, 0.03);
    return smax(q, X - (d.cowl[0] - (van ? 0.42 : 0.3)), 0.03);
  };
  const isSide = (_t: number, x: number, y: number, z: number) => Math.abs(y) > hw * 0.5 && Math.abs(normal(x, y, z)[1]) > 0.45;
  const cut = (g: Field, use: (t: number, x: number, y: number, z: number) => boolean, band: number, tagIn: number, tagBand: number) => {
    const sel = (t: number, x: number, y: number, z: number) => (t === T.SKIN || t === tagIn || t === tagBand) && use(t, x, y, z);
    m.split(g, sel);
    if (band) m.split((x, y, z) => g(x, y, z) + band, sel);
    m.mark(tagBand, (x, y, z, o) => o === T.SKIN && use(o, x, y, z) && g(x, y, z) < 0);
    if (band) m.mark(tagIn, (x, y, z, o) => o === tagBand && use(o, x, y, z) && g(x, y, z) < -band);
  };
  cut(sideWin, isSide, 0.014, T.GLASS, T.SEAL);
  if (look?.win?.trim) {
    const { trim, trimAll } = look.win;
    m.mark(trim === 'chrome' ? T.CHROME : T.SATIN, (x, y, z, o) => o === T.SEAL && isSide(o, x, y, z) && sideWin(x, y, z) > -0.0139 && (trimAll || z < d.belt(x) + 0.035));
  }
  // pillars between the side windows in gloss black
  const pillars: Array<[number, number]> = van ? [] : [[d.Xb, 0.045]];
  if (!van && d.Xd < d.Xc - 0.15) pillars.push([d.Xc, 0.03]);
  for (const [xp, w] of pillars) {
    const g: Field = (X, _y, z) => Math.abs(X - xp + 0.12 * (z - d.belt(X))) - w;
    m.split(g, (t) => t === T.GLASS);
    m.mark(T.SEAL, (x, y, z, o) => o === T.GLASS && isSide(o, x, y, z) && g(x, y, z) < 0);
  }
  // privacy glass behind the B-pillar
  m.mark(T.PRIVACY, (x, y, z, o) => o === T.GLASS && isSide(o, x, y, z) && x < d.Xb && (suv || style === 'kombi'));
  // windscreen
  const screen: Field = (X, y, z) => {
    const s = d.shift(X, y);
    return smax(smax(s - d.cowl[0] + 0.02, d.header[0] + 0.02 - s, 0.02), (van ? 0.075 : 0.07) - inset(X, y, z), 0.09);
  };
  cut(screen, (_t, x, y, z) => x > d.header[0] - 0.4 && normal(x, y, z)[2] > 0.25, 0.028, T.GLASS, T.SEAL);
  // rear screen
  if (!van) {
    const rear: Field = d.upright
      ? (X, y, z) => smax(smax(d.deck[1] + 0.03 - z, z - d.roofEnd[1] + 0.055, 0.02), 0.1 - inset(X, y, z), 0.1)
      : (X, y, z) => {
          const s = d.shift(X, y);
          return smax(smax(d.deck[0] + 0.05 - s, s - d.roofEnd[0] + 0.03, 0.02), 0.1 - inset(X, y, z), 0.12);
        };
    const useR = d.upright ? (_t: number, x: number, y: number, z: number) => x < d.roofEnd[0] + 0.12 && normal(x, y, z)[0] < -0.35 : (_t: number, x: number, y: number, z: number) => x < d.roofEnd[0] + 0.2 && normal(x, y, z)[2] > 0.3;
    cut(rear, useR, 0.025, T.GLASS, T.SEAL);
  }

  // ---- lamps: w runs along the surface from the centre line round the corner
  const wF = (X: number, y: number) => Math.abs(y) + 0.9 * Math.max(0, L - X);
  const wR = (X: number, y: number) => Math.abs(y) + 0.9 * Math.max(0, X);
  const isFront = (_t: number, x: number) => x > L - 0.62;
  const isRear = (_t: number, x: number) => x < 0.6;
  const fresh = (t: number) => t === T.SKIN || t === T.PLASTIC;
  const st = d.pick(3, 1);
  const hz = look ? 0 : suv ? 0.045 * H : van ? 0 : 0.02 * H;
  const w0 = van ? 0.5 : [0.47, 0.5, 0.44][st];
  const w1 = van ? 1.08 : [1.2, 1.12, 1.24][st];
  const guideUp = st === 1;
  const gs = van ? 1 : d.pick(2, 2);
  const lo = d.clear;
  // along the bumper, measured from the face on the centre line at the same height
  const wf = (X: number, y: number, z: number) => Math.abs(y) + 0.9 * Math.max(0, d.faceF(z) - X);
  const wr2 = (X: number, y: number, z: number) => Math.abs(y) + 0.9 * Math.max(0, X - d.faceR(z));
  if (look) {
    const SPAN = 0.075; // longer than any edge of the grid
    const FIN: Record<Finish, number> = { gloss: T.GLOSS, chrome: T.CHROME, satin: T.SATIN, trim: T.PLASTIC, paint: T.SKIN };
    const dress = (end: 1 | -1) => {
      const W = end > 0 ? wf : wr2;
      const near = (x: number, y: number, z: number) => (end > 0 ? isFront(0, x) : isRear(0, x)) && (z < d.belt(x) + 0.16 || Math.abs(y) < 0.6);
      /** Cut the skin along straight strokes: every outline is a crisp edge however thin the shape. */
      const stroke = (a: Pt, b: Pt, off: number, use: (t: number) => boolean) => {
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const [nx, nz] = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
        m.split((x, y, z) => (W(x, y, z) - a[0]) * nx + (z - a[1]) * nz - off, (t, x, y, z) => use(t) && near(x, y, z) && segDist(W(x, y, z), z, a, b) < SPAN + Math.abs(off));
      };
      const region = (poly: Pt[], tag: number, use: (t: number) => boolean) => {
        poly.forEach((p, i) => stroke(p, poly[(i + 1) % poly.length], 0, use));
        m.mark(tag, (x, y, z, o) => use(o) && near(x, y, z) && polyDist(poly, W(x, y, z), z) < 0);
      };
      const line = (l: Line, tag: number, use: (t: number) => boolean) => {
        for (let i = 1; i < l.pts.length; i++) for (const o of [-l.t / 2, l.t / 2]) stroke(l.pts[i - 1], l.pts[i], o, use);
        m.mark(tag, (x, y, z, o) => use(o) && near(x, y, z) && lineDist(l, W(x, y, z), z) < 0.0005);
      };
      if (end > 0) {
        for (const g of look.grilles) {
          const poly = fillet(g.poly, g.r ?? 0);
          region(poly, FIN[g.frame ?? 'gloss'], fresh);
          const own = (t: number) => t === FIN[g.frame ?? 'gloss'];
          const fw = g.frameW ?? 0.01;
          const G: Field = (x, y, z) => polyDist(poly, W(x, y, z), z) + fw;
          const inG = (t: number, x: number, y: number, z: number) => own(t) && near(x, y, z) && G(x, y, z) < SPAN;
          m.split(G, inG);
          m.mark(T.GRILLE, (x, y, z, o) => inG(o, x, y, z) && G(x, y, z) < 0);
          if (!g.bars) continue;
          const pitch = g.pitch ?? 0.036;
          const [x0, x1] = [Math.max(0, Math.min(...poly.map((p) => p[0]))), Math.max(...poly.map((p) => p[0]))];
          const [z0, z1] = [Math.min(...poly.map((p) => p[1])), Math.max(...poly.map((p) => p[1]))];
          const bar = g.barFinish ? T.BAR : T.SLAT;
          // bars as families of parallel strips u = k·pitch
          const fams: Array<[(w: number, z: number) => number, number, number, number]> =
            g.bars === 'h'
              ? [[(_w, z) => z, z0, z1, 0.4]]
              : g.bars === 'v'
                ? [[(w) => w, x0, x1, 0.36]]
                : [
                    [(w, z) => 0.6 * w + 0.8 * z, 0.6 * x0 + 0.8 * z0, 0.6 * x1 + 0.8 * z1, 0.2],
                    [(w, z) => 0.8 * z - 0.6 * w, 0.8 * z0 - 0.6 * x1, 0.8 * z1 - 0.6 * x0, 0.2],
                  ];
          const inside = (t: number, x: number, y: number, z: number) => (t === T.GRILLE || t === bar) && near(x, y, z) && polyDist(poly, W(x, y, z), z) < 0.02;
          for (const [u, a, b, k] of fams) {
            for (let q = Math.floor(a / pitch) * pitch; q < b + pitch; q += pitch)
              for (const e of [-k / 2, k / 2]) m.split((x, y, z) => u(W(x, y, z), z) - q - e * pitch, (t, x, y, z) => inside(t, x, y, z) && Math.abs(u(W(x, y, z), z) - q) < SPAN);
            m.mark(bar, (x, y, z, o) => {
              if (o !== T.GRILLE || !inside(o, x, y, z)) return false;
              const c = u(W(x, y, z), z) / pitch;
              return Math.abs(c - Math.round(c)) < k / 2;
            });
          }
        }
        for (const c of look.cells ?? []) line(c, T.DRL, (t) => t === T.GRILLE || t === T.SLAT || t === T.BAR || t === T.GLOSS || t === T.DRL);
        for (const p of look.panels ?? []) region(fillet(p.poly, p.r ?? 0), FIN[p.finish], (t) => fresh(t) || t === T.GRILLE || t === T.GLOSS);
        const lamp = fillet(look.head.poly, look.head.r ?? 0);
        region(lamp, T.LAMP, fresh);
        for (const l of look.head.drl) line(l, T.DRL, (t) => t === T.LAMP || t === T.IND || t === T.DRL);
      } else {
        for (const p of look.rearPanels ?? []) region(fillet(p.poly, p.r ?? 0), FIN[p.finish], fresh);
        for (const p of look.tail.polys) region(fillet(p, look.tail.r ?? 0), T.TAIL, fresh);
        for (const l of look.tail.led) line(l, T.TAILLED, (t) => t === T.TAIL || t === T.TAILLED);
        for (const l of look.tail.rev ?? []) line(l, T.REV, (t) => t === T.TAIL);
      }
    };
    m.within(L - 0.7, L + 1, () => dress(1));
    m.within(-1, 0.7, () => dress(-1));
  } else {
    const head: Field = (X, y, z) => {
      const w = wF(X, y);
      const t = (w - w0) / (w1 - w0);
      const lo = van ? H * (0.375 + 0.03 * t) : H * ([0.425, 0.415, 0.44][st] + [0.05, 0.035, 0.045][st] * t) + hz;
      const up = van ? H * (0.455 + 0.035 * t) : H * ([0.487, 0.495, 0.488][st] + [0.05, 0.045, 0.05][st] * t) + hz;
      return smax(smax(w0 + 0.25 * (up - z) - w, w - w1 + 0.4 * (z - lo), 0.02), smax(lo - z, z - up, 0.01), 0.03);
    };
    m.split(head, (t, x) => t === T.SKIN && isFront(t, x));
    m.mark(T.LAMP, (x, y, z, o) => o === T.SKIN && isFront(o, x) && head(x, y, z) < 0);
    // light guide along the lower (or upper) contour
    const drl: Field = (X, y, z) => {
      const h = head(X, y, z);
      const w = wF(X, y);
      const t = (w - w0) / (w1 - w0);
      const midZ = van ? H * (0.415 + 0.0325 * t) : H * ([0.456, 0.455, 0.464][st] + 0.048 * t) + hz;
      const band = Math.abs(h + 0.017) - 0.0065;
      return Math.max(band, guideUp ? midZ + 0.006 - z : z - midZ + 0.006);
    };
    m.split((x, y, z) => head(x, y, z) + 0.0235, (t) => t === T.LAMP);
    m.split((x, y, z) => head(x, y, z) + 0.0105, (t) => t === T.LAMP);
    m.split(drl, (t) => t === T.LAMP);
    m.mark(T.DRL, (x, y, z, o) => o === T.LAMP && drl(x, y, z) < 0);
    m.split((x, y) => wF(x, y) - (w1 - 0.13), (t) => t === T.LAMP);
    m.mark(T.IND, (x, y, z, o) => o === T.LAMP && wF(x, y) > w1 - 0.13 && head(x, y, z) < -0.0235);

    // grille and intakes
    const box = (cy: number, a: number, z0: number, z1: number, r = 0.03): Field => (_x, y, z) => smax(Math.abs(Math.abs(y) - cy) - a, smax(z0 - z, z - z1, 0.01), r);
    const grilles: Array<{ g: Field; pitch: number }> = [];
    if (gs === 0) {
      grilles.push({ g: box(0, w0 - 0.035, H * 0.44 + hz, H * 0.482 + hz, 0.02), pitch: 0.02 });
      grilles.push({ g: (x, y, z) => smax(Math.abs(y) - 0.62 + 0.5 * (z - lo), smax(lo + 0.075 - z, z - lo - 0.2 - hz * 0.6, 0.01), 0.04), pitch: 0.03 });
    } else {
      grilles.push({ g: (x, y, z) => smax(Math.abs(y) - 0.4 + (van ? 0 : 0.35) * Math.abs(z - H * 0.43 - hz), smax(H * (van ? 0.33 : 0.335) + hz - z, z - H * (van ? 0.45 : 0.485) - hz, 0.01), 0.05), pitch: 0.036 });
      grilles.push({ g: (x, y, z) => smax(Math.abs(y) - 0.55 + 0.4 * (z - lo), smax(lo + 0.07 - z, z - lo - 0.15 - hz * 0.5, 0.01), 0.03), pitch: 0.03 });
    }
    grilles.push({ g: (x, y, z) => smax(Math.abs(wF(x, y) - 0.86) - 0.1 - 0.25 * (z - lo - 0.12), smax(lo + 0.1 - z, z - lo - 0.23 - hz * 0.5, 0.01), 0.05), pitch: 0 });
    for (const { g, pitch } of grilles) {
      const use = (t: number, x: number) => fresh(t) && isFront(t, x);
      m.split(g, use);
      m.split((x, y, z) => g(x, y, z) + 0.012, use);
      m.mark(T.GLOSS, (x, y, z, o) => fresh(o) && isFront(o, x) && g(x, y, z) < 0);
      m.mark(T.GRILLE, (x, y, z, o) => o === T.GLOSS && isFront(o, x) && g(x, y, z) < -0.012);
      if (pitch) {
        const s: Field = (_x, _y, z) => Math.abs((((z / pitch) % 1) + 1) % 1 - 0.5) * pitch - pitch * 0.2;
        // the saw-tooth needs a cut per edge to resolve slats thinner than the grid
        for (let z = Math.floor((lo - 0.05) / pitch) * pitch; z < H * 0.6; z += pitch)
          for (const e of [0.3, 0.7]) m.split((_x, _y, q) => q - z - e * pitch, (t, x, y, q) => t === T.GRILLE && Math.abs(q - z) < 0.12 && g(x, y, q) < 0.02);
        m.mark(T.SLAT, (x, y, z, o) => o === T.GRILLE && g(x, y, z) < 0 && s(x, y, z) < 0);
      }
    }

    // tail lamps
    const tz0 = van ? 0.4 : d.upright ? (suv ? 0.545 : 0.53) : 0.565;
    const tz1 = van ? 0.62 : d.upright ? (suv ? 0.625 : 0.625) : 0.655;
    const tw0 = van ? hw - 0.13 : [0.4, 0.34, 0.5][st];
    const tw1 = van ? hw + 0.14 : [1.08, 1.12, 1.02][st];
    const tail: Field = (X, y, z) => {
      const w = wR(X, y);
      const t = van ? 0 : (w - tw0) / (tw1 - tw0);
      return smax(smax(tw0 + 0.35 * (H * tz1 - z) * (van ? 0 : 1) - w, w - tw1, 0.02), smax(H * (tz0 + 0.012 * t) - z, z - H * (tz1 + 0.012 * t), 0.01), 0.03);
    };
    m.split(tail, (t, x) => t === T.SKIN && isRear(t, x));
    m.mark(T.TAIL, (x, y, z, o) => o === T.SKIN && isRear(o, x) && tail(x, y, z) < 0);
    const led: Field = (X, y, z) => Math.abs(tail(X, y, z) + 0.02) - 0.006;
    m.split((x, y, z) => tail(x, y, z) + 0.026, (t) => t === T.TAIL);
    m.split((x, y, z) => tail(x, y, z) + 0.014, (t) => t === T.TAIL);
    m.mark(T.TAILLED, (x, y, z, o) => o === T.TAIL && led(x, y, z) < 0);
    // reversing / indicator strip in the inner field
    const strip: Field = (X, y, z) => Math.max(Math.abs(z - H * (tz0 + (tz1 - tz0) * 0.42)) - 0.011, tail(X, y, z) + 0.036);
    m.split((_x, _y, z) => z - H * (tz0 + (tz1 - tz0) * 0.42) - 0.011, (t) => t === T.TAIL);
    m.split((_x, _y, z) => z - H * (tz0 + (tz1 - tz0) * 0.42) + 0.011, (t) => t === T.TAIL);
    m.mark(T.REV, (x, y, z, o) => o === T.TAIL && strip(x, y, z) < 0);
  }
  // rear valance and reflectors
  const val: Field = (_x, y, z) => smax(z - lo - (look?.valance ?? 0.15 + (suv ? 0.05 : 0)), Math.abs(y) - (look ? 0.72 : 0.66), 0.05);
  m.split(val, (t, x) => t === T.SKIN && isRear(t, x) && x < 0.3);
  m.mark(T.PLASTIC, (x, y, z, o) => o === T.SKIN && x < 0.3 && val(x, y, z) < 0);
  const zRefl = lo + Math.max(0.185, (look?.valance ?? 0) + 0.02);
  const inRefl = (y: number, z: number) => z > zRefl && z < zRefl + 0.03 && Math.abs(y) > 0.6 && Math.abs(y) < 0.76;
  const useRefl = (t: number, x: number) => t === T.SKIN && x < 0.3;
  for (const e of [0, 0.03]) m.split((_x, _y, z) => z - zRefl - e, useRefl);
  for (const e of [0.6, 0.76]) m.split((_x, y) => Math.abs(y) - e, (t, x, _y, z) => useRefl(t, x) && Math.abs(z - zRefl - 0.015) < 0.04);
  m.mark(T.TAIL, (x, y, z, o) => o === T.SKIN && x < 0.3 && inRefl(y, z));

  // ---- shut lines
  const GAP = 0.003;
  const seam = (g: Field, use: (t: number, x: number, y: number, z: number) => boolean, w = GAP) => {
    const sel = (t: number, x: number, y: number, z: number) => (t === T.SKIN || t === T.PLASTIC) && use(t, x, y, z);
    m.split((x, y, z) => g(x, y, z) - w, sel);
    m.split((x, y, z) => g(x, y, z) + w, sel);
    m.mark(T.SEAM, (x, y, z, o) => sel(o, x, y, z) && Math.abs(g(x, y, z)) < w);
  };
  const Xh = Math.min(Xf - archR - 0.085, d.cowl[0] - 0.2);
  const zSill = sill + (van ? 0.02 : 0.055);
  const frame: Field = (X, y, z) => dTop(X, y, z) + (van ? 0.07 : look ? 0.036 : 0.048);
  const xBs = van ? d.Xb : d.Xb;
  /** Outlines of the parts that can come off (< 0 inside). */
  const part: Partial<Record<LooseKey | 'doorF' | 'doorR', Field>> = {};
  const door1: Field = (X, y, z) => smax(smax(X - Xh, xBs - 0.12 * Math.max(0, z - d.belt(X)) - X, 0.03), smax(zSill - z, frame(X, y, z), 0.03), 0.07);
  seam(door1, isSide);
  part.doorF = door1;
  if (van) {
    const slide: Field = (X, y, z) => smax(Math.abs(X - (d.Xb - 0.68)) - 0.64, smax(zSill - z, z - H * 0.86, 0.03), 0.06);
    seam(slide, isSide);
    seam((_x, _y, z) => z - H * 0.545, (t, x, y, z) => isSide(t, x, y, z) && x < d.Xb - 1.32 && x > 0.12, 0.006);
    // rear wing doors
    seam((_x, y) => y, (_t, x, _y, z) => x < 0.3 && z > H * 0.3, 0.003);
    seam((_x, y, z) => smax(Math.abs(y) - hw + 0.14, smax(H * 0.3 - z, z - H * 0.93, 0.03), 0.05), (_t, x) => x < 0.3, 0.003);
  } else if (style !== 'city') {
    const Xe = pillars.length > 1 ? d.Xc : d.Xd - (look ? 0.03 : 0.045);
    const door2: Field = (X, y, z) => {
      const q = smax(smax(Xe + slant * (z - d.belt(X)) * (z > d.belt(X) ? 1 : 0.15) - X, X - d.Xb + 0.12 * Math.max(0, z - d.belt(X)), 0.03), smax(zSill - z, frame(X, y, z), 0.03), 0.07);
      return smax(q, archR + 0.06 - Math.hypot(X - Xr, z - wr), 0.05);
    };
    seam(door2, isSide);
    part.doorR = door2;
  }
  // fuel flap (right side), bonnet, bumpers, tailgate
  seam((X, _y, z) => smax(Math.abs(X - Xr + (van ? 0.58 : 0.1)) - 0.075, Math.abs(z - d.belt(Xr) + (van ? 0.2 : 0.17)) - 0.075, 0.05), (t, x, y, z) => y < 0 && isSide(t, x, y, z), 0.0018);
  const bonnet: Field = (X, y, z) => {
    const u = Math.abs(y) / 0.75;
    return smax(smax(0.085 - inset(X, y, z), d.cowl[0] + 0.02 - d.shift(X, y), 0.05), X - (L - (van ? 0.13 : 0.135) - 0.16 * u * u), 0.06);
  };
  seam(bonnet, (_t, x, y, z) => x > d.cowl[0] - 0.35 && normal(x, y, z)[2] > 0.35);
  part.bonnet = bonnet;
  const zBr = look ? Math.min(H * 0.46, look.tail.polys[0].reduce((q, p) => Math.min(q, p[1]), 9) - 0.06) : H * (van ? 0.3 : 0.45);
  if (look) {
    // bumper joints: from the lamp down to the wheel arch
    const joint = (X0: number, z0: number, axle: number, s: 1 | -1) => {
      const a = 0.62; // where the joint meets the arch
      const X1 = axle + s * archR * Math.cos(a);
      const z1 = wr + archR * Math.sin(a);
      const l = Math.hypot(X1 - X0, z1 - z0);
      return (X: number, z: number) => ((X - X0) * (z1 - z0) - (z - z0) * (X1 - X0)) / l;
    };
    const wm = Math.max(...look.head.poly.map((p) => p[0])) - 0.07;
    let zl = Math.min(...look.head.poly.map((p) => p[1]));
    while (polyDist(look.head.poly, wm, zl) > 0 && zl < H) zl += 0.004;
    let Xl = L - 0.1;
    while (Xl > Xf + archR && wf(Xl, d.side(Xl, zl), zl) < wm) Xl -= 0.005;
    const jf = joint(Xl, zl, Xf, 1);
    const [gf, wide] = [Math.sign(jf(L, lo + 0.1)), Math.max(...look.head.poly.map((p) => p[0]))];
    // under the lamps back to the joint; between them up to the bonnet
    part.bumperF = (X, y, z) => Math.max(z < zl || wf(X, y, z) < wide - 0.12 ? -1 : 1, -gf * jf(X, Math.min(z, zl)), Xf + archR * 0.6 - X, -bonnet(X, y, z));
    seam((X, _y, z) => jf(X, z), (t, x, y, z) => isSide(t, x, y, z) && x > Xf && x < Xl + 0.02 && z < zl + 0.02);
    const Xt = Math.min(0.42, Xr - archR - 0.12);
    const jr = joint(Xt, zBr, Xr, -1);
    const gr = Math.sign(jr(0, lo + 0.1));
    part.bumperR = (X, _y, z) => Math.max(z - zBr, X < Xt ? -1 : -gr * jr(X, z), X - Xr + archR * 0.6);
    seam((_x, _y, z) => z - zBr, (_t, x) => x < Xt);
    seam((X, _y, z) => jr(X, z), (t, x, y, z) => isSide(t, x, y, z) && x >= Xt && x < Xr);
  } else {
    const zBf = H * (van ? 0.365 : 0.452) + hz;
    part.bumperF = (X, _y, z) => Math.max(z - zBf, Xf + archR - 0.05 - X);
    part.bumperR = (X, _y, z) => Math.max(z - zBr, X - Xr + archR - 0.05);
    seam((_x, _y, z) => z - zBf, (_t, x, y) => x > Xf + archR - 0.05 && wF(x, y) > w1 - 0.1);
    seam((_x, _y, z) => z - zBr, (_t, x) => x < Xr - archR + 0.05);
  }
  if (!van) {
    const gate: Field = d.upright
      ? (X, y, z) => smax(smax(Math.abs(y) - (d.side(X, z) - (z > d.deck[1] - 0.05 ? 0.045 : 0.1)), z - d.roofEnd[1] + 0.012, 0.05), zBr - 0.0 - z, 0.05)
      : (X, y, z) => smax(smax(0.09 - inset(X, y, z), d.shift(X, y) - d.deck[0] - 0.02, 0.05), zBr - z, 0.05);
    part.gate = (X, y, z) => Math.max(gate(X, y, z), X - (d.upright ? d.roofEnd[0] + 0.15 : d.deck[0] + 0.5));
    seam(gate, (_t, x, y, z) => x < d.deck[0] + 0.5 && (d.upright ? normal(x, y, z)[0] < -0.4 : x < 0.35 || normal(x, y, z)[2] > 0.5));
  }

  // ---- collect the skin
  extract(m, [T.SKIN], normal, 0, S('paint'));
  extract(m, [T.PLASTIC, T.TRIM], normal, 0, S('trim'));
  extract(m, [T.SEAM], normal, -0.003, S('seam'));
  extract(m, [T.SEAL], normal, -0.002, S('seal'));
  extract(m, [T.GLOSS], normal, -0.002, S('gloss'));
  extract(m, [T.CHROME], normal, 0.002, S('chrome'));
  extract(m, [T.SATIN], normal, 0.001, S('satin'));
  const barMat = look?.grilles.find((g) => g.barFinish)?.barFinish ?? 'satin';
  extract(m, [T.BAR], normal, -0.008, S(barMat));
  walls(m, [T.BAR], (x, y, z) => normal(x, y, z).map((c) => -c) as [number, number, number], 0.008, 0.03, S('slat'));
  extract(m, [T.GLASS], normal, -0.005, S('glass'));
  extract(m, [T.PRIVACY], normal, -0.005, S('privacy'));
  const lampTags = [T.LAMP, T.DRL, T.IND];
  extract(m, lampTags, normal, 0.001, S('lens'));
  extract(m, lampTags, normal, -0.055, S('lampBase'));
  walls(m, lampTags, normal, 0, -0.055, S('gloss'));
  extract(m, [T.DRL], normal, -0.02, S('drl'));
  walls(m, [T.DRL], (x, y, z) => normal(x, y, z).map((c) => -c) as [number, number, number], 0.02, 0.05, S('lampBase'));
  extract(m, [T.IND], normal, -0.03, S('indicator'));
  const tl = [T.TAIL, T.TAILLED, T.REV];
  extract(m, tl, normal, 0.002, S('tailLens'));
  extract(m, tl, normal, -0.03, S('tailBase'));
  walls(m, tl, normal, 0.002, -0.03, S('tailBase'));
  extract(m, [T.TAILLED], normal, -0.008, S('tailLed'));
  extract(m, [T.REV], normal, -0.01, S('chrome'));
  extract(m, [T.GRILLE, T.SLAT, T.BAR], normal, -0.05, S('dark'));
  walls(m, [T.GRILLE, T.SLAT, T.BAR], normal, 0, -0.05, S('dark'));
  extract(m, [T.SLAT], normal, -0.012, S('slat'));
  walls(m, [T.SLAT], (x, y, z) => normal(x, y, z).map((c) => -c) as [number, number, number], 0.012, 0.03, S('slat'));

  // ---- added parts
  const add = (mat: MatName, g0: THREE.BufferGeometry, M = new THREE.Matrix4()) => {
    const g = g0.index ? g0 : g0.clone();
    const s = S(mat);
    const k = s.pos.length / 3;
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const N3 = new THREE.Matrix3().getNormalMatrix(M);
    const a = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      a.fromBufferAttribute(p as THREE.BufferAttribute, i).applyMatrix4(M);
      s.pos.push(a.x, a.y, a.z);
      a.fromBufferAttribute(n as THREE.BufferAttribute, i).applyMatrix3(N3).normalize();
      s.nrm.push(a.x, a.y, a.z);
    }
    const flip = M.determinant() < 0;
    const ix = g.index ? Array.from(g.index.array) : Array.from({ length: p.count }, (_, i) => i);
    for (let i = 0; i < ix.length; i += 3) s.idx.push(k + ix[i], k + ix[i + (flip ? 2 : 1)], k + ix[i + (flip ? 1 : 2)]);
  };
  const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
  const tube = (pts: Array<[number, number, number]>, r: number, seg = 24) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), seg, r, 6);
  /** Surface X at (y, z) seen from the front (+1) / rear (−1). */
  const faceX = (y: number, z: number, end: 1 | -1) => {
    let a = end > 0 ? L + 0.1 : -0.1;
    for (let k = 0; k < 40; k++) {
      const q = f(a, y, z);
      if (q < 5e-4) break;
      a -= end * Math.min(0.05, q * 0.8);
    }
    return a;
  };

  // wheel housings: painted lip, black liner
  for (const w of [Xr, Xf])
    for (const sg of [1, -1]) {
      const n = 40;
      const a0 = Math.asin(Math.max(-0.95, (d.clear - wr) / archR));
      const ring: Array<[number, number, number]> = [];
      for (let i = 0; i <= n; i++) {
        const a = a0 + ((Math.PI - 2 * a0) * i) / n;
        const X = w + archR * Math.cos(a);
        const z = wr + archR * Math.sin(a);
        let y = d.side(X, z);
        while (f(X, y, z) > 0.001 && y > ht) y -= 0.004; // bumper corners curve away
        ring.push([X, y, z]);
      }
      const yi = ht - 0.19;
      for (const [mat, from, to] of [
        [suv ? 'trim' : 'paint', 0, 0.022],
        ['dark', 0.022, 9],
      ] as Array<[MatName, number, number]>) {
        const s = S(mat);
        const k = s.pos.length / 3;
        ring.forEach(([X, y, z]) => {
          for (const o of [from, to]) {
            s.pos.push(X, sg * Math.max(yi, y - o), z);
            s.nrm.push((w - X) / archR, 0, (wr - z) / archR);
          }
        });
        for (let i = 0; i < n; i++) {
          const q = k + 2 * i;
          if (sg > 0) s.idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2);
          else s.idx.push(q, q + 2, q + 1, q + 1, q + 2, q + 3);
        }
      }
      const s = S('dark');
      const k = s.pos.length / 3;
      s.pos.push(w, sg * yi, d.clear + 0.02);
      s.nrm.push(0, sg, 0);
      ring.forEach(([X, , z]) => (s.pos.push(X, sg * yi, z), s.nrm.push(0, sg, 0)));
      for (let i = 0; i < n; i++) sg > 0 ? s.idx.push(k, k + i + 2, k + i + 1) : s.idx.push(k, k + i + 1, k + i + 2);
    }

  for (const sg of [1, -1]) {
    // headlamp projectors
    const zl = (t: number) => (van ? H * (0.418 + 0.03 * t) : H * ([0.459, 0.455, 0.467][st] + 0.046 * t) + hz);
    for (const [i, [w, z, r]] of (look?.head.beams ?? []).entries()) {
      let y = w;
      let X = 0;
      for (let k = 0; k < 6; k++) {
        X = faceX(y, z, 1);
        y += 0.7 * (w - wf(X, y, z));
      }
      X -= 0.03;
      add('chrome', new THREE.TorusGeometry(r + 0.003, 0.0035, 8, 28), at(X, sg * y, z, 0, Math.PI / 2, 0));
      add(i === 0 ? 'beam' : 'projector', new THREE.SphereGeometry(r, 20, 12), at(X - 0.012, sg * y, z));
    }
    for (const [k, y] of (look ? [] : van ? [0.6, 0.72] : [w0 + 0.1, w0 + 0.205]).entries()) {
      const t = (y + 0.9 * (L - faceX(y, H * 0.46 + hz, 1)) - w0) / (w1 - w0);
      const z = zl(t) + (guideUp ? -0.006 : 0.006);
      const X = faceX(y, z, 1) - 0.03;
      const r = 0.024;
      add('lampBase', new THREE.TorusGeometry(r + 0.003, 0.0035, 8, 28), at(X, sg * y, z, 0, Math.PI / 2, 0));
      add(k === 0 ? 'beam' : 'projector', new THREE.SphereGeometry(r, 20, 12), at(X - 0.012, sg * y, z));
    }
    // door mirrors
    const mx = d.cowl[0] - (van ? 0.42 : 0.36);
    const mz = d.belt(mx) + (van ? 0.14 : 0.075);
    const my = d.side(mx, mz) + (van ? 0.13 : look ? 0.1 : 0.115);
    const mh = van ? 0.13 : look ? 0.066 : 0.072;
    part[sg > 0 ? 'mirrorL' : 'mirrorR'] = (X, y, z) => Math.max(Math.abs(X - mx) - 0.11, d.side(mx, mz) + 0.004 - sg * y, mz - mh * 0.86 - 0.05 - z, z - mz - 0.2);
    add('paint', blob(0.062, look ? 0.096 : 0.108, mh, look ? 0.7 : 0.55), at(mx, sg * my, mz, 0, 0, sg * 0.12));
    add('gloss', new THREE.BoxGeometry(0.012, look ? 0.16 : 0.19, mh * 1.62), at(mx - 0.054, sg * my, mz, 0, 0, sg * 0.12));
    add('mirror', new THREE.BoxGeometry(0.004, look ? 0.142 : 0.17, mh * 1.42), at(mx - 0.062, sg * my, mz, 0, 0, sg * 0.12));
    add('gloss', blob(0.035, 0.075, 0.018, 0.8, 10), at(mx + 0.01, sg * (my - 0.09), mz - mh * 0.86, sg * 0.35));
    // handles, with the recess behind them
    for (const hx of van ? [d.Xb + 0.16, d.Xb - 0.2] : style === 'city' ? [d.Xb + 0.15] : [d.Xb + 0.14, (pillars.length > 1 ? d.Xc : d.Xd) + 0.15]) {
      const z = d.belt(hx) - (van ? 0.14 : 0.105);
      const y = d.side(hx, z);
      add('seam', blob(0.05, 0.0025, 0.022, 0.8, 8), at(hx + 0.01, sg * y, z - 0.002));
      add('paint', blob(0.1, 0.009, 0.0125, 0.6, 12), at(hx, sg * (y + 0.021), z));
      for (const e of [-0.085, 0.085]) add('paint', blob(0.014, 0.014, 0.011, 0.7, 8), at(hx + e, sg * (y + 0.009), z));
    }
    // roof rails
    const rails = look ? look.rails : suv || style === 'kombi' ? 'trim' : null;
    if (rails) {
      const pts: Array<[number, number, number]> = [];
      const xa = d.header[0] - 0.28;
      const xb = d.roofEnd[0] + 0.15;
      for (let i = 0; i <= 10; i++) {
        const X = xa + ((xb - xa) * i) / 10;
        let y = hw;
        const z0 = d.top(X, 0.5);
        while (f(X, y, z0 - 0.028) > 0 && y > 0.3) y -= 0.004;
        pts.push([X, sg * (y - 0.03), z0 + (i === 0 || i === 10 ? -0.02 : 0.018)]);
      }
      add(rails, tube(pts, 0.013, 40));
    }
  }
  // wipers, aerial, badges, plates
  for (const [y0, y1] of [
    [0.62, 0.06],
    [-0.02, -0.56],
  ]) {
    const pts: Array<[number, number, number]> = [];
    for (let i = 0; i <= 6; i++) {
      const y = y0 + ((y1 - y0) * i) / 6;
      const s = d.cowl[0] - 0.045 - 0.05 * (i / 6);
      let X = s;
      for (let k = 0; k < 8; k++) X += s - d.shift(X, y);
      pts.push([X, y, d.top(X, y) + 0.008]);
    }
    add('trim', tube(pts, 0.006));
  }
  if (!van) add('gloss', blob(0.062, 0.012, 0.026, 0.9, 10), at(d.roofEnd[0] + 0.24, 0, d.top(d.roofEnd[0] + 0.24, 0) + 0.01, 0, 0.12));
  const zb = gs === 0 ? H * 0.46 + hz : H * (van ? 0.43 : 0.452) + hz;
  const badge = (z: number, end: 1 | -1, r: number) => {
    const X = faceX(0, z, end);
    const n = new THREE.Vector3(...normal(X, 0, z));
    add('chrome', new THREE.CylinderGeometry(r * 0.94, r, 0.008, 40), new THREE.Matrix4().compose(new THREE.Vector3(X, 0, z).addScaledVector(n, 0.006), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n), new THREE.Vector3(1, 1, 1)));
  };
  if (!look) badge(zb, 1, 0.042);
  else {
    if (look.badge[0]) badge(look.badge[0], 1, 0.046);
    if (look.badge[1]) badge(look.badge[1], -1, 0.04);
  }
  const zbr = van ? H * 0.5 : d.upright ? d.deck[1] - 0.05 : d.deck[1] - 0.1;
  if (!van && !look) add('chrome', new THREE.CylinderGeometry(0.036, 0.036, 0.012, 32), at(faceX(0, zbr, -1) - 0.002, 0, zbr, 0, 0, Math.PI / 2));
  const zpf = look ? look.plate[0] : gs === 0 ? H * 0.375 + hz * 0.6 : lo + (van ? 0.2 : 0.205) + hz * 0.6;
  const zpr = look ? look.plate[1] : van ? H * 0.36 : H * (d.upright ? 0.475 : 0.5) + 0.03;
  const plates: Array<[number, number, boolean]> = [[faceX(0, zpf, 1) + 0.012, zpf, true], [Math.min(faceX(0, zpr, -1), faceX(0, zpr + 0.05, -1)) - 0.008, zpr, false]];
  for (const [X, z, front] of plates) {
    plateFaces.push({ X, z, front });
  }

  // ---- interior
  const yS = Math.min(0.38, hw - 0.52);
  const zc = d.clear + (van ? 0.42 : suv ? 0.3 : 0.16);
  const seat = (X: number, y: number, w: number, low = zc + 0.02) => {
    add('seat', new RoundedBoxGeometry(0.5, w, zc + 0.18 - low, 4, 0.05), at(X, y, (zc + 0.18 + low) / 2, 0, -0.1));
    add('seat', new RoundedBoxGeometry(0.14, w, 0.6, 4, 0.06), at(X - 0.31, y, zc + 0.42, 0, -0.32));
  };
  const xs = d.Xb + 0.32;
  for (const y of [yS, -yS]) {
    seat(xs, y, 0.48);
    add('seat', new RoundedBoxGeometry(0.09, 0.26, 0.17, 4, 0.04), at(xs - 0.46, y, zc + 0.83, 0, -0.2));
    for (const e of [-0.05, 0.05]) add('chrome', new THREE.CylinderGeometry(0.006, 0.006, 0.14, 8), at(xs - 0.445, y + e, zc + 0.73, Math.PI / 2 - 0.0, 0, 0));
  }
  if (!van) {
    const xr = Math.max(Xr + 0.2, xs - 1.0);
    // the floor rises under the back seat, where the tank is
    seat(xr, 0, 2 * (hw - 0.24), Math.max(zc + 0.02, d.clear + 0.25));
    for (const y of [yS, -yS]) add('seat', new RoundedBoxGeometry(0.08, 0.24, 0.13, 4, 0.04), at(xr - 0.42, y, zc + 0.78, 0, -0.2));
    // parcel shelf
    const zsb = d.belt(Xr) - 0.06;
    let xs0 = 0.1;
    while (xs0 < xr - 0.7 && (d.f(xs0, 0, zsb) > -0.06 || d.f(xs0, hw - 0.25, zsb) > -0.06)) xs0 += 0.02;
    add('interior', new THREE.BoxGeometry(Math.max(0.2, xr - 0.5 - xs0), 2 * (hw - 0.25), 0.02), at((xr - 0.5 + xs0) / 2, 0, zsb));
  } else add('interior', new THREE.BoxGeometry(0.03, 2 * (hw - 0.16), H - 0.55), at(d.Xb - 0.25, 0, H / 2 + 0.12));
  const xd = d.cowl[0] - (van ? 0.42 : 0.33);
  const zd = Math.min(d.belt(xd), d.cowl[1]) - 0.1;
  add('interior', new RoundedBoxGeometry(0.52, 2 * (hw - 0.13), 0.24, 4, 0.08), at(xd, 0, zd));
  add('interior', blob(0.14, 0.2, 0.05), at(xd - 0.16, yS, zd + 0.13));
  add('gloss', new RoundedBoxGeometry(0.02, 0.27, 0.15, 3, 0.008), at(xd - 0.27, 0, zd + 0.13, 0, -0.15));
  // the console sits on the tunnel
  const zk = Math.max(zc - 0.1, d.clear + 0.262);
  add('interior', new RoundedBoxGeometry(0.9, 0.2, zc + 0.2 - zk, 4, 0.045), at(xs - 0.1, 0, (zc + 0.2 + zk) / 2));
  const tilt = van ? 0.75 : 0.42;
  const xw = xd - 0.42;
  add('interior', new THREE.TorusGeometry(0.185, 0.016, 12, 48), at(xw, yS, zd + 0.08, 0, Math.PI / 2 + tilt, 0));
  add('interior', blob(0.03, 0.075, 0.06), at(xw + 0.02, yS, zd + 0.075, 0, tilt));
  add('interior', new RoundedBoxGeometry(0.02, 0.34, 0.03, 2, 0.008), at(xw + 0.01, yS, zd + 0.08, 0, tilt));
  add('interior', new THREE.CylinderGeometry(0.035, 0.045, 0.3, 14), at(xw + 0.15, yS, zd + 0.02, 0, 0, Math.PI / 2 + 0.3));
  add('interior', blob(0.02, 0.11, 0.035), at(d.header[0] + 0.08, 0, d.top(d.header[0] + 0.08, 0) - 0.09));

  const links: Link[] = [];
  structure(d, v, add, zc, (l) => links.push(l));

  // ---- to three.js, body frame
  const dx = -cogToRear(v);
  let triangles = 0;
  const parts: CarBody['parts'] = [];
  for (const l of links) {
    l.geom.translate(dx, 0, 0);
    l.a = [l.a[0] + dx, l.a[1], l.a[2]];
    l.b = [l.b[0] + dx, l.b[1], l.b[2]];
    triangles += l.geom.index!.count / 3;
  }
  for (const [mat, s] of out) {
    if (!s.idx.length) continue;
    const g = new THREE.BufferGeometry();
    const p = Float32Array.from(s.pos);
    for (let i = 0; i < p.length; i += 3) p[i] += dx;
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(s.nrm), 3));
    g.setIndex(s.idx);
    triangles += s.idx.length / 3;
    parts.push({ mat, geom: g });
  }
  // number plates carry a texture: separate quads with uv
  const pg = new THREE.BufferGeometry();
  const pp: number[] = [];
  const pn: number[] = [];
  const uv: number[] = [];
  const pi: number[] = [];
  for (const { X, z, front } of plateFaces.splice(0)) {
    const s = front ? 1 : -1;
    const k = pp.length / 3;
    const x = X + dx + s * 0.0045;
    // 12 columns, so that the plate bends with the bumper
    for (let i = 0; i <= 12; i++)
      for (const e of [0, 1]) {
        pp.push(x, s * (-0.27 + (0.54 * i) / 12), z - 0.0665 + 0.133 * e);
        pn.push(s, 0, 0);
        uv.push(i / 12, e);
      }
    for (let i = 0; i < 12; i++) pi.push(k + 2 * i, k + 2 * i + 2, k + 2 * i + 1, k + 2 * i + 1, k + 2 * i + 2, k + 2 * i + 3);
  }
  pg.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3));
  pg.setAttribute('normal', new THREE.Float32BufferAttribute(pn, 3));
  pg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  pg.setIndex(pi);
  parts.push({ mat: 'plate', geom: pg });
  const wheels = [
    { x: v.lf, y: ht, r: wr },
    { x: v.lf, y: -ht, r: wr },
    { x: -v.lr, y: ht, r: wr },
    { x: -v.lr, y: -ht, r: wr },
  ];
  const COVER = new Set<MatName>(['paint', 'trim', 'gloss', 'seam', 'chrome', 'satin', 'slat', 'dark', 'plate', 'tailLens', 'tailBase']);
  const LAMP = new Set<MatName>(['lens', 'lampBase', 'projector', 'drl', 'beam', 'indicator']);
  const INSIDE = new Set<MatName>(['interior', 'seat', 'iron', 'boron', 'crash', 'alloy', 'cooler', 'spring', 'exhaust', 'tank', 'floor', 'shield']);
  const pipes = exhaustOf(d, v, layout(d));
  /** Tailpipe: comes and goes with the silencer. */
  const tip = (mat: MatName, X: number, y: number, z: number) => mat === 'chrome' && X < pipes.silencer[0][0] && pipes.tips.some((t) => Math.abs(y - t[2][1]) < 0.07 && Math.abs(z - t[2][2]) < 0.045);
  const doors = { doorFL: ['doorF', 1], doorFR: ['doorF', -1], doorRL: ['doorR', 1], doorRR: ['doorR', -1] } as const;
  const inPart: CarBody['inPart'] = (key, mat, x, y, z) => {
    const X = x - dx;
    const q = part[key];
    switch (key) {
      case 'plateF':
        return mat === 'plate' && x > 0;
      case 'plateR':
        return mat === 'plate' && x < 0;
      case 'lampL':
      case 'lampR':
        return X > L - 0.85 && y > 0 === (key === 'lampL') && (LAMP.has(mat) || ((mat === 'gloss' || mat === 'chrome') && z < d.belt(X) + 0.1 && Math.abs(y) > 0.4 && !!part.bumperF && part.bumperF(X, y, z) > 0 && bonnet(X, y, z) > 0));
      case 'mirrorL':
      case 'mirrorR':
        return !INSIDE.has(mat) && X > d.Xb && q!(X, y, z) < 0;
      case 'bumperF':
      case 'bumperR':
        // the liners of the wheel arches stay on the body
        return COVER.has(mat) && !tip(mat, X, y, z) && (key === 'bumperF' ? X > Xf : X < Xr) && !(mat === 'dark' && dArch(X, y, z) < 0.01 && Math.abs(y) > ht - 0.2) && q!(X, y, z) < 0.004 && f(X, y, z) > -0.1;
      case 'bonnet':
        return COVER.has(mat) && mat !== 'dark' && X > d.cowl[0] - 0.4 && z > d.top(X, Math.abs(y)) - 0.12 && q!(X, y, z) < 0.004 && f(X, y, z) > -0.03;
      case 'gate':
        if (van) return !INSIDE.has(mat) && mat !== 'steel' && X < 0.12 && z > H * 0.3 && z < H * 0.93 && Math.abs(y) < hw - 0.14;
        return !INSIDE.has(mat) && mat !== 'steel' && mat !== 'door' && z > zBr && q!(X, y, z) < 0.004 && f(X, y, z) > -0.08;
      case 'silencer':
        return (mat === 'exhaust' && X < pipes.xJoint) || tip(mat, X, y, z);
      case 'exhaust':
        return mat === 'exhaust' && X > pipes.xJoint && X < pipes.xFlex;
      case 'doorFL':
      case 'doorFR':
      case 'doorRL':
      case 'doorRR': {
        const [k, s] = doors[key];
        const g = part[k];
        if (!g || INSIDE.has(mat) || mat === 'steel' || s * y < 0) return false;
        if (k === 'doorF' && part[s > 0 ? 'mirrorL' : 'mirrorR']!(X, y, z) < 0) return true;
        return g(X, y, z) < 0.004 && s * y > d.side(X, z) - 0.2;
      }
      default:
        return false; // wheels are meshes of their own
    }
  };
  return { parts, inPart, wheels, links, eye: { x: xs - 0.2 + dx, y: yS, z: zc + 0.83 }, wheelStyle: look ? look.wheel : van ? 3 : d.pick(3, 3), lowProfile: !!look, triangles };
}
const plateFaces: Array<{ X: number; z: number; front: boolean }> = [];

const cacheB = new Map<string, CarBody>();
/** Body of a vehicle (cached; the geometries are templates — clone them before deforming). */
export function carBody(v: VehicleParams): CarBody {
  const key = [v.modelId, v.name.replace(/\s*[12]$/, ''), v.bodyType, v.length, v.width, v.height, v.lf, v.lr, v.track, v.wheelRadius, v.frontOverhang].join('|');
  let b = cacheB.get(key);
  if (!b) {
    b = build(v);
    cacheB.set(key, b);
    if (cacheB.size > 12) cacheB.delete(cacheB.keys().next().value!);
  }
  return b;
}
