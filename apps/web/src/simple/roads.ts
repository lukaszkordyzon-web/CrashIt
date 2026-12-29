import type { Curb, Vec2 } from '@crashit/physics-core';

/**
 * Road network of the scene, built from templates (straight, curve, junction with any arms, roundabout) or drawn
 * freehand. Each road is one or more strips (a centre line with a carriageway width). Kerbs run along both edges of a
 * strip and are cut away wherever another strip covers them; where two kerb runs meet at a junction corner the corner
 * is rounded with a radius (per road, per roundabout arm entry / exit, or set for a single corner by dragging it).
 * Raised islands (roundabout centre, apron, splitter islands) are closed kerb lines.
 */
export type RoadKind = 'straight' | 'curve' | 'cross' | 'tee' | 'roundabout' | 'free';

/** An arm of a junction or a roundabout. */
export interface Arm {
  /** Direction [deg], relative to the template direction (counter-clockwise). */
  angle: number;
  /** Carriageway width [m]. */
  width: number;
  /** Length from the junction centre / roundabout ring [m]. */
  length: number;
  /** Roundabout: splitter island in the arm. */
  splitter?: boolean;
  /** Roundabout: entry / exit corner radius [m]. */
  entryR?: number;
  exitR?: number;
}

export interface RoadOpts {
  /** Carriageway width [m] (straight, curve, freehand). */
  width: number;
  /** Kerb height [m]; 0 = no kerb (rural road with a verge). */
  kerb: number;
  /** Corner radius where this road meets another carriageway [m] (0 = sharp). */
  cornerR?: number;
  /** Roundabout: outer radius of the ring [m]. */
  radius?: number;
  /** Roundabout: ring carriageway width [m]. */
  ring?: number;
  /** Roundabout: width of the mountable apron round the central island [m] (0 = none). */
  apron?: number;
  /** Roundabout: apron kerb (low, mountable) and central island kerb heights [m]. */
  apronKerb?: number;
  islandKerb?: number;
  /** Roundabout: splitter island length and width at the ring [m]. */
  splitLen?: number;
  splitWidth?: number;
  /** Junction / roundabout arms. */
  arms?: Arm[];
}

export interface RoadStrip {
  /** Centre line (dense enough for curves). */
  pts: Vec2[];
  /** Closed loop (roundabout ring). */
  closed?: boolean;
  /** Carriageway width [m]. */
  width: number;
  /** Kerb height on the left / right edge (default: the road's kerb). */
  kerbL?: number;
  kerbR?: number;
  /** Depth of the raised strip behind the left edge [m] (default: pavement). */
  depthL?: number;
  /** Index of the arm this strip is (junction / roundabout). */
  arm?: number;
  /** The ring of a roundabout. */
  ring?: boolean;
  /** The strip's start joins another carriageway (roundabout arm at the ring). */
  joinStart?: boolean;
}

/** A raised island (closed outline, counter-clockwise: the raised side is to the left of every edge). */
export interface Island {
  pts: Vec2[];
  height: number;
  kind: 'centre' | 'apron' | 'splitter';
}

export interface Road {
  kind: RoadKind;
  strips: RoadStrip[];
  islands?: Island[];
  /** Kerb height [m] (= opts.kerb). */
  kerb: number;
  /** Points the user clicked: start / centre first, then direction (template) or the line (freehand). */
  ctrl: Vec2[];
  opts?: RoadOpts;
  /** Imported from OpenStreetMap (a draft to check). */
  src?: 'osm' | 'photo';
  /** Position and width read from the aerial photo (not measured). */
  photo?: boolean;
  /** Street name / number. */
  name?: string;
  /** OSM road class (highway=…). */
  osmClass?: string;
}

export const ROAD_KINDS: Record<RoadKind, { label: string; clicks: number; hint: string }> = {
  straight: { label: 'Prosta', clicks: 2, hint: 'Kliknij początek i koniec odcinka drogi.' },
  curve: { label: 'Łuk', clicks: 3, hint: 'Kliknij początek łuku, punkt na łuku i jego koniec.' },
  cross: { label: 'Skrzyżowanie', clicks: 2, hint: 'Kliknij środek skrzyżowania, potem punkt na osi jednego z wlotów (kierunek).' },
  tee: { label: 'Skrzyżowanie T', clicks: 2, hint: 'Kliknij środek skrzyżowania, potem punkt na drodze podporządkowanej (kierunek „nóżki” T).' },
  roundabout: { label: 'Rondo', clicks: 2, hint: 'Kliknij środek ronda, potem punkt na osi jednego z wlotów (kierunek wlotów).' },
  free: { label: 'Odręczna', clicks: 0, hint: 'Klikaj kolejne punkty osi drogi (na łukach kilka); koniec: drugie kliknięcie w ostatni punkt albo Esc.' },
};

/** Arm length of the junction templates [m]. */
export const ARM = 45;
/** Width of the pavement / verge behind a kerb, used as the raised strip of the physics kerb [m]. */
const PAVEMENT = 3;
/** Default corner radius of junctions [m]. */
export const CORNER_R = 8;

const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
const cross = (a: Vec2, b: Vec2) => a.x * b.y - a.y * b.x;
const len = (a: Vec2) => Math.hypot(a.x, a.y);
const unit = (a: Vec2): Vec2 => {
  const l = len(a) || 1;
  return { x: a.x / l, y: a.y / l };
};
const perp = (a: Vec2): Vec2 => ({ x: -a.y, y: a.x });
const dir = (deg: number): Vec2 => ({ x: Math.cos((deg * Math.PI) / 180), y: Math.sin((deg * Math.PI) / 180) });
const D2R = Math.PI / 180;

