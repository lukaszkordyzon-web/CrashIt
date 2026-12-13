import {
  type DrivePlan,
  gripAccel,
  minTurnRadius,
  pathCurve,
  type VehicleParams,
  type FreeRunResult,
  freeRun,
  impactGeometry,
  NEUTRAL_VALUES,
  type Pose,
  type Scenario,
  type SimOutcome,
} from '@crashit/physics-core';
import { caseCurbs, caseVehicleParams, layoutPreview, type CaseVehicle, type SimpleCase, SURFACES, wheelsFor } from './case';

/** How a vehicle is let go in the free run (no solver). */
export interface VehicleDrive {
  /** Speed at the start of the path [km/h]. */
  speed: number;
  /** Start braking this far along the path [m] (null = no braking). */
  brakeAt: number | null;
  /** Braking: ABS (≈ 0.85 μg) or locked wheels (sliding). */
  brake: 'abs' | 'locked';
}

export const defaultDrive = (i: number): VehicleDrive => ({ speed: i === 0 ? 50 : 40, brakeAt: null, brake: 'abs' });

export const driveOf = (v: CaseVehicle, i: number): VehicleDrive => v.drive ?? defaultDrive(i);

/** What is still missing before the vehicles can be let go. */
export function freeMissing(c: SimpleCase): Array<{ step: 'vehicles'; text: string }> {
  const out: Array<{ step: 'vehicles'; text: string }> = [];
  const lay = layoutPreview(c);
  c.vehicles.forEach((v, i) => {
    const P = `P${i + 1}`;
    if (!v.modelId) out.push({ step: 'vehicles', text: `wybierz model pojazdu ${P}` });
    else if ((v.path?.length ?? 0) < 2 && !lay) out.push({ step: 'vehicles', text: `narysuj tor jazdy ${P} (albo zaznacz miejsce zderzenia, jeśli ${P} stał)` });
  });
  if (c.vehicles.every((v) => (v.path?.length ?? 0) < 2)) out.push({ step: 'vehicles', text: 'narysuj tor jazdy co najmniej jednego pojazdu' });
  return out;
}

export interface FreeRunView {
  /** Shown like a solved case: scenario + outcome to replay (outcome.pre holds the drive before the contact). */
  scenario: Scenario;
  outcome: SimOutcome;
  result: FreeRunResult;
}

/** Let the vehicles go along their drawn paths with the set speeds; the physics decides what happens. */
export function runFree(c: SimpleCase): FreeRunView | null {
  if (freeMissing(c).length) return null;
  const vehicles = c.vehicles.map((v) => caseVehicleParams(v)!) as Scenario['vehicles'];
  const surface = SURFACES[c.surface];
  const lay = layoutPreview(c);
  const sc: Scenario = {
    name: c.title,
    description: 'jazda swobodna',
    vehicles,
    wheels: c.vehicles.map(wheelsFor) as Scenario['wheels'],
    poi: [
      { x: 0, y: 0, psi: 0 },
      { x: 0, y: 0, psi: 0 },
    ],
    contact: { point: c.impact ?? { x: 0, y: 0 }, angle: 0 },
    values: { ...NEUTRAL_VALUES, v1: 0, v2: 0, muRoad: surface.mu },
    unknowns: [],
    evidence: { rest: [null, null], ees: [null, null], pdof: [null, null] },
    sim: { dt: 0.004, tMax: 15, impactModel: 'deformable' },
    muPeak: surface.peak,
  };
  const curbs = caseCurbs(c);
  if (curbs.length) sc.curbs = curbs;
  if (c.obstacles?.length) sc.obstacles = c.obstacles;
  // a vehicle without a path stands where the impact layout puts it
  const parked: [Pose, Pose] = lay
    ? impactGeometry({ ...sc, vehicles: lay.vehicles, layout: lay.layout }, sc.values).poi
    : [
        { x: 0, y: 0, psi: 0 },
        { x: 0, y: 0, psi: 0 },
      ];
  const plans = c.vehicles.map((v, i): DrivePlan | null => {
    if ((v.path?.length ?? 0) < 2) return null;
    const d = driveOf(v, i);
    return { path: drivePath(v, c.impact), speed: Math.max(0, d.speed) / 3.6, brakeAt: d.brakeAt, brake: 1, lockBrake: d.brake === 'locked' };
  }) as [DrivePlan | null, DrivePlan | null];
  const result = freeRun(sc, plans, parked, { recordDt: 0.02 });
  return { scenario: sc, outcome: result.outcome, result };
}

