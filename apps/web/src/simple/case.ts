import type { PedSpec } from '../pedestrian';
import type { Surround } from './surround';
import { laneBack } from './lane';
import {
  type Curb,
  type Obstacle,
  intersectionCurbs,
  clockToPdof,
  crash3Energy,
  crushStations,
  type DamageSpec,
  eesFromEnergy,
  type Face,
  faceLength,
  NEUTRAL_VALUES,
  type ParamSpec,
  type ParamValues,
  type Pose,
  type Scenario,
  type Vec2,
  type WheelConfig,
  railsMeet
} from '@crashit/physics-core';
import { findModel, modelLabel, stiffnessFor, toVehicleParams } from '@crashit/vehicle-db';
import { geoKerbs, polyLen, type Road, type RoadGeometry, roadGeometry } from './roads';

/* ------------------------------------------------------------------ *
 * "Case" = what a non-expert user describes. Everything else derives. *
 * ------------------------------------------------------------------ */

export type Surface = 'dry' | 'wet' | 'snow' | 'ice' | 'gravel';
/** mu: sliding friction (locked-wheel skid); peak: μ_peak / μ_slide of a rolling tyre (cornering, ABS braking). */
export const SURFACES: Record<Surface, { label: string; mu: number; sigma: number; peak: number }> = {
  dry: { label: 'sucha', mu: 0.8, sigma: 0.07, peak: 1.2 },
  wet: { label: 'mokra', mu: 0.55, sigma: 0.08, peak: 1.15 },
  snow: { label: 'śnieg', mu: 0.25, sigma: 0.06, peak: 1.05 },
  ice: { label: 'lód', mu: 0.12, sigma: 0.04, peak: 1 },
  gravel: { label: 'szuter', mu: 0.55, sigma: 0.1, peak: 1.05 },
};

export type Braking = 'none' | 'abs' | 'locked';
export const BRAKING: Record<Braking, string> = {
  none: 'nie hamował',
  abs: 'hamował (ABS)',
  locked: 'hamował z blokadą kół',
};

/** Wheels after the impact: unknown (the solver estimates the braking), rolling, ABS braking, locked. */
export type AfterImpact = 'unknown' | Braking;
export const AFTER_IMPACT: Record<AfterImpact, string> = {
  unknown: 'nie wiadomo',
  none: 'toczyły się',
  abs: 'hamował dalej (ABS)',
  locked: 'zablokowane',
};

export type Severity = 'light' | 'medium' | 'heavy' | 'severe';
export const SEVERITY: Record<Severity, { label: string; hint: string; depth: number }> = {
  light: { label: 'lekkie', hint: 'wgniecenia, zarysowania, pęknięty zderzak (do ~10 cm)', depth: 0.08 },
  medium: { label: 'średnie', hint: 'zgnieciony zderzak i błotnik / drzwi (~20–30 cm)', depth: 0.22 },
  heavy: { label: 'poważne', hint: 'głęboko wgnieciona strefa, uszkodzone koło (~40 cm)', depth: 0.4 },
  severe: { label: 'bardzo poważne', hint: 'zgniot sięga kabiny / osi (60 cm i więcej)', depth: 0.65 },
};

/** How far beside its drawn path a car may have been: one standard deviation and the limit [m]. */
export type PathWidth = 'lane' | 'road';
export const PATH_WIDTH: Record<PathWidth, { label: string; sigma: number; max: number }> = {
  lane: { label: 'ten pas (±0,5 m)', sigma: 0.25, max: 0.75 },
  road: { label: 'gdzieś na jezdni (±2 m)', sigma: 1, max: 2.5 },
};
export const pathWidthOf = (v: { pathWidth?: PathWidth }) => PATH_WIDTH[v.pathWidth ?? 'lane'];

export type HeadingCertainty = 'exact' | 'approx' | 'rough';
export const HEADING_CERTAINTY: Record<HeadingCertainty, { label: string; sigmaDeg: number }> = {
  exact: { label: 'pewny (znany pas ruchu)', sigmaDeg: 3 },
  approx: { label: 'mniej więcej', sigmaDeg: 10 },
  rough: { label: 'tylko ogólny kierunek', sigmaDeg: 25 },
};

/** Zones per face: front/rear = [left, centre, right]; sides = [front, centre, rear]. */
export const ZONE_LABELS: Record<Face, [string, string, string]> = {
  front: ['lewa', 'środek', 'prawa'],
  rear: ['lewa', 'środek', 'prawa'],
  left: ['przód', 'środek', 'tył'],
  right: ['przód', 'środek', 'tył'],
};
export const FACE_LABEL: Record<Face, string> = { front: 'przód', rear: 'tył', left: 'lewy bok', right: 'prawy bok' };

export interface CaseDamage {
  /** Main impact face (the one that took the collision with the other vehicle). */
  face: Face;
  zones: number[];
  severity: Severity;
  /** Further damaged faces (a corner hit wraps round, a roll-over crushes the roof, a post dents a side). */
  other?: Partial<Record<Face | 'roof', number[]>>;
}

