import { cogHeightOf, cogToRear, groundHeight, type Obstacle, OBSTACLE_PROPS, obstacleOutline, type Pose, type Scenario, type SimOutcome, type Vec2 } from '@crashit/physics-core';
import { smoothPath } from './approach';
import { posesAt, rollAt, suspensionTrack } from './playback';
import { type Design, designOf } from './ui-3d/carDesign';
import { exitOf } from './ui-3d/outline';

/**
 * A person on foot: walks along the drawn path until a car hits them, from then on the body is a chain of heavy points
 * held together by bones and joints with limits (no muscles), thrown by the car and braked by the road.
 *
 * The body acts on nothing: a car is 15-20 times heavier, it loses some 5 % of its speed to the person at most.
 */
export interface PedSpec {
  path: Vec2[];
  /** Walking speed [km/h]; 0 = stands at the start of the path. */
  speed: number;
  /** Sets out this long after the start of the run [s]; negative: was on the way that long already. */
  delay: number;
  kind: 'adult' | 'child';
}
export const PED_KINDS: Record<PedSpec['kind'], { label: string; height: number; mass: number }> = {
  adult: { label: 'dorosły', height: 1.75, mass: 75 },
  child: { label: 'dziecko', height: 1.2, mass: 23 },
};
export const newPed = (): PedSpec => ({ path: [], speed: 5, delay: 0, kind: 'adult' });

/* ------------------------------ the body ------------------------------ */

/** Points of the body. */
export const B = { head: 0, neck: 1, chest: 2, shL: 3, shR: 4, elL: 5, elR: 6, haL: 7, haR: 8, waist: 9, sacr: 10, hipL: 11, hipR: 12, knL: 13, knR: 14, anL: 15, anR: 16, toL: 17, toR: 18 } as const;
export const N = 19;
/** Standing upright, as shares of the height: forward, left, up. */
const STAND: Array<[number, number, number]> = [
  [0.012, 0, 0.93], [0, 0, 0.835], [0.05, 0, 0.71], [0, 0.105, 0.805], [0, -0.105, 0.805], [-0.005, 0.125, 0.63], [-0.005, -0.125, 0.63], [0.02, 0.13, 0.445], [0.02, -0.13, 0.445],
  [0, 0, 0.61], [-0.045, 0, 0.55], [0, 0.052, 0.525], [0, -0.052, 0.525], [0.004, 0.054, 0.285], [0.004, -0.054, 0.285], [-0.01, 0.054, 0.045], [-0.01, -0.054, 0.045], [0.09, 0.06, 0.016], [0.09, -0.06, 0.016],
];
/** Share of the body mass at each point [%]: segment masses after de Leva (1996), split between the ends of the segments. */
const SHARE = [6.94, 4, 10, 6.35, 6.35, 2.25, 2.25, 1.34, 1.34, 9, 4.46, 11.35, 11.35, 8.2, 8.2, 2.73, 2.73, 0.58, 0.58];
const TOTAL = SHARE.reduce((a, b) => a + b, 0);

/** Distances kept between two points, as shares of the standing distance (a bone: exactly). */
const LINKS: Array<[number, number, number, number]> = [];
const bone = (...g: number[]) => g.forEach((a, k) => g.slice(k + 1).forEach((b) => LINKS.push([a, b, 1, 1])));
const span = (a: number, b: number, lo: number, hi: number) => LINKS.push([a, b, lo, hi]);
bone(B.neck, B.chest, B.shL, B.shR);
bone(B.waist, B.sacr, B.hipL, B.hipR);
bone(B.head, B.neck);
span(B.neck, B.waist, 0.86, 1);
span(B.chest, B.waist, 0.6, 1.12);
span(B.head, B.chest, 0.62, 1.14);
for (const s of [0, 1]) {
  const [sh, el, ha, hip, kn, an, to] = [B.shL, B.elL, B.haL, B.hipL, B.knL, B.anL, B.toL].map((k) => k + s);
  bone(sh, el);
  bone(el, ha);
  bone(hip, kn);
  bone(kn, an);
  bone(an, to);
  span(sh, hip, 0.72, 1.08);
  span(sh, B.hipR - s, 0.74, 1.06);
  span(B.head, sh, 0.72, 1.18);
  span(sh, ha, 0.3, 1.02);
  span(hip, an, 0.33, 1);
  span(kn, to, 0.8, 1.17);
}
/** Nearest two points may come to each other, as a share of the height: limbs do not pass through the trunk or each other. */
const APART: Array<[number, number, number]> = [[B.knL, B.knR, 0.07], [B.anL, B.anR, 0.05], [B.anL, B.knR, 0.055], [B.anR, B.knL, 0.055], [B.haL, B.haR, 0.04], [B.elL, B.elR, 0.16]];
for (const s of [0, 1]) for (const [a, b, d] of [[B.elL, B.chest, 0.1], [B.elL, B.neck, 0.12], [B.elL, B.waist, 0.1], [B.haL, B.chest, 0.09], [B.haL, B.waist, 0.095], [B.haL, B.head, 0.085], [B.knL, B.chest, 0.15], [B.anL, B.sacr, 0.12]]) APART.push([a + s, b, d]);

/** Balls that touch things: between points a and b, at share u, radius as a share of the height. */
const BALLS: Array<[number, number, number, number]> = [
  [B.head, B.head, 0, 0.062], [B.neck, B.neck, 0, 0.038], [B.chest, B.chest, 0, 0.058], [B.shL, B.shR, 0.5, 0.066], [B.neck, B.waist, 0.55, 0.071], [B.waist, B.waist, 0, 0.07], [B.sacr, B.sacr, 0, 0.048],
];
for (const s of [0, 1]) BALLS.push(...([[B.shL, B.shL, 0, 0.038], [B.shL, B.elL, 0.5, 0.028], [B.elL, B.elL, 0, 0.026], [B.elL, B.haL, 0.5, 0.025], [B.haL, B.haL, 0, 0.026], [B.elL, B.haL, 1.25, 0.018], [B.hipL, B.hipL, 0, 0.056], [B.hipL, B.knL, 0.33, 0.05], [B.hipL, B.knL, 0.67, 0.043], [B.knL, B.knL, 0, 0.038], [B.knL, B.anL, 0.25, 0.037], [B.knL, B.anL, 0.5, 0.035], [B.knL, B.anL, 0.75, 0.032], [B.anL, B.anL, 0, 0.03], [B.anL, B.toL, 0.5, 0.024], [B.toL, B.toL, 0, 0.016]] as const).map(([a, b, u, r]): [number, number, number, number] => [a + s, b + s, u, r]));

