import { polygonPenetration } from '../dynamics/contact';
import { chassisAtRest } from '../dynamics/chassis';
import { afterImpactDriver, bendSpeeds, type DriverLog, type DrivePlan, type PathCurve, pathDriver } from '../dynamics/drive';
import { type DriveState, simulatePostImpact, type TrajectorySample } from '../dynamics/post-impact';
import type { ParamValues, Pose, Scenario } from '../model/scenario';
import { bodyCorners } from '../model/vehicle';
import { applyWheelDamage } from '../damage/wheels';
import { allWheels } from '../model/wheel';
import type { RigidState } from '../impact/kudlich-slibar';
import { DentedShape } from '../structure/shape';
import { structureOf } from '../impact/deformable';
import { dentDamage, type SimOutcome, simulate } from './simulate';

/**
 * Free run (no solver): the vehicles start at the beginning of their paths with the set speeds, their drivers steer
 * along the paths and hold or brake as set, the same tyre / kerb / object physics as after an impact acts on them.
 * When the bodies meet, the impact and the motion after it are computed by the full model; otherwise they drive on.
 */
export interface FreeRunResult {
  /** Motion before the impact (or the whole run without one); t from 0. */
  approach: TrajectorySample[];
  /** The bodies met. */
  contact: boolean;
  /** Time of the first contact from the start [s] (or the end of the run). */
  tContact: number;
  /**
   * Replayable outcome: with a contact the impact and the motion after it (t = 0 at the contact), without one a
   * stand-in with status NO_CONTACT that only carries the run; `pre` holds the driven motion (t ≤ 0) in both.
   */
  outcome: SimOutcome;
  /** How each driver kept to its path (null: the car stood still). */
  logs: [DriverLog | null, DriverLog | null];
  /** Closest distance between the bodies when they did not meet [m]. */
  minGap: number;
  /** Speeds at the contact [m/s]. */
  speeds: [number, number];
}

export interface FreeRunOptions {
  recordDt?: number;
  /** Longest run before the impact [s]. */
  tMax?: number;
}

/** Time to drive the whole path without braking [s]. */
function drivingTime(c: PathCurve, p: DrivePlan, mu: number): number {
  if (!p.easeBends) return c.length / Math.max(1, p.speed);
  const v = bendSpeeds(c, p.speed, mu);
  return c.s.reduce((t, s, i) => (i ? t + (2 * (s - c.s[i - 1])) / Math.max(0.5, v[i] + v[i - 1]) : 0), 0);
}

const outline = (sc: Scenario, i: number, st: DriveState) => {
  const c = Math.cos(st.psi);
  const s = Math.sin(st.psi);
  return bodyCorners(sc.vehicles[i]).map((p) => ({ x: st.x + c * p.x - s * p.y, y: st.y + s * p.x + c * p.y }));
};

/**
 * @param plans driving plan of each vehicle; null = it stands at `parked` (e.g. a stopped car that was hit)
 * @param parked pose of a standing vehicle
 */
