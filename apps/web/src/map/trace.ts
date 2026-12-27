import type { Vec2 } from '@crashit/physics-core';

/**
 * Carriageway edges read from an aerial photo. The colour of the asphalt is taken where the user clicked (or along a
 * known centre line); then, every metre along the road, a cross profile is searched outwards for the place where the
 * asphalt ends. The profile is a median over several metres of road, so painted dashes and parked cars mostly drop
 * out. No machine learning: the result is a proposal for the user to check.
 */

/** Photo resampled to local metres: north up, row 0 at the top. */
export interface Raster {
  /** West and north edge [m]. */
  x0: number;
  y1: number;
  /** Metres per pixel. */
  res: number;
  w: number;
  h: number;
  rgba: Uint8ClampedArray;
}

export interface Trace {
  /** Centre line, evenly spaced. */
  pts: Vec2[];
  /** Median width [m] and its spread (median deviation) along the road. */
  width: number;
  spread: number;
  /** Share of the cross-sections where an edge was really seen. */
  seen: number;
}

type Col = [number, number, number];

const STEP = 1;
const DO = 0.2;
/** Half length of road averaged into one profile [m]: a parked car covers less than half of it. */
const ALONG = 4;
const REACH = 13;
/** A strip of another colour narrower than this is paint, a crack or a drain, not the edge [m]. */
const PAINT = 0.7;
const [W_MIN, W_MAX] = [2.8, 24];

const median = (a: number[]): number => {
  const s = [...a].sort((p, q) => p - q);
  const n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN;
};
const at = (p: Vec2, th: number, s: number, o: number): Vec2 => ({ x: p.x + s * Math.cos(th) - o * Math.sin(th), y: p.y + s * Math.sin(th) + o * Math.cos(th) });

/** Lightness and two opponent colours (red–green, yellow–blue), averaged over 3 × 3 pixels; null outside the photo. */
export function colourAt(r: Raster, p: Vec2): Col | null {
  const i = Math.floor((p.x - r.x0) / r.res);
  const j = Math.floor((r.y1 - p.y) / r.res);
  if (i < 1 || j < 1 || i >= r.w - 1 || j >= r.h - 1) return null;
  let [R, G, B] = [0, 0, 0];
  for (let b = j - 1; b <= j + 1; b++)
    for (let a = i - 1; a <= i + 1; a++) {
      const k = 4 * (b * r.w + a);
      if (!r.rgba[k + 3]) return null;
      R += r.rgba[k];
      G += r.rgba[k + 1];
      B += r.rgba[k + 2];
    }
  return [(R + G + B) / 27, (R - G) / 9, ((R + G) / 2 - B) / 9];
}

/** How unlike the asphalt a colour is. Shade darkens without changing the hue, so darker counts for less. */
const unlike = (c: Col, m: Col): number => {
  const dl = c[0] - m[0];
  return Math.hypot(dl < 0 ? 0.55 * dl : dl, 1.8 * (c[1] - m[1]), 1.8 * (c[2] - m[2]));
};

interface Model {
  col: Col;
  /** Colour distance above which it is no longer asphalt. */
  tol: number;
}
function modelFrom(cols: Col[]): Model | null {
  if (cols.length < 8) return null;
  const col: Col = [median(cols.map((c) => c[0])), median(cols.map((c) => c[1])), median(cols.map((c) => c[2]))];
  const noise = median(cols.map((c) => unlike(c, col)));
  return { col, tol: Math.max(11, Math.min(26, 4 * noise)) };
}

interface Section {
  /** Offsets of the left (+) and right (−) edge from the point; null = not seen within reach. */
  l: number | null;
  r: number | null;
  /** The road surface is under the point itself. */
  on: boolean;
  /** Median colour between the edges. */
  col: Col | null;
}

