import {
  type ObstacleKind,
  type AfterImpact,
  bendSpeeds,
  bodyCorners,
  type DriverLog,
  type DrivePlan,
  gripAccel,
  minTurnRadius,
  pathCurve,
  polygonPenetration,
  type VehicleParams,
  type FreeRunResult,
  freeRun,
  NEUTRAL_VALUES,
  type Pose,
  type Scenario,
  type SimOutcome,
} from '@crashit/physics-core';
import { type PedHit, type PedRun, type PedSpec, runPed } from '../pedestrian';
import { posesAt } from '../playback';
import { carsEnd as replayEnd } from '../replay';
import { polyLen } from './roads';
import { caseCurbs, caseVehicleParams, type CaseVehicle, type Missing, type SimpleCase, SURFACES, wheelsFor } from './case';

type P2 = { x: number; y: number };

/** How a vehicle is let go in the free run (no solver). */
export interface VehicleDrive {
  /** Speed at the start of the path [km/h]. */
  speed: number;
  /** Start braking this far along the path [m] (null = no braking). */
  brakeAt: number | null;
  /** Braking: ABS (≈ 0.85 μg) or locked wheels (sliding). */
  brake: 'abs' | 'locked';
  /** Reaches the start of its path this much later than the other vehicle [s] (it comes from further away, at its speed). */
  delay?: number;
  /** Slows down for the bends (default: holds the set speed, and slides when it is too much). */
  ease?: boolean;
  /** What the driver does in a skid (default: lifts off). */
  inSkid?: 'lift' | 'brake' | 'gas';
  /** ESP and traction control on (default: off). */
  esp?: boolean;
  /** After the impact (default: no reaction). */
  after?: AfterImpact;
  /** When the car hits a person on foot (default: brakes from that moment). */
  onPed?: 'brake' | 'none';
}

export const defaultDrive = (i: number): VehicleDrive => ({ speed: i === 0 ? 50 : 40, brakeAt: null, brake: 'abs' });

/** Where a vehicle that comes later is when the other one is at the start of its path: straight back along the first stretch. */
export function leadIn(v: CaseVehicle, i: number): P2 | null {
  const d = driveOf(v, i);
  const L = ((d.delay ?? 0) * d.speed) / 3.6;
  const [a, b] = v.path ?? [];
  if (!a || !b || L < 0.05) return null;
  const n = Math.hypot(b.x - a.x, b.y - a.y);
  return n < 1e-3 ? null : { x: a.x - ((b.x - a.x) / n) * L, y: a.y - ((b.y - a.y) / n) * L };
}

/** By how much P2 comes later than P1 [s] (negative: P1 is the later one). */
export const lagOf = (c: SimpleCase): number => (driveOf(c.vehicles[1], 1).delay ?? 0) - (driveOf(c.vehicles[0], 0).delay ?? 0);

export function setLag(c: SimpleCase, lag: number): void {
  c.vehicles.forEach((v, i) => (v.drive = { ...driveOf(v, i), delay: Math.max(0, i ? lag : -lag) }));
}

/** The lag at which both would be at the crossing of the drawn paths at the same time, if they kept to them; null: no such lag. */
function plannedLag(c: SimpleCase): number | null {
  if (freeMissing(c).length) return null;
  const cs = c.vehicles.map((v) => pathCurve(v.path!));
  let best = { d: Infinity, s: [0, 0] };
  cs[0].p.forEach((p, k) =>
    cs[1].p.forEach((q, m) => {
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d < best.d) best = { d, s: [cs[0].s[k], cs[1].s[m]] };
    }),
  );
  // side by side closer than about a car's width they touch as well
  if (best.d > 1.5) return null;
  const s = SURFACES[c.surface];
  const t = c.vehicles.map((v, i) => {
    const d = driveOf(v, i);
    const v0 = d.speed / 3.6;
    const way = best.s[i];
    // it stands there from the beginning
    if (v0 < 0.3) return way < 3 ? 0 : null;
    // time to a place on the path, with the slowing down for bends
    const w = d.ease ? bendSpeeds(cs[i], v0, s.mu) : null;
    const reach = (to: number) => {
      if (!w) return { t: to / v0, v: v0 };
      let t = 0;
      let k = 1;
      for (; k < w.length && cs[i].s[k] <= to; k++) t += (2 * (cs[i].s[k] - cs[i].s[k - 1])) / (w[k] + w[k - 1]);
      return { t, v: w[k - 1] };
    };
    if (d.brakeAt === null || way <= d.brakeAt) return reach(way).t;
    const b = reach(d.brakeAt);
    const a = s.mu * 9.81 * (d.brake === 'locked' ? 1 : 0.93 * s.peak);
    const rest = b.v * b.v - 2 * a * (way - d.brakeAt);
    return rest <= 0 ? null : b.t + (b.v - Math.sqrt(rest)) / a;
  });
  return t[0] === null || t[1] === null ? null : Math.round((t[0] - t[1]) * 10) / 10;
}