/** A child has a bigger head for its height. */
export const headOf = (kind: PedSpec['kind']) => (kind === 'child' ? 1.25 : 1);

/* ------------------------------ walking ------------------------------ */

/** Faster than this a person runs [m/s]. */
export const RUN = 2.3;
/** Length of two steps [m]. */
export const stride = (H: number, v: number) => 0.83 * H * Math.sqrt(Math.max(v, 0.05) / 1.4);
const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** Foot: heel behind the ankle and toes ahead of it, over the sole (shares of the height). */
const HEEL = [-0.034, -0.045];
const TOES = [0.1, -0.029];

/**
 * One foot, seen from the side: where the ankle is ahead of the hips and over the road, and how the foot is turned
 * (toes up: positive). On the ground it rolls over the heel, lies flat and rolls off over the toes, without slipping.
 */
function foot(f: number, D: number, H: number, running: boolean): [number, number, number] {
  const down = running ? 0.36 : 0.61;
  const first = (running ? 0.16 : 0.235) * D; // ahead of the hips when it comes down
  const ground = (q: number): [number, number, number] => {
    const tip = running ? 0.1 * (1 - ease(q / 0.06)) - 0.95 * ease((q - 0.14) / 0.24) : 0.36 * (1 - ease(q / 0.09)) - 0.98 * ease((q - 0.3) / 0.37);
    const [px, pz] = tip > 0 ? HEEL : TOES;
    const [c, s] = [Math.cos(tip), Math.sin(tip)];
    return [first - q * D + (px - px * c + pz * s) * H, (0.045 + pz - px * s - pz * c) * H, tip];
  };
  if (f < down) return ground(f);
  const u = (f - down) / (1 - down);
  const [a, b] = [ground(down), ground(0)];
  const [a1, b1] = [ground(down - 0.01), ground(0.01)];
  const mix = (k: number, lo: number, hi: number) => {
    // leaves and comes in with the speed it has on the ground
    const g = (1 - down) / 0.01;
    const [m, n] = [(a[k] - a1[k]) * g * lo, (b1[k] - b[k]) * g * hi];
    return (1 + 2 * u) * (1 - u) ** 2 * a[k] + u * (1 - u) ** 2 * m + u * u * (3 - 2 * u) * b[k] + u * u * (u - 1) * n;
  };
  const lift = running ? 1.35 * u * (1 - u) ** 1.3 : 0.12 * u * (1 - u) ** 2;
  return [mix(0, 0.5, 0.55), mix(1, running ? 1 : 0.6, 0) + lift * H * (running ? 0.36 : 1), a[2] * (1 - ease(u / 0.62)) + b[2] * ease((u - 0.3) / 0.65)];
}

/**
 * Points of a person standing at the origin and facing +x.
 * @param phase strides made so far
 * @param v speed [m/s]
 * @param w 0 = stands, 1 = in full stride
 */
export function gait(out: Float64Array, H: number, phase: number, v: number, w = 1, running = v > RUN): void {
  STAND.forEach((p, k) => p.forEach((q, a) => (out[3 * k + a] = q * H)));
  if (w <= 0) return;
  const D = stride(H, v);
  const big = Math.min(1.25, Math.sqrt(Math.max(v, 0.05) / 1.4)); // short steps: little of everything
  const half = 2 * Math.PI * phase;
  // the hips: highest over the standing leg (running: lowest), over to its side, turned with the leg that goes ahead
  const up = running ? 0.504 + 0.013 * Math.cos(2 * half - 0.72 * Math.PI + Math.PI) : 0.5185 - 0.0065 * big + 0.009 * big * Math.cos(2 * (half - 0.62 * Math.PI));
  const sway = (running ? 0.004 : 0.013) * H * Math.sin(half - 0.12 * Math.PI);
  const turn = (running ? 0.1 : 0.085) * big * Math.cos(half);
  const list = 0.055 * big * Math.sin(half - 0.1 * Math.PI) * (running ? 0.7 : 1);
  const lean = running ? 0.13 : 0.035;
  const own = (k: number, yaw: number, roll: number, tilt: number, z0: number) => {
    const p = STAND[k];
    const [x, y, z] = [p[0] + (p[2] - z0) * tilt, p[1], p[2] - z0 + p[1] * roll];
    out[3 * k] = H * (x * Math.cos(yaw) + y * Math.sin(yaw));
    out[3 * k + 1] = H * (-x * Math.sin(yaw) + y * Math.cos(yaw)) + sway;
    out[3 * k + 2] = H * z;
  };
  // left leg ahead: the left hip ahead (a turn to the right)
  for (const k of [B.sacr, B.hipL, B.hipR]) {
    own(k, 0, list, lean * 0.3, 0.525);
    const [x, y] = [out[3 * k], out[3 * k + 1] - sway];
    out[3 * k] = x * Math.cos(turn) + y * Math.sin(turn);
    out[3 * k + 1] = -x * Math.sin(turn) + y * Math.cos(turn) + sway;
    out[3 * k + 2] += up * H;
  }
  own(B.waist, turn * 0.3, list * 0.4, lean * 0.8, 0.525);
  out[3 * B.waist + 2] += up * H;
  // the shoulders go the other way, the head looks ahead
  for (const k of [B.neck, B.chest, B.shL, B.shR, B.head]) {
    own(k, k === B.head ? 0 : -turn * (running ? 1.3 : 0.9), k === B.head ? 0 : -list * 0.35, lean, 0.525);
    out[3 * k + 2] += up * H;
    out[3 * k + 1] -= sway * (k === B.head ? 0.45 : 0.3);
  }
  for (const side of [0, 1]) {
    const f = (((phase + side / 2) % 1) + 1) % 1;
    const sg = side ? -1 : 1;
    const [hip, kn, an, to, sh, el, ha] = [B.hipL, B.knL, B.anL, B.toL, B.shL, B.elL, B.haL].map((k) => 3 * (k + side));
    const [x, z, tip] = foot(f, D, H, running);
    const y = sg * (running ? 0.022 : 0.032) * H;
    const L = 0.2401 * H;
    const d = [x - 0.01 * H - out[hip], y - out[hip + 1], z - out[hip + 2]];
    let l = Math.hypot(...d);
    if (l > 1.992 * L) {
      // too far for the leg: the hips come down a little
      const z1 = Math.sqrt(Math.max(0, (1.992 * L) ** 2 - d[0] ** 2 - d[1] ** 2));
      d[2] = -z1;
      l = Math.hypot(...d);
    }
    out[an] = out[hip] + d[0];
    out[an + 1] = out[hip + 1] + d[1];
    out[an + 2] = Math.max(z, out[hip + 2] + d[2]);
    const e = Math.sqrt(Math.max(0, L * L - (l * l) / 4));
    const fw = Math.hypot(d[0], d[2]);
    out[kn] = out[hip] + d[0] / 2 - (d[2] / fw) * e;
    out[kn + 1] = out[hip + 1] + d[1] / 2 + sg * 0.004 * H;
    out[kn + 2] = out[hip + 2] + d[2] / 2 + (d[0] / fw) * e;
    const a = Math.atan2(TOES[1], TOES[0]) + tip;
    const r = Math.hypot(...TOES) * H;
    out[to] = out[an] + r * Math.cos(a);
    out[to + 1] = out[an + 1] + sg * 0.1 * r;
    out[to + 2] = Math.max(0.014 * H, out[an + 2] + r * Math.sin(a));
    // the arm swings against the leg of its side, the elbow gives a little at the front
    const c = -Math.cos(2 * Math.PI * (f - 0.03));
    const swing = running ? 0.1 * big + 0.62 * c - 0.35 : (0.02 + 0.34 * c) * big;
    const bend = running ? 1.55 + 0.2 * c : 0.24 + big * (0.16 + 0.16 * c);
    const arm = (from: number, k: number, angle: number, len: number, aside: number) => {
      const n = Math.hypot(1, aside);
      out[k] = out[from] + (len * H * Math.sin(angle)) / n;
      out[k + 1] = out[from + 1] + (len * H * sg * aside) / n;
      out[k + 2] = out[from + 2] - (len * H * Math.cos(angle)) / n;
    };
    arm(sh, el, swing, 0.1762, 0.13);
    arm(el, ha, swing + bend, 0.1867, running ? -0.28 : 0.0 - 0.05 * (1 + c));
  }
  if (w < 1) STAND.forEach((p, k) => p.forEach((q, a) => (out[3 * k + a] = q * H + (out[3 * k + a] - q * H) * w)));
}

