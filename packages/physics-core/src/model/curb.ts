import type { Vec2 } from '../math/vec2';

/**
 * A kerb: straight face from `a` to `b`, the raised surface (pavement, verge) lies to the LEFT of a→b,
 * within `depth` metres of the face (default: unbounded).
 */
export interface Curb {
  a: Vec2;
  b: Vec2;
  /** Height of the raised side above the carriageway [m] (typ. 0.06 lowered, 0.12 standard, 0.2 high). */
  height: number;
  depth?: number;
}

/** Ground height [m] at a point: the highest kerb strip containing it, 0 on the carriageway. */
export function groundHeight(curbs: readonly Curb[] | undefined, p: Vec2): number {
  if (!curbs) return 0;
  let h = 0;
  for (const c of curbs) {
    if (c.height <= h) continue;
    const s = curbLocal(c, p);
    if (s && s.d >= 0 && s.d <= (c.depth ?? Infinity)) h = c.height;
  }
  return h;
}

/**
 * Local kerb coordinates: `t` along the face (0..len), `d` distance into the raised side, `n` unit normal pointing into
 * the raised side. Null when the point is beyond the ends of the face.
 */
export function curbLocal(c: Curb, p: Vec2): { t: number; d: number; n: Vec2 } | null {
  const dx = c.b.x - c.a.x;
  const dy = c.b.y - c.a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return null;
  const ex = dx / len;
  const ey = dy / len;
  const px = p.x - c.a.x;
  const py = p.y - c.a.y;
  const t = px * ex + py * ey;
  if (t < 0 || t > len) return null;
  return { t, d: -px * ey + py * ex, n: { x: -ey, y: ex } };
}

/** The kerb whose face the segment p0→p1 crosses upwards (the one that raises the ground to `h1`). */
export function crossedCurb(curbs: readonly Curb[], p0: Vec2, p1: Vec2, h1: number): { curb: Curb; n: Vec2; depth: number } | null {
  let best: { curb: Curb; n: Vec2; depth: number } | null = null;
  for (const c of curbs) {
    if (Math.abs(c.height - h1) > 1e-9) continue;
    const s1 = curbLocal(c, p1);
    if (!s1 || s1.d < 0 || s1.d > (c.depth ?? Infinity)) continue;
    const s0 = curbLocal(c, p0);
    const d0 = s0 ? s0.d : -1;
    if (d0 >= 0) continue; // already on this strip
    if (!best || s1.d < best.depth) best = { curb: c, n: s1.n, depth: s1.d };
  }
  return best;
}

/**
 * Kerbs of a schematic four-arm intersection: carriageways |y| < half and |x| < half, raised everywhere else.
 * Each quadrant is bounded by two kerb faces meeting at its inner corner.
 */
export function intersectionCurbs(half: number, height: number, extent = 400): Curb[] {
  const out: Curb[] = [];
  for (const sx of [1, -1]) {
    for (const sy of [1, -1]) {
      const c = { x: sx * half, y: sy * half };
      const alongX = { x: sx * extent, y: sy * half };
      const alongY = { x: sx * half, y: sy * extent };
      // raised side must be to the left of a→b
      const leftOf = (a: Vec2, b: Vec2, q: Vec2) => (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x) > 0;
      const inside = { x: sx * (half + 1), y: sy * (half + 1) };
      out.push(leftOf(c, alongX, inside) ? { a: c, b: alongX, height } : { a: alongX, b: c, height });
      out.push(leftOf(c, alongY, inside) ? { a: c, b: alongY, height } : { a: alongY, b: c, height });
    }
  }
  return out;
}