/** Damaged face of the body, roof included. */
export type DamageFace = Face | 'roof';
export const ROOF_ZONES: [string, string, string] = ['przód dachu', 'środek dachu', 'tył dachu'];

/** How a wreck lies at rest. */
export type RestAttitude = 'wheels' | 'left' | 'right' | 'roof';
export const REST_ATTITUDE: Record<RestAttitude, string> = {
  wheels: 'na kołach',
  left: 'na lewym boku',
  right: 'na prawym boku',
  roof: 'na dachu',
};

/** Measured crush profile, PDOF and stiffness of the struck face. */
export interface Measured {
  /** Damage width L [m] and crush C1..C6 [m] (front / rear: from the left side, sides: from the front). */
  L?: number;
  c?: number[];
  /** Offset of the middle of L from the middle of the face [m] (+ left for front / rear, + forward for the sides). */
  offset?: number;
  /** Direction of the impact force (clock: 12 = head-on). */
  pdofClock?: number;
  /** CRASH3 stiffness of the struck face with its source (crash test, database); absent: indicative class values. */
  A?: number;
  B?: number;
  source?: string;
}

/** Uncertainty of a crush station measured at the inspection [m]. */
export const CRUSH_SIGMA = 0.05;

/** Uncertainty of a PDOF read from the damage (≈ ± half an hour on the clock) [rad]. */
export const PDOF_SIGMA = (20 * Math.PI) / 180;

/** A complete measured crush profile (L and six stations). */
export const measuredProfile = (v: CaseVehicle): { L: number; c: number[] } | null => {
  const m = v.measured;
  return m?.L && m.L > 0.1 && m.c?.length === 6 && m.c.every((x) => Number.isFinite(x) && x >= 0) ? { L: m.L, c: m.c } : null;
};

/** CRASH3 stiffness of the struck face: measured / from a source when given, else the indicative class value. */
export function caseStiffness(v: CaseVehicle): { A: number; B: number; source: string } | null {
  const model = v.modelId ? findModel(v.modelId) : undefined;
  if (!model) return null;
  const est = stiffnessFor(model, v.damage?.face ?? 'front');
  const m = v.measured;
  if (m?.A && m.B) return { A: m.A, B: m.B, source: m.source?.trim() || 'podane przez użytkownika' };
  return { ...est, source: 'wartości orientacyjne wg klasy nadwozia i masy (nie z testu zderzeniowego tego modelu)' };
}

/** Position uncertainty of a mark drawn on the plan [m] (drawing on an aerial map ≈ ½ m). */
export const MARK_SIGMA = 0.5;

/** Tyre / scrape marks drawn on the plan. */
export interface SkidMark {
  pts: Vec2[];
  /** Before the impact (braking) or after it (sliding wreck). */
  when: 'before' | 'after';
  /** Kind of mark. */
  kind: 'skid' | 'yaw' | 'scrape';
}
export const SKID_KINDS: Record<SkidMark['kind'], string> = {
  skid: 'ślad hamowania (blokada kół)',
  yaw: 'ślad bocznego znoszenia',
  scrape: 'rysy / żłobienia nawierzchni',
};

/** What a vehicle did to an object of the infrastructure, as found at the scene. */
export type ContactEffect = 'broken' | 'damaged' | 'bounced' | 'touched';
export const CONTACT_EFFECT: Record<ContactEffect, string> = {
  broken: 'ściął / przewrócił',
  damaged: 'uszkodził (wygiął, naruszył)',
  bounced: 'uderzył i odbił się',
  touched: 'otarł się',
};
export interface Contact {
  vehicle: 0 | 1;
  /** Index into SimpleCase.obstacles. */
  obstacle: number;
  effect: ContactEffect;
}

export type Sky = 'clear' | 'cloudy' | 'rain' | 'heavyRain' | 'snow' | 'fog';
export const SKY: Record<Sky, { label: string; surface?: Surface }> = {
  clear: { label: 'bezchmurnie' },
  cloudy: { label: 'pochmurno' },
  rain: { label: 'deszcz', surface: 'wet' },
  heavyRain: { label: 'ulewa', surface: 'wet' },
  snow: { label: 'opady śniegu', surface: 'snow' },
  fog: { label: 'mgła' },
};
export type Light = 'day' | 'dusk' | 'night' | 'nightLit';
export const LIGHT: Record<Light, string> = {
  day: 'dzień',
  dusk: 'zmierzch / świt',
  night: 'noc, bez oświetlenia',
  nightLit: 'noc, oświetlenie uliczne',
};
export interface Weather {
  sky: Sky;
  light: Light;
  /** Air temperature [°C]. */
  temp?: number;
  /** Visibility [m] (fog). */
  visibility?: number;
}

