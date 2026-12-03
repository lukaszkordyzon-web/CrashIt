import { bilinear, type Mat2, mulVec2, solve2 } from '../math/mat2';
import { type Vec2, cross, dot, perp, sub, toLocal } from '../math/vec2';
import { wrapToPi } from '../math/angle';

/** Planar rigid-body state in the global frame. */
export interface RigidState {
  x: number;
  y: number;
  psi: number;
  vx: number;
  vy: number;
  omega: number;
}

export interface ImpactBody {
  mass: number;
  Iz: number;
  state: RigidState;
}

export interface ImpactInput {
  /** Impact point P (global). */
  point: Vec2;
  /** Contact plane (tangent) angle φ [rad]. */
  angle: number;
  /** Coefficient of restitution e ∈ [0,1]. */
  e: number;
  /** Inter-vehicle friction μc ≥ 0. */
  muC: number;
}

export type ImpactStatus = 'OK' | 'NO_CONTACT' | 'JAM';
export type ImpactMode = 'stick' | 'slide' | 'none';

export interface ImpactResult {
  status: ImpactStatus;
  mode: ImpactMode;
  /** Impulse acting on vehicle 2 [N·s]; vehicle 1 receives −S. */
  S: Vec2;
  n: Vec2;
  t: Vec2;
  r1: Vec2;
  r2: Vec2;
  K: Mat2;
  /** Closing (normal) and sliding (tangential) relative velocity at P before impact. */
  un: number;
  ut: number;
  /** Relative velocity at P after impact (n, t components). */
  unPost: number;
  utPost: number;
  pre: [RigidState, RigidState];
  post: [RigidState, RigidState];
  /** Change of CoG velocity [m/s]. */
  dv: [Vec2, Vec2];
  dOmega: [number, number];
  /** Deformation energy from the closed form Sᵀu − ½SᵀKS [J]. */
  eDef: number;
  /** Deformation energy from kinetic-energy difference (cross-check) [J]. */
  eDefCheck: number;
  kineticBefore: number;
  kineticAfter: number;
  /** PDOF "from" angle per vehicle [rad, body frame; 0 = force from the front]. */
  pdof: [number, number];
  /** Effective mass in the normal direction 1/(nᵀKn) [kg]. */
  massEffN: number;
}

const kinetic = (b: ImpactBody, s: RigidState): number =>
  0.5 * b.mass * (s.vx * s.vx + s.vy * s.vy) + 0.5 * b.Iz * s.omega * s.omega;

/** Velocity of the material point at offset r from the CoG: v + ω r⊥. */
const pointVelocity = (s: RigidState, r: Vec2): Vec2 => ({ x: s.vx - s.omega * r.y, y: s.vy + s.omega * r.x });

/** PDOF "from" angle of a force F acting on a body with yaw psi. */
function pdofFrom(F: Vec2, psi: number): number {
  const fb = toLocal(F, psi);
  return wrapToPi(Math.atan2(-fb.y, -fb.x));
}

/**
 * Kudlich–Slibar impulse-momentum impact of two planar rigid bodies.
 * See docs/02-specyfikacja-fazy-1.md §1.
 */