/** Arc through three points (null when they are collinear). */
function arc3(a: Vec2, m: Vec2, b: Vec2): Vec2[] | null {
  const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y));
  if (Math.abs(d) < 1e-6) return null;
  const s = (p: Vec2) => p.x * p.x + p.y * p.y;
  const c = {
    x: (s(a) * (m.y - b.y) + s(m) * (b.y - a.y) + s(b) * (a.y - m.y)) / d,
    y: (s(a) * (b.x - m.x) + s(m) * (a.x - b.x) + s(b) * (m.x - a.x)) / d,
  };
  const r = len(sub(a, c));
  if (r > 2000) return null;
  const ang = (p: Vec2) => Math.atan2(p.y - c.y, p.x - c.x);
  const a0 = ang(a);
  const wrap = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const am = wrap(ang(m) - a0);
  const a1 = wrap(ang(b) - a0);
  // go the way that passes through m
  const sweep = am < a1 ? a1 : a1 - 2 * Math.PI;
  const n = Math.max(4, Math.ceil((Math.abs(sweep) * r) / 1.5));
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = a0 + (sweep * i) / n;
    return { x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) };
  });
}

/** Centripetal Catmull-Rom through the points, sampled about every 1.5 m: no loops or overshoot at uneven points. */
function smooth(p0: Vec2[]): Vec2[] {
  const p = p0.filter((q, i) => i === 0 || len(sub(q, p0[i - 1])) > 1e-3);
  if (p.length < 3) return p.length > 1 ? p : p0;
  const out: Vec2[] = [p[0]];
  const kn = (a: Vec2, b: Vec2) => Math.sqrt(len(sub(b, a)));
  for (let i = 0; i < p.length - 1; i++) {
    const b = p[i];
    const c = p[i + 1];
    const a = i > 0 ? p[i - 1] : sub(mul(b, 2), c);
    const d = i + 2 < p.length ? p[i + 2] : sub(mul(c, 2), b);
    const t1 = kn(a, b);
    const t2 = t1 + kn(b, c);
    const t3 = t2 + kn(c, d);
    const n = Math.max(2, Math.ceil(len(sub(c, b)) / 1.5));
    for (let k = 1; k < n; k++) {
      const t = t1 + ((t2 - t1) * k) / n;
      const mix = (u: Vec2, v: Vec2, tu: number, tv: number) => add(mul(u, (tv - t) / (tv - tu)), mul(v, (t - tu) / (tv - tu)));
      const m1 = mix(a, b, 0, t1);
      const m2 = mix(b, c, t1, t2);
      const m3 = mix(c, d, t2, t3);
      out.push(mix(mix(m1, m2, 0, t2), mix(m2, m3, t1, t3), t1, t2));
    }
    out.push(c);
  }
  return out;
}

const circle = (c: Vec2, r: number, a0 = 0, step = 1.2): Vec2[] => {
  const n = Math.max(24, Math.ceil((2 * Math.PI * r) / step));
  return Array.from({ length: n }, (_, i) => add(c, mul(dir(a0 + (360 * i) / n), r)));
};

/** Roundabout presets: outer radius, ring width, apron, arm width, entry / exit radii. */
export const ROUNDABOUTS: Array<[number, string, string]> = [
  [13, 'małe (Ø 26 m)', 'rondo miejskie, jeden pas, opaska'],
  [18, 'średnie (Ø 36 m)', 'typowe rondo z opaską i wyspami dzielącymi'],
  [26, 'duże (Ø 52 m)', 'rondo dwupasowe'],
];

/** Default roundabout parameters for an outer radius. */
export function roundaboutDefaults(R: number, kerb: number): RoadOpts {
  const small = R <= 14;
  const large = R >= 24;
  const ring = small ? 5.5 : large ? 9 : 7;
  const armW = small ? 7 : 9;
  const split = !small;
  return {
    width: armW,
    kerb,
    radius: R,
    ring,
    apron: large ? 0 : small ? 2 : 2.5,
    apronKerb: 0.05,
    islandKerb: Math.max(kerb, 0.15),
    splitLen: large ? 18 : 12,
    splitWidth: 2.5,
    cornerR: CORNER_R,
    arms: [0, 90, 180, 270].map((a) => ({ angle: a, width: armW, length: ARM, splitter: split, entryR: small ? 10 : large ? 18 : 12, exitR: small ? 12 : large ? 22 : 15 })),
  };
}

/** Default options of a template. */
export function defaultOpts(kind: RoadKind, width: number, kerb: number, radius = 18): RoadOpts {
  if (kind === 'roundabout') return roundaboutDefaults(radius, kerb);
  if (kind === 'cross') return { width, kerb, cornerR: CORNER_R, arms: [0, 90, 180, 270].map((a) => ({ angle: a, width, length: ARM })) };
  if (kind === 'tee') return { width, kerb, cornerR: CORNER_R, arms: [0, 90, 270].map((a) => ({ angle: a, width, length: ARM })) };
  return { width, kerb, cornerR: CORNER_R };
}

/** Teardrop splitter island along the arm axis u, from r0 outwards. */
function splitterIsland(c: Vec2, u: Vec2, r0: number, L: number, W: number, h: number): Island {
  const n = perp(u);
  const a = add(c, mul(u, r0));
  const b = add(c, mul(u, r0 + L));
  const tip = 0.35;
  // near end (towards the ring): rounded nose; the sides taper to a rounded far tip. Counter-clockwise.
  const near: Vec2[] = [];
  for (let k = 0; k <= 6; k++) {
    const t = Math.PI / 2 + (k / 6) * Math.PI; // left → back → right
    near.push(add(a, add(mul(n, (W / 2) * Math.sin(t)), mul(u, (W / 2) * 0.6 * Math.cos(t)))));
  }
  const far: Vec2[] = [];
  for (let k = 0; k <= 6; k++) {
    const t = -Math.PI / 2 + (k / 6) * Math.PI; // right → front → left
    far.push(add(b, add(mul(n, tip * Math.sin(t)), mul(u, tip * Math.cos(t)))));
  }
  return { pts: [...near, ...far], height: h, kind: 'splitter' };
}