/** Longest lag looked at [s]. */
const LAG_MAX = 15;

/**
 * The lag at which the vehicles really collide; null: at these speeds and paths none does. Each car is let go alone first:
 * one that slides off its line or is slowed down in a bend is elsewhere than the drawn path says.
 */
export function meetingLag(c: SimpleCase): number | null {
  if (c.alone || freeMissing(c).length) return null;
  const now = lagOf(c);
  const alone = structuredClone(c);
  delete alone.pedestrians;
  setLag(alone, 0);
  const { sc, plans } = setUp(alone);
  const away: Pose = { x: 1e5, y: 1e5, psi: 0 };
  const runs = [0, 1].map((i) => freeRun(sc, [i ? null : plans[0], i ? plans[1] : null], [away, away], { recordDt: 0.04 }).approach.map((q) => ({ t: q.t, s: q.s[i] })));
  // where a car is at time t of its own drive; before it, on the way to the start of the path
  const at = (i: number, t: number) => {
    const r = runs[i];
    if (t < 0) {
      const [x, y, psi, u] = r[0].s;
      return { x: x + u * t * Math.cos(psi), y: y + u * t * Math.sin(psi), psi, v: u };
    }
    const k = Math.min(r.length - 1, Math.round(t / 0.04));
    const [x, y, psi, u, v] = r[k].s;
    return { x, y, psi, v: Math.hypot(u, v) };
  };
  const corners = sc.vehicles.map(bodyCorners);
  const reach = corners.map((p) => Math.max(...p.map((q) => Math.hypot(q.x, q.y))));
  const place = (i: number, q: Pose) => corners[i].map((p) => ({ x: q.x + Math.cos(q.psi) * p.x - Math.sin(q.psi) * p.y, y: q.y + Math.sin(q.psi) * p.x + Math.cos(q.psi) * p.y }));
  /** First touch at this lag: 2 = both cars still driving (or meant to stand), 1 = one had already stopped, 0 = none. */
  const touch = (lag: number): 0 | 1 | 2 => {
    const d = [Math.max(0, -lag), Math.max(0, lag)];
    const end = Math.max(...runs.map((r, i) => r[r.length - 1].t + d[i]));
    for (let t = 0; t <= end; t += 0.04) {
      const q = [at(0, t - d[0]), at(1, t - d[1])];
      if (Math.hypot(q[0].x - q[1].x, q[0].y - q[1].y) > reach[0] + reach[1]) continue;
      if (polygonPenetration(place(0, q[0]), place(1, q[1])).depth > 0) return q.every((p, i) => p.v > 1 || driveOf(c.vehicles[i], i).speed < 1) ? 2 : 1;
    }
    return 0;
  };
  // the run of both cars has the last word: a graze may turn out a miss
  const hits = (lag: number) => {
    setLag(alone, lag);
    return !!runFree(alone)?.result.contact;
  };
  const plan = plannedLag(c);
  if (plan !== null && Math.abs(plan) <= LAG_MAX && touch(plan) === 2 && hits(plan)) return plan;
  const lags = Array.from({ length: 20 * LAG_MAX + 1 }, (_, k) => Math.round(k - 10 * LAG_MAX) / 10);
  const how = lags.map(touch);
  for (const want of [2, 1]) {
    // stretches of lags with a collision; the middle of one is a square hit, its ends are grazes
    const mids: number[] = [];
    for (let k = 0; k < lags.length; k++) {
      if (how[k] !== want) continue;
      const from = k;
      while (how[k + 1] === want) k++;
      mids.push(lags[(from + k) >> 1]);
    }
    const near = plan ?? now;
    for (const m of mids.sort((a, b) => Math.abs(a - near) - Math.abs(b - near)).slice(0, 4)) if (hits(m)) return m;
  }
  return null;
}

