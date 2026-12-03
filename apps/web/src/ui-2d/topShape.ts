import { cogToFront, cogToRear, type VehicleParams } from '@crashit/physics-core';
import { type BodyProfile, BODY_PROFILES, profileAt, widthFactor } from '@crashit/vehicle-db';

export type Pt = [number, number];

/** Detailed plan-view drawing of a car in body coordinates (x forward, y left, metres). */
export interface TopShape {
  body: Pt[];
  /** Whole greenhouse (dark glass) — windscreen, side and rear windows. */
  glass: Pt[];
  roof: Pt[];
  /** Reflection streak on the windscreen. */
  glare: Pt[];
  headlights: Pt[][];
  taillights: Pt[][];
  mirrors: Pt[][];
  /** Hood / tailgate crease lines. */
  creases: Pt[][];
  /** Front bumper / grille strip and rear bumper strip. */
  bumpers: Pt[][];
}

const profileOf = (v: VehicleParams): BodyProfile => BODY_PROFILES[(v.bodyType as keyof typeof BODY_PROFILES) ?? 'hatchback'] ?? BODY_PROFILES.hatchback;
const mirrorY = (pts: Pt[]): Pt[] => [...pts, ...pts.slice().reverse().map(([x, y]) => [x, -y] as Pt)];
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Rounded rectangle as a polygon. */
function roundRect(x0: number, x1: number, h: number, r: number, n = 6): Pt[] {
  const pts: Pt[] = [];
  const c: Array<[number, number, number]> = [
    [x1 - r, h - r, 0],
    [x0 + r, h - r, Math.PI / 2],
    [x0 + r, -h + r, Math.PI],
    [x1 - r, -h + r, (3 * Math.PI) / 2],
  ];
  for (const [cx, cy, a0] of c) for (let i = 0; i <= n; i++) pts.push([cx + r * Math.cos(a0 + (i / n) * (Math.PI / 2)), cy + r * Math.sin(a0 + (i / n) * (Math.PI / 2))]);
  return pts;
}