/** Cross-section of the road at p, heading th. */
function section(img: Raster, p: Vec2, th: number, m: Model, reach = REACH): Section | null {
  const n = Math.round(reach / DO);
  const prof: Array<Col | null> = [];
  for (let k = -n; k <= n; k++) {
    const c: Col[] = [];
    for (let s = -ALONG; s <= ALONG; s += 0.5) {
      const q = colourAt(img, at(p, th, s, k * DO));
      if (q) c.push(q);
    }
    prof.push(c.length > ALONG ? [median(c.map((q) => q[0])), median(c.map((q) => q[1])), median(c.map((q) => q[2]))] : null);
  }
  if (!prof[n]) return null;
  const isRoad = prof.map((c) => !!c && unlike(c, m.col) < m.tol);
  let inner = 0;
  const near = Math.round(1 / DO);
  for (let k = -near; k <= near; k++) if (isRoad[n + k]) inner++;
  const on = inner >= near;
  const need = Math.round(PAINT / DO);
  const edge = (sg: 1 | -1): number | null => {
    let run = 0;
    for (let k = 0; k <= n; k++) {
      if (!prof[n + sg * k]) return null;
      run = isRoad[n + sg * k] ? 0 : run + 1;
      if (run < need) continue;
      // the photo blurs the border: the edge is half way between the two colours
      const d = (q: number) => (prof[n + sg * q] ? unlike(prof[n + sg * q]!, m.col) : 0);
      const first = k - run + 1;
      const half = d(first + 2) / 2;
      let q = Math.max(1, first - 1);
      while (q < first + 2 && d(q) < half) q++;
      const [d0, d1] = [d(q - 1), d(q)];
      return (q - 1 + (d1 > d0 ? Math.max(0, Math.min(1, (half - d0) / (d1 - d0))) : 0.5)) * DO;
    }
    return null;
  };
  const l = on ? edge(1) : null;
  const r = on ? edge(-1) : null;
  const inside = prof.filter((c, k): c is Col => !!c && isRoad[k] && (k - n) * DO > -(r ?? 2) && (k - n) * DO < (l ?? 2));
  const col: Col | null = inside.length ? [median(inside.map((c) => c[0])), median(inside.map((c) => c[1])), median(inside.map((c) => c[2]))] : null;
  return { l, r: r === null ? null : -r, on, col };
}

/** Direction of the road at p: long run of asphalt along it, short across. */
function heading(img: Raster, p: Vec2, m: Model): number | null {
  const run = (th: number): number => {
    let gap = 0;
    let s = 0;
    for (; s < 45; s += 0.5) {
      const c = colourAt(img, at(p, th, s, 0));
      if (!c) break;
      gap = unlike(c, m.col) < m.tol ? 0 : gap + 0.5;
      if (gap > 2.5) break;
    }
    return s - gap;
  };
  const cand: Array<{ th: number; run: number }> = [];
  for (let d = 0; d < 180; d += 3) {
    const th = (d * Math.PI) / 180;
    cand.push({ th, run: run(th) + run(th + Math.PI) });
  }
  const best = Math.max(...cand.map((c) => c.run));
  if (best < 8) return null;
  let out: number | null = null;
  let w0 = Infinity;
  for (const c of cand) {
    if (c.run < 0.6 * best) continue;
    const q = section(img, p, c.th, m);
    if (!q || q.l === null || q.r === null) continue;
    // the narrowest section is square to the road; a long run breaks ties
    const w = (q.l - q.r) * (1 + 0.3 * (1 - c.run / best));
    if (w < w0) [w0, out] = [w, c.th];
  }
  return out;
}

interface Node {
  p: Vec2;
  w: number | null;
  /** 2 = both edges seen, 1 = one, 0 = carried on straight (junction, tree, shade). */
  n: 0 | 1 | 2;
}

function smoothLine(nodes: Node[], half: number): Vec2[] {
  return nodes.map((_, i) => {
    const k = Math.min(half, i, nodes.length - 1 - i);
    let [x, y, s] = [0, 0, 0];
    for (let j = i - k; j <= i + k; j++) {
      const g = nodes[j].n === 0 ? 0.3 : nodes[j].n;
      [x, y, s] = [x + g * nodes[j].p.x, y + g * nodes[j].p.y, s + g];
    }
    return { x: x / s, y: y / s };
  });
}