export const driveOf = (v: CaseVehicle, i: number): VehicleDrive => v.drive ?? defaultDrive(i);

/** One car only: car i goes, the other one is P1 from now on. Its path is gone with it, its model is kept for its return. */
export function removeCar(c: SimpleCase, i: 0 | 1): void {
  c.vehicles.forEach((v, k) => (v.drive = { ...driveOf(v, k), delay: 0 }));
  if (i === 0) {
    c.vehicles.reverse();
    c.contacts?.forEach((k) => (k.vehicle = k.vehicle ? 0 : 1));
  }
  delete c.vehicles[1].path;
  c.alone = true;
}

/** What is still missing before the vehicles can be let go. */
export function freeMissing(c: SimpleCase): Missing[] {
  const cars: Missing[] = [];
  const paths: Missing[] = [];
  c.vehicles.forEach((v, i) => {
    const car = i as 0 | 1;
    if (car && c.alone) return;
    if (!v.modelId) cars.push({ step: 'cars', ask: `car${car}`, car, text: `wybierz model pojazdu P${i + 1}` });
    if ((v.path?.length ?? 0) < 2) paths.push({ step: 'crash', ask: `path${car}`, car, text: `narysuj tor jazdy P${i + 1}` });
  });
  return [...cars, ...paths];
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
  const { sc, plans, lead, parked } = setUp(c);
  let result = freeRun(sc, plans, parked, { recordDt: 0.02 });
  const people = c.pedestrians?.filter((p) => p.path.length) ?? [];
  let peds = people.map((p) => runPed(sc, result.outcome, p, replayEnd(result.outcome)));
  // a driver who hits somebody brakes: the run is made again with the brakes on from that place
  for (let pass = 0; pass < 2; pass++) {
    let more = false;
    plans.forEach((plan, i) => {
      const hit = peds.flatMap((p) => (p.hit?.car === i ? [p.hit.t] : [])).sort((a, b) => a - b)[0];
      if (!plan || hit === undefined || hit >= 0 || driveOf(c.vehicles[i], i).onPed === 'none') return;
      const at = posesAt(sc, result.outcome, hit)[i];
      const way = pathCurve(plan.path);
      let k = 0;
      way.p.forEach((q, m) => Math.hypot(q.x - at.x, q.y - at.y) < Math.hypot(way.p[k].x - at.x, way.p[k].y - at.y) && (k = m));
      if (plan.brakeAt !== null && plan.brakeAt !== undefined && plan.brakeAt <= way.s[k] + 0.5) return;
      plan.brakeAt = way.s[k];
      more = true;
    });
    if (!more) break;
    result = freeRun(sc, plans, parked, { recordDt: 0.02 });
    peds = people.map((p) => runPed(sc, result.outcome, p, replayEnd(result.outcome)));
  }
  // distances are told from the start of the drawn path
  result.logs.forEach((l, i) => {
    if (!l) return;
    l.lostAt = Math.max(0, l.lostAt - lead[i]);
    l.maxOffAt = Math.max(0, l.maxOffAt - lead[i]);
  });
  const o = result.outcome;
  // the one car there is stands for both where the picture looks for the middle of the scene
  if (sc.alone) Object.assign(o, { contactPoint: { x: o.rest[0].x, y: o.rest[0].y }, poi: [o.poi[0], o.poi[0]], rest: [o.rest[0], o.rest[0]] });
  return { scenario: sc, outcome: peds.length ? Object.assign({ ...result.outcome }, { peds }) : result.outcome, result };
}