export interface CaseVehicle {
  modelId: string | null;
  /** Occupants + load [kg] (driver included). */
  extraMass: number;
  /** Final rest pose of the wreck (local metres). */
  rest: Pose | null;
  damage: CaseDamage | null;
  /** Direction of travel at impact [rad]; null = not set. */
  heading: number | null;
  headingCertainty: HeadingCertainty;
  braking: Braking;
  /**
   * Wheels after the impact (before the damage the crush did to them). Absent: as `braking` (older cases);
   * 'unknown': the braking share is an unknown of the solver.
   */
  afterImpact?: AfterImpact;
  stationary: boolean;
  /** Braking marks before the impact [m] (0 = none). */
  skidBefore: number;
  /** Body paint id (colors.ts PAINTS); default per slot. */
  paint?: string;
  /** User-supplied 3D model (.glb kept in the browser's IndexedDB under `key`). */
  model3d?: { key: string; name: string; flip: boolean; part?: number };
  /** Path of travel before the impact drawn on the map (from far away towards the impact). */
  path?: Vec2[];
  /** Free run (no solver): speed at the start of the path and braking along it. */
  /** Solving along the paths: how well the path is known (default: this lane). */
  pathWidth?: PathWidth;
  drive?: { speed: number; brakeAt: number | null; brake: 'abs' | 'locked'; delay?: number; ease?: boolean; inSkid?: 'lift' | 'brake' | 'gas'; esp?: boolean; after?: 'none' | 'brake' | 'recover'; onPed?: 'brake' | 'none' };
  /** How the wreck lies at rest (default on its wheels). */
  restAttitude?: RestAttitude;
  /** Where the roll-over most likely began (marks on the road, scraped kerb). */
  rollStart?: Vec2;
  /** Measurements from the vehicle inspection (optional, override the estimates). */
  measured?: Measured;
  /** Tyre and scrape marks of this vehicle. */
  skids?: SkidMark[];
}

export type Basemap = 'osm' | 'ortho' | 'satellite' | 'schema' | 'none';

export interface SimpleCase {
  title: string;
  site: { lat: number; lon: number; label: string };
  basemap: Basemap;
  vehicles: [CaseVehicle, CaseVehicle];
  impact: Vec2 | null;
  /** Radius of the impact region [m] — how sure the user is about the impact location. */
  impactRadius: number;
  surface: Surface;
  /** Kerbs drawn on the map (raised side to the left of a→b). */
  curbs?: Curb[];
  /** Roadside objects: posts, trees, shelters, barriers, ditches. */
  obstacles?: Obstacle[];
  /** Roads built from templates or drawn; their kerbs join the drawn ones. */
  roads?: Road[];
  /** Junction corner radii set by hand [m] (key = corner point, see cornerKey). */
  corners?: Record<string, number>;
  /** Weather and light at the time of the accident. */
  weather?: Weather;
  /** Vehicle ↔ infrastructure contacts found at the scene. */
  contacts?: Contact[];
  /** Assumptions of the time–space (avoidability) analysis — do not change the reconstruction. */
  analysis?: TimeSpaceSettings;
  /** Friction measured at the scene (test braking, decelerometer) — replaces the surface's typical value. */
  muMeasured?: { mu: number; sigma: number; note?: string };
  /** Road gradient: rise [%] and the direction it rises towards [rad, as headings]. */
  slope?: { grade: number; dir: number };
  /** Buildings, trees and relief around the scene (picture only). */
  surround?: Surround;
  /** How the wreck positions were obtained (sets their uncertainty in the fit). */
  accuracy?: Accuracy;
  /** Survey reference for typing positions: point (local metres) and baseline direction [rad]. */
  survey?: { x0: number; y0: number; angle: number };
  /** What the solver may change and what the user knows (missing = searched). */
  solve?: Partial<Record<SolveKey, SolveItem>>;
  /** Solve by letting the cars drive along their drawn paths; the impact point is then a result, not an input. */
  rails?: boolean;
  /** Free run with one car: the second vehicle is not there. */
  alone?: boolean;
  /** People on foot (free run). */
  pedestrians?: PedSpec[];
}

export type SolveKey = 'v1' | 'v2' | 'psi1' | 'psi2' | 'impact' | 'mu' | 'contact';
/** Speeds in km/h at the moment of the impact; the other quantities take their value from the case itself. */
export interface SolveItem {
  mode: 'search' | 'range' | 'known';
  value: number;
  lo: number;
  hi: number;
}
/** Speeds searched when the user knows nothing [km/h]. */
export const SPEED_RANGE = [2, 162] as const;
export const solveItem = (c: SimpleCase, k: SolveKey): SolveItem => ({ mode: 'search', value: 50, lo: 30, hi: 70, ...c.solve?.[k] });
/** What the user stated as known, in words. */
export const solveKnown = (c: SimpleCase): string[] => {
  const out: string[] = [];
  (['v1', 'v2'] as const).forEach((k, i) => {
    const it = solveItem(c, k);
    if (c.vehicles[i].stationary) return;
    if (it.mode === 'known') out.push(`prędkość P${i + 1} ${it.value} km/h`);
    if (it.mode === 'range') out.push(`prędkość P${i + 1} w zakresie ${Math.min(it.lo, it.hi)}–${Math.max(it.lo, it.hi)} km/h`);
  });
  (['psi1', 'psi2'] as const).forEach((k, i) => !c.vehicles[i].stationary && solveItem(c, k).mode === 'known' && out.push(`kierunek jazdy P${i + 1}`));
  if (solveItem(c, 'impact').mode === 'known') out.push('miejsce zderzenia');
  if (solveItem(c, 'mu').mode === 'known') out.push(`przyczepność ${caseMu(c).mu.toFixed(2)}`);
  if (solveItem(c, 'contact').mode === 'known') out.push('odbicie 0,10, tarcie karoserii 0,50');
  return out;
};
/** One line for the closed section: how much is given. */
export const solveSummary = (c: SimpleCase): string => {
  const n = solveKnown(c).length;
  return n ? `podane przez Ciebie: ${n}` : 'szuka wszystkiego';
};

