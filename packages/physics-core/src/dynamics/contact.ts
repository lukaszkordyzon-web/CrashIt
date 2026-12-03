import type { Vec2 } from '../math/vec2';

export interface Penetration {
  /** Overlap depth along n [m] (≤ 0: separated). */
  depth: number;
  /** Unit normal pointing from body A to body B. */
  n: Vec2;
  /** Approximate contact point (deepest vertex). */
  point: Vec2;
}

const axesOf = (p: Vec2[]): Vec2[] =>
  p.map((a, i) => {
    const b = p[(i + 1) % p.length];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const l = Math.hypot(ex, ey) || 1;
    return { x: ey / l, y: -ex / l };
  });

const span = (p: Vec2[], n: Vec2): [number, number] => {
  let lo = Infinity;
  let hi = -Infinity;
  for (const q of p) {
    const d = q.x * n.x + q.y * n.y;
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  return [lo, hi];
};

/**
 * Separating-axis test of two convex polygons (world coordinates). Returns the axis of minimum overlap,
 * oriented from A to B, and the deepest vertex as the contact point.
 */
export function polygonPenetration(A: Vec2[], B: Vec2[]): Penetration {
  const ca = A.reduce((s, p) => ({ x: s.x + p.x / A.length, y: s.y + p.y / A.length }), { x: 0, y: 0 });
  const cb = B.reduce((s, p) => ({ x: s.x + p.x / B.length, y: s.y + p.y / B.length }), { x: 0, y: 0 });
  let best: { depth: number; n: Vec2; fromA: boolean } = { depth: Infinity, n: { x: 1, y: 0 }, fromA: true };
  for (const [axes, fromA] of [
    [axesOf(A), true],
    [axesOf(B), false],
  ] as Array<[Vec2[], boolean]>) {
    for (let n of axes) {
      if ((cb.x - ca.x) * n.x + (cb.y - ca.y) * n.y < 0) n = { x: -n.x, y: -n.y };
      const [alo, ahi] = span(A, n);
      const [blo, bhi] = span(B, n);
      const depth = Math.min(ahi - blo, bhi - alo);
      if (depth < best.depth) best = { depth, n, fromA };
    }
  }
  const { n } = best;
  // Deepest vertex: of B into A (lowest along n) for an A-face axis, of A into B (highest along n) otherwise.
  const src = best.fromA ? B : A;
  let point = src[0];
  let ext = best.fromA ? Infinity : -Infinity;
  for (const q of src) {
    const d = q.x * n.x + q.y * n.y;
    if (best.fromA ? d < ext : d > ext) {
      ext = d;
      point = q;
    }
  }
  return { depth: best.depth, n, point };
}