/** Build a road from the clicked points and its options. Null when there are not enough points. */
export function makeRoad(kind: RoadKind, ctrl: Vec2[], o: RoadOpts): Road | null {
  const opts: RoadOpts = { ...defaultOpts(kind, o.width, o.kerb, o.radius), ...o };
  const w = opts.width;
  const S = (pts: Vec2[], extra: Partial<RoadStrip> = {}): RoadStrip => ({ pts, width: w, ...extra });
  let strips: RoadStrip[];
  const islands: Island[] = [];
  if (kind === 'free') {
    if (ctrl.length < 2) return null;
    strips = [S(smooth(ctrl))];
  } else {
    if (ctrl.length < ROAD_KINDS[kind].clicks) return null;
    const [a, b, c] = ctrl;
    if (len(sub(b, a)) < 0.5) return null;
    const a0 = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    if (kind === 'straight') strips = [S([a, b])];
    else if (kind === 'curve') strips = [S(arc3(a, b, c) ?? [a, c])];
    else if (kind === 'cross' || kind === 'tee') {
      strips = (opts.arms ?? []).map((arm, k) => S([a, add(a, mul(dir(a0 + arm.angle), arm.length))], { width: arm.width, arm: k }));
    } else {
      const R = opts.radius ?? 18;
      const wr = Math.min(opts.ring ?? 7, R - 2);
      const rc = R - wr / 2;
      const apron = Math.max(0, Math.min(opts.apron ?? 0, R - wr - 1.5));
      const ri = R - wr; // inner edge of the ring carriageway
      const apronK = opts.apronKerb ?? 0.05;
      const islandK = opts.islandKerb ?? Math.max(opts.kerb, 0.15);
      strips = [
        {
          pts: circle(a, rc, a0),
          closed: true,
          width: wr,
          ring: true,
          // ring direction is counter-clockwise: the left edge is the inner one (island / apron)
          kerbL: apron > 0 ? apronK : islandK,
          depthL: apron > 0 ? apron : ri,
        },
      ];
      if (apron > 0) islands.push({ pts: circle(a, ri - apron, a0, 1.0), height: islandK, kind: 'centre' });
      (opts.arms ?? []).forEach((arm, k) => {
        const u = dir(a0 + arm.angle);
        strips.push(S([add(a, mul(u, R - 0.5)), add(a, mul(u, R + arm.length))], { width: arm.width, arm: k, joinStart: true }));
        if (arm.splitter) {
          const W = Math.min(opts.splitWidth ?? 2.5, arm.width - 5);
          if (W > 0.6) islands.push(splitterIsland(a, u, R + 1.2, Math.min(opts.splitLen ?? 12, arm.length * 0.6), W, opts.kerb > 0 ? opts.kerb : 0.12));
        }
      });
    }
  }
  return { kind, strips, islands, kerb: opts.kerb, ctrl, opts };
}

/** Rebuild a road after its options changed. */
export const rebuildRoad = (r: Road, o: Partial<RoadOpts>): Road => makeRoad(r.kind, r.ctrl, { ...(r.opts ?? { width: r.strips[0]?.width ?? 7, kerb: r.kerb }), ...o }) ?? r;

function distSeg(p: Vec2, a: Vec2, b: Vec2): number {
  const d = sub(b, a);
  const l2 = d.x * d.x + d.y * d.y;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / l2)) : 0;
  return Math.hypot(p.x - a.x - d.x * t, p.y - a.y - d.y * t);
}

/** Is the point on the carriageway of the strip? */
const boxCache = new WeakMap<RoadStrip, [number, number, number, number]>();
/** Bounding box of a strip's carriageway (with a 1 m margin). */
function stripBox(s: RoadStrip): [number, number, number, number] {
  let b = boxCache.get(s);
  if (!b) {
    const h = s.width / 2 + 1;
    b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of s.pts) (b[0] = Math.min(b[0], p.x - h)), (b[1] = Math.min(b[1], p.y - h)), (b[2] = Math.max(b[2], p.x + h)), (b[3] = Math.max(b[3], p.y + h));
    boxCache.set(s, b);
  }
  return b;
}

export function onStrip(s: RoadStrip, p: Vec2, margin = 0): boolean {
  const bb = stripBox(s);
  if (p.x < bb[0] + margin || p.y < bb[1] + margin || p.x > bb[2] - margin || p.y > bb[3] - margin) return false;
  const h = s.width / 2 - margin;
  const n = s.pts.length;
  for (let i = 0; i + 1 < n; i++) if (distSeg(p, s.pts[i], s.pts[i + 1]) < h) return true;
  if (s.closed && n > 2 && distSeg(p, s.pts[n - 1], s.pts[0]) < h) return true;
  return false;
}

const boxesMeet = (a: [number, number, number, number], b: [number, number, number, number]) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

export function inPolygon(poly: Vec2[], p: Vec2): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Left and right edges of a strip (offset of the centre line by ± width / 2, mitred joins). */
export function stripEdges(s: RoadStrip): { left: Vec2[]; right: Vec2[] } {
  const p = s.pts;
  const N = p.length;
  const h = s.width / 2;
  const left: Vec2[] = [];
  const right: Vec2[] = [];
  for (let i = 0; i < N; i++) {
    const prev = s.closed ? p[(i - 1 + N) % N] : p[Math.max(0, i - 1)];
    const next = s.closed ? p[(i + 1) % N] : p[Math.min(N - 1, i + 1)];
    const t1 = unit(sub(p[i], prev === p[i] ? p[i] : prev));
    const t2 = unit(sub(next === p[i] ? p[i] : next, p[i]));
    const n1 = prev === p[i] ? perp(t2) : perp(t1);
    const n2 = next === p[i] ? perp(t1) : perp(t2);
    const m = unit(add(n1, n2));
    const cos = Math.max(0.35, m.x * n1.x + m.y * n1.y);
    left.push(add(p[i], mul(m, h / cos)));
    right.push(add(p[i], mul(m, -h / cos)));
  }
  return { left, right };
}

/**
 * Edge of a strip on one side (+1 left, −1 right) for the kerbs: mitred at gentle bends; at a sharp one rounded on the
 * outside and left crossing itself on the inside (the part lying on the road itself is cut away by the caller).
 */
