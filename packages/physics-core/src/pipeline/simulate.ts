import { eesFromEnergy, splitEnergy } from '../crush/crash3';
import { type ChassisState, chassisAtRest, struck } from '../dynamics/chassis';
import { type FurtherImpact, type PostImpactOptions, type PostImpactResult, type WheelBreak, type TrajectorySample, globalToBodyVelocity, simulatePostImpact } from '../dynamics/post-impact';
import { type ImpactResult, type RigidState, solveImpact } from '../impact/kudlich-slibar';
import type { ObjectDent } from '../dynamics/object-crush';
import type { ObstacleEvent } from '../model/obstacle';
import type { Vec2 } from '../math/vec2';
import type { ParamValues, Pose, Scenario } from '../model/scenario';
import { layoutGeometry } from '../model/layout';
import { railApproach, railImpact } from '../model/rails';
import { applyWheelDamage, damageFromProfile, type WheelDamage, type VehicleDamage, vehicleDamage, zoneFromImpact } from '../damage/wheels';
import { DentedShape } from '../structure/shape';
import { type DeformableResult, simulateDeformable, structureOf } from '../impact/deformable';

export type SimStatus = 'OK' | 'NO_CONTACT' | 'JAM' | 'NOT_STOPPED';

export interface SimOptions {
  /** Record trajectory every recordDt seconds (replay mode). */
  recordDt?: number;
  /** Override integration step. */
  dt?: number;
  /** Springs and wheels of both cars at the impact (Scenario.sim.full). */
  chassis?: [ChassisState, ChassisState];
  /** Drivers and ESP after the impact; t from its end. */
  control?: PostImpactOptions['control'];
  esp?: [boolean, boolean];
  /** Free run: what the cars hit on their way to each other. */
  dents?: readonly ObjectDent[];
  hitBefore?: ObstacleEvent[];
}

/** One impact of the two cars and what it left: the crush of every outline element [m] and the wheels. */
export interface CrushStage {
  /** Replay time of its beginning and how long it lasted [s]. */
  t: number;
  duration: number;
  crush: [Float64Array, Float64Array];
  wheels: [WheelDamage[], WheelDamage[]];
  /** Deformation energy of each car in it [J]. */
  energy: [number, number];
  /** Change of velocity of each car [m/s]. */
  dv: [number, number];
}

export interface SimOutcome {
  status: SimStatus;
  impact: ImpactResult;
  /** Impact point actually used (after contactShift). */
  contactPoint: Vec2;
  /** Vehicle poses at impact actually used. */
  poi: [Pose, Pose];
  contactAngle: number;
  post: PostImpactResult | null;
  /** Rest poses (unwrapped ψ). */
  rest: [Pose, Pose];
  /** Deformation energy split per vehicle [J] and EES [m/s]. */
  energy: [number, number];
  ees: [number, number];
  /** Crush depth implied by the energy and the resulting wheel damage (null without contact). */
  damage: [VehicleDamage, VehicleDamage] | null;
  /**
   * Detailed structure model only: the time history of the impact, the crush of every outline element and the
   * absorbed energy. Replay time 0 is the first contact; the post-impact trajectory then includes the contact phase.
   */
  detail?: Omit<DeformableResult, 'trajectory' | 'impact'>;
  /**
   * Free run only: the driven motion before the impact (t ≤ 0, ending at the first contact or, without one, at the end
   * of the run), replayed instead of the drawn-path approach.
   */
  pre?: TrajectorySample[];
  /** Wheels bent or broken by kerbs, on the replay clock (before the impact: t < 0). */
  wheelBreaks?: WheelBreak[];
  /** Every impact worked out with the deformable structures, the first one included (Scenario.sim.full). */
  stages?: CrushStage[];
  /** Dents left by poles, trees and barriers, before the cars met (t < 0) and after (Scenario.sim.full). */
  dents?: ObjectDent[];
  /** Roadside objects hit before the cars met (t ≤ 0); those hit later are in `post`. */
  hitBefore?: ObstacleEvent[];
  /** Impact found by driving along the paths: the way of each vehicle up to it and how far along its path it was [m]. */
  rail?: { approach: [Vec2[], Vec2[]]; s: [number, number] };
}