/* ------------------------------ the run ------------------------------ */

/** What the body left on the car; place and direction (outwards) in the car's own axes, x from the centre of gravity. */
export interface Dent {
  t: number;
  car: 0 | 1;
  x: number;
  y: number;
  z: number;
  n: [number, number, number];
  depth: number;
  radius: number;
  /** Size of the web of cracks in the windscreen [m], 0 = no glass hit. */
  web: number;
  part: string;
}
export interface PedHit {
  /** Replay time of the first touch [s]. */
  t: number;
  car: 0 | 1;
  /** Speed of the car then [m/s]. */
  speed: number;
  at: Vec2;
  /** Where the body came to lie, distance from the place of the hit [m]. */
  rest: Vec2;
  thrown: number;
  /** Part of the car the head struck first. */
  head: 'bonnet' | 'screen' | 'roof' | 'side' | null;
  dents: Dent[];
}
export interface PedRun {
  spec: PedSpec;
  height: number;
  hit: PedHit | null;
  /** Replay time at which nothing more happens to the person. */
  end: number;
  /** Points of the body at replay time t (N × xyz). */
  at: (t: number, out: Float32Array) => Float32Array;
}
/** The people of a free run. */
export const pedsOf = (o: SimOutcome): PedRun[] => (o as { peds?: PedRun[] }).peds ?? [];
/** Middle of the body. */
export function pedPlace(p: PedRun, t: number): Vec2 & { z: number } {
  const q = p.at(t, new Float32Array(3 * N));
  const [a, b] = [3 * B.waist, 3 * B.chest];
  return { x: (q[a] + q[b]) / 2, y: (q[a + 1] + q[b + 1]) / 2, z: (q[a + 2] + q[b + 2]) / 2 };
}

/** Where the thing in focus is: a car (0, 1) or a person (2 and on). */
export function placeOf(sc: Scenario, o: SimOutcome, t: number, focus: number): Pose {
  if (focus < 2) return posesAt(sc, o, t)[sc.alone ? 0 : focus];
  const p = pedsOf(o)[focus - 2];
  return p ? { ...pedPlace(p, t), psi: 0 } : { ...o.contactPoint, psi: 0 };
}

const DT = 1 / 60;
/** Steps of the body within one recorded step. */
const SUB = 16;
const G = 9.81;
/** Friction of a clothed body on asphalt, the same for a dry and a wet road, and on the paint of a car. */
const MU_ROAD = 0.66;
const MU_CAR = 0.25;
/** Slower than this a car only bars the way [m/s]. */
const NUDGE = 1;

interface Car {
  d: Design;
  back: number;
  reach: number;
  mid: number;
  /** Height of the centre of gravity. */
  hc: number;
  crushed: Vec2[] | null;
}
const carsOf = (sc: Scenario, o: SimOutcome): Car[] =>
  sc.vehicles.map((v, i) => ({
    d: designOf(v),
    back: cogToRear(v),
    reach: Math.hypot(v.length, v.width) / 2 + Math.abs(v.length / 2 - cogToRear(v)),
    mid: v.height / 2,
    hc: cogHeightOf(v),
    crushed: o.detail?.profile?.[i]?.map((e) => ({ x: e.x - e.nx * e.crush, y: e.y - e.ny * e.crush })) ?? null,
  }));
/** Position of a car: x, y, heading, roll-over, and how the body sits on its springs (up, nose down, left side up). */
interface At {
  x: number;
  y: number;
  psi: number;
  roll: number;
  z: number;
  dive: number;
  lean: number;
}
/**
 * Stiffness of the car where a part of the body strikes [N/m], and the share of the dent that stays. Estimates, chosen so
 * that the bonnet gives by some 6 cm under a head at 40 km/h and a bumper springs back for the most part.
 */
