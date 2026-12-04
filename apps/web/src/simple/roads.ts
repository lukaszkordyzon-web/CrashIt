import type { Curb, Vec2 } from '@crashit/physics-core';

/**
 * Road network of the scene, built from templates (straight, curve, crossroads, T-junction, roundabout) or drawn
 * freehand. Each road is one or more strips (a centre line with a carriageway width); kerbs run along both edges of a
 * strip and are cut away wherever another strip of the network covers them — so the kerbs of a junction or of a
 * roundabout's arms come out right by themselves.
 */
export type RoadKind = 'straight' | 'curve' | 'cross' | 'tee' | 'roundabout' | 'free';

export interface RoadStrip {
  /** Centre line (dense enough for curves). */
  pts: Vec2[];
  /** Closed loop (roundabout ring). */
  closed?: boolean;
  /** Carriageway width [m]. */
  width: number;
}

export interface Road {
  kind: RoadKind;
  strips: RoadStrip[];
  /** Kerb height [m]; 0 = no kerb (rural road with a verge). */
  kerb: number;
  /** Points the user clicked (kept for listing and re-editing). */
  ctrl: Vec2[];
}

export const ROAD_KINDS: Record<RoadKind, { label: string; clicks: number; hint: string }> = {
  straight: { label: 'Prosta', clicks: 2, hint: 'Kliknij początek i koniec odcinka drogi.' },
  curve: { label: 'Łuk', clicks: 3, hint: 'Kliknij początek łuku, punkt na łuku i jego koniec.' },
  cross: { label: 'Skrzyżowanie', clicks: 2, hint: 'Kliknij środek skrzyżowania, potem punkt na osi jednej z dróg (kierunek).' },
  tee: { label: 'Skrzyżowanie T', clicks: 2, hint: 'Kliknij środek skrzyżowania, potem punkt na drodze podporządkowanej (kierunek „nóżki” T).' },
  roundabout: { label: 'Rondo', clicks: 2, hint: 'Kliknij środek ronda, potem punkt na osi jednego z wlotów (kierunek wlotów).' },
  free: { label: 'Odręczna', clicks: 0, hint: 'Klikaj kolejne punkty osi drogi (na łukach kilka); koniec: drugie kliknięcie w ostatni punkt albo Esc.' },
};

/** Arm length of the junction templates [m]. */
const ARM = 45;
/** Width of the pavement / verge behind a kerb, used as the raised strip of the physics kerb [m]. */
const PAVEMENT = 3;

const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
const len = (a: Vec2) => Math.hypot(a.x, a.y);
const unit = (a: Vec2): Vec2 => {
  const l = len(a) || 1;
  return { x: a.x / l, y: a.y / l };
};
const perp = (a: Vec2): Vec2 => ({ x: -a.y, y: a.x });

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
  let am = ang(m) - a0;
  let a1 = ang(b) - a0;
  const wrap = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  am = wrap(am);
  a1 = wrap(a1);
  // go the way that passes through m
  const sweep = am < a1 ? a1 : a1 - 2 * Math.PI;
  const n = Math.max(4, Math.ceil((Math.abs(sweep) * r) / 1.5));
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = a0 + (sweep * i) / n;
    return { x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) };
  });
}

/** Centripetal Catmull-Rom through the points, sampled about every metre. */
function smooth(p: Vec2[]): Vec2[] {
  if (p.length < 3) return p;
  const out: Vec2[] = [p[0]];
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[Math.max(0, i - 1)];
    const p1 = p[i];
    const p2 = p[i + 1];
    const p3 = p[Math.min(p.length - 1, i + 2)];
    const n = Math.max(2, Math.ceil(len(sub(p2, p1)) / 1.5));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) });
    }
  }
  return out;
}

/** Roundabout sizes offered: outer radius of the ring [m] and ring carriageway width. */
export const ROUNDABOUTS: Array<[number, string, string]> = [
  [13, 'małe (Ø 26 m)', 'rondo miejskie, jeden pas'],
  [18, 'średnie (Ø 36 m)', 'typowe rondo, szeroki pas'],
  [26, 'duże (Ø 52 m)', 'rondo dwupasowe'],
];

export interface RoadOpts {
  width: number;
  kerb: number;
  /** Roundabout outer radius [m]. */
  radius?: number;
}