export type Accuracy = 'measured' | 'plan' | 'estimate';
export const ACCURACY: Record<Accuracy, { label: string; hint: string; pos: number; psiDeg: number }> = {
  measured: { label: 'zmierzone na miejscu', hint: 'taśma / dalmierz / tachimetr od punktu odniesienia: ± 0,15 m, ± 3°', pos: 0.15, psiDeg: 3 },
  plan: { label: 'z planu / szkicu policji', hint: 'naniesione ze szkicu lub zdjęć: ± 0,4 m, ± 6°', pos: 0.4, psiDeg: 6 },
  estimate: { label: 'szacunkowe', hint: 'z relacji lub ogólnych zdjęć: ± 1 m, ± 12°', pos: 1, psiDeg: 12 },
};

/** Friction (sliding) and its uncertainty used for the case: measured when given, else the surface's typical value. */
export const caseMu = (c: SimpleCase): { mu: number; sigma: number; measured: boolean } =>
  c.muMeasured && c.muMeasured.mu > 0 ? { mu: c.muMeasured.mu, sigma: Math.max(0.02, c.muMeasured.sigma), measured: true } : { mu: SURFACES[c.surface].mu, sigma: SURFACES[c.surface].sigma, measured: false };

/** Gradient plane of the case (z = x·sx + y·sy). */
export const caseSlope = (c: SimpleCase): { x: number; y: number } | undefined =>
  c.slope && c.slope.grade ? { x: (c.slope.grade / 100) * Math.cos(c.slope.dir), y: (c.slope.grade / 100) * Math.sin(c.slope.dir) } : undefined;

/** Rise of the road along a direction of travel (dz/ds; + uphill). */
export const gradeAlong = (c: SimpleCase, heading: number): number => {
  const s = caseSlope(c);
  return s ? s.x * Math.cos(heading) + s.y * Math.sin(heading) : 0;
};

export interface TimeSpaceSettings {
  /** Reaction time [s] and deceleration build-up time [s]. */
  tReact: number;
  tBuild: number;
  /** Permitted speed per vehicle [km/h] (null = not analysed). */
  limit: [number | null, number | null];
  /** Seconds before the impact the danger became recognisable to each driver (null = start of the reaction from the marks). */
  tDanger: [number | null, number | null];
}

export const DEFAULT_ANALYSIS: TimeSpaceSettings = { tReact: 1, tBuild: 0.2, limit: [50, 50], tDanger: [null, null] };

/** Kerb heights offered in the UI [m]. */
export const CURB_HEIGHTS: Array<[number, string, string]> = [
  [0.06, 'niski 6 cm', 'krawężnik obniżony, zjazd'],
  [0.12, 'zwykły 12 cm', 'typowy krawężnik jezdni'],
  [0.2, 'wysoki 20 cm', 'wysoki krawężnik, wysepka'],
];
/** Kerbs of the schematic intersection (carriageways 7 m). */
export const schemaCurbs = (height = 0.12): Curb[] => intersectionCurbs(3.5, height, 400);
/** Kerbs used by the physics for a case. */
const roadGeoCache = new WeakMap<Road[], { radii: Record<string, number> | undefined; geo: RoadGeometry; kerbs: Curb[] }>();
/** Geometry of the case's road network (cached per roads + corner radii). */
export const caseRoadGeometry = (c: SimpleCase): RoadGeometry | null => {
  if (!c.roads?.length) return null;
  let e = roadGeoCache.get(c.roads);
  if (!e || e.radii !== c.corners) {
    const geo = roadGeometry(c.roads, c.corners);
    e = { radii: c.corners, geo, kerbs: geoKerbs(geo) };
    roadGeoCache.set(c.roads, e);
  }
  return e.geo;
};
export const caseRoadKerbs = (c: SimpleCase): Curb[] => {
  if (!caseRoadGeometry(c)) return [];
  return roadGeoCache.get(c.roads!)!.kerbs;
};
export const caseCurbs = (c: SimpleCase): Curb[] => [...(c.curbs ?? []), ...caseRoadKerbs(c)];

/** Length of the braking marks before the impact [m] (drawn marks win over the typed value). */
export const skidBeforeOf = (v: CaseVehicle): number => {
  const drawn = (v.skids ?? []).filter((s) => s.when === 'before');
  // several marks of one vehicle (left and right wheels) are parallel: the longest one counts
  return drawn.length ? Math.max(...drawn.map((s) => polyLen(s.pts))) : v.skidBefore;
};