export function solveImpact(b1: ImpactBody, b2: ImpactBody, inp: ImpactInput): ImpactResult {
  const s1 = b1.state;
  const s2 = b2.state;
  const P = inp.point;
  const r1 = sub(P, { x: s1.x, y: s1.y });
  const r2 = sub(P, { x: s2.x, y: s2.y });
  const t: Vec2 = { x: Math.cos(inp.angle), y: Math.sin(inp.angle) };
  let n: Vec2 = { x: Math.sin(inp.angle), y: -Math.cos(inp.angle) };
  // n points from vehicle 1 towards vehicle 2.
  if (dot(n, { x: s2.x - s1.x, y: s2.y - s1.y }) < 0) n = { x: -n.x, y: -n.y };

  const p1 = perp(r1);
  const p2 = perp(r2);
  const im = 1 / b1.mass + 1 / b2.mass;
  const K: Mat2 = {
    a: im + (p1.x * p1.x) / b1.Iz + (p2.x * p2.x) / b2.Iz,
    b: (p1.x * p1.y) / b1.Iz + (p2.x * p2.y) / b2.Iz,
    c: (p1.x * p1.y) / b1.Iz + (p2.x * p2.y) / b2.Iz,
    d: im + (p1.y * p1.y) / b1.Iz + (p2.y * p2.y) / b2.Iz,
  };

  const u1 = pointVelocity(s1, r1);
  const u2 = pointVelocity(s2, r2);
  const u = sub(u1, u2);
  const un = dot(n, u);
  const ut = dot(t, u);
  const kineticBefore = kinetic(b1, s1) + kinetic(b2, s2);
  const massEffN = 1 / bilinear(n, K, n);

  const base = {
    n,
    t,
    r1,
    r2,
    K,
    un,
    ut,
    pre: [s1, s2] as [RigidState, RigidState],
    kineticBefore,
    massEffN,
  };

  if (!(un > 0)) {
    return {
      ...base,
      status: 'NO_CONTACT',
      mode: 'none',
      S: { x: 0, y: 0 },
      unPost: un,
      utPost: ut,
      post: [{ ...s1 }, { ...s2 }],
      dv: [
        { x: 0, y: 0 },
        { x: 0, y: 0 },
      ],
      dOmega: [0, 0],
      eDef: 0,
      eDefCheck: 0,
      kineticAfter: kineticBefore,
      pdof: [0, 0],
    };
  }

  // Compression phase.
  let status: ImpactStatus = 'OK';
  let mode: ImpactMode = 'stick';
  let Sc = solve2(K, u); // full (sticking) impact: relative velocity at P vanishes
  const ScN = dot(n, Sc);
  const ScT = dot(t, Sc);
  if (Math.abs(ScT) > inp.muC * ScN + 1e-12 * Math.hypot(Sc.x, Sc.y)) {
    const sigma = ut !== 0 ? Math.sign(ut) : Math.sign(ScT) || 1;
    const d: Vec2 = { x: n.x + inp.muC * sigma * t.x, y: n.y + inp.muC * sigma * t.y };
    const den = bilinear(n, K, d);
    if (den > 1e-12 * bilinear(n, K, n)) {
      const lambda = un / den;
      Sc = { x: lambda * d.x, y: lambda * d.y };
      mode = 'slide';
    } else {
      status = 'JAM';
    }
  }

  // Restitution: total impulse S = (1+e) Sc.
  const k = 1 + inp.e;
  const S: Vec2 = { x: k * Sc.x, y: k * Sc.y };

  const post1: RigidState = {
    ...s1,
    vx: s1.vx - S.x / b1.mass,
    vy: s1.vy - S.y / b1.mass,
    omega: s1.omega - cross(r1, S) / b1.Iz,
  };
  const post2: RigidState = {
    ...s2,
    vx: s2.vx + S.x / b2.mass,
    vy: s2.vy + S.y / b2.mass,
    omega: s2.omega + cross(r2, S) / b2.Iz,
  };

  const KS = mulVec2(K, S);
  const uPost = sub(u, KS);
  const eDef = dot(S, u) - 0.5 * dot(S, KS);
  const kineticAfter = kinetic(b1, post1) + kinetic(b2, post2);

  return {
    ...base,
    status,
    mode,
    S,
    unPost: dot(n, uPost),
    utPost: dot(t, uPost),
    post: [post1, post2],
    dv: [
      { x: -S.x / b1.mass, y: -S.y / b1.mass },
      { x: S.x / b2.mass, y: S.y / b2.mass },
    ],
    dOmega: [post1.omega - s1.omega, post2.omega - s2.omega],
    eDef,
    eDefCheck: kineticBefore - kineticAfter,
    kineticBefore,
    kineticAfter,
    pdof: [pdofFrom({ x: -S.x, y: -S.y }, s1.psi), pdofFrom(S, s2.psi)],
  };
}

/** Linear momentum Σ m v. */
export function linearMomentum(bodies: Array<{ mass: number }>, states: RigidState[]): Vec2 {
  let x = 0;
  let y = 0;
  bodies.forEach((b, i) => {
    x += b.mass * states[i].vx;
    y += b.mass * states[i].vy;
  });
  return { x, y };
}

/** Angular momentum about point O: Σ [m (G−O) × v + I ω]. */
export function angularMomentum(
  bodies: Array<{ mass: number; Iz: number }>,
  states: RigidState[],
  O: Vec2 = { x: 0, y: 0 },
): number {
  let L = 0;
  bodies.forEach((b, i) => {
    const s = states[i];
    L += b.mass * cross({ x: s.x - O.x, y: s.y - O.y }, { x: s.vx, y: s.vy }) + b.Iz * s.omega;
  });
  return L;
}