function edgeLine(s: RoadStrip, side: 1 | -1): Vec2[] {
  const p = s.pts.filter((q, i) => i === 0 || len(sub(q, s.pts[i - 1])) > 1e-6);
  const N = p.length;
  const h = (side * s.width) / 2;
  const out: Vec2[] = [];
  for (let i = 0; i < N; i++) {
    const prev = i > 0 ? p[i - 1] : s.closed ? p[N - 1] : null;
    const next = i < N - 1 ? p[i + 1] : s.closed ? p[0] : null;
    const n1 = perp(unit(prev ? sub(p[i], prev) : sub(next!, p[i])));
    const n2 = perp(unit(next ? sub(next, p[i]) : sub(p[i], prev!)));
    const c = dot(n1, n2);
    if (c > 0.82) {
      const m = unit(add(n1, n2));
      out.push(add(p[i], mul(m, h / Math.max(0.5, dot(m, n1)))));
      continue;
    }
    const turn = Math.atan2(cross(n1, n2), c);
    if (turn * side < 0) {
      // outside of the bend: round it
      const n = Math.max(2, Math.ceil(Math.abs(turn) / 0.25));
      const a0 = Math.atan2(n1.y, n1.x);
      for (let k = 0; k <= n; k++) out.push(add(p[i], mul({ x: Math.cos(a0 + (turn * k) / n), y: Math.sin(a0 + (turn * k) / n) }, h)));
    } else out.push(add(p[i], mul(n1, h)), add(p[i], mul(n2, h)));
  }
  return out;
}

/** Convex pieces covering the carriageway of a strip (counter-clockwise): a quad for each stretch, a wedge at each bend. */
export function stripPatches(s: RoadStrip): Vec2[][] {
  const p = s.pts.filter((q, i) => i === 0 || len(sub(q, s.pts[i - 1])) > 1e-6);
  const h = s.width / 2;
  const out: Vec2[][] = [];
  const M = s.closed ? p.length : p.length - 1;
  const nrm = Array.from({ length: M }, (_, i) => mul(perp(unit(sub(p[(i + 1) % p.length], p[i]))), h));
  for (let i = 0; i < M; i++) {
    const [a, b, n] = [p[i], p[(i + 1) % p.length], nrm[i]];
    out.push([sub(a, n), sub(b, n), add(b, n), add(a, n)]);
    const m = i + 1 < M ? nrm[i + 1] : s.closed ? nrm[0] : null;
    if (!m) continue;
    const turn = Math.atan2(cross(n, m), dot(n, m));
    if (Math.abs(turn) < 1e-4) continue;
    const k = Math.max(1, Math.ceil(Math.abs(turn) / 0.25));
    const g = turn > 0 ? -1 : 1; // outer side
    const a0 = Math.atan2(n.y * g, n.x * g);
    const fan = Array.from({ length: k + 1 }, (_, q) => add(b, { x: h * Math.cos(a0 + (turn * q) / k), y: h * Math.sin(a0 + (turn * q) / k) }));
    out.push(turn > 0 ? [b, ...fan] : [b, ...fan.reverse()]);
  }
  return out;
}

/** Cut a polyline into pieces ≤ step and keep the runs where `keep(piece midpoint, piece direction)` holds. */
function clipRuns(line: Vec2[], closed: boolean, keep: (m: Vec2, dir: Vec2) => boolean, step = 0.5): Vec2[][] {
  const pts = closed ? [...line, line[0]] : line;
  const runs: Vec2[][] = [];
  let cur: Vec2[] | null = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const L = len(sub(b, a));
    if (L < 1e-6) continue;
    const n = Math.max(1, Math.ceil(L / step));
    const d = mul(sub(b, a), 1 / L);
    for (let k = 0; k < n; k++) {
      const p0 = add(a, mul(sub(b, a), k / n));
      const p1 = add(a, mul(sub(b, a), (k + 1) / n));
      if (keep(mul(add(p0, p1), 0.5), d)) {
        if (!cur) runs.push((cur = [p0]));
        cur.push(p1);
      } else cur = null;
    }
  }
  // a closed loop kept all round across its seam: join the last run to the first
  if (closed && runs.length > 1) {
    const f = runs[0];
    const l = runs[runs.length - 1];
    if (len(sub(f[0], l[l.length - 1])) < 1e-6) {
      runs[0] = [...l, ...f.slice(1)];
      runs.pop();
    }
  }
  return runs;
}

/** Fewest straight pieces following a run within `tol` [m]. */
function simplify(run: Vec2[], tol = 0.03): Vec2[] {
  if (run.length < 3) return run;
  const out: Vec2[] = [run[0]];
  let i = 0;
  while (i < run.length - 1) {
    let j = i + 1;
    while (j + 1 < run.length) {
      let ok = true;
      for (let k = i + 1; k <= j; k++) if (distSeg(run[k], run[i], run[j + 1]) > tol) ok = false;
      if (!ok) break;
      j++;
    }
    out.push(run[j]);
    i = j;
  }
  return out;
}

const polyLenOf = (p: Vec2[]) => p.reduce((s, q, i) => (i ? s + len(sub(q, p[i - 1])) : 0), 0);
export const polyLen = polyLenOf;

/** Point at arc length d from the start of a polyline (extrapolated before the start for d < 0), and the direction there. */
function along(p: Vec2[], d: number): { p: Vec2; i: number; dir: Vec2 } {
  if (d <= 0) {
    const u = unit(sub(p[1], p[0]));
    return { p: add(p[0], mul(u, d)), i: 0, dir: u };
  }
  let acc = 0;
  for (let i = 0; i + 1 < p.length; i++) {
    const L = len(sub(p[i + 1], p[i]));
    if (acc + L >= d) {
      const u = unit(sub(p[i + 1], p[i]));
      return { p: add(p[i], mul(u, d - acc)), i, dir: u };
    }
    acc += L;
  }
  const n = p.length;
  const u = unit(sub(p[n - 1], p[n - 2]));
  return { p: add(p[n - 1], mul(u, d - acc)), i: n - 2, dir: u };
}

function intersect(p: Vec2, u: Vec2, q: Vec2, v: Vec2): Vec2 | null {
  const den = cross(u, v);
  if (Math.abs(den) < 1e-9) return null;
  const t = cross(sub(q, p), v) / den;
  return add(p, mul(u, t));
}

/** Kerb (or edge) line of the network: polyline with the raised side on its left. */
export interface KerbLine {
  pts: Vec2[];
  height: number;
  /** Depth of the raised strip [m]. */
  depth: number;
  kerb: boolean;
  /** Outline of a raised island (closed). */
  island?: boolean;
  /** Inner edge of a roundabout ring (the apron / island is drawn as a disc, no pavement strip). */
  noWalk?: boolean;
  /** Corner arc: its radius (the pavement behind it is at most this deep). */
  radius?: number;
}

