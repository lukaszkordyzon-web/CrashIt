import type { Vec2 } from '../math/vec2';

/**
 * Roadside objects. Point objects (posts, trees) stand at `a`; line objects (barriers, ditches) run from `a` to `b`;
 * a bus shelter is a box centred at `a`, its long side along a→b when `b` is given (else along x).
 */
export type ObstacleKind = 'lamp' | 'signal' | 'utility' | 'tree' | 'shelter' | 'guardrail' | 'concrete' | 'ditch';

export interface Obstacle {
  kind: ObstacleKind;
  a: Vec2;
  b?: Vec2;
  /** Ditch: top width [m] and depth [m]. */
  width?: number;
  depth?: number;
}

/**
 * Mechanical properties of an object against a car.
 * - fMax: force the object can carry while it yields [N] (a steel column bends, a guardrail deflects);
 * - eBreak: energy after which it breaks off / collapses [J] (Infinity: never);
 * - dMax (cars without a structure): deflection + local crush of the car before the contact turns rigid [m];
 * - e, mu: restitution and friction of the contact; size: radius of a post / half-thickness of a barrier [m].
 */
export interface ObstacleProps {
  label: string;
  fMax: number;
  eBreak: number;
  dMax: number;
  e: number;
  mu: number;
  size: number;
  /** How far the object itself gives way before it holds for good [m] (cars with a structure that is crushed). */
  room: number;
  /** Height of the object [m] (3D, and a barrier's lever for tripping the car). */
  height: number;
  line: boolean;
}

export const OBSTACLE_PROPS: Record<ObstacleKind, ObstacleProps> = {
  lamp: { room: 0.6, label: 'latarnia (słup oświetleniowy)', fMax: 70_000, eBreak: 45_000, dMax: 0.9, e: 0.05, mu: 0.3, size: 0.09, height: 8, line: false },
  signal: { room: 0.5, label: 'słup sygnalizacji świetlnej', fMax: 90_000, eBreak: 70_000, dMax: 0.9, e: 0.05, mu: 0.3, size: 0.1, height: 4.5, line: false },
  utility: { room: 0.06, label: 'słup energetyczny (betonowy)', fMax: 400_000, eBreak: 350_000, dMax: 0.9, e: 0.08, mu: 0.3, size: 0.16, height: 10, line: false },
  tree: { room: 0.05, label: 'drzewo', fMax: 500_000, eBreak: Infinity, dMax: 0.9, e: 0.08, mu: 0.35, size: 0.2, height: 9, line: false },
  shelter: { room: 1, label: 'wiata przystankowa', fMax: 90_000, eBreak: 80_000, dMax: 1.0, e: 0.05, mu: 0.4, size: 0, height: 2.6, line: false },
  guardrail: { room: 1.1, label: 'bariera stalowa (energochłonna)', fMax: 110_000, eBreak: Infinity, dMax: 1.2, e: 0.05, mu: 0.25, size: 0.15, height: 0.75, line: true },
  concrete: { room: 0.05, label: 'bariera betonowa', fMax: 1.5e6, eBreak: Infinity, dMax: 0.25, e: 0.15, mu: 0.3, size: 0.3, height: 0.81, line: true },
  ditch: { room: 0, label: 'rów', fMax: 0, eBreak: Infinity, dMax: 0, e: 0, mu: 0, size: 0, height: 0, line: true },
};

/** Shelter box half sizes [m]: along its long side, across. */
export const SHELTER_HALF = { l: 2.0, w: 0.75 };

const sub = (a: Vec2, b: Vec2) => ({ x: a.x - b.x, y: a.y - b.y });

/** Convex outline of an object for contact tests (world coordinates); null for a ditch. */
export function obstacleOutline(o: Obstacle): Vec2[] | null {
  const P = OBSTACLE_PROPS[o.kind];
  if (o.kind === 'ditch') return null;
  if (o.kind === 'shelter') {
    const d = o.b ? sub(o.b, o.a) : { x: 1, y: 0 };
    const l = Math.hypot(d.x, d.y) || 1;
    const ex = { x: d.x / l, y: d.y / l };
    const ey = { x: -ex.y, y: ex.x };
    const { l: hl, w: hw } = SHELTER_HALF;
    return [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([i, j]) => ({ x: o.a.x + ex.x * hl * i + ey.x * hw * j, y: o.a.y + ex.y * hl * i + ey.y * hw * j }));
  }
  if (P.line && o.b) {
    const d = sub(o.b, o.a);
    const l = Math.hypot(d.x, d.y) || 1;
    const nx = (-d.y / l) * P.size;
    const ny = (d.x / l) * P.size;
    return [
      { x: o.a.x - nx, y: o.a.y - ny },
      { x: o.b.x - nx, y: o.b.y - ny },
      { x: o.b.x + nx, y: o.b.y + ny },
      { x: o.a.x + nx, y: o.a.y + ny },
    ];
  }
  // post: octagon
  return Array.from({ length: 8 }, (_, k) => ({ x: o.a.x + P.size * Math.cos((k * Math.PI) / 4), y: o.a.y + P.size * Math.sin((k * Math.PI) / 4) }));
}