/** When pedestrian k has to set out to be hit; null: at this speed no car meets them on this path. */
export function meetingDelay(c: SimpleCase, k: number): number | null {
  const p = c.pedestrians?.[k];
  if (!p?.path.length || freeMissing(c).length) return null;
  const { sc, plans, parked } = setUp(c);
  const o = freeRun(sc, plans, parked, { recordDt: 0.04 }).outcome;
  const end = replayEnd(o);
  const T = end - (o.pre?.[0]?.t ?? 0);
  const hits = (delay: number) => !!runPed(sc, o, { ...p, delay }, end, true).hit;
  const mids: number[] = [];
  let from: number | null = null;
  const step = 0.2;
  // from having walked nearly the whole way already to setting out at the very end
  const first = -Math.min(120, Math.floor(polyLen(p.path) / Math.max(0.1, p.speed / 3.6)));
  for (let m = 0; first + m * step <= T + step; m++) {
    const d = first + m * step;
    const h = d <= T && hits(d);
    if (h && from === null) from = d;
    if (!h && from !== null) {
      mids.push(Math.round(((from + d - step) / 2) * 10) / 10);
      from = null;
    }
  }
  const near = mids.sort((a, b) => Math.abs(a - p.delay) - Math.abs(b - p.delay));
  return near.find(hits) ?? null;
}

const HEAD_ON = { bonnet: 'w maskę', screen: 'w przednią szybę', roof: 'w dach', side: 'w bok auta' } as const;
/** What happened to the people on foot. */
export function pedText(peds: PedRun[], T0: number): string[] {
  const n = (x: number, d = 1) => x.toFixed(d).replace('.', ',');
  return peds.map((p, k) => {
    const who = `Pieszy ${k + 1}`;
    const h = p.hit;
    if (!h) return `${who}: nie potrącony.`;
    return `${who}: potrącony przez P${h.car + 1} przy ${kmh(h.speed)} po ${n(h.t - T0)} s, leży ${n(h.thrown)} m od miejsca potrącenia.${h.head ? ` Głową uderzył ${HEAD_ON[h.head]}.` : ''}${marks(h)}`;
  });
}
/** Damage worth naming: dents one can see and broken glass. */
function marks(h: PedHit): string {
  const dents = [...h.dents].sort((a, b) => b.depth - a.depth).filter((d) => !d.web && d.depth >= 0.01);
  const names = [...new Set(dents.map((d) => d.part))];
  const list = names.map((q) => `${q} (do ${Math.round(100 * dents.find((d) => d.part === q)!.depth)} cm)`);
  const glass = h.dents.some((d) => d.web) ? 'pęknięta szyba czołowa' : '';
  return list.length || glass ? ` Ślady na P${h.car + 1}: ${[list.length ? `wgniecenia — ${list.join(', ')}` : '', glass].filter(Boolean).join('; ')}.` : '';
}
export type { PedSpec };

function setUp(c: SimpleCase) {
  const first = caseVehicleParams(c.vehicles[0])!;
  const vehicles: Scenario['vehicles'] = [first, c.alone ? first : caseVehicleParams(c.vehicles[1])!];
  const surface = SURFACES[c.surface];
  const sc: Scenario = {
    name: c.title,
    description: 'jazda swobodna',
    vehicles,
    wheels: c.vehicles.map(wheelsFor) as Scenario['wheels'],
    poi: [
      { x: 0, y: 0, psi: 0 },
      { x: 0, y: 0, psi: 0 },
    ],
    contact: { point: { x: 0, y: 0 }, angle: 0 },
    values: { ...NEUTRAL_VALUES, v1: 0, v2: 0, muRoad: surface.mu },
    unknowns: [],
    evidence: { rest: [null, null], ees: [null, null], pdof: [null, null] },
    sim: { dt: 0.004, tMax: 15, impactModel: 'deformable', full: true },
    muPeak: surface.peak,
  };
  const curbs = caseCurbs(c);
  if (curbs.length) sc.curbs = curbs;
  if (c.obstacles?.length) sc.obstacles = c.obstacles;
  if (c.alone) sc.alone = true;
  // every vehicle that is there has a path (a standing one: speed 0)
  const parked: [Pose, Pose] = [
    { x: 0, y: 0, psi: 0 },
    { x: 1e5, y: 1e5, psi: 0 },
  ];
  const lead = c.vehicles.map((v, i) => {
    const p = leadIn(v, i);
    return p ? Math.hypot(p.x - v.path![0].x, p.y - v.path![0].y) : 0;
  });
  const plans = c.vehicles.map((v, i): DrivePlan | null => {
    if (i && c.alone) return null;
    const d = driveOf(v, i);
    const from = leadIn(v, i);
    return { path: from ? [from, ...v.path!] : v.path!, speed: Math.max(0, d.speed) / 3.6, brakeAt: d.brakeAt === null ? null : d.brakeAt + lead[i], brake: 1, easeBends: !!d.ease, inSkid: d.inSkid, esp: d.esp, after: d.after, lockBrake: d.brake === 'locked' };
  }) as [DrivePlan | null, DrivePlan | null];
  return { sc, plans, lead, parked };
}