/** Build a road from the clicked points. Null when there are not enough points. */
export function makeRoad(kind: RoadKind, ctrl: Vec2[], o: RoadOpts): Road | null {
  const w = o.width;
  const S = (pts: Vec2[], extra: Partial<RoadStrip> = {}): RoadStrip => ({ pts, width: w, ...extra });
  let strips: RoadStrip[];
  if (kind === 'free') {
    if (ctrl.length < 2) return null;
    strips = [S(smooth(ctrl))];
  } else {
    if (ctrl.length < ROAD_KINDS[kind].clicks) return null;
    const [a, b, c] = ctrl;
    const e = unit(sub(b, a));
    if (len(sub(b, a)) < 0.5) return null;
    const n = perp(e);
    if (kind === 'straight') strips = [S([a, b])];
    else if (kind === 'curve') strips = [S(arc3(a, b, c) ?? [a, c])];
    else if (kind === 'cross') strips = [S([add(a, mul(e, -ARM)), add(a, mul(e, ARM))]), S([add(a, mul(n, -ARM)), add(a, mul(n, ARM))])];
    else if (kind === 'tee') strips = [S([add(a, mul(n, -ARM)), add(a, mul(n, ARM))]), S([a, add(a, mul(e, ARM))])];
    else {
      const R = o.radius ?? 18;
      const wr = R <= 14 ? 5.5 : R <= 20 ? 7 : 9;
      const rc = R - wr / 2;
      const nSeg = Math.ceil((2 * Math.PI * rc) / 1.5);
      const a0 = Math.atan2(e.y, e.x);
      const ring = Array.from({ length: nSeg }, (_, i) => {
        const t = a0 + (2 * Math.PI * i) / nSeg;
        return { x: a.x + rc * Math.cos(t), y: a.y + rc * Math.sin(t) };
      });
      strips = [{ pts: ring, closed: true, width: wr }];
      for (let k = 0; k < 4; k++) {
        const u = { x: Math.cos(a0 + (k * Math.PI) / 2), y: Math.sin(a0 + (k * Math.PI) / 2) };
        strips.push(S([add(a, mul(u, rc)), add(a, mul(u, R + ARM))]));
      }
    }
  }
  return { kind, strips, kerb: o.kerb, ctrl };
}

/** Segments of a strip's centre line. */
function segs(s: RoadStrip): Array<[Vec2, Vec2]> {
  const out: Array<[Vec2, Vec2]> = [];
  for (let i = 0; i + 1 < s.pts.length; i++) out.push([s.pts[i], s.pts[i + 1]]);
  if (s.closed && s.pts.length > 2) out.push([s.pts[s.pts.length - 1], s.pts[0]]);
  return out;
}

function distSeg(p: Vec2, a: Vec2, b: Vec2): number {
  const d = sub(b, a);
  const l2 = d.x * d.x + d.y * d.y;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / l2)) : 0;
  return Math.hypot(p.x - a.x - d.x * t, p.y - a.y - d.y * t);
}

