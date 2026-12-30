import { type Mat2, bilinear, solve2 } from '../math/mat2';
import { type Vec2, toLocal } from '../math/vec2';
import { wrapToPi } from '../math/angle';
import type { Face } from '../model/layout';
import { cogToFront, cogToRear, type VehicleParams } from '../model/vehicle';
import { buildStructure, type CrushElement, CrushState, drawIn, loadForce, type Structure, type StructurePart } from '../structure/body';
import { settle, DentedShape, type Depth } from '../structure/shape';
import type { ImpactResult, RigidState } from './kudlich-slibar';
import { beamGain, spreadGain, heightGains, type HeightMatch, heightMatch, structureBand } from '../structure/heights';

/**
 * Detailed impact: both vehicles are rigid bodies (mass, yaw inertia) carrying a deformable structure on their
 * outline (see structure/body.ts). The impact is integrated in time from the first touch of the
 * outlines until they separate:
 *  - where the undeformed outlines overlap, each element of one body that lies inside the other defines a contact
 *    column; its length δ is the overlap measured along the bisector of the two face normals,
 *  - δ is shared by the two structures in series (c₁ + c₂ = δ, f₁(c₁) = f₂(c₂)) with plastic hysteresis on each
 *    side, so the force, how deep each car is crushed and the elastic spring-back all come from the local laws,
 *  - the column force acts on both bodies at the meeting point of the crush fronts (equal and opposite ⇒ linear
 *    and angular momentum are conserved), plus Coulomb friction μc between the bodies.
 *  - a part that came in sideways, behind a corner that broke through (it has no column of its own), pushes against the
 *    walls of the dent: the dent widens under the load of its structure, so the bodies cannot pass through each other.
 * The result has the shape of the impulse model (S, Δv, Δω, PDOF, energy) and in addition the force history,
 * the crush of every element and the absorbed energy of each vehicle.
 */

export interface DeformableOptions {
  /** Coefficient of restitution: share e² of the absorbed work is given back elastically. */
  e: number;
  /** Friction between the bodies. */
  muC: number;
  /** Time step [s]. */
  dt?: number;
  /** Longest contact phase [s]. */
  tMax?: number;
  /** Record poses every recordDt seconds (replay). */
  recordDt?: number;
  /** Permanent crush of every outline element left by earlier impacts [m]. */
  crushed?: [ArrayLike<number>, ArrayLike<number>];
  /** Start from the given poses as they are (bodies already in contact) instead of looking for the first touch. */
  here?: boolean;
  /** Pitch of each body at the impact [rad] (> 0: the nose is down, as when braking). */
  pitch?: [number, number];
}

export interface ContactVehicleSample {
  /** CoG acceleration in body axes [m/s²], yaw acceleration [rad/s²] and yaw rate [rad/s]. */
  ax: number;
  ay: number;
  alpha: number;
  omega: number;
  /** Current (dynamic) crush of the driver-side door next to the seat [m]. */
  door: number;
}

export interface ContactSample {
  /** Time from first contact [s]. */
  t: number;
  /** Contact force on vehicle 2 (global) [N]; vehicle 1 gets the opposite. */
  F: Vec2;
  veh: [ContactVehicleSample, ContactVehicleSample];
  /** Kinetic energy lost so far [J]. */
  E: number;
  /** Force carried by every outline element of each vehicle [N], in the order of `profile` (replay only). */
  load?: [Float32Array, Float32Array];
  /** Crush of every outline element so far [m] (replay only). */
  crush?: [Float32Array, Float32Array];
}

export interface ElementCrush {
  x: number;
  y: number;
  nx: number;
  ny: number;
  face: Face;
  s: number;
  w: number;
  part: StructurePart;
  /** Permanent crush [m] and the largest dynamic crush during the impact [m]. */
  crush: number;
  dynamic: number;
}

export interface DeformableResult {
  impact: ImpactResult;
  /** Seconds from first contact to the POI poses (positive: the POI is inside the engagement). */
  tPoi: number;
  duration: number;
  /** Force history, one sample every sampleDt seconds from the first contact. */
  samples: ContactSample[];
  sampleDt: number;
  /** Crush of every outline element of each vehicle (body frame). */
  profile: [ElementCrush[], ElementCrush[]];
  /** Work absorbed by each structure [J] (incl. its share of friction) and the friction work [J]. */
  energy: [number, number];
  friction: number;
  /** How the structures met in height (weighted by the force), vehicle 1 over vehicle 2. */
  height: HeightMatch;
  /** Poses during contact for replay: [x, y, ψ, u, v, r] per vehicle. */
  trajectory: Array<{ t: number; s: [number[], number[]] }>;
}

interface Body {
  m: number;
  I: number;
  x: number;
  y: number;
  psi: number;
  vx: number;
  vy: number;
  w: number;
  st: Structure;
  // pose cache
  c: number;
  s: number;
  // accumulators
  fx: number;
  fy: number;
  mz: number;
}