/** Path before the impact in a reconstruction: the drawn points, then on to the impact point marked beyond them. */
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

/** What the skid was, in a word or two; null: none. */
export function skidWord(l: DriverLog): string | null {
  if (!l.skids.length) return null;
  const w = l.skids.map((k) => (k.kind === 'under' ? 'podsterowność' : 'nadsterowność'));
  return `${w.join(', potem ')}${l.spun ? ', auto się obróciło' : ''}${l.halted && !l.crippled ? ' i zostało' : l.returns.length ? ', wrócił na tor' : ''}`;
}
const SKID_TEXT = { under: 'przód się ślizga i auto wyjeżdża na zewnątrz mimo skręconych kół (podsterowność)', over: 'tył traci przyczepność i wyprzedza przód (nadsterowność)' } as const;

/** Objects as something that was hit. */
export const OBJECT_ACC: Record<ObstacleKind, string> = { lamp: 'latarnię', signal: 'słup sygnalizacji', utility: 'słup energetyczny', tree: 'drzewo', shelter: 'wiatę przystankową', guardrail: 'barierę stalową', concrete: 'barierę betonową', ditch: 'rów' };

/** What the cars hit by the road, impacts after the first one that left something, and roll-overs. */
export function laterText(o: SimOutcome, sc?: Pick<Scenario, 'obstacles'>): string[] {
  const out: string[] = [];
  (o.dents ?? []).forEach((d) => {
    if (d.depth < 0.03) return;
    const ob = sc?.obstacles?.[d.obstacle];
    out.push(`P${d.vehicle + 1} uderzył w ${ob ? OBJECT_ACC[ob.kind] : 'obiekt przy drodze'}: wgniecenie do ${Math.round(d.depth * 100)} cm, prędkość zmieniła się o ${kmh(d.dv)}.`);
  });
  (o.stages ?? []).slice(1).forEach((s) => {
    if (s.energy[0] + s.energy[1] < 1000) return;
    out.push(`Kolejne uderzenie po ${s.t.toFixed(1).replace('.', ',')} s: prędkość P1 zmieniła się o ${kmh(s.dv[0])}, P2 o ${kmh(s.dv[1])}, zgniot pochłonął ${Math.max(1, Math.round((s.energy[0] + s.energy[1]) / 1000))} kJ.`);
  });
  o.post?.roll.forEach((q, i) => {
    if (!q.quarterTurns) return;
    const deep = o.post!.roofHits.filter((h) => h.vehicle === i).reduce((a, h) => Math.max(a, h.crush), 0);
    out.push(`P${i + 1} przewrócił się i zatrzymał ${q.rest === 'roof' ? 'na dachu' : q.rest === 'side' ? 'na boku' : 'na kołach'}${deep > 0.02 ? `, dach wgnieciony do ${Math.round(deep * 100)} cm` : ''}.`);
  });
  return out;
}

/** The same run with the ESP of car i switched over: what it changes, in one sentence. */
export function espCompare(c: SimpleCase, i: 0 | 1): string | null {
  const other = structuredClone(c);
  const on = !!driveOf(c.vehicles[i], i).esp;
  other.vehicles[i].drive = { ...driveOf(c.vehicles[i], i), esp: !on };
  const [a, b] = [runFree(c)?.result, runFree(other)?.result];
  if (!a || !b) return null;
  const say = (r: FreeRunResult) => {
    const l = r.logs[i];
    const car = !l ? 'stało' : l.spun ? 'obróciło się' : l.lost ? `wypadło z toru (do ${l.maxOff.toFixed(1).replace('.', ',')} m)` : l.skids.length ? 'wpadło w poślizg, ale utrzymało się na torze' : 'jechało po torze';
    return `auto ${car}, ${r.contact ? `zderzenie przy ${kmh(r.speeds[0])} i ${kmh(r.speeds[1])}` : 'bez zderzenia'}`;
  };
  const [w, wo] = on ? [a, b] : [b, a];
  return say(w) === say(wo) ? `Z ESP i bez ESP tak samo: ${say(w)}.` : `Z ESP: ${say(w)}. Bez ESP: ${say(wo)}.`;
}