export function topShape(v: VehicleParams): TopShape {
  const p = profileOf(v);
  const L = v.length;
  const W = v.width;
  const xr = -cogToRear(v);
  const xf = cogToFront(v);
  const X = (u: number) => xr + u * L;
  const half = (u: number) => (widthFactor(p, u) * W) / 2;

  // body: dense outline with extra rounding at the four corners
  const n = 60;
  const side: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    side.push([X(u), half(u)]);
  }
  const body = mirrorY(side);

  // greenhouse stations from the side profile
  const r0 = p.roof[0][0];
  const r1 = p.roof[p.roof.length - 1][0];
  let top0 = r1;
  let top1 = r0;
  for (let u = r0; u <= r1 + 1e-9; u += 0.002) {
    if (profileAt(p.roof, u, 0) >= 0.95) {
      top0 = Math.min(top0, u);
      top1 = Math.max(top1, u);
    }
  }
  if (top1 <= top0) [top0, top1] = [lerp(r0, r1, 0.3), lerp(r0, r1, 0.7)];
  const beltHalf = (u: number) => half(u) * 0.86;
  const roofHalf = half((top0 + top1) / 2) * p.tumble * 0.86;

  // glass outline: windscreen base (front, wide, curved) → A-pillars → roof sides → C-pillars → rear window base
  const g: Pt[] = [];
  const m = 24;
  for (let i = 0; i <= m; i++) {
    const u = lerp(r1, r0, i / m); // front → rear
    let h: number;
    if (u > top1) h = lerp(roofHalf * 1.04, beltHalf(u), smooth((u - top1) / Math.max(1e-6, r1 - top1)));
    else if (u < top0) h = lerp(roofHalf * 1.04, beltHalf(u) * 0.97, smooth((top0 - u) / Math.max(1e-6, top0 - r0)));
    else h = lerp(beltHalf(u) * 0.97, roofHalf * 1.25, 0.55);
    g.push([X(u), h]);
  }
  // round the windscreen / rear-window bases slightly forward / backward in the middle
  const bulgeF = Math.min(0.12, (r1 - top1) * L * 0.25);
  const bulgeR = Math.min(0.08, (top0 - r0) * L * 0.25);
  const glassSide = g;
  const front: Pt[] = [];
  const rear: Pt[] = [];
  for (let i = 1; i < 8; i++) {
    const t = i / 8;
    const y = lerp(-1, 1, t);
    front.push([X(r1) + bulgeF * (1 - y * y), beltHalf(r1) * -y]);
    rear.push([X(r0) - bulgeR * (1 - y * y), beltHalf(r0) * 0.97 * y]);
  }
  const glass: Pt[] = [...glassSide, ...rear.slice().reverse(), ...glassSide.slice().reverse().map(([x, y]) => [x, -y] as Pt), ...front.slice().reverse()];

  // roof panel
  const roof = roundRect(X(top0) + 0.04, X(top1) - 0.02, roofHalf, Math.min(0.16, roofHalf * 0.4));

  // windscreen glare
  const gx0 = X(top1) + 0.06;
  const gx1 = X(r1) - 0.04;
  const glare: Pt[] = [
    [gx0, roofHalf * 0.2],
    [gx0, roofHalf * 0.45],
    [gx1, -beltHalf(r1) * 0.1],
    [gx1, -beltHalf(r1) * 0.35],
  ];

  // lamps: quads hugging the corners (u along the body, y as a fraction of the width)
  const lamp = (uOut: number, uIn: number, depth: number, yIn: number, yOut: number): Pt[] => {
    const edge = (u: number, frac: number) => Math.min(half(u) - 0.035, frac * W);
    const dir = uOut > 0.5 ? -1 : 1; // towards the car centre
    return [
      [X(uIn), edge(uIn, yIn)],
      [X(uOut), edge(uOut, yOut)],
      [X(uOut) + dir * depth, edge(uOut, yOut) + 0.02],
      [X(uIn) + dir * depth * 0.8, edge(uIn, yIn)],
    ];
  };
  const fl = lamp(0.975, 0.992, 0.2, 0.24, 0.47);
  const rl = lamp(0.022, 0.008, 0.13, 0.27, 0.47);
  const headlights = [fl, fl.map(([x, y]) => [x, -y] as Pt)];
  const taillights = [rl, rl.map(([x, y]) => [x, -y] as Pt)];

  // mirrors at the base of the A-pillar
  const mx = X(r1) - 0.12;
  const mh = half(r1);
  const mir: Pt[] = [
    [mx + 0.02, mh - 0.04],
    [mx + 0.05, mh + 0.13],
    [mx - 0.1, mh + 0.15],
    [mx - 0.13, mh + 0.02],
  ];
  const mirrors = [mir, mir.map(([x, y]) => [x, -y] as Pt)];

  // hood creases (from windscreen base towards the front), tailgate line
  const hx0 = X(r1) + bulgeF + 0.05;
  const creases: Pt[][] = [
    [
      [hx0, beltHalf(r1) * 0.55],
      [xf - 0.18, half(0.97) * 0.42],
    ],
    [
      [hx0, -beltHalf(r1) * 0.55],
      [xf - 0.18, -half(0.97) * 0.42],
    ],
  ];
  if (r0 > 0.06) creases.push([[X(r0) - 0.08, beltHalf(r0) * 0.8], [X(r0) - 0.08, -beltHalf(r0) * 0.8]]);

  // bumpers: thin strips at the ends
  const strip = (u0: number, u1: number): Pt[] => {
    const a: Pt[] = [];
    for (let i = 0; i <= 10; i++) {
      const u = lerp(u0, u1, i / 10);
      a.push([X(u), half(u)]);
    }
    return mirrorY(a);
  };
  const bumpers = [strip(0.985, 1), strip(0, 0.012)];
  return { body, glass, roof, glare, headlights, taillights, mirrors, creases, bumpers };
}

/** Lighten (f > 0) or darken (f < 0) a #rrggbb colour. */
export function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(f >= 0 ? c + (255 - c) * f : c * (1 + f)));
  return `#${ch.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