export const emptyVehicle = (): CaseVehicle => ({
  modelId: null,
  extraMass: 75,
  rest: null,
  damage: null,
  heading: null,
  headingCertainty: 'approx',
  braking: 'abs',
  afterImpact: 'unknown',
  stationary: false,
  skidBefore: 0,
});

export const emptyCase = (): SimpleCase => ({
  title: 'Nowa sprawa',
  site: { lat: 52.2297, lon: 21.0122, label: 'Warszawa' },
  basemap: 'osm',
  vehicles: [emptyVehicle(), emptyVehicle()],
  impact: null,
  impactRadius: 2,
  surface: 'dry',
  rails: true,
});

/* ------------------------------ readiness ------------------------------ */

/** Stages of describing an accident. */
export type StepId = 'place' | 'cars' | 'crash' | 'result';

/** Questions of the story (see story.ts); a digit at the end: the vehicle. */
export type Ask = 'place' | 'roads' | 'weather' | 'car0' | 'car1' | 'impact' | 'from0' | 'from1' | 'rest0' | 'rest1' | 'damage0' | 'damage1' | 'path0' | 'path1' | 'more' | 'result';

export interface Missing {
  step: StepId;
  /** The question that asks for it. */
  ask: Ask;
  text: string;
  /** Vehicle concerned. */
  car?: 0 | 1;
}
/** What is still needed before the reconstruction can be computed, in the order of the stages. */
/** The case is solved along the paths (a car that stood has no path to drive). */
export const onRails = (c: SimpleCase): boolean => !!c.rails && !c.vehicles.some((v) => v.stationary);

/** Direction of the last stretch of a drawn path. */
export function pathHeading(v: CaseVehicle): number | null {
  const [a, b] = v.path?.slice(-2) ?? [];
  return a && b ? Math.atan2(b.y - a.y, b.x - a.x) : null;
}

/** Direction of travel shown for a vehicle: from its path when solved along the paths. */
export const headingOf = (c: SimpleCase, i: number): number | null => (onRails(c) ? pathHeading(c.vehicles[i]) : c.vehicles[i].heading);

export function missingFor(c: SimpleCase): Missing[] {
  const cars: Missing[] = [];
  const crash: Missing[] = [];
  c.vehicles.forEach((v, k) => {
    const car = k as 0 | 1;
    const P = `P${k + 1}`;
    if (!v.modelId) cars.push({ step: 'cars', ask: `car${car}`, car, text: `wybierz model pojazdu ${P}` });
    if (!v.damage || v.damage.zones.length === 0) cars.push({ step: 'cars', ask: `damage${car}`, car, text: `zaznacz uszkodzenia ${P}` });
    if (onRails(c)) (v.path?.length ?? 0) < 2 && crash.push({ step: 'crash', ask: `path${car}`, car, text: `narysuj tor jazdy ${P}` });
    else if (v.heading === null) crash.push({ step: 'crash', ask: `from${car}`, car, text: `wskaż, skąd jechał ${P}` });
    if (!v.rest) crash.push({ step: 'crash', ask: `rest${car}`, car, text: `ustaw ${P} tam, gdzie się zatrzymał` });
  });
  if (onRails(c) && !crash.some((m) => m.ask.startsWith('path')) && !cars.some((m) => m.ask.startsWith('car')) && !railsMeet({ paths: c.vehicles.map((v) => v.path!) as [Vec2[], Vec2[]] }, c.vehicles.map((v) => caseVehicleParams(v)!) as Scenario['vehicles']))
    crash.push({ step: 'crash', ask: 'path0', car: 0, text: 'popraw tory: auta się na nich nie spotykają' });
  if (!c.impact && !onRails(c)) crash.unshift({ step: 'crash', ask: 'impact', text: 'wskaż miejsce zderzenia' });
  return [...cars, ...crash];
}

/* ------------------------- case → physics scenario ------------------------- */

/** Damage zones → physics damage spec (body-frame centre, width, depth). */
export function damageSpec(c: CaseVehicle): DamageSpec | null {
  const model = c.modelId ? findModel(c.modelId) : undefined;
  if (!model || !c.damage || c.damage.zones.length === 0) return null;
  const vp = toVehicleParams(model, c.extraMass, c.damage.face);
  const len = faceLength(vp, c.damage.face);
  const zone = len / 3;
  // Zone index → along-face coordinate: front/rear zones run left→right (body y: + → −),
  // side zones run front→rear (body x: + → −).
  const zs = [...c.damage.zones].sort();
  const centerIdx = (zs[0] + zs[zs.length - 1]) / 2;
  let center = (1 - centerIdx) * zone;
  if (c.damage.face === 'left' || c.damage.face === 'right') {
    // shift so that the side centre sits at the middle of the body length (in CoG coordinates)
    center += vp.lf + vp.frontOverhang - vp.length / 2;
  }
  const prof = measuredProfile(c);
  if (prof) {
    // measured: width and position from the inspection, depth = mean crush
    const mid = c.damage.face === 'left' || c.damage.face === 'right' ? vp.lf + vp.frontOverhang - vp.length / 2 : 0;
    return { face: c.damage.face, center: mid + (c.measured?.offset ?? center - mid), width: prof.L, depth: prof.c.reduce((a, x) => a + x, 0) / 6 };
  }
  return { face: c.damage.face, center, width: zs.length * zone, depth: SEVERITY[c.damage.severity].depth };
}