const GIVE = { head: [1.5e5, 0.6], trunk: [4e5, 0.7], limb: [2.5e5, 0.45] } as const;
const PART_OF = (n: number) => (n === 0 ? 'head' : n < 7 || BALLS[n][0] === B.shL || BALLS[n][0] === B.hipL || BALLS[n][0] === B.hipR ? 'trunk' : 'limb');

/**
 * @param until replay time up to which the cars move
 * @param justHit stop at the first touch (looking for the moment of setting out)
 */
export function runPed(sc: Scenario, o: SimOutcome, spec: PedSpec, until: number, justHit = false): PedRun {
  const { height: H, mass } = PED_KINDS[spec.kind];
  const T0 = o.pre?.[0]?.t ?? 0;
  const cars = carsOf(sc, o);
  const scale = headOf(spec.kind);
  const ground = (x: number, y: number) => groundHeight(sc.curbs, { x, y });
  const muRoad = Math.min(MU_ROAD, sc.values.muRoad * 1.2); // snow and ice are slippery for clothes too
  const walls = (sc.obstacles ?? []).flatMap((b: Obstacle) => {
    const outline = obstacleOutline(b);
    return outline ? [{ outline, top: OBSTACLE_PROPS[b.kind].height, x: (outline[0].x + outline[Math.floor(outline.length / 2)].x) / 2, y: (outline[0].y + outline[Math.floor(outline.length / 2)].y) / 2, r: Math.hypot(outline[0].x - outline[Math.floor(outline.length / 2)].x, outline[0].y - outline[Math.floor(outline.length / 2)].y) / 2 }] : [];
  });
  const springs = sc.vehicles.map((_, i) => (sc.alone && i ? null : suspensionTrack(sc, o, i, T0)));
  const carAt = (t: number): At[] =>
    posesAt(sc, o, t).map((p, i) => {
      const roll = rollAt(o, t, i);
      const s = Math.abs(roll) < 0.3 ? springs[i]?.(t) : null;
      return { ...p, roll, z: s?.z ?? 0, dive: s?.pitch ?? 0, lean: s?.roll ?? 0 };
    });

  /** Distance of a point to the body of car j (negative inside). */
  const local = [0, 0, 0];
  const toCar = (j: number, a: At, x: number, y: number, z: number) => {
    const [c, s] = [Math.cos(a.psi), Math.sin(a.psi)];
    const [dx, dy] = [x - a.x, y - a.y];
    let [ly, lz] = [-s * dx + c * dy, z];
    if (a.roll) {
      const m = cars[j].mid;
      const [cr, sr] = [Math.cos(a.roll), Math.sin(a.roll)];
      [ly, lz] = [cr * ly + sr * (z - m), -sr * ly + cr * (z - m) + m];
    }
    // back from the way the body sits on its springs
    const h = cars[j].hc;
    lz -= h + a.z;
    const lx = c * dx + s * dy;
    const [cp, sp, cr, sr] = [Math.cos(a.dive), Math.sin(a.dive), Math.cos(a.lean), Math.sin(a.lean)];
    const up = sp * lx + cp * lz;
    local[0] = cp * lx - sp * lz + cars[j].back;
    local[1] = cr * ly + sr * up;
    local[2] = -sr * ly + cr * up + h;
  };
  const gap = (j: number, dented: boolean, X: number, y: number, z: number) => {
    const { d, crushed, back } = cars[j];
    let f = d.f(X, y, z);
    if (dented && crushed && f < 0.3) {
      const e = exitOf(crushed, X - back, y);
      f = Math.max(f, e ? -e.d : f < 0 ? 0.3 : f);
    }
    return f;
  };

  /* on foot */
  const curve = spec.path.length > 1 ? smoothPath(spec.path, 0.25) : { p: [spec.path[0], { x: spec.path[0].x, y: spec.path[0].y + 0.01 }], s: [0, 0.01] };
  const len = spec.path.length > 1 ? curve.s[curve.s.length - 1] : 0;
  const v0 = spec.path.length > 1 ? spec.speed / 3.6 : 0;
  const own = new Float64Array(3 * N);
  const walk = (out: Float64Array, s: number, phase: number, v: number, w: number) => {
    gait(own, H, phase, v, w, v0 > RUN);
    let k = 1;
    while (k < curve.s.length - 1 && curve.s[k] < s) k++;
    const u = Math.max(0, Math.min(1, (s - curve.s[k - 1]) / (curve.s[k] - curve.s[k - 1] || 1)));
    const [a, b] = [curve.p[k - 1], curve.p[k]];
    const [x, y] = [a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u];
    // looks a little ahead, so that the turns are smooth
    const [p, q] = [curve.p[Math.max(0, k - 2)], curve.p[Math.min(curve.p.length - 1, k + 1)]];
    const l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const [c, n] = [(q.x - p.x) / l, (q.y - p.y) / l];
    const z = ground(x, y);
    for (let i = 0; i < 3 * N; i += 3) {
      out[i] = x + c * own[i] - n * own[i + 1];
      out[i + 1] = y + n * own[i] + c * own[i + 1];
      out[i + 2] = z + own[i + 2];
    }
  };
  /** Does the body touch a car, and which. */
  const touch = (P: Float64Array, at: At[], dented: boolean): number => {
    for (let j = 0; j < 2; j++) {
      if (Math.hypot(P[27] - at[j].x, P[28] - at[j].y) > cars[j].reach + 1) continue;
      for (const [a, b, u, r] of BALLS) {
        toCar(j, at[j], P[3 * a] * (1 - u) + P[3 * b] * u, P[3 * a + 1] * (1 - u) + P[3 * b + 1] * u, P[3 * a + 2] * (1 - u) + P[3 * b + 2] * u);
        if (local[2] > cars[j].d.clear && gap(j, dented, local[0], local[1], local[2]) < r * H) return j;
      }
    }
    return -1;
  };

  const rows: Float32Array[] = [];
  const P = new Float64Array(3 * N);
  const Q = new Float64Array(3 * N);
  let s = Math.min(len, v0 * Math.max(0, -spec.delay));
  let hit: PedHit | null = null;
  let k = 0;
  let push = [0, 0];
  // sets out and stops within a step or two; who was on the way already walks from the first moment
  let v = v0 > 0 && spec.delay < 0 && s < len ? v0 : 0;
  let w = v ? 1 : 0;
  let phase = s / stride(H, v0 || 1);
  let before = carAt(T0);
  let end = until;
  for (; !hit; k++) {
    const t = T0 + k * DT;
    const at = carAt(t);
    const go = v0 > 0 && t - T0 >= spec.delay && s < len;
    const was = { v, w, s, phase };
    v = go ? Math.min(v + (v0 * DT) / 0.5, v0, Math.sqrt(0.01 + (2 * v0 * (len - s)) / 0.5)) : 0;
    const next = Math.min(len, s + v * DT);
    phase += (next - s) / stride(H, v);
    w = Math.max(0, Math.min(1, w + (go && len - next > 0.12 * v0 ? 1 : -1) * (DT / 0.35)));
    Q.set(P);
    walk(P, next, phase, v, w);
    const j = touch(P, at, t > 0);
    if (j >= 0) {
      const [a, b] = [at[j], before[j]];
      const turn = (a.psi - b.psi) / DT;
      const speed = Math.hypot((a.x - b.x) / DT - turn * (P[28] - a.y), (a.y - b.y) / DT + turn * (P[27] - a.x));
      if (speed > NUDGE && k > 0) {
        hit = { t, car: j as 0 | 1, speed: Math.hypot(a.x - b.x, a.y - b.y) / DT, at: { x: P[27], y: P[28] }, rest: { x: P[27], y: P[28] }, thrown: 0, head: null, dents: [] };
        // the body goes on as it was walking
        const f = Math.hypot(P[3 * B.toL] - P[3 * B.anL], P[3 * B.toL + 1] - P[3 * B.anL + 1]) || 1;
        const [ux, uy] = [((P[3 * B.toL] - P[3 * B.anL]) / f) * v, ((P[3 * B.toL + 1] - P[3 * B.anL + 1]) / f) * v];
        push = [ux * (DT / SUB), uy * (DT / SUB)];
      } else if (go) {
        // stops in front of a car that stands there
        ({ s, phase } = was);
        v = 0;
        w = Math.max(0, was.w - DT / 0.25);
        walk(P, s, phase, was.v, w);
        rows.push(Float32Array.from(P));
        before = at;
        if (t >= until) break;
        continue;
      }
    }
    if (hit) {
      // from just before the touch
      k--;
      hit.t -= DT;
      P.set(Q);
      break;
    }
    s = next;
    rows.push(Float32Array.from(P));
    before = at;
    if (t >= until) break;
  }

  if (hit && !justHit) {
    for (let i = 0; i < 3 * N; i++) Q[i] = P[i] - (push[i % 3] ?? 0);
    rows.pop(); // that moment is recorded again below
    const body = new Body(H, mass, P, Q);
    const from = { ...hit.at };
    let rest = false;
    const stop = Math.max(until, hit.t + 3);
    const last = hit.t + 14;
    // blows close to one another make one dent
    const blows: Array<{ t: number; car: 0 | 1; by: keyof typeof GIVE; p: number[]; n: number[]; e: number }> = [];
    const blow = (t: number, car: 0 | 1, by: keyof typeof GIVE, p: number[], n: number[], e: number) => {
      const b = blows.find((q) => q.car === car && Math.hypot(q.p[0] - p[0], q.p[1] - p[1], q.p[2] - p[2]) < 0.24 && q.n[0] * n[0] + q.n[1] * n[1] + q.n[2] * n[2] > 0.5 * Math.hypot(...q.n));
      if (!b) return void blows.push({ t, car, by, p: [...p], n: n.map((x) => x * e), e });
      for (let i = 0; i < 3; i++) (b.p[i] += ((p[i] - b.p[i]) * e) / (b.e + e)), (b.n[i] += n[i] * e);
      b.e += e;
      if (GIVE[by][0] < GIVE[b.by][0] && e > 0.2 * b.e) b.by = by;
    };
    const floor = new Float64Array(BALLS.length);
    const kf = new Float64Array(3);
    for (; ; k++) {
      rows.push(Float32Array.from(P));
      const t = T0 + k * DT;
      if ((rest && t >= stop) || t >= last) {
        end = Math.max(until, t);
        break;
      }
      const a0 = before;
      const a1 = carAt(t + DT);
      before = a1;
      const near = [0, 1].filter((j) => Math.hypot(P[27] - a1[j].x, P[28] - a1[j].y) < cars[j].reach + 1.6 + (Math.hypot(a1[j].x - a0[j].x, a1[j].y - a0[j].y) || 0));
      if (rest && !near.some((j) => touch(P, a1, t > 0) === j && Math.hypot(a1[j].x - a0[j].x, a1[j].y - a0[j].y) / DT > 0.3)) continue;
      rest = false;
      BALLS.forEach(([a, b, u], n) => (floor[n] = ground(P[3 * a] * (1 - u) + P[3 * b] * u, P[3 * a + 1] * (1 - u) + P[3 * b + 1] * u)));
      const shut = walls.filter((w) => Math.hypot(P[27] - w.x, P[28] - w.y) < w.r + 2);
      const h = DT / SUB;
      for (let q = 0; q < SUB; q++) {
        const [f0, f1] = [q / SUB, (q + 1) / SUB];
        const mixed = (f: number) => near.map((j) => {
          const m = { ...a1[j] };
          for (const q of ['x', 'y', 'psi', 'roll', 'z', 'dive', 'lean'] as const) m[q] = a0[j][q] + (a1[j][q] - a0[j][q]) * f;
          return m;
        });
        const [c0, c1] = [near.length ? mixed(f0) : [], near.length ? mixed(f1) : []];
        body.step(h, () => {
          BALLS.forEach(([, , , r], n) => {
            const R = r * H * (n ? 1 : scale);
            body.ball(n, kf);
            // the road
            const deep = floor[n] + R - kf[2];
            if (deep > 0) body.push(n, 0, 0, 1, deep, muRoad);
            for (const w of shut) {
              if (kf[2] > w.top) continue;
              const e = exitOf(w.outline, kf[0], kf[1]);
              if (e) body.push(n, e.nx, e.ny, 0, e.d + R * 0.5, 0.5);
            }
            near.forEach((j, m) => {
              body.ball(n, kf);
              toCar(j, c1[m], kf[0], kf[1], kf[2]);
              const [X, y, z] = local;
              const dented = t > 0;
              const f = gap(j, dented, X, y, z);
              if (f > R) return;
              const e = 0.012;
              let [nx, ny, nz] = [gap(j, dented, X + e, y, z) - f, gap(j, dented, X, y + e, z) - f, gap(j, dented, X, y, z + e) - f];
              const l = Math.hypot(nx, ny, nz);
              if (l < 1e-9) return;
              [nx, ny, nz] = [nx / l, ny / l, nz / l];
              const A = c1[m];
              const at0 = c0[m];
              if (nz < -0.6 && !A.roll && z - R < cars[j].d.clear) {
                // no room under the floor: what lies there is shoved along
                const way = (A.x - at0.x) * Math.cos(A.psi) + (A.y - at0.y) * Math.sin(A.psi);
                [nx, ny, nz] = [way < 0 ? -1 : 1, 0, 0];
              }
              const [c, sn] = [Math.cos(A.psi), Math.sin(A.psi)];
              const on = [X - nx * f, y - ny * f, z - nz * f];
              const face = [nx, ny, nz];
              {
                const [cr, sr] = [Math.cos(A.lean), Math.sin(A.lean)];
                [ny, nz] = [cr * ny - sr * nz, sr * ny + cr * nz];
                const [cp, sp] = [Math.cos(A.dive), Math.sin(A.dive)];
                [nx, nz] = [cp * nx + sp * nz, -sp * nx + cp * nz];
              }
              if (A.roll) {
                const [cr, sr] = [Math.cos(A.roll), Math.sin(A.roll)];
                [ny, nz] = [cr * ny - sr * nz, sr * ny + cr * nz];
              }
              const w = A.psi - at0.psi;
              const [rx, ry] = [kf[0] - A.x, kf[1] - A.y];
              const [mx, my] = [A.x - at0.x - w * ry, A.y - at0.y + w * rx];
              const mz = A.z - at0.z - (A.dive - at0.dive) * (c * rx + sn * ry) + (A.lean - at0.lean) * (c * ry - sn * rx);
              const [gx, gy] = [c * nx - sn * ny, sn * nx + c * ny];
              if (n === 0 && !hit!.head && j === hit!.car) {
                const d = cars[j].d;
                hit!.head = X > d.cowl[0] + 0.03 && Math.abs(y) < d.hw - 0.05 ? 'bonnet' : Math.abs(ny) > 0.75 ? 'side' : X > d.header[0] ? 'screen' : 'roof';
              }
              const e1 = body.push(n, gx, gy, nz, R - f, MU_CAR, mx, my, mz) / (h * h);
              if (e1 > 0.3) blow(t + (q + 1) * h, j as 0 | 1, PART_OF(n), on, face, e1);
            });
          });
        });
      }
      // it lies when in half a second no part of it has moved by more than a hand's width
      const old = rows[rows.length - 31];
      if (t > hit.t + 1 && old && body.lies(old)) rest = true;
    }
    hit.dents = dentsOf(blows, cars);
    hit.rest = { x: (P[27] + P[6]) / 2, y: (P[28] + P[7]) / 2 };
    hit.thrown = Math.hypot(hit.rest.x - from.x, hit.rest.y - from.y);
  }

  return {
    spec,
    height: H,
    hit,
    end,
    at(t, out) {
      const u = Math.max(0, Math.min(rows.length - 1, (t - T0) / DT));
      const i = Math.min(rows.length - 1, Math.floor(u));
      const [a, b] = [rows[i], rows[Math.min(rows.length - 1, i + 1)]];
      for (let q = 0; q < out.length; q++) out[q] = a[q] + (b[q] - a[q]) * (u - i);
      return out;
    },
  };
}