/** A rounded junction corner. */
export interface Corner {
  key: string;
  /** Sharp corner point (where the two kerb lines would meet). */
  C: Vec2;
  /** Radius in use and the automatic one (from the road / arm settings). */
  R: number;
  Rauto: number;
  /** Largest radius that fits the kerbs on both sides. */
  Rmax: number;
  /** Corner angle [rad] and unit bisector (from C into the pavement block, towards the arc centre). */
  alpha: number;
  bis: Vec2;
  arc: Vec2[];
}

/** A pavement behind kerbs, for the drawing: its front and back line. */
export interface Walk {
  a: Vec2[];
  b: Vec2[];
  height: number;
}

export interface RoadGeometry {
  edges: KerbLine[];
  walks: Walk[];
  corners: Corner[];
  /** Carriageway added by the rounded corners. */
  fills: Vec2[][];
  islands: Island[];
  /** Inside of roundabout rings: apron (mountable) or the island itself. */
  discs: Array<{ pts: Vec2[]; kind: 'apron' | 'centre' }>;
  centre: Vec2[][];
}

export const cornerKey = (p: Vec2) => `${Math.round(p.x * 2) / 2},${Math.round(p.y * 2) / 2}`;

interface Run {
  pts: Vec2[];
  height: number;
  depth: number;
  kerb: boolean;
  si: number;
  side: 'L' | 'R';
  clipStart: boolean;
  clipEnd: boolean;
  noWalk: boolean;
}


/** Signed distance of p from a polyline (positive on its left) and the closest point (segment index, point). */
function sdist(line: Vec2[], p: Vec2): { d: number; i: number; q: Vec2 } {
  let best = { d: Infinity, i: 0, q: line[0], s: 1 };
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i];
    const v = sub(line[i + 1], a);
    const l2 = dot(v, v);
    if (l2 < 1e-12) continue;
    const t = Math.max(0, Math.min(1, dot(sub(p, a), v) / l2));
    const q = add(a, mul(v, t));
    const d = len(sub(p, q));
    if (d < best.d) best = { d, i, q, s: cross(v, sub(p, a)) >= 0 ? 1 : -1 };
  }
  return { d: best.d * best.s, i: best.i, q: best.q };
}

/**
 * Fillet of radius R between the end of polyline A (given reversed: revA[0] is its end) and the start of B (extB:
 * B with `ext` metres prepended before its start), on the left of both. Exact for curved lines: the tangent point on A
 * is searched so that the circle centre is R from B. Null when it does not fit within maxA / maxB of the runs.
 */
function fillet(revA: Vec2[], extB: Vec2[], ext: number, R: number, maxA: number, maxB: number) {
  const at = (s: number) => {
    const q = along(revA, s); // q.dir points back along A
    const n = perp(mul(q.dir, -1)); // left of A's own direction
    const O = add(q.p, mul(n, R));
    return { s, PA: q.p, i: q.i, O, f: sdist(extB, O).d - R };
  };
  let lo = at(-2);
  if (lo.f >= 0) return null;
  let hi = at(maxA);
  if (hi.f < 0) return null;
  for (let it = 0; it < 40; it++) {
    const m = at((lo.s + hi.s) / 2);
    if (m.f < 0) lo = m;
    else hi = m;
    if (hi.s - lo.s < 1e-3) break;
  }
  const { PA, O, i: iA } = hi;
  const c = sdist(extB, O);
  // arc length along B from its start to PB
  let sB = -ext;
  for (let k = 0; k < c.i; k++) sB += len(sub(extB[k + 1], extB[k]));
  sB += len(sub(c.q, extB[c.i]));
  if (sB > maxB) return null;
  return { O, R, PA, PB: c.q, iA, iB: c.i };
}

/**
 * The whole road network geometry: kerb / edge lines with rounded junction corners, the added carriageway of the
 * corners, islands and centre lines. `radii` overrides the radius of single corners (key = cornerKey of the corner).
 */
const geoCache = new WeakMap<readonly Road[], { radii: Readonly<Record<string, number>> | undefined; g: RoadGeometry }>();
export function roadGeometry(roads: readonly Road[], radii?: Readonly<Record<string, number>>): RoadGeometry {
  const hit = geoCache.get(roads);
  if (hit && hit.radii === radii) return hit.g;
  const g = buildGeometry(roads, radii ?? {});
  geoCache.set(roads, { radii, g });
  return g;
}

