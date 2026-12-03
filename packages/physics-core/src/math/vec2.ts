/** Minimal 2D vector toolkit. API-level (non hot-path) code uses plain objects. */
export interface Vec2 {
  x: number;
  y: number;
}

export const vec2 = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
/** Scalar 2D cross product a × b = a_x b_y − a_y b_x. */
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
/** Rotation by +90°: a⊥ = (−a_y, a_x). Hence ω × r = ω r⊥. */
export const perp = (a: Vec2): Vec2 => ({ x: -a.y, y: a.x });
export const norm = (a: Vec2): number => Math.hypot(a.x, a.y);
export const rotate = (a: Vec2, ang: number): Vec2 => {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return { x: c * a.x - s * a.y, y: s * a.x + c * a.y };
};
/** Express a global vector in a frame rotated by `ang` (i.e. rotate by −ang). */
export const toLocal = (a: Vec2, ang: number): Vec2 => rotate(a, -ang);
export const fromAngle = (ang: number): Vec2 => ({ x: Math.cos(ang), y: Math.sin(ang) });