interface Column {
  own: CrushState;
  other: CrushState;
  partner: number;
  /** Current own / other crush. */
  c1: number;
  c2: number;
}

const structures = new WeakMap<VehicleParams, Structure>();
export function structureOf(v: VehicleParams): Structure {
  let s = structures.get(v);
  if (!s) {
    s = buildStructure(v);
    structures.set(v, s);
  }
  return s;
}

const kinetic = (b: Body) => 0.5 * b.m * (b.vx * b.vx + b.vy * b.vy) + 0.5 * b.I * b.w * b.w;

function setPose(b: Body) {
  b.c = Math.cos(b.psi);
  b.s = Math.sin(b.psi);
}

/** Do the hulls of the two bodies overlap (SAT on the hull edges)? */
function hullsOverlap(a: Body, b: Body): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx * dx + dy * dy > (a.st.radius + b.st.radius) ** 2) return false;
  for (const [p, q] of [
    [a, b],
    [b, a],
  ] as const) {
    for (const e of p.st.hull) {
      // edge normal in world, offset in world
      const nx = p.c * e.nx - p.s * e.ny;
      const ny = p.s * e.nx + p.c * e.ny;
      const h = e.h + nx * p.x + ny * p.y;
      let min = Infinity;
      for (const v of q.st.hullPts) {
        const wx = q.x + q.c * v.x - q.s * v.y;
        const wy = q.y + q.s * v.x + q.c * v.y;
        min = Math.min(min, nx * wx + ny * wy);
      }
      if (min >= h) return false;
    }
  }
  return true;
}

/** Solve f₁(c) = f₂(δ − c) for c ∈ [0, δ] (both monotone) — Illinois regula falsi from a warm start. */
function split(a: CrushState, b: CrushState, delta: number, guess: number): number {
  let lo = 0;
  let hi = delta;
  let flo = -b.force(delta);
  if (flo >= 0) return 0;
  let fhi = a.force(delta);
  if (fhi <= 0) return delta;
  // warm start: the share of the previous step usually barely changes
  const g = Math.min(delta * 0.999, Math.max(delta * 0.001, guess * delta));
  const fg = a.force(g) - b.force(delta - g);
  if (fg > 0) {
    hi = g;
    fhi = fg;
  } else {
    lo = g;
    flo = fg;
  }
  const tol = 2e-6 * Math.max(fhi, -flo, 1) + 1;
  let side = 0;
  let c = g;
  for (let it = 0; it < 30; it++) {
    c = (lo * fhi - hi * flo) / (fhi - flo);
    const fc = a.force(c) - b.force(delta - c);
    if (Math.abs(fc) < tol || hi - lo < 1e-6) break;
    if (fc > 0) {
      hi = c;
      fhi = fc;
      if (side === 1) flo /= 2;
      side = 1;
    } else {
      lo = c;
      flo = fc;
      if (side === -1) fhi /= 2;
      side = -1;
    }
  }
  return c;
}

/** Overlap of the crushed outlines that is still taken as touching [m]. */
const TOUCH = 0.05;

const DRIVER_SEAT_X = (v: VehicleParams) => v.lf - 1.15;