/** EES [m/s] implied by the marked damage (CRASH3, uniform crush over the zone). */
export function damageEes(c: CaseVehicle): number | null {
  const d = damageSpec(c);
  const model = c.modelId ? findModel(c.modelId) : undefined;
  if (!d || !model || !c.damage) return null;
  const { A, B } = caseStiffness(c)!;
  const prof = measuredProfile(c);
  const E = prof ? crash3Energy(prof.c, prof.L, A, B) : crash3Energy([d.depth, d.depth], d.width, A, B);
  return eesFromEnergy(E, model.mass + c.extraMass);
}

/**
 * Wheel states from the driver's braking. Damage to the wheels is not assumed here: the physics derives it for
 * every simulated impact from the crush depth (wheel reached by the crush → bent, driven to the hub → jammed).
 */
export function wheelsFor(c: CaseVehicle): WheelConfig[] {
  const b = c.afterImpact === 'unknown' ? 'none' : (c.afterImpact ?? c.braking);
  const base: WheelConfig =
    b === 'abs'
      ? { mode: 'braked', brakeFactor: 0.93, steer: 0, muFactor: 1 }
      : b === 'locked'
        ? { mode: 'locked', brakeFactor: 1, steer: 0, muFactor: 1 }
        : { mode: 'rolling', brakeFactor: 0, steer: 0, muFactor: 1 };
  return [0, 1, 2, 3].map(() => ({ ...base }));
}

const D2R = Math.PI / 180;

/** Vehicles + impact layout as soon as models, damage, impact point and headings are known (no wrecks needed). */
/** Physics parameters of both vehicles of a case with models and damage. */
function paramsOf(c: SimpleCase): Scenario['vehicles'] {
  return c.vehicles.map((v) => {
    const p = toVehicleParams(findModel(v.modelId!)!, v.extraMass, v.damage!.face);
    p.damageWidth = damageSpec(v)!.width;
    if (v.measured?.A && v.measured.B) {
      const f = v.damage!.face;
      p.crushA = v.measured.A;
      p.crushB = v.measured.B;
      p.stiffness = { ...p.stiffness, [f === 'left' || f === 'right' ? 'side' : f]: { A: v.measured.A, B: v.measured.B } };
    }
    return p;
  }) as Scenario['vehicles'];
}

export function layoutPreview(c: SimpleCase): { vehicles: Scenario['vehicles']; layout: NonNullable<Scenario['layout']> } | null {
  if (!c.impact || onRails(c) || c.vehicles.some((v) => !v.modelId || !v.damage || v.damage.zones.length === 0 || v.heading === null)) return null;
  return {
    vehicles: paramsOf(c),
    layout: { point: c.impact, heading: c.vehicles.map((v) => v.heading!) as [number, number], damage: c.vehicles.map((v) => damageSpec(v)!) as [DamageSpec, DamageSpec] },
  };
}

/** Vehicle params for drawing a case vehicle (any time a model is chosen). */
export function caseVehicleParams(v: CaseVehicle) {
  const m = v.modelId ? findModel(v.modelId) : undefined;
  if (!m) return null;
  const p = toVehicleParams(m, v.extraMass, v.damage?.face ?? 'front');
  const d = damageSpec(v);
  if (d) p.damageWidth = d.width;
  return p;
}

export interface BuildResult {
  scenario: Scenario;
  /** Nominal (prior) EES from the marked damage [m/s]. */
  ees: [number, number];
}