/** Is the point on the carriageway of the strip? */
export function onStrip(s: RoadStrip, p: Vec2, margin = 0): boolean {
  const h = s.width / 2 - margin;
  for (const [a, b] of segs(s)) if (distSeg(p, a, b) < h) return true;
  return false;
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

/** Cut a polyline into pieces ≤ step and keep the runs where `keep(piece midpoint, piece direction)` holds. */
function clipRuns(line: Vec2[], closed: boolean, keep: (m: Vec2, dir: Vec2) => boolean, step = 0.8): Vec2[][] {
  const pts = closed ? [...line, line[0]] : line;
  const runs: Vec2[][] = [];
  let cur: Vec2[] | null = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const L = len(sub(b, a));
    if (L < 1e-6) continue;
    const n = Math.max(1, Math.ceil(L / step));
    const dir = mul(sub(b, a), 1 / L);
    for (let k = 0; k < n; k++) {
      const p0 = add(a, mul(sub(b, a), k / n));
      const p1 = add(a, mul(sub(b, a), (k + 1) / n));
      if (keep(mul(add(p0, p1), 0.5), dir)) {
        if (!cur) runs.push((cur = [p0]));
        cur.push(p1);
      } else cur = null;
    }
  }
  // a closed loop kept all round: join the last run to the first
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
function simplify(run: Vec2[], tol = 0.04): Vec2[] {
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

const allStrips = (roads: readonly Road[]) => roads.flatMap((r) => r.strips.map((s) => ({ s, r })));

/** Kerb lines of the network (each a polyline), with the side of the pavement and the kerb height. */
export interface KerbLine {
  pts: Vec2[];
  height: number;
  /** Depth of the raised strip [m]. */
  depth: number;
}

function centroid(p: Vec2[]): Vec2 {
  const c = p.reduce((a, q) => add(a, q), { x: 0, y: 0 });
  return mul(c, 1 / p.length);
}

/** Edges of the network that are not covered by another strip; raised side to the left of the polyline. */
export function roadEdgeLines(roads: readonly Road[], kerbed: boolean | null = null): Array<KerbLine & { kerb: boolean }> {
  const all = allStrips(roads);
  const out: Array<KerbLine & { kerb: boolean }> = [];
  all.forEach(({ s, r }, si) => {
    const others = all.filter((_, k) => k !== si).map((o) => o.s);
    const { left, right } = stripEdges(s);
    const kerb = r.kerb > 0;
    if (kerbed !== null && kerbed !== kerb) return;
    // raised (outer) side is to the left of the left edge in the strip's direction, and to the right of the right edge
    const edges: Array<[Vec2[], number]> = [
      [left, s.closed ? Math.max(1, len(sub(left[0], centroid(s.pts)))) : PAVEMENT],
      [[...right].reverse(), PAVEMENT],
    ];
    for (const [line, depth] of edges) {
      const keep = (m: Vec2, dir: Vec2) => {
        const out = add(m, mul(perp(dir), 0.4));
        return !others.some((o) => onStrip(o, m, 0.02) || onStrip(o, out));
      };
      for (const run of clipRuns(line, !!s.closed, keep)) if (run.length > 1) out.push({ pts: simplify(run), height: r.kerb, depth, kerb });
    }
  });
  return out;
}

/** Physics kerbs of the road network. */
export function roadKerbs(roads: readonly Road[] | undefined): Curb[] {
  if (!roads?.length) return [];
  const out: Curb[] = [];
  for (const l of roadEdgeLines(roads, true)) for (let i = 0; i + 1 < l.pts.length; i++) out.push({ a: l.pts[i], b: l.pts[i + 1], height: l.height, depth: l.depth });
  return out;
}

/** Centre line markings (dashed in the drawing): centre lines of two-way strips, cut at junctions. */
export function roadCentreLines(roads: readonly Road[]): Vec2[][] {
  const all = allStrips(roads);
  const out: Vec2[][] = [];
  all.forEach(({ s }, si) => {
    if (s.closed || s.width < 5.5) return;
    const others = all.filter((_, k) => k !== si).map((o) => o.s);
    for (const run of clipRuns(s.pts, false, (m) => !others.some((o) => onStrip(o, m, -0.5)))) if (run.length > 1) out.push(simplify(run, 0.05));
  });
  return out;
}

/** Outline polygon of a strip's carriageway (for filling). */
export function stripPolygon(s: RoadStrip): Vec2[][] {
  const { left, right } = stripEdges(s);
  if (s.closed) return [left, right];
  return [[...left, ...[...right].reverse()]];
}

/** Islands (inside of roundabout rings). */
export function roadIslands(roads: readonly Road[]): Vec2[][] {
  return allStrips(roads)
    .filter(({ s }) => s.closed)
    .map(({ s }) => {
      const { left, right } = stripEdges(s);
      const c = centroid(s.pts);
      // inner edge = the one closer to the centre
      return len(sub(left[0], c)) < len(sub(right[0], c)) ? left : right;
    });
}

/** Is the point on any carriageway of the network? */
export function onRoad(roads: readonly Road[] | undefined, p: Vec2): boolean {
  return !!roads?.some((r) => r.strips.some((s) => onStrip(s, p)));
}

/** Short description for lists. */
export function roadLabel(r: Road): string {
  const base = ROAD_KINDS[r.kind].label;
  const w = r.strips[r.kind === 'roundabout' ? 1 : 0]?.width ?? 7;
  const lenTot = r.kind === 'straight' || r.kind === 'curve' || r.kind === 'free' ? ` · ${Math.round(polyLen(r.strips[0].pts))} m` : '';
  return `${base}${lenTot} · jezdnia ${w.toLocaleString('pl-PL')} m · ${r.kerb > 0 ? `krawężnik ${Math.round(r.kerb * 100)} cm` : 'bez krawężnika (pobocze)'}`;
}

export const polyLen = (p: Vec2[]) => p.reduce((s, q, i) => (i ? s + len(sub(q, p[i - 1])) : 0), 0);