function summary(nodes: Node[], pts: Vec2[]): Trace | null {
  const ws = nodes.flatMap((q) => (q.w === null ? [] : [q.w]));
  if (ws.length < 4) return null;
  const width = median(ws);
  return {
    pts,
    width: Math.round(width * 10) / 10,
    spread: median(ws.map((w) => Math.abs(w - width))),
    seen: nodes.filter((q) => q.n > 0).length / nodes.length,
  };
}

/** Follow the road under a click, both ways, as far as its edges can be seen. */
export function traceRoad(img: Raster, click: Vec2, reach = 70): Trace | 'colour' | 'edges' {
  const cols: Col[] = [];
  for (let a = -1; a <= 1; a += 0.2)
    for (let b = -1; b <= 1; b += 0.2) {
      const c = a * a + b * b <= 1 ? colourAt(img, { x: click.x + a, y: click.y + b }) : null;
      if (c) cols.push(c);
    }
  const m = modelFrom(cols);
  // grass, soil and roofs are yellowish or red, asphalt is not; a green cast of the whole photo is common
  if (!m || m.col[1] > 16 || m.col[1] < -34 || m.col[2] > 24 || m.col[2] < -34) return 'colour';
  let th = heading(img, click, m);
  if (th === null) return 'edges';
  let p = click;
  let w = 0;
  for (let k = 0; k < 3; k++) {
    const q = section(img, p, th, m);
    if (!q || q.l === null || q.r === null) return 'edges';
    p = at(p, th, 0, (q.l + q.r) / 2);
    w = q.l - q.r;
  }
  if (w < W_MIN || w > W_MAX) return 'edges';

  const walk = (th0: number): Node[] => {
    const out: Node[] = [];
    const widths = [w];
    let col = m.col;
    let q = p;
    let dir = th0;
    let blind = 0;
    for (let s = STEP; s <= reach; s += STEP) {
      q = at(q, dir, STEP, 0);
      const c = section(img, q, dir, { col, tol: m.tol });
      if (!c) break;
      const ref = median(widths.slice(-15));
      // an edge counts when it is where the width so far says it should be
      const ok = (o: number | null) => o !== null && Math.abs(Math.abs(o) - ref / 2) < 0.8;
      const [L, R] = [ok(c.l), ok(c.r)];
      const both = c.l !== null && c.r !== null && Math.abs(c.l - c.r - ref) < 0.15 * ref + 0.4 && Math.abs(c.l + c.r) < 2;
      const shift = both ? (c.l! + c.r!) / 2 : L && !R ? c.l! - ref / 2 : R && !L ? c.r! + ref / 2 : null;
      if (shift === null) {
        blind += STEP;
        out.push({ p: q, w: null, n: 0 });
        if (blind > 26) break;
        continue;
      }
      blind = 0;
      q = at(q, dir, 0, Math.max(-0.5, Math.min(0.5, shift)));
      if (both) {
        widths.push(c.l! - c.r!);
        if (c.col) col = col.map((v, k) => 0.95 * v + 0.05 * c.col![k]) as Col;
      }
      out.push({ p: q, w: both ? c.l! - c.r! : null, n: both ? 2 : 1 });
      const back = out.slice(-9).filter((e) => e.n > 0);
      if (back.length >= 5) {
        // least-squares direction of the last metres
        const [mx, my] = [back.reduce((a, e) => a + e.p.x, 0) / back.length, back.reduce((a, e) => a + e.p.y, 0) / back.length];
        let [xx, yy, xy] = [0, 0, 0];
        for (const e of back) [xx, yy, xy] = [xx + (e.p.x - mx) ** 2, yy + (e.p.y - my) ** 2, xy + (e.p.x - mx) * (e.p.y - my)];
        let t = 0.5 * Math.atan2(2 * xy, xx - yy);
        if (Math.cos(t - dir) < 0) t += Math.PI;
        dir += 0.6 * Math.atan2(Math.sin(t - dir), Math.cos(t - dir));
      }
    }
    while (out.length && out[out.length - 1].n === 0) out.pop();
    return out;
  };
  const nodes: Node[] = [...walk(th + Math.PI).reverse(), { p, w, n: 2 }, ...walk(th)];
  if (nodes.length < 8) return 'edges';
  const t = summary(nodes, smoothLine(nodes, 5));
  // a narrow strip that keeps getting lost is a gap between parked cars, not a road
  if (!t || t.seen < 0.6 || t.width < W_MIN || (t.width < 4.5 && t.seen < 0.8)) return 'edges';
  return t;
}