/** Build a full physics scenario from a complete case. Returns null when the case is incomplete. */
export function buildScenario(c: SimpleCase, values?: Partial<ParamValues>): BuildResult | null {
  if (missingFor(c).length) return null;
  const models = c.vehicles.map((v) => findModel(v.modelId!)!);
  const rails = onRails(c);
  const layout = rails ? undefined : layoutPreview(c)!.layout;
  const vehicles = paramsOf(c);
  const ees = c.vehicles.map((v) => damageEes(v)!) as [number, number];
  const surface = SURFACES[c.surface];
  const fr = caseMu(c);
  const acc = ACCURACY[c.accuracy ?? 'plan'];

  const vBounds = (v: CaseVehicle): [number, number] => {
    if (v.stationary) return [0, 1.5];
    const it = solveItem(c, v === c.vehicles[0] ? 'v1' : 'v2');
    if (it.mode !== 'range') return [SPEED_RANGE[0] / 3.6, SPEED_RANGE[1] / 3.6];
    const lo = Math.max(0.5, Math.min(it.lo, it.hi) / 3.6);
    return [lo, Math.max(lo + 0.5, Math.max(it.lo, it.hi) / 3.6)];
  };
  const hs = c.vehicles.map((v) => HEADING_CERTAINTY[v.headingCertainty].sigmaDeg * D2R);
  const r = Math.max(0.3, c.impactRadius);
  const searched: ParamSpec[] = [
    { key: 'v1', lo: vBounds(c.vehicles[0])[0], hi: vBounds(c.vehicles[0])[1] },
    { key: 'v2', lo: vBounds(c.vehicles[1])[0], hi: vBounds(c.vehicles[1])[1] },
    { key: 'impactDx', lo: -r, hi: r },
    { key: 'impactDy', lo: -r, hi: r },
    { key: 'psi1Off', lo: -2.5 * hs[0], hi: 2.5 * hs[0], prior: { mean: 0, sigma: hs[0] } },
    { key: 'psi2Off', lo: -2.5 * hs[1], hi: 2.5 * hs[1], prior: { mean: 0, sigma: hs[1] } },
    { key: 'contactAngle', lo: -0.26, hi: 0.26 },
    { key: 'e', lo: 0, hi: 0.5, prior: { mean: 0.1, sigma: 0.12 } },
    { key: 'muC', lo: 0.2, hi: 0.8 },
    {
      key: 'muRoad',
      lo: Math.max(0.05, fr.mu - 3 * fr.sigma),
      hi: Math.min(1.2, fr.mu + 3 * fr.sigma),
      prior: { mean: fr.mu, sigma: fr.sigma },
    },
  ];

  if (rails) {
    // the cars drive along their paths: place, angle and parts struck follow from the speeds and from who is first
    const place = ['impactDx', 'impactDy', 'psi1Off', 'psi2Off', 'contactAngle'];
    for (let k = searched.length - 1; k >= 0; k--) if (place.includes(searched[k].key)) searched.splice(k, 1);
    searched.push({ key: 'meet', lo: 0, hi: 1 });
    c.vehicles.forEach((v, i) => {
      const w = pathWidthOf(v);
      searched.push({ key: i ? 'off2' : 'off1', lo: -w.max, hi: w.max, prior: { mean: 0, sigma: w.sigma } });
      searched.push({ key: i ? 'psi2Off' : 'psi1Off', lo: -5 * D2R, hi: 5 * D2R, prior: { mean: 0, sigma: 2 * D2R } });
    });
  }

  // quantities the user knows are taken out of the search and held at their value
  const known: Partial<ParamValues> = {};
  const hold = (k: SolveKey, vals: Partial<ParamValues>) => solveItem(c, k).mode === 'known' && Object.assign(known, vals);
  (['v1', 'v2'] as const).forEach((k, i) => !c.vehicles[i].stationary && hold(k, { [k]: Math.max(0.5, solveItem(c, k).value / 3.6) }));
  hold('psi1', { psi1Off: 0, ...(rails ? { off1: 0 } : {}) });
  hold('psi2', { psi2Off: 0, ...(rails ? { off2: 0 } : {}) });
  if (!rails) hold('impact', { impactDx: 0, impactDy: 0 });
  hold('mu', { muRoad: fr.mu });
  hold('contact', { contactAngle: 0, e: 0.1, muC: 0.5 });
  const left = searched.filter((u) => !(u.key in known));
  // with everything given there is still a fit to check: the contact details stay free
  const unknowns = left.length ? left : searched.filter((u) => u.key === 'contactAngle' || u.key === 'e' || u.key === 'muC');
  if (!left.length) (['contactAngle', 'e', 'muC'] as const).forEach((k) => delete known[k]);

  const pv: ParamValues = {
    ...NEUTRAL_VALUES,
    v1: c.vehicles[0].stationary ? 0 : 50 / 3.6,
    v2: c.vehicles[1].stationary ? 0 : 40 / 3.6,
    muRoad: fr.mu,
    ...values,
    ...known,
  };

  const sc: Scenario = {
    name: c.title,
    description: `${modelLabel(models[0])} i ${modelLabel(models[1])} — ${c.site.label}`,
    vehicles,
    wheels: c.vehicles.map(wheelsFor) as Scenario['wheels'],
    poi: [
      { x: 0, y: 0, psi: 0 },
      { x: 0, y: 0, psi: 0 },
    ],
    contact: { point: c.impact ?? c.vehicles[0].rest!, angle: 0 },
    ...(rails ? { rails: { paths: c.vehicles.map((v) => v.path!) as [Vec2[], Vec2[]] } } : { layout }),
    values: pv,
    unknowns,
    evidence: {
      rest: c.vehicles.map((v) => ({ ...v.rest!, sigmaPos: acc.pos, sigmaPsi: acc.psiDeg * D2R, unwrapped: false })) as Scenario['evidence']['rest'],
      // measured crush: the stiffness dominates the uncertainty (≈ 20 %); estimated severity: ≈ 30 %
      ees: ees.map((e, i) => ({ value: e, sigma: Math.max(measuredProfile(c.vehicles[i]) ? 1.5 : 2, (measuredProfile(c.vehicles[i]) ? 0.2 : 0.3) * e) })) as Scenario['evidence']['ees'],
      pdof: c.vehicles.map((v) => (v.measured?.pdofClock ? { value: clockToPdof(v.measured.pdofClock), sigma: PDOF_SIGMA } : null)) as Scenario['evidence']['pdof'],
    },
    // detailed structure model: crush, force history and wheel damage come from the deformable outlines
    sim: { dt: 0.004, tMax: 15, impactModel: 'deformable', full: true },
    muPeak: surface.peak,
    slope: caseSlope(c),
  };
  if (rails) {
    sc.evidence.struck = c.vehicles.map((v) => ({ main: damageSpec(v)!, also: Object.keys(v.damage!.other ?? {}).filter((f) => f !== 'roof') })) as NonNullable<Scenario['evidence']['struck']>;
    if (c.impact) sc.evidence.place = { ...c.impact, sigma: Math.max(0.5, c.impactRadius / 2) };
  }
  // wheels after the impact not known: their braking is estimated with the speeds
  const unknownAfter = c.vehicles.map((v) => v.afterImpact === 'unknown') as [boolean, boolean];
  if (unknownAfter.some(Boolean)) {
    sc.postBrake = unknownAfter;
    unknownAfter.forEach((u, i) => u && sc.unknowns.push({ key: i === 0 ? 'kb1' : 'kb2', lo: 0, hi: 0.93 }));
  }
  const curbs = caseCurbs(c);
  if (curbs.length) sc.curbs = curbs;
  if (c.obstacles?.length) sc.obstacles = c.obstacles;
  if (c.vehicles.some((v) => v.restAttitude || v.rollStart))
    sc.evidence.roll = c.vehicles.map((v) =>
      v.restAttitude || v.rollStart
        ? {
            ...(v.restAttitude ? { rest: v.restAttitude === 'roof' ? 'roof' : v.restAttitude === 'wheels' ? 'wheels' : 'side' } : {}),
            ...(v.rollStart ? { start: v.rollStart } : {}),
          }
        : null,
    ) as NonNullable<Scenario['evidence']['roll']>;
  const contacts = (c.contacts ?? []).filter((k) => c.obstacles?.[k.obstacle]);
  if (contacts.length) sc.evidence.contacts = contacts.map((k) => ({ vehicle: k.vehicle, obstacle: k.obstacle, broken: k.effect === 'broken' ? true : k.effect === 'touched' ? null : false }));
  if (c.vehicles.some((v) => measuredProfile(v)))
    sc.evidence.crush = c.vehicles.map((v) => {
      const prof = measuredProfile(v);
      const d = damageSpec(v);
      return prof && d ? { face: d.face, s: crushStations(d.center, prof.L, 6), c: prof.c, sigma: CRUSH_SIGMA } : null;
    }) as NonNullable<Scenario['evidence']['crush']>;
  // marks drawn on the plan: the wheel tracks of the simulation must follow them
  const marks = c.vehicles.flatMap((v, i) =>
    (v.skids ?? [])
      .filter((m) => m.pts.length >= 2)
      .map((m) => ({ vehicle: i as 0 | 1, pts: m.pts, when: m.when, kind: m.kind === 'scrape' ? ('scrape' as const) : ('tyre' as const), sigma: MARK_SIGMA })),
  );
  if (marks.length) sc.evidence.marks = marks;
  if (!rails && c.vehicles.some((v) => v.path?.length)) {
    // the path leads to the impact point; points drawn right at it say nothing about the way there
    sc.approach = c.vehicles.map((v) => {
      const pts = [...(v.stationary ? [] : (v.path ?? []))];
      while (pts.length && c.impact && Math.hypot(pts[pts.length - 1].x - c.impact.x, pts[pts.length - 1].y - c.impact.y) < 1.5) pts.pop();
      return pts.length ? pts : null;
    });
  }
  if (!rails && c.roads?.length && c.impact) {
    const guide = c.vehicles.map((v, i) => (v.path?.length || v.heading === null || v.stationary ? null : laneBack(c.roads!, c.impact!, v.heading, sc.vehicles[i].width)));
    if (guide.some(Boolean)) sc.guide = guide;
  }
  if (c.vehicles.some((v) => skidBeforeOf(v) > 0)) {
    sc.approachBrake = c.vehicles.map((v) => {
      const d = skidBeforeOf(v);
      // locked wheels decelerate at μ_slide·g; ABS at ≈ 0.93 of the peak grip
      // uphill helps the brakes, downhill works against them
      const share = (v.braking === 'locked' ? 1 : 0.93 * surface.peak) + gradeAlong(c, (rails ? pathHeading(v) : v.heading) ?? 0) / fr.mu;
      return d > 0 && v.braking !== 'none' ? { dist: d, share: Math.max(0.05, share), locked: v.braking === 'locked' } : null;
    });
  }
  return { scenario: sc, ees };
}

export const mergeValues = (base: ParamValues, keys: ParamSpec[], src: ParamValues): ParamValues => {
  const out = { ...base };
  keys.forEach((k) => (out[k.key] = src[k.key]));
  return out;
};

export const vehicleName = (c: CaseVehicle, i: number): string => {
  const m = c.modelId ? findModel(c.modelId) : undefined;
  return m ? modelLabel(m) : `Pojazd ${i + 1}`;
};

export const faceLengthOf = (c: CaseVehicle, face: Face): number => {
  const m = c.modelId ? findModel(c.modelId) : undefined;
  return m ? (face === 'front' || face === 'rear' ? m.width : m.length) : 1;
};

export { modelLabel };
