import { eesFromEnergy, splitEnergy } from '../crush/crash3';
import { type PostImpactResult, globalToBodyVelocity, simulatePostImpact } from '../dynamics/post-impact';
import { type ImpactResult, type RigidState, solveImpact } from '../impact/kudlich-slibar';
import type { Vec2 } from '../math/vec2';
import type { ParamValues, Pose, Scenario } from '../model/scenario';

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
  contactAngle: number;
  post: PostImpactResult | null;
  /** Rest poses (unwrapped ψ). */
  rest: [Pose, Pose];
  /** Deformation energy split per vehicle [J] and EES [m/s]. */
  energy: [number, number];
  ees: [number, number];
}

/** Pre-impact rigid state from scenario + parameter values. */
export function preImpactStates(sc: Scenario, pv: ParamValues): [RigidState, RigidState] {
  const mk = (pose: Pose, v: number, beta: number, omega: number): RigidState => ({
    x: pose.x,
    y: pose.y,
    psi: pose.psi,
    vx: v * Math.cos(pose.psi + beta),
    vy: v * Math.sin(pose.psi + beta),
    omega,
  });
  return [mk(sc.poi[0], pv.v1, pv.beta1, pv.omega1), mk(sc.poi[1], pv.v2, pv.beta2, pv.omega2)];
}

export function contactGeometry(sc: Scenario, pv: ParamValues): { point: Vec2; angle: number } {
  const angle = sc.contact.angle + pv.contactAngle;
  return {
    angle,
    point: {
      x: sc.contact.point.x + pv.contactShift * Math.cos(angle),
      y: sc.contact.point.y + pv.contactShift * Math.sin(angle),
    },
  };
}

/** Full forward model: impact (Kudlich–Slibar) → post-impact motion (RK4) → rest poses. */
export function simulate(sc: Scenario, pv: ParamValues, opts: SimOptions = {}): SimOutcome {
  const [v1, v2] = sc.vehicles;
  const pre = preImpactStates(sc, pv);
  const cg = contactGeometry(sc, pv);
  const impact = solveImpact(
    { mass: v1.mass, Iz: v1.Iz, state: pre[0] },
    { mass: v2.mass, Iz: v2.Iz, state: pre[1] },
    { point: cg.point, angle: cg.angle, e: pv.e, muC: pv.muC },
  );

  const restAtPoi: [Pose, Pose] = [{ ...sc.poi[0] }, { ...sc.poi[1] }];
  if (impact.status === 'NO_CONTACT') {
    return {
      status: 'NO_CONTACT',
      impact,
      contactPoint: cg.point,
      contactAngle: cg.angle,
      post: null,
      rest: restAtPoi,
      energy: [0, 0],
      ees: [0, 0],
    };
  }

  const energy = splitEnergy(
    Math.max(0, impact.eDef),
    v1.crushB * v1.damageWidth,
    v2.crushB * v2.damageWidth,
  );
  const ees: [number, number] = [eesFromEnergy(energy[0], v1.mass), eesFromEnergy(energy[1], v2.mass)];

  const init = impact.post.map((st) => {
    const [u, v] = globalToBodyVelocity(st.vx, st.vy, st.psi);
    return [st.x, st.y, st.psi, u, v, st.omega];
  }) as [number[], number[]];

  const post = simulatePostImpact(sc.vehicles, sc.wheels, init, {
    dt: opts.dt ?? sc.sim.dt,
    tMax: sc.sim.tMax,
    mu: pv.muRoad,
    recordDt: opts.recordDt,
  });

  const rest: [Pose, Pose] = [
    { x: post.final[0][0], y: post.final[0][1], psi: post.final[0][2] },
    { x: post.final[1][0], y: post.final[1][1], psi: post.final[1][2] },
  ];

  let status: SimStatus = 'OK';
  if (impact.status === 'JAM') status = 'JAM';
  else if (post.status === 'NOT_STOPPED') status = 'NOT_STOPPED';

  return { status, impact, contactPoint: cg.point, contactAngle: cg.angle, post, rest, energy, ees };
}