type P2 = { x: number; y: number };

/** Path the driver follows: the drawn points, then on to the impact point when one is marked beyond them. */
export function drivePath(v: CaseVehicle, impact: P2 | null | undefined): P2[] {
  const pts = v.path ?? [];
  if (!impact || pts.length < 1) return pts;
  const l = pts[pts.length - 1];
  return Math.hypot(l.x - impact.x, l.y - impact.y) > 1 ? [...pts, impact] : pts;
}

export interface PathCheck {
  /** Stretches of the path where the speed needs more grip than the road gives (or a turn sharper than the lock). */
  runs: P2[][];
  /** Tightest curve radius [m] and the highest speed it allows [m/s]. */
  Rmin: number;
  vmax: number;
  /** A curve tighter than the vehicle can steer. */
  tooTight: boolean;
}

/** Where the drawn path cannot be driven at a steady speed v [m/s] (v = 0: only the steering-lock check). */
export function pathCheck(pts: readonly P2[], v: number, mu: number, veh: VehicleParams | null, peak = 1, g = 9.81): PathCheck | null {
  const aMax = gripAccel(mu, peak, g);
  if (pts.length < 3) return null;
  const c = pathCurve(pts);
  const Rlock = veh ? minTurnRadius(veh) : 4.5;
  let kMax = 0;
  const runs: P2[][] = [];
  let cur: P2[] | null = null;
  for (let i = 0; i < c.p.length; i++) {
    const k = Math.abs(c.k[i]);
    // the ends of a drawn line carry no reliable curvature
    const inner = c.s[i] > 1 && c.s[i] < c.length - 1;
    if (inner) kMax = Math.max(kMax, k);
    const bad = inner && (v * v * k > aMax || k * Rlock > 1);
    if (bad) {
      if (!cur) runs.push((cur = i > 0 ? [c.p[i - 1]] : []));
      cur.push(c.p[i]);
    } else if (cur) {
      cur.push(c.p[i]);
      cur = null;
    }
  }
  const Rmin = kMax > 1e-6 ? 1 / kMax : Infinity;
  return { runs: runs.filter((r) => r.length > 1), Rmin, vmax: Math.sqrt(aMax * Rmin), tooTight: Rmin < Rlock };
}

const kmh = (v: number) => `${(v * 3.6).toFixed(0)} km/h`;

/** Plain-language lines describing the run. */
export function freeSummary(c: SimpleCase, r: FreeRunResult): string[] {
  const out: string[] = [];
  if (r.contact) out.push(`Zderzenie po ${r.tContact.toFixed(1)} s: P1 ${kmh(r.speeds[0])}, P2 ${kmh(r.speeds[1])} w chwili kontaktu.`);
  else out.push(`Pojazdy minęły się — najmniejszy odstęp ${r.minGap.toFixed(1)} m.`);
  r.logs.forEach((l, i) => {
    if (!l) return;
    const P = `P${i + 1}`;
    if (l.lost)
      out.push(
        `${P} nie utrzymał toru: ${l.lostAt.toFixed(0)} m od startu przy ${kmh(l.lostSpeed)} ${
          l.lostWhy === 'slide'
            ? `wpadł w poślizg (kąt znoszenia nadwozia do ${((l.maxBeta * 180) / Math.PI).toFixed(0)}°)`
            : l.lostWhy === 'lock'
              ? 'skończył się skręt kół — łuk za ciasny dla tego auta'
              : 'opony nie dały rady — auto wyniosło na zewnątrz łuku'
        } (odjechał do ${l.maxOff.toFixed(1)} m od toru).`,
      );
    else if (l.maxOff > 0.8) out.push(`${P} jechał po torze z trudem — odjechał do ${l.maxOff.toFixed(1)} m od linii (${l.maxOffAt.toFixed(0)} m od startu).`);
    else out.push(`${P} przejechał po narysowanym torze (odchyłka ≤ ${l.maxOff.toFixed(1)} m).`);
  });
  if (r.contact)
    c.vehicles.forEach((v, i) => {
      if (!v.rest) return;
      const p = r.outcome.rest[i];
      const d = Math.hypot(p.x - v.rest.x, p.y - v.rest.y);
      out.push(`P${i + 1} zatrzymał się ${d.toFixed(1)} m od zaznaczonego położenia wraku.`);
    });
  return out;
}