/** Impact configuration (POI poses + contact) for given parameters — from the layout if present. */
export function impactGeometry(sc: Scenario, pv: ParamValues): { poi: [Pose, Pose]; point: Vec2; angle: number } {
  if (sc.rails) return railImpact(sc, pv);
  if (sc.layout) return layoutGeometry(sc.vehicles, sc.layout, pv);
  const angle = sc.contact.angle + pv.contactAngle;
  return {
    poi: sc.poi,
    angle,
    point: {
      x: sc.contact.point.x + pv.contactShift * Math.cos(angle),
      y: sc.contact.point.y + pv.contactShift * Math.sin(angle),
    },
  };
}

/** Pre-impact rigid state from scenario + parameter values. */
export function preImpactStates(sc: Scenario, pv: ParamValues): [RigidState, RigidState] {
  const poi = impactGeometry(sc, pv).poi;
  const mk = (pose: Pose, v: number, beta: number, omega: number): RigidState => ({
    x: pose.x,
    y: pose.y,
    psi: pose.psi,
    vx: v * Math.cos(pose.psi + beta),
    vy: v * Math.sin(pose.psi + beta),
    omega,
  });
  return [mk(poi[0], pv.v1, pv.beta1, pv.omega1), mk(poi[1], pv.v2, pv.beta2, pv.omega2)];
}

export function contactGeometry(sc: Scenario, pv: ParamValues): { point: Vec2; angle: number } {
  const g = impactGeometry(sc, pv);
  return { point: g.point, angle: g.angle };
}

/** Track sampling for comparing the motion with marks on the road [s]. */
export const MARK_TRACK_DT = 0.03;

const RANK: Record<WheelDamage['state'], number> = { ok: 0, flat: 1, bent: 2, jammed: 3, broken: 3 };

const sum = (a: ArrayLike<number>): number => Array.prototype.reduce.call(a, (s, x) => (s as number) + (x as number), 0) as number;

/** Crush of both cars after dents left by objects (the last one of each car counts). */
export function dented(sc: Scenario, dents: readonly ObjectDent[]): [Float64Array, Float64Array] {
  return [0, 1].map((i) => dents.filter((d) => d.vehicle === i).at(-1)?.crush ?? new Float64Array(structureOf(sc.vehicles[i]).elements.length)) as [Float64Array, Float64Array];
}

/** Damage of cars that hit only objects; null: nothing was dented. */
export function dentDamage(sc: Scenario, dents: readonly ObjectDent[]): SimOutcome['damage'] {
  if (!dents.length) return null;
  return dented(sc, dents).map((C, i) =>
    damageFromProfile(sc.vehicles[i], structureOf(sc.vehicles[i]).elements.map((e, k) => ({ x: e.x, y: e.y, nx: e.nx, ny: e.ny, face: e.face, s: e.s, w: e.w, part: e.part, crush: C[k], dynamic: C[k] })), { x: 0, y: 0 }, 0),
  ) as SimOutcome['damage'];
}

/** Stand-in for cars that never touched; un = the closest distance [m]. */
function missed(poi: [Pose, Pose], sc: Scenario, pv: ParamValues, gap: number): SimOutcome {
  const z = { x: 0, y: 0 };
  const st = poi.map((p, i) => {
    const v = i ? pv.v2 : pv.v1;
    return { ...p, vx: v * Math.cos(p.psi), vy: v * Math.sin(p.psi), omega: 0 };
  }) as [RigidState, RigidState];
  const impact = { status: 'NO_CONTACT', mode: 'stick', S: z, n: z, t: z, r1: z, r2: z, K: [[0, 0], [0, 0]], un: gap, ut: 0, unPost: 0, utPost: 0, pre: st, post: st, dv: [z, z], dOmega: [0, 0], eDef: 0, eDefCheck: 0, kineticBefore: 0, kineticAfter: 0, pdof: [0, 0], massEffN: 0 } as unknown as ImpactResult;
  return { status: 'NO_CONTACT', impact, contactPoint: { x: (poi[0].x + poi[1].x) / 2, y: (poi[0].y + poi[1].y) / 2 }, contactAngle: 0, poi, post: null, rest: poi, energy: [0, 0], ees: [0, 0], damage: null };
}