function buildGeometry(roads: readonly Road[], radii: Readonly<Record<string, number>>): RoadGeometry {
  const all = roads.flatMap((r, ri) => r.strips.map((s) => ({ s, r, ri })));
  const islands = roads.flatMap((r) => r.islands ?? []);
  // ends of roads that meet another road: the gap between the butt ends is part of the carriageway
  const fills: Vec2[][] = [];
  const nodes: Vec2[] = [];
  /** How far from a node the kerbs of its roads may end: more at wide roads [m]. */
  const reach: number[] = [];
  const meets = all.map(({ s, ri }, si) => {
    if (s.closed) return [false, false];
    return [s.pts[0], s.pts[s.pts.length - 1]].map((e, k) => {
      if (k === 0 && s.joinStart) return false;
      const w = all.filter((o, q) => q !== si && o.ri !== ri && !o.s.closed && !o.s.joinStart && [o.s.pts[0], o.s.pts[o.s.pts.length - 1]].some((p) => len(sub(p, e)) < 0.3)).map((o) => o.s.width);
      if (!w.length) return false;
      if (!nodes.some((q) => len(sub(q, e)) < 0.3)) {
        nodes.push(e);
        reach.push(0.75 * Math.max(...w, s.width) + 1.5);
        // as wide as the second widest road that ends here, so that it does not stick out of the widest one
        const R = [...w, s.width].sort((a, b) => b - a)[1] / 2;
        fills.push(circle(e, R, 0, 0.6));
      }
      return true;
    });
  });
  const runs: Run[] = [];
  all.forEach(({ s, r }, si) => {
    const own = stripBox(s);
    const others = all.filter((o, k) => k !== si && boxesMeet(own, stripBox(o.s))).map((o) => o.s);
    const left = edgeLine(s, 1);
    const right = edgeLine(s, -1);
    const [meet0, meet1] = meets[si];
    const hL = s.kerbL ?? r.kerb;
    const hR = s.kerbR ?? r.kerb;
    const sides: Array<[Vec2[], number, number, 'L' | 'R']> = [
      [left, hL, s.depthL ?? PAVEMENT, 'L'],
      [[...right].reverse(), hR, PAVEMENT, 'R'],
    ];
    for (const [line, h, depth, side] of sides) {
      const keep = (m: Vec2, d: Vec2) => {
        const out = add(m, mul(perp(d), 0.4));
        return !onStrip(s, m, 0.04) && !others.some((o) => onStrip(o, m, 0.02) || onStrip(o, out));
      };
      const first = line[0];
      const last = line[line.length - 1];
      for (const run of clipRuns(line, !!s.closed, keep)) {
        if (run.length < 2) continue;
        runs.push({
          pts: run,
          height: h,
          depth,
          kerb: h > 0,
          si,
          side,
          noWalk: !!s.ring && side === 'L',
          clipStart: !!s.closed || len(sub(run[0], first)) > 0.05 || (!!s.joinStart && side === 'L') || (side === 'L' ? meet0 : meet1),
          clipEnd: !!s.closed || len(sub(run[run.length - 1], last)) > 0.05 || (!!s.joinStart && side === 'R') || (side === 'L' ? meet1 : meet0),
        });
      }
    }
  });

  // radius of the corner between run a (arriving) and run b (leaving)
  const autoR = (a: Run, b: Run): number => {
    const A = all[a.si];
    const B = all[b.si];
    const armSide = (x: Run, X: typeof A): number | null => {
      if (X.r.kind !== 'roundabout' || X.s.arm === undefined) return null;
      const arm = X.r.opts?.arms?.[X.s.arm];
      if (!arm) return null;
      // left edge of an arm (pointing outwards) = where traffic enters (right-hand traffic)
      return x.side === 'L' ? (arm.entryR ?? 12) : (arm.exitR ?? 15);
    };
    const ra = armSide(a, A);
    const rb = armSide(b, B);
    if (A.ri === B.ri && (ra !== null || rb !== null)) return (ra ?? rb)!;
    const ca = A.r.opts?.cornerR ?? CORNER_R;
    const cb = B.r.opts?.cornerR ?? CORNER_R;
    return Math.min(ca, cb);
  };

  // pair the run ends at junction corners and round them
  const corners: Corner[] = [];
  const arcs: KerbLine[] = [];
  const used = new Set<number>();
  const fullLen = runs.map((r) => polyLenOf(r.pts));
  const links: Array<{ ia: number; ib: number; tip: Vec2 | null; node: Vec2 | null }> = [];
  const jobs: Array<{ ia: number; ib: number; C: Vec2; dA: Vec2; dB: Vec2; alpha: number; R: number; Rauto: number; key: string }> = [];
  runs.forEach((a, ia) => {
    if (!a.clipEnd) return;
    const E = a.pts[a.pts.length - 1];
    let best = -1;
    const na = nodes.findIndex((q, k) => len(sub(q, E)) < reach[k]);
    const nodeA = na >= 0 ? nodes[na] : undefined;
    let bd = 7;
    runs.forEach((b, ib) => {
      if (ib === ia || !b.clipStart || used.has(ib)) return;
      const d = len(sub(b.pts[0], E));
      if (d >= bd) return;
      if (d > 1.6) {
        // two roads of different width that continue each other: the edges end further apart
        if (!nodeA || a.si === b.si || len(sub(nodeA, b.pts[0])) > reach[na]) return;
        const mid = mul(add(E, b.pts[0]), 0.5);
        if (all.some((o) => onStrip(o.s, mid, 1.5))) return;
      }
      bd = d;
      best = ib;
    });
    if (best < 0) return;
    used.add(best);
    const b = runs[best];
    const n = a.pts.length;
    const dA = unit(sub(a.pts[n - 1], a.pts[Math.max(0, n - 3)]));
    const dB = unit(sub(b.pts[Math.min(b.pts.length - 1, 2)], b.pts[0]));
    const C = intersect(a.pts[n - 1], dA, b.pts[0], dB) ?? mul(add(E, b.pts[0]), 0.5);
    const alpha = Math.acos(Math.max(-1, Math.min(1, dot(mul(dA, -1), dB))));
    if (!(cross(dA, dB) > 0 && alpha > 0.3 && alpha < Math.PI - 0.12) || len(sub(C, E)) > 4) {
      // no corner to round: a taper between two widths, the outside of a bend, or the tip between merging roads
      links.push({ ia, ib: best, tip: cross(dA, dB) > 0 && alpha <= 0.3 && len(sub(C, E)) < 15 ? C : null, node: nodeA ?? null });
      return;
    }
    const key = cornerKey(C);
    const Rauto = autoR(a, b);
    jobs.push({ ia, ib: best, C, dA, dB, alpha, R: radii[key] ?? Rauto, Rauto, key });
  });
  for (const { ia, ib, tip, node } of links) {
    const [a, b] = [runs[ia], runs[ib]];
    const [E, S] = [a.pts[a.pts.length - 1], b.pts[0]];
    if (len(sub(S, E)) < 0.02) continue;
    const line = [E];
    if (node && !tip) {
      // round the node, from one distance to the other
      const [u, v] = [sub(E, node), sub(S, node)];
      const turn = Math.atan2(cross(u, v), dot(u, v));
      const [r0, r1] = [len(u), len(v)];
      const n = Math.ceil(Math.abs(turn) / 0.25);
      if (r0 > 0.5 && r1 > 0.5 && Math.abs(r0 - r1) < 0.3 && Math.abs(turn) < 2.6 && Math.abs(all[a.si].s.width - all[b.si].s.width) < 0.3)
        for (let k = 1; k < n; k++) {
          const g = Math.atan2(u.y, u.x) + (turn * k) / n;
          line.push(add(node, mul({ x: Math.cos(g), y: Math.sin(g) }, r0 + ((r1 - r0) * k) / n)));
        }
      fills.push([...line, S, node]);
    } else if (tip) fills.push([E, tip, S]);
    line.push(S);
    arcs.push({ pts: line, height: Math.min(a.height, b.height), depth: Math.min(a.depth, b.depth), kerb: a.kerb && b.kerb });
  }
  // a run may carry a corner at both ends: share its length
  const usedBy = runs.map(() => 0);
  jobs.forEach((j) => {
    usedBy[j.ia]++;
    usedBy[j.ib]++;
  });
  for (const j of jobs) {
    const a = runs[j.ia];
    const b = runs[j.ib];
    const maxA = (fullLen[j.ia] * 0.95) / Math.max(1, usedBy[j.ia]);
    const maxB = (fullLen[j.ib] * 0.95) / Math.max(1, usedBy[j.ib]);
    const ok = cross(j.dA, j.dB) > 0 && j.alpha > 0.3 && j.alpha < Math.PI - 0.12;
    const revA = [...a.pts].reverse();
    // B extended backwards along its start direction (the corner point may lie before its start)
    const extB = [add(b.pts[0], mul(j.dB, -20)), ...b.pts];
    const fil = (R: number) => (ok && R > 0.05 ? fillet(revA, extB, 20, R, maxA, maxB) : null);
    let Rmax = 0;
    if (ok) {
      let lo = 0;
      let hi = 120;
      if (fil(hi)) lo = hi;
      else
        for (let it = 0; it < 22; it++) {
          const m = (lo + hi) / 2;
          if (fil(m)) lo = m;
          else hi = m;
        }
      Rmax = lo;
    }
    const f = fil(Math.min(j.R, Rmax));
    if (!f) {
      // sharp corner: extend both runs to the exact corner point
      a.pts = [...a.pts.slice(0, -1), j.C];
      b.pts = [j.C, ...b.pts.slice(1)];
      corners.push({ key: j.key, C: j.C, R: 0, Rauto: j.Rauto, Rmax, alpha: j.alpha, bis: unit(add(mul(j.dA, -1), j.dB)), arc: [j.C] });
      continue;
    }
    const { O, R, PA, PB, iA, iB } = f;
    const a0 = Math.atan2(PA.y - O.y, PA.x - O.x);
    let sweep = Math.atan2(PB.y - O.y, PB.x - O.x) - a0;
    while (sweep <= 0) sweep += 2 * Math.PI;
    while (sweep > 2 * Math.PI) sweep -= 2 * Math.PI;
    // chords within 2 cm of the true arc (at most 2 m long)
    const n = Math.max(3, Math.ceil(sweep / Math.min(2 * Math.acos(Math.max(0, 1 - 0.02 / R)), 2 / R)));
    const arc = Array.from({ length: n + 1 }, (_, k) => add(O, mul({ x: Math.cos(a0 + (sweep * k) / n), y: Math.sin(a0 + (sweep * k) / n) }, R)));
    // the carriageway gained: the cut-off tail of A, the corner, the cut-off head of B, back along the arc
    const tailA = [PA, ...revA.slice(0, iA + 1).reverse()];
    const headB = [...extB.slice(1, iB + 1), PB];
    const corner = len(sub(j.C, a.pts[a.pts.length - 1])) < 4 ? [j.C] : [];
    fills.push([...tailA, ...corner, ...headB, ...[...arc].reverse()]);
    a.pts = [...revA.slice(iA + 1).reverse(), PA];
    b.pts = [PB, ...extB.slice(Math.max(1, iB + 1))];
    arcs.push({ pts: arc, height: Math.min(a.height, b.height), depth: Math.min(a.depth, b.depth), kerb: a.kerb && b.kerb, radius: R });
    corners.push({ key: j.key, C: j.C, R, Rauto: j.Rauto, Rmax, alpha: j.alpha, bis: unit(sub(O, j.C)), arc });
  }

  const linked = new Set(links.flatMap((l) => [l.ia, l.ib]));
  const edges: KerbLine[] = [...runs.filter((r, i) => r.pts.length > 1 && polyLenOf(r.pts) > (usedBy[i] || linked.has(i) || (!r.clipStart && !r.clipEnd) ? 0.05 : 3)).map((r) => ({ pts: simplify(r.pts), height: r.height, depth: r.depth, kerb: r.kerb, noWalk: r.noWalk })), ...arcs];
  // hairline gaps where three edges nearly meet (steps of the cutting): joined
  const starts = edges.filter((e) => !edges.some((o) => o !== e && len(sub(o.pts[o.pts.length - 1], e.pts[0])) < 0.02));
  for (const e of [...edges]) {
    const E = e.pts[e.pts.length - 1];
    if (edges.some((o) => o !== e && len(sub(o.pts[0], E)) < 0.02)) continue;
    const near = starts.filter((o) => o !== e && len(sub(o.pts[0], E)) < 1).sort((x, y) => len(sub(x.pts[0], E)) - len(sub(y.pts[0], E)))[0];
    if (near) edges.push({ pts: [E, near.pts[0]], height: Math.min(e.height, near.height), depth: Math.min(e.depth, near.depth), kerb: e.kerb && near.kerb, noWalk: e.noWalk || near.noWalk });
  }
  for (const isl of islands) edges.push({ pts: [...isl.pts, isl.pts[0]], height: isl.height, depth: 50, kerb: isl.height > 0, island: true });

  const walks = walksOf(edges, all.map((o) => o.s));

  // centre lines of two-way strips, cut at junctions and splitter islands
  const centre: Vec2[][] = [];
  all.forEach(({ s }, si) => {
    if (s.closed || s.width < 5.5) return;
    const own = stripBox(s);
    const others = all.filter((o, k) => k !== si && boxesMeet(own, stripBox(o.s))).map((o) => o.s);
    const free = (m: Vec2) => !others.some((o) => onStrip(o, m, -0.5)) && !islands.some((i) => i.kind === 'splitter' && nearPoly(i.pts, m, 1.5)) && !fills.some((f) => inPolygon(f, m));
    for (const run of clipRuns(s.pts, false, free)) if (run.length > 1) centre.push(simplify(run, 0.05));
  });
  const discs = all.filter(({ s }) => s.ring).map(({ s, r }) => ({ pts: stripEdges(s).left, kind: (r.opts?.apron ?? 0) > 0 ? ('apron' as const) : ('centre' as const) }));
  return { edges, walks, corners, fills, islands, discs, centre };
}