function dentsOf(blows: Array<{ t: number; car: 0 | 1; by: keyof typeof GIVE; p: number[]; n: number[]; e: number }>, cars: Car[]): Dent[] {
  const out: Dent[] = [];
  for (const b of blows) {
    const { d, back } = cars[b.car];
    const [X, y, z] = b.p;
    const l = Math.hypot(...b.n) || 1;
    const n = b.n.map((q) => q / l) as Dent['n'];
    const [k, stays] = GIVE[b.by];
    const inside = Math.abs(y) < d.hw - 0.13;
    const screen = inside && X < d.cowl[0] && X > d.header[0] && n[0] > 0.15 && n[2] > 0.15;
    const part = screen ? 'szyba czołowa' : Math.abs(n[1]) > 0.75 ? (X > d.cowl[0] ? 'błotnik' : z > d.belt(X) ? 'bok przy szybach' : 'bok') : n[2] > 0.55 ? (X > d.cowl[0] ? 'maska' : X > d.header[0] ? 'słupek przy szybie' : 'dach') : X > d.L / 2 ? (z > 0.68 ? 'krawędź maski' : 'zderzak przedni') : 'tył';
    let depth = Math.min(0.1, stays * Math.sqrt((2 * b.e) / k));
    // laminated glass: gives in the middle of the web of cracks
    const web = screen && b.e > 35 ? Math.min(1.25, 0.45 + 0.045 * Math.sqrt(b.e)) : 0;
    if (screen) depth = web ? Math.min(0.045, depth) : 0;
    if (part === 'bok przy szybach') depth = 0;
    if (depth < 0.004) continue;
    out.push({ t: b.t, car: b.car, x: X - back, y, z, n, depth, radius: (b.by === 'head' ? 0.17 : b.by === 'trunk' ? 0.27 : 0.16) + depth, web, part });
  }
  return out;
}

