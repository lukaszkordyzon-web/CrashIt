import type { Vec2 } from './vec2';

/** Symmetric/general 2×2 matrix stored row-major [a b; c d]. */
export interface Mat2 {
  a: number;
  b: number;
  c: number;
  d: number;
}

export const det2 = (m: Mat2): number => m.a * m.d - m.b * m.c;

export const mulVec2 = (m: Mat2, v: Vec2): Vec2 => ({
  x: m.a * v.x + m.b * v.y,
  y: m.c * v.x + m.d * v.y,
});

/** Solve M x = rhs. Throws on a (numerically) singular matrix. */
export function solve2(m: Mat2, rhs: Vec2): Vec2 {
  const det = det2(m);
  const scaleM = Math.abs(m.a) + Math.abs(m.b) + Math.abs(m.c) + Math.abs(m.d);
  if (!(Math.abs(det) > 1e-14 * scaleM * scaleM)) {
    throw new Error('solve2: singular matrix');
  }
  return {
    x: (m.d * rhs.x - m.b * rhs.y) / det,
    y: (-m.c * rhs.x + m.a * rhs.y) / det,
  };
}

/** Quadratic/bilinear form uᵀ M v. */
export const bilinear = (u: Vec2, m: Mat2, v: Vec2): number =>
  u.x * (m.a * v.x + m.b * v.y) + u.y * (m.c * v.x + m.d * v.y);