/** Pavements behind the kerbs, up to 3 m deep, stopping short of any other carriageway; kerbs that continue each other share one strip. */
function walksOf(edges: KerbLine[], strips: RoadStrip[]): Walk[] {
  const list = edges.filter((e) => e.kerb && !e.island && !e.noWalk && e.pts.length > 1);
  const end = (e: KerbLine) => e.pts[e.pts.length - 1];
  const next = list.map((e) => list.findIndex((o) => o !== e && Math.abs(o.height - e.height) < 1e-6 && len(sub(o.pts[0], end(e))) < 0.02));
  const first = new Set(list.map((_, i) => i));
  next.forEach((n) => first.delete(n));
  const done = new Set<number>();
  const out: Walk[] = [];
  // open chains from their first line, then closed loops from any line
  for (const s of [...first, ...list.keys()]) {
    if (done.has(s)) continue;
    const a: Vec2[] = [list[s].pts[0]];
    const max: number[] = [];
    for (let i = s; i >= 0 && !done.has(i); i = next[i]) {
      done.add(i);
      const e = list[i];
      const m = Math.min(PAVEMENT, e.depth, e.radius !== undefined ? e.radius * 0.9 : Infinity);
      if (max.length) max[max.length - 1] = Math.min(m, max[max.length - 1]);
      else max.push(m);
      for (let q = 1; q < e.pts.length; q++) {
        const [p0, p1] = [e.pts[q - 1], e.pts[q]];
        const n = Math.max(1, Math.ceil(len(sub(p1, p0)) / 1.5));
        for (let k = 1; k <= n; k++) a.push(add(p0, mul(sub(p1, p0), k / n))), max.push(m);
      }
    }
    const xs = a.map((p) => p.x);
    const ys = a.map((p) => p.y);
    const box: [number, number, number, number] = [Math.min(...xs) - PAVEMENT, Math.min(...ys) - PAVEMENT, Math.max(...xs) + PAVEMENT, Math.max(...ys) + PAVEMENT];
    const near = strips.filter((q) => boxesMeet(box, stripBox(q)));
    const far = offsetLine(a, 1);
    const b = a.map((p, i) => {
      const n = sub(far[i], p);
      let d = 0.3;
      while (d < max[i] && !near.some((q) => onStrip(q, add(p, mul(n, d)), 0.02))) d += 0.3;
      return add(p, mul(n, d >= max[i] ? max[i] : Math.max(0.15, d - 0.3)));
    });
    out.push({ a, b, height: list[s].height });
  }
  return out;
}