/** Full forward model: impact (Kudlich–Slibar impulse or detailed deformable structures) → post-impact motion (RK4) → rest poses. */
export function simulate(sc: Scenario, pv: ParamValues, opts: SimOptions = {}): SimOutcome {
  if (sc.rails) {
    const im = railImpact(sc, pv);
    if (!im.met) return missed(im.poi, sc, pv, im.gap);
    const at: Scenario = { ...sc, rails: undefined, layout: undefined, poi: im.poi, contact: { point: im.point, angle: im.angle } };
    // slides and turns from outside have no place here: the car goes where its path goes
    const out = simulate(at, { ...pv, omega1: im.omega[0], omega2: im.omega[1], beta1: im.beta[0], beta2: im.beta[1], contactShift: 0, impactDx: 0, impactDy: 0 }, opts);
    return { ...out, rail: { s: im.s, approach: [railApproach(sc, pv, im, 0), railApproach(sc, pv, im, 1)] } };
  }
  const [v1, v2] = sc.vehicles;
  const pre = preImpactStates(sc, pv);
  const cg = impactGeometry(sc, pv);
  const detailed = sc.sim.impactModel === 'deformable';
  // marks after the impact are compared with the wheel tracks: keep a coarse track (contact phase included) even while solving
  const trackDt = opts.recordDt ?? (sc.evidence.marks?.some((m) => m.when === 'after') ? MARK_TRACK_DT : undefined);
  const def = detailed ? simulateDeformable(sc.vehicles, pre, { e: pv.e, muC: pv.muC, recordDt: trackDt, dt: sc.sim.impactDt, ...(opts.dents?.length ? { crushed: dented(sc, opts.dents) } : {}), ...(sc.sim.full && opts.chassis ? { pitch: [opts.chassis[0].pitch, opts.chassis[1].pitch] as [number, number] } : {}) }) : null;
  const impact = def
    ? def.impact
    : solveImpact(
        { mass: v1.mass, Iz: v1.Iz, state: pre[0] },
        { mass: v2.mass, Iz: v2.Iz, state: pre[1] },
        { point: cg.point, angle: cg.angle, e: pv.e, muC: pv.muC },
      );
  const contactPoint = def ? { x: impact.pre[0].x + impact.r1.x, y: impact.pre[0].y + impact.r1.y } : cg.point;
  const contactAngle = def ? Math.atan2(impact.t.y, impact.t.x) : cg.angle;

  const restAtPoi: [Pose, Pose] = [{ ...cg.poi[0] }, { ...cg.poi[1] }];
  if (impact.status === 'NO_CONTACT' || (detailed && !def)) {
    return {
      status: 'NO_CONTACT',
      impact: def ? impact : { ...impact, status: 'NO_CONTACT' },
      contactPoint,
      contactAngle,
      poi: cg.poi,
      post: null,
      rest: restAtPoi,
      energy: [0, 0],
      ees: [0, 0],
      damage: null,
    };
  }

  const energy: [number, number] = def
    ? def.energy
    : splitEnergy(Math.max(0, impact.eDef), v1.crushB * v1.damageWidth, v2.crushB * v2.damageWidth);
  const ees: [number, number] = [eesFromEnergy(energy[0], v1.mass), eesFromEnergy(energy[1], v2.mass)];

  const init = impact.post.map((st) => {
    const [u, v] = globalToBodyVelocity(st.vx, st.vy, st.psi);
    return [st.x, st.y, st.psi, u, v, st.omega];
  }) as [number[], number[]];

  // crush of each vehicle → wheels reached by the crush are bent or jammed
  const S = impact.S;
  const forces = [{ x: -S.x, y: -S.y }, S];
  const damage = [0, 1].map((i) => {
    const v = sc.vehicles[i];
    if (def) return damageFromProfile(v, def.profile[i], forces[i], impact.pre[i].psi);
    const zone = sc.layout ? sc.layout.damage[i] : zoneFromImpact(v, cg.poi[i], cg.point, forces[i]);
    return vehicleDamage(v, { face: zone.face, center: zone.center, width: zone.width }, energy[i], forces[i], cg.poi[i].psi);
  }) as [VehicleDamage, VehicleDamage];
  // braking after the impact as an unknown: every wheel brakes with that share of its grip
  const base = sc.wheels.map((ws, i) =>
    sc.postBrake?.[i] || sc.unknowns.some((u) => u.key === (i === 0 ? 'kb1' : 'kb2')) ? ws.map((w) => ({ ...w, mode: 'braked' as const, brakeFactor: Math.max(0, Math.min(0.93, pv[i === 0 ? 'kb1' : 'kb2'] ?? 0)) })) : ws,
  ) as Scenario['wheels'];
  const wheels = sc.sim.wheelDamage === false ? base : ([0, 1].map((i) => applyWheelDamage(base[i], damage[i].wheels)) as Scenario['wheels']);

  // springs and wheels go on from where they were, tilted by the blow
  const full = !!sc.sim.full && !!def;
  const local = (i: number): [number, number] => {
    const [a, b] = [impact.pre[i], impact.post[i]];
    const [c, s] = [Math.cos(b.psi), Math.sin(b.psi)];
    const [dx, dy] = [b.vx - a.vx, b.vy - a.vy];
    return [c * dx + s * dy, -s * dx + c * dy];
  };
  const before = opts.chassis ?? [chassisAtRest(), chassisAtRest()];
  const chassis = full ? ([0, 1].map((i) => struck(sc.vehicles[i], before[i], ...local(i), def.height.at)) as [ChassisState, ChassisState]) : undefined;
  const stages: CrushStage[] = [];
  if (full)
    stages.push({ t: 0, duration: def.trajectory.at(-1)?.t ?? def.duration, crush: [0, 1].map((i) => Float64Array.from(def.profile[i], (e) => e.crush)) as CrushStage['crush'], wheels: [damage[0].wheels, damage[1].wheels], energy, dv: [Math.hypot(...local(0)), Math.hypot(...local(1))] });
  /** The cars meet again: the same model, from the structures as the impacts before have left them. */
  const again = (states: [RigidState, RigidState], crushed: [Float64Array, Float64Array], pitch: [number, number]): FurtherImpact | null => {
    const d = simulateDeformable(sc.vehicles, states, { e: pv.e, muC: pv.muC, recordDt: trackDt ?? 0.02, dt: sc.sim.impactDt, crushed, here: true, pitch });
    if (!d || !d.trajectory.length || d.impact.status === 'NO_CONTACT') return null;
    const S2 = d.impact.S;
    const was = stages[stages.length - 1].wheels;
    const dmg = [0, 1].map((i) => damageFromProfile(sc.vehicles[i], d.profile[i], i ? S2 : { x: -S2.x, y: -S2.y }, d.impact.pre[i].psi)) as [VehicleDamage, VehicleDamage];
    const crush = [0, 1].map((i) => Float64Array.from(d.profile[i], (e) => e.crush)) as CrushStage['crush'];
    const duration = d.trajectory[d.trajectory.length - 1].t;
    stages.push({ t: NaN, duration, crush, wheels: [dmg[0].wheels, dmg[1].wheels], energy: d.energy, dv: [0, 1].map((i) => Math.hypot(d.impact.dv[i].x, d.impact.dv[i].y)) as [number, number] });
    return {
      duration,
      post: d.impact.post,
      crushed: crush,
      trajectory: d.trajectory,
      point: { x: d.impact.pre[0].x + d.impact.r1.x, y: d.impact.pre[0].y + d.impact.r1.y },
      S: S2,
      energy: d.energy[0] + d.energy[1] + d.friction,
      height: d.height.at,
      // only what this impact added
      ...(sc.sim.wheelDamage === false ? {} : { wheels: dmg.map((q, i) => q.wheels.map((w, j) => (RANK[w.state] > RANK[was[i][j].state] ? { ...w, toe: w.toe - was[i][j].toe } : { ...w, state: 'ok' as const, toe: 0 }))) as [WheelDamage[], WheelDamage[]] }),
    };
  };
  const post = simulatePostImpact(sc.vehicles, wheels, init, {
    dt: opts.dt ?? sc.sim.dt,
    tMax: sc.sim.tMax,
    mu: pv.muRoad,
    peak: sc.muPeak,
    slope: sc.slope,
    recordDt: trackDt,
    contact: { e: pv.e, muC: pv.muC, shapes: def ? ([0, 1].map((i) => new DentedShape(structureOf(sc.vehicles[i]), sc.vehicles[i], def.profile[i].map((q) => q.crush))) as [DentedShape, DentedShape]) : undefined, detailed: full ? again : undefined },
    ...(full ? { chassis, control: opts.control, esp: opts.esp, toe: [0, 1].map((i) => wheels[i].map((w, j) => w.steer - base[i][j].steer)) as [number[], number[]] } : {}),
    curbs: sc.curbs,
    wheelBreaks: sc.sim.wheelDamage !== false,
    obstacles: sc.obstacles,
    brokenObstacles: opts.hitBefore?.filter((e) => e.broken).map((e) => e.obstacle),
  });
  if (def && post.trajectory && def.trajectory.length) {
    // replay: contact phase first, then the post-impact motion shifted by its length
    const tc = def.trajectory[def.trajectory.length - 1].t;
    // the springs hardly move while the bodies press on each other
    const att = full ? { a: before.map((c) => [c.z, c.pitch, c.roll, ...c.angle, 0]) as [number[], number[]] } : {};
    post.trajectory = [...def.trajectory.slice(0, -1).map((q) => ({ ...q, ...att })), ...post.trajectory.map((q) => ({ ...q, t: q.t + tc }))];
    for (const ev of [...post.obstacleEvents, ...post.curbEvents, ...post.secondary, ...post.wheelBreaks, ...post.roofHits, ...post.dents]) ev.t += tc;
  }
  // the impacts in the order they came, and what is left in the end
  post.secondary.filter((q) => q.duration).forEach((q, k) => stages[k + 1] && (stages[k + 1].t = q.t));
  const dents = [...(opts.dents ?? []), ...post.dents].sort((a, b) => a.t - b.t);
  if (stages.length > 1 || post.dents.length) {
    for (let i = 0; i < 2; i++) {
      // crush only grows: what came last has everything before it in it
      const last = { crush: [...stages.map((q) => q.crush), [0, 1].map((k) => def!.profile[k].map((e) => e.crush)) as unknown as CrushStage['crush'], ...post.dents.filter((d) => d.vehicle === i).map((d) => ({ [i]: d.crush }) as unknown as CrushStage['crush'])].reduce((a, c) => (sum(c[i]) > sum(a[i]) ? c : a)) };
      const d = damageFromProfile(sc.vehicles[i], def!.profile[i].map((e, k) => ({ ...e, crush: last.crush[i][k], dynamic: Math.max(e.dynamic, last.crush[i][k]) })), forces[i], impact.pre[i].psi);
      damage[i] = { ...d, alpha: damage[i].alpha };
    }
  }

  const rest: [Pose, Pose] = [
    { x: post.final[0][0], y: post.final[0][1], psi: post.final[0][2] },
    { x: post.final[1][0], y: post.final[1][1], psi: post.final[1][2] },
  ];

  let status: SimStatus = 'OK';
  if (impact.status === 'JAM') status = 'JAM';
  else if (post.status === 'NOT_STOPPED') status = 'NOT_STOPPED';

  let detail: SimOutcome['detail'];
  if (def) {
    const { trajectory: _t, impact: _i, ...rest2 } = def;
    detail = rest2;
  }
  return { status, impact, contactPoint, contactAngle, poi: cg.poi, post, rest, energy, ees, damage, detail, wheelBreaks: post.wheelBreaks, ...(full ? { stages, dents } : {}), ...(opts.hitBefore?.length ? { hitBefore: opts.hitBefore } : {}) };
}
