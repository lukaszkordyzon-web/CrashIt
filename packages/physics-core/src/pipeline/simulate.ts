import { eesFromEnergy, splitEnergy } from '../crush/crash3';
import { type PostImpactResult, type TrajectorySample, globalToBodyVelocity, simulatePostImpact } from '../dynamics/post-impact';
import { type ImpactResult, type RigidState, solveImpact } from '../impact/kudlich-slibar';
import type { Vec2 } from '../math/vec2';
import type { ParamValues, Pose, Scenario } from '../model/scenario';
import { layoutGeometry } from '../model/layout';
import { applyWheelDamage, damageFromProfile, type VehicleDamage, vehicleDamage, zoneFromImpact } from '../damage/wheels';
import { type DeformableResult, simulateDeformable } from '../impact/deformable';

export type SimStatus = 'OK' | 'NO_CONTACT' | 'JAM' | 'NOT_STOPPED';

export interface SimOptions {
  /** Record trajectory every recordDt seconds (replay mode). */
  recordDt?: number;
  /** Override integration step. */
  dt?: number;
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
}

/** Impact configuration (POI poses + contact) for given parameters — from the layout if present. */
export function impactGeometry(sc: Scenario, pv: ParamValues): { poi: [Pose, Pose]; point: Vec2; angle: number } {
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

/** Full forward model: impact (Kudlich–Slibar impulse or detailed deformable structures) → post-impact motion (RK4) → rest poses. */
export function simulate(sc: Scenario, pv: ParamValues, opts: SimOptions = {}): SimOutcome {
  const [v1, v2] = sc.vehicles;
  const pre = preImpactStates(sc, pv);
  const cg = impactGeometry(sc, pv);
  const detailed = sc.sim.impactModel === 'deformable';
  // marks after the impact are compared with the wheel tracks: keep a coarse track (contact phase included) even while solving
  const trackDt = opts.recordDt ?? (sc.evidence.marks?.some((m) => m.when === 'after') ? MARK_TRACK_DT : undefined);
  const def = detailed ? simulateDeformable(sc.vehicles, pre, { e: pv.e, muC: pv.muC, recordDt: trackDt, dt: sc.sim.impactDt }) : null;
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

  const post = simulatePostImpact(sc.vehicles, wheels, init, {
    dt: opts.dt ?? sc.sim.dt,
    tMax: sc.sim.tMax,
    mu: pv.muRoad,
    peak: sc.muPeak,
    slope: sc.slope,
    recordDt: trackDt,
    contact: { e: pv.e, muC: pv.muC },
    curbs: sc.curbs,
    obstacles: sc.obstacles,
  });
  if (def && post.trajectory && def.trajectory.length) {
    // replay: contact phase first, then the post-impact motion shifted by its length
    const tc = def.trajectory[def.trajectory.length - 1].t;
    post.trajectory = [...def.trajectory.slice(0, -1), ...post.trajectory.map((q) => ({ t: q.t + tc, s: q.s }))];
    for (const ev of post.obstacleEvents) ev.t += tc;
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
  return { status, impact, contactPoint, contactAngle, poi: cg.poi, post, rest, energy, ees, damage, detail };
}