/** Depth of the ground below the road level inside a ditch (trapezoid: flat bottom half the top width) [m, ≥ 0]. */
export function ditchDepthAt(o: Obstacle, p: Vec2): number {
  if (o.kind !== 'ditch' || !o.b) return 0;
  const W = o.width ?? 2;
  const D = o.depth ?? 0.8;
  const d = sub(o.b, o.a);
  const l2 = d.x * d.x + d.y * d.y;
  if (l2 < 1e-9) return 0;
  const t = ((p.x - o.a.x) * d.x + (p.y - o.a.y) * d.y) / l2;
  if (t < 0 || t > 1) return 0;
  const off = Math.abs(((p.x - o.a.x) * d.y - (p.y - o.a.y) * d.x) / Math.sqrt(l2));
  if (off >= W / 2) return 0;
  return off <= W / 4 ? D : (D * (W / 2 - off)) / (W / 4);
}

/** Ground height including ditches (negative inside a ditch); kerbs are added by the caller. */
export function obstacleGround(obstacles: readonly Obstacle[] | undefined, p: Vec2): number {
  if (!obstacles) return 0;
  let h = 0;
  for (const o of obstacles) if (o.kind === 'ditch') h = Math.min(h, -ditchDepthAt(o, p));
  return h;
}

/** What happened to an object during the run. */
export interface ObstacleEvent {
  t: number;
  vehicle: number;
  obstacle: number;
  point: Vec2;
  /** Energy dissipated in the object + the car's local crush [J]. */
  energy: number;
  /** The object broke off / collapsed. */
  broken: boolean;
  /** Largest deflection + crush reached [m]. */
  deflection: number;
}

/**
 * Roll-over state of a vehicle: its cross-section, a convex outline, rolls about the lowest corner.
 * phi = cumulative roll angle [rad] (0 = on its wheels, ±π = on the roof).
 */
export interface RollGeom {
  /** Half track over the tyres, CoG height, overall height [m]. */
  b: number;
  h: number;
  H: number;
  /** Corners from the left tyre over the roof to the right one: y lateral, z above the ground standing on its wheels. */
  pts: Array<{ y: number; z: number; part: 'tyre' | 'side' | 'roof' }>;
}

/**
 * Cross-section of a car. The sides bulge (widest at about the door handles' height or below) and lean in towards the
 * roof: a car on its side lies on its tyres and the doors, close to tipping over either way. Typical shape, not model data.
 */
export function rollSection(v: { track: number; width: number; height: number; bodyType?: string }, h: number): RollGeom {
  const b = v.track / 2 + 0.08;
  const [w, H] = [v.width / 2, v.height];
  const van = v.bodyType === 'van';
  const half: RollGeom['pts'] = [
    { y: b, z: 0, part: 'tyre' },
    { y: Math.max(b + 0.01, w), z: 0.42 * H, part: 'side' },
    { y: (van ? 0.98 : 0.94) * w, z: (van ? 0.55 : 0.62) * H, part: 'side' },
    { y: (van ? 0.88 : 0.7) * w, z: 0.95 * H, part: 'roof' },
    { y: (van ? 0.7 : 0.42) * w, z: H, part: 'roof' },
  ];
  return { b, h, H, pts: [...half, ...half.map((q) => ({ ...q, y: -q.y })).reverse()] };
}

/** Corners of the rolled cross-section relative to the CoG (y lateral, z up), at roll angle phi. */
export function rollCorners(g: RollGeom, phi: number): Array<{ y: number; z: number }> {
  const c = Math.cos(phi);
  const s = Math.sin(phi);
  return g.pts.map((q) => ({ y: c * q.y - s * (q.z - g.h), z: s * q.y + c * (q.z - g.h) }));
}

/** CoG height above the ground at roll angle phi (resting on the lowest corner). */
export function rollCogHeight(g: RollGeom, phi: number): number {
  return -Math.min(...rollCorners(g, phi).map((q) => q.z));
}

/** Resting orientation after a roll: 'wheels' | 'side' | 'roof'. */
export function restOrientation(phi: number): 'wheels' | 'side' | 'roof' {
  const a = Math.abs(Math.atan2(Math.sin(phi), Math.cos(phi)));
  return a < Math.PI / 4 ? 'wheels' : a > (3 * Math.PI) / 4 ? 'roof' : 'side';
}