/** Integrate the contact of two bodies with deformable outlines. Returns null when the outlines never meet. */
export function simulateDeformable(vehicles: [VehicleParams, VehicleParams], pre: [RigidState, RigidState], opts: DeformableOptions): DeformableResult | null {
  const dt = opts.dt ?? 4e-4;
  // force history every ≈ 0.5 ms (a whole number of steps)
  const every = Math.max(1, Math.round(5e-4 / dt));
  const tMax = opts.tMax ?? 0.4;
  const e2 = Math.max(0.05, Math.min(0.8, opts.e)) ** 2;
  const muC = Math.max(0, opts.muC);
  const bodies: [Body, Body] = [0, 1].map((i) => ({
    m: vehicles[i].mass,
    I: vehicles[i].Iz,
    ...pre[i],
    w: pre[i].omega,
    st: structureOf(vehicles[i]),
    c: 1,
    s: 0,
    fx: 0,
    fy: 0,
    mz: 0,
  })) as unknown as [Body, Body];
  const [A, B] = bodies;

  // ---- first contact: move both bodies along their pre-impact motion until the outlines just touch
  const place = (tau: number) => {
    for (let i = 0; i < 2; i++) {
      const b = bodies[i];
      b.x = pre[i].x + pre[i].vx * tau;
      b.y = pre[i].y + pre[i].vy * tau;
      b.psi = pre[i].psi + pre[i].omega * tau;
      setPose(b);
    }
    return hullsOverlap(A, B);
  };
  let tIn: number;
  let tOut: number;
  if (opts.here) tIn = tOut = 0;
  else if (place(0)) {
    tIn = 0;
    tOut = -0.02;
    while (place(tOut)) {
      tOut *= 2;
      if (tOut < -4) return null;
    }
  } else {
    // not yet touching at the POI: look ahead
    tOut = 0;
    tIn = NaN;
    for (let tau = 0.01; tau <= 1.5; tau += 0.01) {
      if (place(tau)) {
        tIn = tau;
        break;
      }
      tOut = tau;
    }
    if (Number.isNaN(tIn)) return null;
  }
  for (let k = 0; k < 40 && !opts.here; k++) {
    const mid = 0.5 * (tIn + tOut);
    if (place(mid)) tIn = mid;
    else tOut = mid;
  }
  place(tOut);
  const t0 = tOut; // time of first contact relative to the POI
  const start: [RigidState, RigidState] = bodies.map((b) => ({ x: b.x, y: b.y, psi: b.psi, vx: b.vx, vy: b.vy, omega: b.w })) as [RigidState, RigidState];
  const ke0 = kinetic(A) + kinetic(B);

  const cols: [Array<Column | undefined>, Array<Column | undefined>] = [new Array(A.st.elements.length), new Array(B.st.elements.length)];
  const entry: [Int32Array, Int32Array] = [new Int32Array(A.st.elements.length).fill(-1), new Int32Array(B.st.elements.length).fill(-1)];
  // ---- how stiff the parts are that meet: heights of the structures, one rail hit or both
  const faceKey = (f: Face): 0 | 1 | 2 => (f === 'front' ? 0 : f === 'rear' ? 1 : 2);
  const KEY: Face[] = ['front', 'rear', 'left'];
  const pitch = opts.pitch ?? [0, 0];
  const drop = (i: number, k: number) => (k === 2 ? 0 : -Math.max(-0.08, Math.min(0.08, pitch[i] * (k === 0 ? cogToFront(vehicles[i]) : -cogToRear(vehicles[i])))));
  const matches = KEY.map((a, p) => KEY.map((b, q) => heightMatch(structureBand(vehicles[0], a), structureBand(vehicles[1], b), drop(0, p), drop(1, q))));
  const hGain = matches.map((r) => r.map(heightGains));
  // the part of the front (rear) of each car that lies in the way of the other one, seen along their approach
  const ties = bodies.map((X, i) => {
    const Y = bodies[1 - i];
    let [vx, vy] = [Y.vx - X.vx, Y.vy - X.vy];
    [vx, vy] = [X.c * vx + X.s * vy, -X.s * vx + X.c * vy];
    // width of the other body across the approach
    const l = Math.hypot(vx, vy) || 1;
    let [a, b] = [Infinity, -Infinity];
    for (const q of Y.st.hullPts) {
      const [wx, wy] = [Y.c * q.x - Y.s * q.y, Y.s * q.x + Y.c * q.y];
      const [bx, by] = [X.c * wx + X.s * wy, -X.s * wx + X.c * wy];
      const d = (bx * vy - by * vx) / l;
      a = Math.min(a, d);
      b = Math.max(b, d);
    }
    const ends = (['front', 'rear'] as Face[]).map((face) => {
      const sx = face === 'front' ? 1 : -1;
      if (-vx * sx < 0.35 * Math.hypot(vx, vy)) return 1; // comes from the side
      const x0 = face === 'front' ? cogToFront(vehicles[i]) : -cogToRear(vehicles[i]);
      let [lo, hi] = [Infinity, -Infinity];
      for (const q of Y.st.hullPts) {
        const [wx, wy] = [Y.x + Y.c * q.x - Y.s * q.y - X.x, Y.y + Y.s * q.x + Y.c * q.y - X.y];
        const [bx, by] = [X.c * wx + X.s * wy, -X.s * wx + X.c * wy];
        const y = by + ((x0 - bx) / vx) * vy;
        lo = Math.min(lo, y);
        hi = Math.max(hi, y);
      }
      return beamGain(vehicles[i], face, lo, hi);
    });
    return [...ends, vehicles[i].barrier ? 1 : spreadGain(b - a)];
  });
  /** Stiffness of element a of body i against element b of the other one. */
  const gainOf = (i: number, a: CrushElement, b: CrushElement): number => {
    const [ka, kb] = [faceKey(a.face), faceKey(b.face)];
    return (i === 0 ? hGain[ka][kb][0] : hGain[kb][ka][1]) * ties[i][ka];
  };
  const was = (i: number, k: number): number => opts.crushed?.[i][k] ?? 0;
  let [hShare, hOver, hAt, hSum] = [0, 0, 0, 0];
  const seatX = [DRIVER_SEAT_X(vehicles[0]), DRIVER_SEAT_X(vehicles[1])];
  // active columns of this step (reused buffers)
  type Hit = { owner: number; col: Column; idx: number; px: number; py: number; dx: number; dy: number; delta: number; f: number };
  const pool: Hit[] = [];
  let nHits = 0;

  const spot = { x: 0, y: 0 };
  const under: Depth = { m: 0, nx: 0, ny: 0, face: -1 };
  const work = [0, 0];
  let Sx = 0;
  let Sy = 0;
  let Px = 0;
  let Py = 0;
  let Fint = 0;
  let friction = 0;
  const samples: ContactSample[] = [];
  const traj: DeformableResult['trajectory'] = [];
  const recordDt = opts.recordDt ?? 0;
  let nextRec = 0;
  let touched = false;
  let quiet = 0;
  let peakF = 0;
  let t = 0;
  const door = [0, 0];

  // crushed outlines so far
  const dents = bodies.map((b, i) => new DentedShape(b.st, vehicles[i], opts.crushed?.[i])) as [DentedShape, DentedShape];
  let nWalls = 0;
  let tick = 0;
  const walls: Array<{ owner: number; idx: number; g: number; px: number; py: number; qx: number; qy: number; nx: number; ny: number; face: number }> = [];
  const budget: [Float64Array, Float64Array] = [new Float64Array(A.st.elements.length), new Float64Array(B.st.elements.length)];
  let travel = 0;
  const collect = (owner: number) => {
    const X = bodies[owner];
    const Y = bodies[1 - owner];
    const els = X.st.elements;
    const Yels = Y.st.elements;
    const hull = Y.st.hull;
    const RY = Y.st.radius;
    const bud = budget[owner];
    const ent = entry[owner];
    for (let i = 0; i < els.length; i++) {
      // far from Y: skip until it could have travelled that far (conservative bound on relative speed)
      if (bud[i] > 0) {
        bud[i] -= travel;
        continue;
      }
      const el = els[i];
      const px = X.x + X.c * el.x - X.s * el.y;
      const py = X.y + X.s * el.x + X.c * el.y;
      const rx = px - Y.x;
      const ry = py - Y.y;
      const rr = rx * rx + ry * ry;
      if (rr > RY * RY) {
        ent[i] = -1;
        bud[i] = Math.sqrt(rr) - RY - 0.005;
        continue;
      }
      // in Y's frame
      const qx = Y.c * rx + Y.s * ry;
      const qy = -Y.s * rx + Y.c * ry;
      // inside Y? remember the face of Y it went through (the nearest one when it first got inside)
      let kIn = -1;
      let dIn = Infinity;
      let out = -Infinity;
      for (let k = 0; k < hull.length; k++) {
        const d = hull[k].h - hull[k].nx * qx - hull[k].ny * qy;
        if (d < 0) {
          kIn = -2;
          if (-d > out) out = -d;
        }
        if (d < dIn) {
          dIn = d;
          if (kIn !== -2) kIn = k;
        }
      }
      if (kIn < 0) {
        ent[i] = -1;
        // the largest edge distance is a lower bound of the distance to the convex hull
        bud[i] = out - 0.005;
        continue;
      }
      if (ent[i] === -1) {
        ent[i] = kIn;
        // X's outward normal in Y's frame must oppose that face (≥ 110° apart): otherwise the element slid in
        // sideways (e.g. the flank behind a corner that went through the front of Y) and carries no crush column
        const wnx = X.c * el.nx - X.s * el.ny;
        const wny = X.s * el.nx + X.c * el.ny;
        const nx = Y.c * wnx + Y.s * wny;
        const ny = -Y.s * wnx + Y.c * wny;
        if (nx * hull[kIn].nx + ny * hull[kIn].ny > -0.34) ent[i] = -2 - kIn;
      }
      // (those with a column are looked at every 4th step only: the column itself keeps them out)
      if (ent[i] < 0 || (tick & 3) === 0) {
        const h = (walls[nWalls++] ??= { owner, idx: i, g: 0, px: 0, py: 0, qx: 0, qy: 0, nx: 0, ny: 0, face: -1 });
        h.owner = owner;
        h.idx = i;
      }
      if (ent[i] < 0) continue;
      const kExit = ent[i];
      const m = hull[kExit];
      // column along the normal of the face of Y that X has pushed through: δ = depth past that face
      const dx = m.nx;
      const dy = m.ny;
      // not capped: a column held at a limit would give its force back in full on unloading, as if it were elastic
      const delta = m.h - m.nx * qx - m.ny * qy;
      if (!(delta > 0)) continue;
      // partner element of Y where the column leaves Y
      const ex = qx + dx * delta;
      const ey = qy + dy * delta;
      let partner = -1;
      let bd = Infinity;
      const bucket = Y.st.buckets[kExit];
      for (let q = 0; q < bucket.length; q++) {
        const j = bucket[q];
        const d2 = (Yels[j].x - ex) ** 2 + (Yels[j].y - ey) ** 2;
        if (d2 < bd) {
          bd = d2;
          partner = j;
        }
      }
      let col = cols[owner][i];
      if (!col) {
        const pe = Yels[partner];
        col = { own: new CrushState(el, e2, gainOf(owner, el, pe), was(owner, i)), other: new CrushState(pe, e2, gainOf(1 - owner, pe, el), was(1 - owner, partner)), partner, c1: 0, c2: 0 };
        cols[owner][i] = col;
      } else if (col.partner !== partner) {
        const pe = Yels[partner];
        if (faceKey(pe.face) !== faceKey(Yels[col.partner].face)) col.own.retarget(el, gainOf(owner, el, pe));
        col.other.retarget(pe, gainOf(1 - owner, pe, el), was(1 - owner, partner));
        col.partner = partner;
      }
      // direction to world
      const wdx = Y.c * dx - Y.s * dy;
      const wdy = Y.s * dx + Y.c * dy;
      let h = pool[nHits];
      if (!h) {
        h = { owner, col, idx: i, px, py, dx: wdx, dy: wdy, delta, f: 0 };
        pool[nHits] = h;
      } else {
        h.owner = owner;
        h.col = col;
        h.idx = i;
        h.px = px;
        h.py = py;
        h.dx = wdx;
        h.dy = wdy;
        h.delta = delta;
        h.f = 0;
      }
      nHits++;
    }
  };

  const recordPose = () => {
    traj.push({
      t,
      s: bodies.map((b) => {
        const u = b.c * b.vx + b.s * b.vy;
        const v = -b.s * b.vx + b.c * b.vy;
        return [b.x, b.y, b.psi, u, v, b.w];
      }) as [number[], number[]],
    });
  };

  const steps = Math.ceil(tMax / dt);
  for (let n = 0; n <= steps; n++) {
    t = n * dt;
    setPose(A);
    setPose(B);
    nHits = 0;
    nWalls = 0;
    tick++;
    // bound on how far any element can move relative to the other body in one step
    travel = (Math.hypot(A.vx - B.vx, A.vy - B.vy) + (Math.abs(A.w) + Math.abs(B.w)) * (A.st.radius + B.st.radius + 1)) * dt;
    collect(0);
    collect(1);
    let w0 = 0;
    let w1 = 0;
    for (let q = 0; q < nHits; q++) {
      const h = pool[q];
      const c = h.col;
      const cx = split(c.own, c.other, h.delta, c.c1 + c.c2 > 0 ? c.c1 / (c.c1 + c.c2) : 0.5);
      c.c1 = cx;
      c.c2 = h.delta - cx;
      h.f = c.own.force(cx);
      if (h.f > 0) {
        if (h.owner === 0) w0 += c.own.el.w;
        else w1 += c.own.el.w;
      }
    }
    const load: [Float32Array, Float32Array] | undefined = recordDt > 0 && n % every === 0 ? [new Float32Array(A.st.elements.length), new Float32Array(B.st.elements.length)] : undefined;
    const wt = [w0 + w1 > 0 ? w0 / (w0 + w1) : 0, w0 + w1 > 0 ? w1 / (w0 + w1) : 0];
    A.fx = A.fy = A.mz = 0;
    B.fx = B.fy = B.mz = 0;
    let Fn = 0;
    door[0] = door[1] = 0;
    for (let q = 0; q < nHits; q++) {
      const h = pool[q];
      const c = h.col;
      c.own.commit(c.c1, h.f);
      c.other.commit(c.c2, h.f);
      // driver door (left side next to the seat): dynamic crush for the occupant model
      const eo = c.own.el;
      if (eo.face === 'left' && Math.abs(eo.s - seatX[h.owner]) < 0.4 && c.c1 > door[h.owner]) door[h.owner] = c.c1;
      const et = c.other.el;
      if (et.face === 'left' && Math.abs(et.s - seatX[1 - h.owner]) < 0.4 && c.c2 > door[1 - h.owner]) door[1 - h.owner] = c.c2;
      if (h.f <= 0) continue;
      const X = bodies[h.owner];
      const Y = bodies[1 - h.owner];
      const fn = h.f * c.own.el.w * wt[h.owner];
      const hm = h.owner === 0 ? matches[faceKey(c.own.el.face)][faceKey(c.other.el.face)] : matches[faceKey(c.other.el.face)][faceKey(c.own.el.face)];
      hShare += fn * hm.share;
      hOver += fn * hm.over;
      hAt += fn * hm.at;
      hSum += fn;
      // application point: where the crush fronts meet
      const ax = h.px + h.dx * c.c1;
      const ay = h.py + h.dy * c.c1;
      // relative sliding velocity X − Y at that point, tangential to the column
      const vxX = X.vx - X.w * (ay - X.y);
      const vyX = X.vy + X.w * (ax - X.x);
      const vxY = Y.vx - Y.w * (ay - Y.y);
      const vyY = Y.vy + Y.w * (ax - Y.x);
      const rvx = vxX - vxY;
      const rvy = vyX - vyY;
      const vn = rvx * h.dx + rvy * h.dy;
      const tx = rvx - vn * h.dx;
      const ty = rvy - vn * h.dy;
      const vt = Math.hypot(tx, ty);
      let ffx = 0;
      let ffy = 0;
      if (vt > 1e-9 && muC > 0) {
        const ft = muC * fn * Math.tanh(vt / 0.1);
        ffx = (-ft * tx) / vt;
        ffy = (-ft * ty) / vt;
        friction += ft * vt * dt;
      }
      const fx = h.dx * fn + ffx;
      const fy = h.dy * fn + ffy;
      X.fx += fx;
      X.fy += fy;
      X.mz += (ax - X.x) * fy - (ay - X.y) * fx;
      Y.fx -= fx;
      Y.fy -= fy;
      Y.mz -= (ax - Y.x) * fy - (ay - Y.y) * fx;
      const fm = Math.hypot(fx, fy);
      Fn += fm;
      if (load) {
        load[h.owner][h.idx] += fm;
        load[1 - h.owner][c.partner] += fm;
      }
      Px += ax * fm * dt;
      Py += ay * fm * dt;
      Fint += fm * dt;
    }
    // crushed outlines: what the columns pushed in …
    for (let q = 0; q < nHits; q++) {
      const { owner, idx, col } = pool[q];
      const [X, Y] = [dents[owner], dents[1 - owner]];
      X.C[idx] = Math.max(X.C[idx], col.own.cm);
      Y.C[col.partner] = Math.max(Y.C[col.partner], col.other.cm);
    }
    // … and what is still in the other body: parts that came in sideways, against the walls of the dent
    for (let q = 0; q < nWalls; q++) {
      const h = walls[q];
      const { owner, idx } = h;
      const X = bodies[owner];
      const Y = bodies[1 - owner];
      const el = X.st.elements[idx];
      dents[owner].clip(el.x, el.y, spot);
      const px = X.x + X.c * spot.x - X.s * spot.y;
      const py = X.y + X.s * spot.x + X.c * spot.y;
      const [rx, ry] = [px - Y.x, py - Y.y];
      const [qx, qy] = [Y.c * rx + Y.s * ry, -Y.s * rx + Y.c * ry];
      const d = dents[1 - owner].depth(qx, qy, under);
      h.g = d.m - TOUCH;
      h.px = px;
      h.py = py;
      h.qx = qx;
      h.qy = qy;
      h.nx = d.nx;
      h.ny = d.ny;
      h.face = d.face;
    }
    for (let q = 0; q < nWalls; q++) {
      const { owner, idx, g, px, py, qx, qy, nx, ny, face } = walls[q];
      if (g <= 0) continue;
      const X = bodies[owner];
      const Y = bodies[1 - owner];
      const el = X.st.elements[idx];
      const d = { nx, ny, face };
      const f = d.face >= 0 ? d.face : Math.abs(d.nx) > Math.abs(d.ny) ? (d.nx > 0 ? 0 : 1) : d.ny > 0 ? 2 : 3;
      const [dx, dy] = [Y.c * d.nx - Y.s * d.ny, Y.s * d.nx + Y.c * d.ny];
      const vx = X.vx - X.w * (py - X.y) - Y.vx + Y.w * (py - Y.y);
      const vy = X.vy + X.w * (px - X.x) - Y.vy - Y.w * (px - Y.x);
      const vn = vx * dx + vy * dy;
      // both give way if the part faces the wall, otherwise only the wall
      const facing = (X.c * el.nx - X.s * el.ny) * dx + (X.s * el.nx + X.c * el.ny) * dy < -0.34;
      // against a barrier or a post the softer of the two gives way, whichever way it faces
      const hard = !!vehicles[1 - owner].barrier || !!vehicles[owner].barrier;
      const mine = hard ? loadForce(el, dents[owner].C[idx] + 0.05) : 0;
      let part = facing ? 0.5 : 0;
      if (hard) {
        const k = dents[1 - owner].push(f, f < 2 ? qy : qx, 0);
        const its = loadForce(Y.st.elements[k], dents[1 - owner].C[k] + 0.05);
        part = its / (its + mine);
      }
      if (part > 0) dents[owner].C[idx] += g * part;
      const j = dents[1 - owner].push(f, f < 2 ? qy : qx, g * (1 - part));
      if (vn >= 0) continue;
      const law = hard ? Math.min(mine, loadForce(Y.st.elements[j], dents[1 - owner].C[j] + 0.05)) : loadForce(Y.st.elements[j], dents[1 - owner].C[j]);
      // never more than stops the closing
      const lx = (px - X.x) * dy - (py - X.y) * dx;
      const ly = (px - Y.x) * dy - (py - Y.y) * dx;
      const fn = Math.min(0.5 * law * el.w, -vn / (1 / X.m + 1 / Y.m + (lx * lx) / X.I + (ly * ly) / Y.I) / dt);
      const [tx, ty] = [vx - vn * dx, vy - vn * dy];
      const vt = Math.hypot(tx, ty);
      const ft = vt > 1e-9 ? muC * fn * Math.tanh(vt / 0.1) : 0;
      friction += ft * vt * dt;
      const fx = dx * fn - (vt > 1e-9 ? (ft * tx) / vt : 0);
      const fy = dy * fn - (vt > 1e-9 ? (ft * ty) / vt : 0);
      X.fx += fx;
      X.fy += fy;
      X.mz += (px - X.x) * fy - (py - X.y) * fx;
      Y.fx -= fx;
      Y.fy -= fy;
      Y.mz -= (px - Y.x) * fy - (py - Y.y) * fx;
      const fm = Math.hypot(fx, fy);
      Fn += fm;
      if (load) {
        load[owner][idx] += fm;
        load[1 - owner][j] += fm;
      }
      work[1 - owner] += -fn * vn * dt * (1 - part);
      work[owner] += -fn * vn * dt * part;
      Px += px * fm * dt;
      Py += py * fm * dt;
      Fint += fm * dt;
    }
    // the impact is over once the force has dropped below 3 % of its peak for 3 ms (light rubbing contact that
    // may follow is left to the post-impact model's secondary contacts)
    peakF = Math.max(peakF, Fn);
    if (Fn > 0) touched = true;
    if (touched && Fn <= 0.03 * peakF) quiet += dt;
    else quiet = 0;

    if (n % every === 0) {
      samples.push({
        t,
        F: { x: B.fx, y: B.fy },
        veh: bodies.map((b, i) => ({
          ax: (b.c * b.fx + b.s * b.fy) / b.m,
          ay: (-b.s * b.fx + b.c * b.fy) / b.m,
          alpha: b.mz / b.I,
          omega: b.w,
          door: door[i],
        })) as [ContactVehicleSample, ContactVehicleSample],
        E: ke0 - kinetic(A) - kinetic(B),
        ...(load ? { load, crush: [Float32Array.from(dents[0].C), Float32Array.from(dents[1].C)] as [Float32Array, Float32Array] } : {}),
      });
    }
    if (recordDt > 0 && t >= nextRec - 1e-12) {
      recordPose();
      nextRec += recordDt;
    }
    if (touched && quiet >= 0.003) break;
    if (!touched && t > 0.05) break; // grazing touch without load

    Sx += B.fx * dt;
    Sy += B.fy * dt;
    for (const b of bodies) {
      b.vx += (b.fx / b.m) * dt;
      b.vy += (b.fy / b.m) * dt;
      b.w += (b.mz / b.I) * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.psi += b.w * dt;
    }
  }
  if (!touched) return null;
  const duration = Math.max(0, t - quiet);
  if (recordDt > 0 && (!traj.length || traj[traj.length - 1].t < t)) recordPose();

  // ---- energies: total loss is exact (kinetic), split by what each structure dissipated
  const ke1 = kinetic(A) + kinetic(B);
  const lost = Math.max(0, ke0 - ke1);
  const diss = [work[0], work[1]];
  const crush: [Float64Array, Float64Array] = [new Float64Array(A.st.elements.length), new Float64Array(B.st.elements.length)];
  const dyn: [Float64Array, Float64Array] = [new Float64Array(A.st.elements.length), new Float64Array(B.st.elements.length)];
  for (let i = 0; i < 2; i++) for (let k = 0; k < crush[i].length; k++) dyn[i][k] = crush[i][k] = was(i, k);
  for (let owner = 0; owner < 2; owner++) {
    cols[owner].forEach((c, i) => {
      if (!c) return;
      diss[owner] += 0.5 * c.own.dissipated * c.own.el.w;
      diss[1 - owner] += 0.5 * c.other.dissipated * c.own.el.w;
      crush[owner][i] = Math.max(crush[owner][i], c.own.permanent);
      dyn[owner][i] = Math.max(dyn[owner][i], c.own.cm);
      crush[1 - owner][c.partner] = Math.max(crush[1 - owner][c.partner], c.other.permanent);
      dyn[1 - owner][c.partner] = Math.max(dyn[1 - owner][c.partner], c.other.cm);
    });
  }
  // what the walls of the dents gave way, and what a part crushed on its way before it slid on to the next element
  for (let i = 0; i < 2; i++) {
    let [perm, peak] = [0, 1e-9];
    for (let k = 0; k < crush[i].length; k++) (perm += crush[i][k]), (peak += dyn[i][k]);
    const kept = perm / peak;
    for (let k = 0; k < crush[i].length; k++) {
      const C = dents[i].C[k];
      if (C <= dyn[i][k] + 1e-6) continue;
      crush[i][k] = Math.max(crush[i][k], kept * C);
      dyn[i][k] = C;
    }
  }
  const dsum = diss[0] + diss[1] || 1;
  const energy: [number, number] = [(lost * diss[0]) / dsum, (lost * diss[1]) / dsum];
  // a strip torn open along a flank (small overlap) is not a crush deeper than the car can be shortened
  const limits = bodies.map((X, i) => X.st.elements.map((el) => (el.face === 'front' || el.face === 'rear' ? 0.45 * vehicles[i].length : 0.7 * vehicles[i].width)));
  // the bodies are still in each other's dents: metal held in by the other car does not spring back
  const left = bodies.map((X, i) => new DentedShape(X.st, vehicles[i], drawIn(vehicles[i], X.st.elements, crush[i].map((c, k) => c - was(i, k))).map((c, k) => Math.max(was(i, k), Math.min(was(i, k) + c, limits[i][k])))));
  settle(left[0], A, left[1], B);
  const profile = bodies.map((X, i) => {
    return X.st.elements.map((el: CrushElement, k: number): ElementCrush => {
      const c = left[i].C[k];
      return { x: el.x, y: el.y, nx: el.nx, ny: el.ny, face: el.face, s: el.s, w: el.w, part: el.part, crush: c, dynamic: Math.max(c, Math.min(dyn[i][k], limits[i][k])) };
    });
  }) as [ElementCrush[], ElementCrush[]];

  const post: [RigidState, RigidState] = bodies.map((b) => ({ x: b.x, y: b.y, psi: b.psi, vx: b.vx, vy: b.vy, omega: b.w })) as [RigidState, RigidState];
  const P: Vec2 = Fint > 0 ? { x: Px / Fint, y: Py / Fint } : { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
  const impact = impulseSummary(vehicles, start, post, { x: Sx, y: Sy }, P, ke0, ke1);
  return { impact, tPoi: -t0, duration, samples, sampleDt: every * dt, profile, energy, friction, height: hSum > 0 ? { share: hShare / hSum, over: hOver / hSum, at: hAt / hSum } : { share: 1, over: 0, at: 0.5 }, trajectory: traj };
}

const pointVel = (s: RigidState, r: Vec2): Vec2 => ({ x: s.vx - s.omega * r.y, y: s.vy + s.omega * r.x });

function pdofFrom(F: Vec2, psi: number): number {
  const fb = toLocal(F, psi);
  return wrapToPi(Math.atan2(-fb.y, -fb.x));
}

/** Impulse-model summary of a time-domain impact (same fields as Kudlich–Slibar). */
function impulseSummary(vehicles: [VehicleParams, VehicleParams], pre: [RigidState, RigidState], post: [RigidState, RigidState], S: Vec2, P: Vec2, ke0: number, ke1: number): ImpactResult {
  const [b1, b2] = vehicles;
  const Sm = Math.hypot(S.x, S.y) || 1;
  const n: Vec2 = { x: S.x / Sm, y: S.y / Sm };
  const t: Vec2 = { x: -n.y, y: n.x };
  const r1 = { x: P.x - pre[0].x, y: P.y - pre[0].y };
  const r2 = { x: P.x - pre[1].x, y: P.y - pre[1].y };
  const p1 = { x: -r1.y, y: r1.x };
  const p2 = { x: -r2.y, y: r2.x };
  const im = 1 / b1.mass + 1 / b2.mass;
  const K: Mat2 = {
    a: im + (p1.x * p1.x) / b1.Iz + (p2.x * p2.x) / b2.Iz,
    b: (p1.x * p1.y) / b1.Iz + (p2.x * p2.y) / b2.Iz,
    c: (p1.x * p1.y) / b1.Iz + (p2.x * p2.y) / b2.Iz,
    d: im + (p1.y * p1.y) / b1.Iz + (p2.y * p2.y) / b2.Iz,
  };
  const rel = (st: [RigidState, RigidState], q1: Vec2, q2: Vec2) => {
    const u1 = pointVel(st[0], q1);
    const u2 = pointVel(st[1], q2);
    return { x: u1.x - u2.x, y: u1.y - u2.y };
  };
  const u = rel(pre, r1, r2);
  const uP = rel(post, { x: P.x - post[0].x, y: P.y - post[0].y }, { x: P.x - post[1].x, y: P.y - post[1].y });
  const ut = u.x * t.x + u.y * t.y;
  const utPost = uP.x * t.x + uP.y * t.y;
  void solve2;
  return {
    status: 'OK',
    mode: Math.abs(utPost) > 0.3 ? 'slide' : 'stick',
    S,
    n,
    t,
    r1,
    r2,
    K,
    un: u.x * n.x + u.y * n.y,
    ut,
    unPost: uP.x * n.x + uP.y * n.y,
    utPost,
    pre,
    post,
    dv: [
      { x: post[0].vx - pre[0].vx, y: post[0].vy - pre[0].vy },
      { x: post[1].vx - pre[1].vx, y: post[1].vy - pre[1].vy },
    ],
    dOmega: [post[0].omega - pre[0].omega, post[1].omega - pre[1].omega],
    eDef: ke0 - ke1,
    eDefCheck: ke0 - ke1,
    kineticBefore: ke0,
    kineticAfter: ke1,
    pdof: [pdofFrom({ x: -S.x, y: -S.y }, pre[0].psi), pdofFrom(S, pre[1].psi)],
    massEffN: 1 / bilinear(n, K, n),
  };
}