/** Points every `d` metres along a polyline (ends kept). */
export function resample(p: readonly Vec2[], d: number): Vec2[] {
  const L = [0];
  for (let i = 1; i < p.length; i++) L.push(L[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y));
  const n = Math.max(1, Math.round(L[L.length - 1] / d));
  const out: Vec2[] = [];
  let j = 1;
  for (let k = 0; k <= n; k++) {
    const s = (L[L.length - 1] * k) / n;
    while (j < p.length - 1 && L[j] < s) j++;
    const t = L[j] > L[j - 1] ? (s - L[j - 1]) / (L[j] - L[j - 1]) : 0;
    out.push({ x: p[j - 1].x + t * (p[j].x - p[j - 1].x), y: p[j - 1].y + t * (p[j].y - p[j - 1].y) });
  }
  return out;
}

/** Correct a known centre line (OpenStreetMap) to the photo: sideways position and width. Null = edges not visible enough. */
export function fitRoad(img: Raster, line: readonly Vec2[], width: number): Trace | null {
  const g = resample(line, 1.5);
  const dirs = g.map((_, i) => {
    const [a, b] = [g[Math.max(0, i - 1)], g[Math.min(g.length - 1, i + 1)]];
    return Math.atan2(b.y - a.y, b.x - a.x);
  });
  const cols = g.flatMap((p, i) => [-1.2, -0.6, 0, 0.6, 1.2].flatMap((o) => colourAt(img, at(p, dirs[i], 0, o)) ?? []));
  const cs: Col[] = [];
  for (let i = 0; i + 2 < cols.length; i += 3) cs.push([cols[i], cols[i + 1], cols[i + 2]]);
  const m = modelFrom(cs);
  if (!m) return null;
  const seen = g.map((p, i) => {
    const c = section(img, p, dirs[i], m);
    if (!c || c.l === null || c.r === null) return null;
    const w = c.l - c.r;
    const o = (c.l + c.r) / 2;
    return w >= W_MIN && w > 0.5 * width && w < 1.7 * width && Math.abs(o) < 3.5 ? { o, w } : null;
  });
  const good = seen.filter((q) => q !== null);
  if (good.length < 6 || good.length < 0.3 * g.length) return null;
  const w = median(good.map((q) => q.w));
  // sections of another width are lay-bys and junctions: they do not tell where the axis is
  const use = seen.map((q) => (q && Math.abs(q.w - w) < 0.15 * w + 0.4 ? q : null));
  if (use.filter(Boolean).length < 5) return null;
  const nodes: Node[] = g.map((p, i) => {
    const near: number[] = [];
    for (let r = 4; near.length < 3 && r < g.length + 4; r += 4) {
      near.length = 0;
      for (let j = Math.max(0, i - r); j <= Math.min(g.length - 1, i + r); j++) if (use[j]) near.push(use[j]!.o);
    }
    return { p: at(p, dirs[i], 0, median(near)), w: use[i]?.w ?? null, n: use[i] ? 2 : 0 };
  });
  return summary(nodes, smoothLine(nodes, 3));
}

/** Few points that describe the traced line: two for a straight road, else one every ~10 m. */
export function controlPoints(pts: readonly Vec2[]): Vec2[] {
  const r = (p: Vec2): Vec2 => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });
  const [a, b] = [pts[0], pts[pts.length - 1]];
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  const off = Math.max(...pts.map((p) => (L ? Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / L : Infinity)));
  return off < 0.25 ? [r(a), r(b)] : resample(pts, 10).map(r);
}