export function freeRun(sc: Scenario, plans: [DrivePlan | null, DrivePlan | null], parked: [Pose, Pose], opts: FreeRunOptions = {}): FreeRunResult {
  const mu = sc.values.muRoad;
  const drivers = plans.map((p, i) => (p && p.path.length >= 2 ? pathDriver(sc.vehicles[i], p, mu, 9.81, sc.muPeak ?? 1) : null));
  const init = [0, 1].map((i) => {
    const d = drivers[i];
    if (!d) return [parked[i].x, parked[i].y, parked[i].psi, 0, 0, 0];
    const c = d.curve;
    const a = c.p[0];
    const b = c.p[Math.min(c.p.length - 1, 4)];
    return [a.x, a.y, Math.atan2(b.y - a.y, b.x - a.x), d.v0, 0, 0];
  }) as [number[], number[]];
  // long enough to drive the longer path and some more
  const tDrive = Math.min(
      40,
      8 +
        Math.max(
          0,
          ...drivers.map((d, i) => (d && plans[i]!.speed > 0.3 ? drivingTime(d.curve, plans[i]!, mu) : 0)),
        ),
    );
  // a car that skidded off and is getting back to its line needs longer
  const tMax = opts.tMax ?? tDrive + 25;
  const back = (i: number) => !!drivers[i] && (drivers[i]!.log.returning || drivers[i]!.log.returns.length > 0);
  const esp: [boolean, boolean] = [!!plans[0]?.esp, !!plans[1]?.esp];
  let minGap = Infinity;
  let met = false;
  /** Last moment at which a car was still moving. */
  let stood = 0;
  const stopWhen = (_t: number, st: [DriveState, DriveState]) => {
    const dc = Math.hypot(st[0].x - st[1].x, st[0].y - st[1].y);
    const reach = (sc.vehicles[0].length + sc.vehicles[1].length) / 2 + 0.5;
    // braked to a halt before the end of the line: a second later nothing more happens
    if (st.some((q) => Math.hypot(q.u, q.v) > 0.1)) stood = _t;
    const braked = (i: number) => _t > stood + 1 && plans[i]?.brakeAt != null && drivers[i]!.log.s >= plans[i]!.brakeAt!;
    // both past the end of their lines and standing: nothing more happens
    if (_t > 1 && st.every((q, i) => Math.hypot(q.u, q.v) < 0.4 && (!drivers[i] || plans[i]!.speed < 0.3 || drivers[i]!.log.s >= drivers[i]!.curve.length - 0.6 || drivers[i]!.log.halted || braked(i)))) {
      minGap = Math.min(minGap, Math.max(0, dc - reach));
      return true;
    }
    if (dc > reach + 1) {
      minGap = Math.min(minGap, dc - reach);
      return opts.tMax === undefined && _t > tDrive && !back(0) && !back(1);
    }
    const pen = polygonPenetration(outline(sc, 0, st[0]), outline(sc, 1, st[1]));
    minGap = Math.min(minGap, Math.max(0, -pen.depth));
    if (pen.depth > 0) met = true;
    return met;
  };
  // steering angle of the front wheels, kept for the replay (sample index 7, after the roll angle) and the sliding axles
  // (index 8: 1 = front, 2 = rear, 3 = both, locked wheels included)
  const steers: [number, number, number][][] = [[], []];
  // before the impact the wheels roll (the configured wheel modes describe the car after it)
  const run = simulatePostImpact(sc.vehicles, [allWheels('rolling'), allWheels('rolling')], init, {
    dt: sc.sim.dt,
    tMax,
    mu,
    peak: sc.muPeak,
    slope: sc.slope,
    recordDt: opts.recordDt ?? 0.04,
    curbs: sc.curbs,
    obstacles: sc.obstacles,
    ...(sc.sim.full ? { shapes: sc.vehicles.map((v) => new DentedShape(structureOf(v), v)) as [DentedShape, DentedShape], chassis: [chassisAtRest(), chassisAtRest()] as [ReturnType<typeof chassisAtRest>, ReturnType<typeof chassisAtRest>], esp } : {}),
    control: (t, i, st) => {
      const cmd = drivers[i]?.control(t, st) ?? null;
      const l = drivers[i]?.log;
      if (cmd && l) steers[i].push([t, cmd.steer, cmd.lock ? 3 : (l.slidingFront ? 1 : 0) + (l.slidingRear ? 2 : 0)]);
      return cmd;
    },
    stopWhen,
  });
  const at = [0, 0];
  const attitude = (q: TrajectorySample) => (q.a ? { a: q.a } : {});
  const approach = (run.trajectory ?? []).map((q) => ({
    t: q.t,
    w: q.w,
    ...attitude(q),
    s: q.s.map((x, i) => {
      const h = steers[i];
      while (at[i] < h.length - 1 && h[at[i] + 1][0] <= q.t + 1e-9) at[i]++;
      return [...x.slice(0, 6), x[6] ?? 0, h[at[i]]?.[1] ?? 0, h[at[i]]?.[2] ?? 0];
    }) as TrajectorySample['s'],
  }));
  const tEnd = approach.length ? approach[approach.length - 1].t : 0;
  const logs = drivers.map((d) => d?.log ?? null) as [DriverLog | null, DriverLog | null];
  const fin = run.final;
  const speeds = [0, 1].map((i) => Math.hypot(fin[i][3], fin[i][4])) as [number, number];
  const kerbed = run.wheelBreaks.map((b) => ({ ...b, t: b.t - tEnd }));
  const hitBefore = run.obstacleEvents.map((e) => ({ ...e, t: e.t - tEnd }));
  const dents = run.dents.map((d) => ({ ...d, t: d.t - tEnd }));
  const pre = approach.map((q) => ({ ...q, t: q.t - tEnd }));
  const rigid = (i: number): RigidState => {
    const c = Math.cos(fin[i][2]);
    const s = Math.sin(fin[i][2]);
    return { x: fin[i][0], y: fin[i][1], psi: fin[i][2], vx: c * fin[i][3] - s * fin[i][4], vy: s * fin[i][3] + c * fin[i][4], omega: fin[i][5] };
  };
  if (!met) {
    const poses = [0, 1].map((i) => ({ x: fin[i][0], y: fin[i][1], psi: fin[i][2] })) as [Pose, Pose];
    const states = [rigid(0), rigid(1)] as [RigidState, RigidState];
    const z = { x: 0, y: 0 };
    const none: SimOutcome = {
      status: 'NO_CONTACT',
      impact: {
        status: 'NO_CONTACT',
        mode: 'stick',
        S: z,
        n: z,
        t: z,
        r1: z,
        r2: z,
        K: [
          [0, 0],
          [0, 0],
        ],
        un: 0,
        ut: 0,
        unPost: 0,
        utPost: 0,
        pre: states,
        post: states,
        dv: [z, z],
        dOmega: [0, 0],
        eDef: 0,
        eDefCheck: 0,
        kineticBefore: 0,
        kineticAfter: 0,
        pdof: [0, 0],
        massEffN: 0,
      } as unknown as SimOutcome['impact'],
      contactPoint: { x: (fin[0][0] + fin[1][0]) / 2, y: (fin[0][1] + fin[1][1]) / 2 },
      poi: poses,
      contactAngle: 0,
      post: null,
      rest: poses,
      energy: [0, 0],
      ees: [0, 0],
      damage: dentDamage(sc, dents),
      pre,
      wheelBreaks: kerbed,
      dents,
      hitBefore,
    };
    return { approach, contact: false, tContact: tEnd, outcome: none, logs, minGap: Number.isFinite(minGap) ? minGap : 0, speeds };
  }

  // impact from the states at the contact: the full model takes over (no driver after the impact)
  const poi: [Pose, Pose] = [0, 1].map((i) => ({ x: fin[i][0], y: fin[i][1], psi: fin[i][2] })) as [Pose, Pose];
  const gv = [0, 1].map((i) => {
    const c = Math.cos(fin[i][2]);
    const s = Math.sin(fin[i][2]);
    const vx = c * fin[i][3] - s * fin[i][4];
    const vy = s * fin[i][3] + c * fin[i][4];
    const v = Math.hypot(vx, vy);
    return { v, beta: v > 1e-6 ? Math.atan2(vy, vx) - fin[i][2] : 0, omega: fin[i][5] };
  });
  const st = [0, 1].map((i) => ({ x: fin[i][0], y: fin[i][1], psi: fin[i][2], u: fin[i][3], v: fin[i][4], r: fin[i][5] }));
  const pen = polygonPenetration(outline(sc, 0, st[0]), outline(sc, 1, st[1]));
  const pv: ParamValues = {
    ...sc.values,
    v1: gv[0].v,
    v2: gv[1].v,
    beta1: gv[0].beta,
    beta2: gv[1].beta,
    omega1: gv[0].omega,
    omega2: gv[1].omega,
    contactShift: 0,
    contactAngle: 0,
    impactDx: 0,
    impactDy: 0,
    psi1Off: 0,
    psi2Off: 0,
    kb1: 0,
    kb2: 0,
  };
  // the wheels keep the driver's steering and braking into the impact (then nobody steers)
  const wheels2 = sc.wheels.map((ws, i) => {
    const p = plans[i];
    const d = drivers[i];
    const braking = !!p && p.brakeAt !== null && p.brakeAt !== undefined && (d?.log.s ?? 0) >= p.brakeAt;
    const hurt = applyWheelDamage(
      ws,
      ws.map((_, j) => kerbed.filter((b) => b.vehicle === i && b.wheel === j).at(-1)?.damage ?? { state: 'ok' as const, toe: 0, camber: 0, intrusion: 0, drag: 0 }),
    );
    return hurt.map((w, j) => ({
      ...w,
      ...(braking && w.mode !== 'locked' ? (p!.lockBrake ? { mode: 'locked' as const, brakeFactor: 1 } : { mode: 'braked' as const, brakeFactor: Math.min(0.93, p!.brake ?? 1) }) : {}),
      steer: j < 2 && d ? d.log.steer + w.steer - ws[j].steer : w.steer,
    }));
  }) as Scenario['wheels'];
  const sc2: Scenario = { ...sc, wheels: wheels2, layout: undefined, poi, contact: { point: pen.point, angle: Math.atan2(pen.n.x, -pen.n.y) }, unknowns: [] };
  // what the drivers do once they have been hit; without a reaction the wheels stay as they were
  const reacts = plans.map((p, i) => {
    const how = p?.after ?? 'none';
    if (!p || (how === 'none' && !p.esp)) return null;
    const ws = wheels2[i];
    const braked = ws[0].mode === 'braked' && ws[1].mode === 'braked' ? Math.min(ws[0].brakeFactor, ws[1].brakeFactor) : 0;
    const braking = p.brakeAt !== null && p.brakeAt !== undefined && (drivers[i]?.log.s ?? 0) >= p.brakeAt;
    return afterImpactDriver(sc.vehicles[i], p, how, { steer: drivers[i]?.log.steer ?? 0, brake: braking ? braked : 0, lock: braking && !!p.lockBrake }, mu, 9.81, sc.muPeak ?? 1);
  });
  const hit = simulate(sc2, pv, {
    recordDt: opts.recordDt ?? 0.04,
    dents,
    hitBefore,
    ...(sc.sim.full && run.chassis ? { chassis: run.chassis, esp, control: (t, i, q) => reacts[i]?.(t, q) ?? null } : {}),
  });
  const outcome: SimOutcome = { ...hit, pre, wheelBreaks: [...kerbed, ...(hit.wheelBreaks ?? [])] };
  return { approach, contact: true, tContact: tEnd, outcome, logs, minGap: 0, speeds };
}