const WHEEL = ['przednie lewe', 'przednie prawe', 'tylne lewe', 'tylne prawe'];
/** Plain-language lines describing the run. */
export function freeSummary(r: FreeRunResult, sc?: Pick<Scenario, 'obstacles' | 'alone'>): string[] {
  const out: string[] = [];
  if (r.contact) out.push(`Zderzenie po ${r.tContact.toFixed(1)} s: P1 ${kmh(r.speeds[0])}, P2 ${kmh(r.speeds[1])} w chwili kontaktu.`);
  else if (sc?.alone) {
    const way = r.approach.reduce((a, q, k, all) => (k ? a + Math.hypot(q.s[0][0] - all[k - 1].s[0][0], q.s[0][1] - all[k - 1].s[0][1]) : 0), 0);
    // the record goes on for a while after the car has come to a halt
    const halt = r.approach.filter((q) => Math.hypot(q.s[0][3], q.s[0][4]) > 0.5).at(-1);
    out.push(halt ? `P1 przejechał ${way.toFixed(0)} m i zatrzymał się po ${halt.t.toFixed(1).replace('.', ',')} s.` : 'P1 stoi w miejscu.');
  } else out.push(`Pojazdy minęły się — najmniejszy odstęp ${r.minGap.toFixed(1)} m.`);
  out.push(...laterText(r.outcome, sc));
  const after = (l: DriverLog) => (l.crippled ? ' Z wyłamanym kołem już nie pojechał.' : l.halted ? ' Obrócone auto stanęło tyłem do dalszej drogi i tam zostało.' : l.returns.length ? ` Wrócił na tor po ${l.returns.map((q) => q.t.toFixed(1)).join(' i ')} s.` : '');
  r.logs.forEach((l, i) => {
    if (!l) return;
    const P = `P${i + 1}`;
    if (l.skids.length) {
      out.push(`${P} wpadł w poślizg: ${l.skids.map((k) => `${k.s.toFixed(0)} m od startu przy ${kmh(k.speed)} ${SKID_TEXT[k.kind]}`).join('; ')}${l.spun ? '; auto się obróciło' : ''}. ${l.lost ? 'Nie utrzymał toru' : 'Utrzymał się na torze'} (odjechał do ${l.maxOff.toFixed(1)} m).${after(l)}`);
    } else if (l.lost)
      out.push(
        `${P} nie utrzymał toru: ${l.lostAt.toFixed(0)} m od startu przy ${kmh(l.lostSpeed)} ${
          l.lostWhy === 'slide'
            ? `wpadł w poślizg (kąt znoszenia nadwozia do ${((l.maxBeta * 180) / Math.PI).toFixed(0)}°)`
            : l.lostWhy === 'lock'
              ? 'skończył się skręt kół — łuk za ciasny dla tego auta'
              : 'opony nie dały rady — auto wyniosło na zewnątrz łuku'
        } (odjechał do ${l.maxOff.toFixed(1)} m od toru).${after(l)}`,
      );
    else if (l.maxOff > 0.8) out.push(`${P} jechał po torze z trudem — odjechał do ${l.maxOff.toFixed(1)} m od linii (${l.maxOffAt.toFixed(0)} m od startu).`);
    else out.push(`${P} przejechał po narysowanym torze (odchyłka ≤ ${l.maxOff.toFixed(1)} m).`);
  });
  for (const b of r.outcome.wheelBreaks ?? [])
    if (b.damage.state === 'broken') out.push(`P${b.vehicle + 1} uderzył bokiem o krawężnik przy ${kmh(b.speed)}: koło ${WHEEL[b.wheel]} wyłamane, złożyło się pod auto.`);
  return out;
}