const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The chain of points: position based dynamics in small steps. */
class Body {
  private w = new Float64Array(N);
  private L: Array<[number, number, number, number]>;
  private drag: number;
  private before = new Float64Array(3 * N);
  private V = new Float64Array(3 * N);
  /** Work done on the body by moving surfaces in this step (times the square of the step). */
  private work = 0;
  constructor(
    private H: number,
    mass: number,
    private P: Float64Array,
    private Q: Float64Array,
  ) {
    SHARE.forEach((m, k) => (this.w[k] = TOTAL / (m * mass)));
    const d = (a: number, b: number) => H * Math.hypot(...STAND[a].map((x, i) => x - STAND[b][i]));
    this.L = [...LINKS.map(([a, b, lo, hi]): [number, number, number, number] => [a, b, lo * d(a, b), hi * d(a, b)]), ...APART.map(([a, b, r]): [number, number, number, number] => [a, b, r * H, 10])];
    // air: 0.6 m² of drag area for an adult
    this.drag = (0.5 * 1.2 * 0.6 * (H / 1.75) ** 2) / mass;
  }
  ball(n: number, out: Float64Array) {
    const [a, b, u] = BALLS[n];
    for (let i = 0; i < 3; i++) out[i] = this.P[3 * a + i] * (1 - u) + this.P[3 * b + i] * u;
  }
  speed(n: number, i: number, h: number) {
    const [a, b, u] = BALLS[n];
    return ((this.P[3 * a + i] - this.before[3 * a + i]) * (1 - u) + (this.P[3 * b + i] - this.before[3 * b + i]) * u) / h;
  }
  private move(k: number, x: number, y: number, z: number) {
    this.P[3 * k] += x;
    this.P[3 * k + 1] += y;
    this.P[3 * k + 2] += z;
  }
  /** Push ball n out by `deep` along the normal; friction against a surface that moved by (mx, my, mz) in this step.
   * Returns the energy taken up (times the square of the step). */
  push(n: number, nx: number, ny: number, nz: number, deep: number, mu: number, mx = 0, my = 0, mz = 0): number {
    const [a, b, u] = BALLS[n];
    const [ua, ub] = a === b ? [1, 0] : [1 - u, u];
    const W = ua * ua * this.w[a] + ub * ub * this.w[b];
    // moved against the surface within this step
    const { P, before: O } = this;
    let sx = (P[3 * a] - O[3 * a]) * ua + (P[3 * b] - O[3 * b]) * ub - mx;
    let sy = (P[3 * a + 1] - O[3 * a + 1]) * ua + (P[3 * b + 1] - O[3 * b + 1]) * ub - my;
    let sz = (P[3 * a + 2] - O[3 * a + 2]) * ua + (P[3 * b + 2] - O[3 * b + 2]) * ub - mz;
    const along = sx * nx + sy * ny + sz * nz;
    sx -= along * nx;
    sy -= along * ny;
    sz -= along * nz;
    // what it came closer in this step is taken back and with it the speed; what it was in before is let out without a throw
    const stop = Math.min(deep, Math.max(0, -along));
    let [x, y, z] = [nx * stop, ny * stop, nz * stop];
    const out = 0.2 * (deep - stop) + 0.5 * Math.max(0, deep - stop - 0.02);
    if (out > 0) {
      const o = [nx * out, ny * out, nz * out];
      for (let i = 0; i < 3; i++) {
        P[3 * a + i] += (o[i] * ua * this.w[a]) / W;
        O[3 * a + i] += (o[i] * ua * this.w[a]) / W;
        if (!ub) continue;
        P[3 * b + i] += (o[i] * ub * this.w[b]) / W;
        O[3 * b + i] += (o[i] * ub * this.w[b]) / W;
      }
    }
    const l = Math.hypot(sx, sy, sz);
    if (l > 1e-9) {
      const g = Math.min(1, (mu * stop) / l);
      x -= sx * g;
      y -= sy * g;
      z -= sz * g;
    }
    this.work += (x * mx + y * my + z * mz) / W;
    this.move(a, (x * ua * this.w[a]) / W, (y * ua * this.w[a]) / W, (z * ua * this.w[a]) / W);
    if (ub) this.move(b, (x * ub * this.w[b]) / W, (y * ub * this.w[b]) / W, (z * ub * this.w[b]) / W);
    return (0.5 * stop * stop) / W;
  }
  /**
   * Joint `k` between `a` and `b` may not leave the line a–b by more than `lim` against direction f. The direction is taken
   * square to the line and the counter-forces where the joint is along it, so that the joint cannot turn the body by itself.
   */
  private lever(a: number, k: number, b: number, fx: number, fy: number, fz: number, lim: number) {
    const { P, w } = this;
    const l = [0, 1, 2].map((i) => P[3 * b + i] - P[3 * a + i]);
    const c = [0, 1, 2].map((i) => P[3 * k + i] - P[3 * a + i]);
    const ll = l[0] * l[0] + l[1] * l[1] + l[2] * l[2];
    const u = (c[0] * l[0] + c[1] * l[1] + c[2] * l[2]) / ll;
    if (!(u > 0.05 && u < 0.95)) return;
    const q = (fx * l[0] + fy * l[1] + fz * l[2]) / ll;
    [fx, fy, fz] = [fx - q * l[0], fy - q * l[1], fz - q * l[2]];
    const m = Math.hypot(fx, fy, fz);
    if (m < 1e-3) return;
    [fx, fy, fz] = [fx / m, fy / m, fz / m];
    const C = c[0] * fx + c[1] * fy + c[2] * fz + lim;
    if (C >= 0) return;
    const W = w[k] + (1 - u) ** 2 * w[a] + u * u * w[b];
    const O = this.before;
    const gone = (i: number) => P[3 * k + i] - O[3 * k + i] - (P[3 * a + i] - O[3 * a + i]) * (1 - u) - (P[3 * b + i] - O[3 * b + i]) * u;
    // the motion beyond the limit is stopped; what is beyond it already comes back without a throw
    const stop = Math.min(-C, Math.max(0, -(gone(0) * fx + gone(1) * fy + gone(2) * fz)));
    const back = 0.1 * (-C - stop);
    for (const [p, g] of [[k, 1], [a, u - 1], [b, -u]]) {
      const j = (g * w[p]) / W;
      this.move(p, fx * j * (stop + back), fy * j * (stop + back), fz * j * (stop + back));
      O[3 * p] += fx * j * back;
      O[3 * p + 1] += fy * j * back;
      O[3 * p + 2] += fz * j * back;
    }
  }
  private joints() {
    const { P, w, H } = this;
    for (const [a, b, lo, hi] of this.L) {
      const [x, y, z] = [P[3 * b] - P[3 * a], P[3 * b + 1] - P[3 * a + 1], P[3 * b + 2] - P[3 * a + 2]];
      const l = Math.sqrt(x * x + y * y + z * z);
      const e = l < lo ? l - lo : l > hi ? l - hi : 0;
      if (!e || l < 1e-6) continue;
      const g = e / (l * (w[a] + w[b]));
      this.move(a, x * g * w[a], y * g * w[a], z * g * w[a]);
      this.move(b, -x * g * w[b], -y * g * w[b], -z * g * w[b]);
    }
    const at = (k: number, i: number) => P[3 * k + i];
    const side = [0, 1, 2].map((i) => at(B.hipL, i) - at(B.hipR, i));
    const up = [0, 1, 2].map((i) => at(B.waist, i) - (at(B.hipL, i) + at(B.hipR, i)) / 2);
    const front = cross(side, up);
    for (let s = 0; s < 2; s++) {
      const [hip, kn, an, to] = [B.hipL + s, B.knL + s, B.anL + s, B.toL + s];
      // the knee bends one way only
      const line = [0, 1, 2].map((i) => at(an, i) - at(hip, i));
      const f = cross(line, side);
      const l = Math.hypot(...f);
      if (l > 0.02 * H * H * 0.1) {
        this.lever(hip, kn, an, f[0], f[1], f[2], 0.006 * H);
        // the toes point the same way; turned back without a throw
        const e = 0.03 * H - ((at(to, 0) - at(an, 0)) * f[0] + (at(to, 1) - at(an, 1)) * f[1] + (at(to, 2) - at(an, 2)) * f[2]) / l;
        if (e > 0)
          for (let i = 0; i < 3; i++) {
            P[3 * to + i] += (0.1 * e * f[i]) / l;
            this.before[3 * to + i] += (0.1 * e * f[i]) / l;
          }
      }
      // the thigh goes back by some 20° at most
      if ((at(kn, 0) - at(hip, 0)) * front[0] + (at(kn, 1) - at(hip, 1)) * front[1] + (at(kn, 2) - at(hip, 2)) * front[2] < 0) this.lever(B.waist, hip, kn, -front[0], -front[1], -front[2], 0.022 * H);
    }
  }
  step(h: number, contacts: () => void) {
    const { P, Q, V, before, w } = this;
    // speeds from the last step, less what the joints rub away: only the motion of the limbs against the whole is damped
    let M = 0;
    const c = [0, 0, 0];
    const vc = [0, 0, 0];
    for (let k = 0; k < N; k++) {
      const m = 1 / w[k];
      M += m;
      for (let i = 0; i < 3; i++) {
        V[3 * k + i] = (P[3 * k + i] - Q[3 * k + i]) / h;
        c[i] += m * P[3 * k + i];
        vc[i] += m * V[3 * k + i];
      }
    }
    for (let i = 0; i < 3; i++) (c[i] /= M), (vc[i] /= M);
    const L = [0, 0, 0];
    let [xx, yy, zz, xy, xz, yz] = [0, 0, 0, 0, 0, 0];
    for (let k = 0; k < N; k++) {
      const m = 1 / w[k];
      const [x, y, z] = [P[3 * k] - c[0], P[3 * k + 1] - c[1], P[3 * k + 2] - c[2]];
      const [a, b, d] = [V[3 * k] - vc[0], V[3 * k + 1] - vc[1], V[3 * k + 2] - vc[2]];
      L[0] += m * (y * d - z * b);
      L[1] += m * (z * a - x * d);
      L[2] += m * (x * b - y * a);
      xx += m * (y * y + z * z);
      yy += m * (x * x + z * z);
      zz += m * (x * x + y * y);
      xy -= m * x * y;
      xz -= m * x * z;
      yz -= m * y * z;
    }
    const [A, Bc, C] = [yy * zz - yz * yz, xz * yz - xy * zz, xy * yz - xz * yy];
    const D = xx * A + xy * Bc + xz * C;
    const om = [(A * L[0] + Bc * L[1] + C * L[2]) / D, (Bc * L[0] + (xx * zz - xz * xz) * L[1] + (xy * xz - xx * yz) * L[2]) / D, (C * L[0] + (xy * xz - xx * yz) * L[1] + (xx * yy - xy * xy) * L[2]) / D];
    const keep = Math.exp(-5 * h);
    const air = Math.max(0, 1 - this.drag * Math.hypot(vc[0], vc[1], vc[2]) * h);
    before.set(P);
    for (let k = 0; k < N; k++) {
      const [x, y, z] = [P[3 * k] - c[0], P[3 * k + 1] - c[1], P[3 * k + 2] - c[2]];
      const r = [vc[0] + om[1] * z - om[2] * y, vc[1] + om[2] * x - om[0] * z, vc[2] + om[0] * y - om[1] * x];
      for (let i = 0; i < 3; i++) P[3 * k + i] += h * ((r[i] + (V[3 * k + i] - r[i]) * keep) * air - (i === 2 ? G * h : 0));
    }
    const energy = (): number => {
      let e = 0;
      for (let k = 0; k < N; k++) e += ((P[3 * k] - before[3 * k]) ** 2 + (P[3 * k + 1] - before[3 * k + 1]) ** 2 + (P[3 * k + 2] - before[3 * k + 2]) ** 2) / (2 * w[k]);
      return e;
    };
    const had = energy();
    this.work = 0;
    for (let n = 0; n < 2; n++) {
      this.joints();
      contacts();
    }
    this.joints();
    Q.set(before);
    // joints pressed against their limits give no energy: what the solution made up is taken out of the motion of the limbs
    const has = energy();
    const may = had + Math.max(0, this.work);
    if (has > may * 1.0001) {
      const d = [0, 0, 0];
      for (let k = 0; k < N; k++) for (let i = 0; i < 3; i++) d[i] += (P[3 * k + i] - before[3 * k + i]) / w[k] / M;
      const whole = (M * (d[0] * d[0] + d[1] * d[1] + d[2] * d[2])) / 2;
      const f = Math.sqrt(Math.max(0, may - whole) / Math.max(1e-12, has - whole));
      if (f < 1) for (let k = 0; k < N; k++) for (let i = 0; i < 3; i++) Q[3 * k + i] = P[3 * k + i] - d[i] - (P[3 * k + i] - before[3 * k + i] - d[i]) * f;
    }
  }
  /** Has no point moved by more than 4 cm since `old`? Then it stops for good. */
  lies(old: Float32Array): boolean {
    for (let k = 0; k < 3 * N; k++) if (Math.abs(this.P[k] - old[k]) > 0.04) return false;
    this.Q.set(this.P);
    return true;
  }
}