function nearPoly(poly: Vec2[], p: Vec2, d: number): boolean {
  if (inPolygon(poly, p)) return true;
  for (let i = 0; i < poly.length; i++) if (distSeg(p, poly[i], poly[(i + 1) % poly.length]) < d) return true;
  return false;
}

/** Edge lines of the network (kerbed or not); raised side to the left of the polyline. */
export function roadEdgeLines(roads: readonly Road[], kerbed: boolean | null = null, radii?: Record<string, number>): KerbLine[] {
  return roadGeometry(roads, radii).edges.filter((e) => kerbed === null || e.kerb === kerbed);
}

/** Physics kerbs of a road geometry. */
export function geoKerbs(g: RoadGeometry): Curb[] {
  const out: Curb[] = [];
  for (const l of g.edges) if (l.kerb) for (let i = 0; i + 1 < l.pts.length; i++) out.push({ a: l.pts[i], b: l.pts[i + 1], height: l.height, depth: l.depth });
  return out;
}

/** Physics kerbs of the road network. */
export function roadKerbs(roads: readonly Road[] | undefined, radii?: Record<string, number>): Curb[] {
  if (!roads?.length) return [];
  return geoKerbs(roadGeometry(roads, radii));
}

/** Centre line markings (dashed in the drawing). */
export function roadCentreLines(roads: readonly Road[], radii?: Record<string, number>): Vec2[][] {
  return roadGeometry(roads, radii).centre;
}

/** Is the point on any carriageway of the network? */
export function onRoad(roads: readonly Road[] | undefined, p: Vec2): boolean {
  return !!roads?.some((r) => r.strips.some((s) => onStrip(s, p)));
}

/** Short description for lists. */
export function roadLabel(r: Road): string {
  const base = r.src === 'osm' ? `${r.name ? `${r.name} ` : ''}(OSM${r.osmClass ? `: ${r.osmClass}` : ''}${r.photo ? ', wg zdjęcia' : ''})` : r.src === 'photo' ? 'Ze zdjęcia' : ROAD_KINDS[r.kind].label;
  const o = r.opts;
  if (r.kind === 'roundabout' && o)
    return `${base} Ø ${2 * (o.radius ?? 18)} m · jezdnia ronda ${o.ring} m${o.apron ? ` · opaska ${o.apron} m` : ''} · ${o.arms?.length ?? 0} wloty`;
  const w = r.strips[0]?.width ?? 7;
  const lenTot = r.kind === 'straight' || r.kind === 'curve' || r.kind === 'free' ? ` · ${Math.round(polyLenOf(r.strips[0].pts))} m` : r.opts?.arms ? ` · ${r.opts.arms.length} wloty` : '';
  return `${base}${lenTot} · jezdnia ${w.toLocaleString('pl-PL')} m · ${r.kerb > 0 ? `krawężnik ${Math.round(r.kerb * 100)} cm` : 'bez krawężnika (pobocze)'} · R ${r.opts?.cornerR ?? CORNER_R} m`;
}

export { D2R };

/** Offset a polyline to its left by d (per-vertex averaged normals). */
export function offsetLine(p: Vec2[], d: number): Vec2[] {
  return p.map((q, i) => {
    const a = p[Math.max(0, i - 1)];
    const b = p[Math.min(p.length - 1, i + 1)];
    const n = perp(unit(sub(b, a)));
    return add(q, mul(n, d));
  });
}
