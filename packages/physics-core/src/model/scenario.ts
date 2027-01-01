import type { Vec2 } from '../math/vec2';
import type { VehicleParams } from './vehicle';
import type { WheelConfig } from './wheel';
import type { DamageSpec, Face, ImpactLayout } from './layout';
import type { Rails } from './rails';
import type { Curb } from './curb';
import type { Obstacle } from './obstacle';

export interface Pose {
  x: number;
  y: number;
  /** Yaw [rad], CCW from global x. */
  psi: number;
}

/** Keys of every scalar that the solver may treat as an unknown. */
export const PARAM_KEYS = [
  'v1',
  'v2',
  'beta1',
  'beta2',
  'omega1',
  'omega2',
  'contactShift',
  'contactAngle',
  'e',
  'muC',
  'muRoad',
  'impactDx',
  'impactDy',
  'psi1Off',
  'psi2Off',
  'kb1',
  'kb2',
  'meet',
  'off1',
  'off2',
] as const;
export type ParamKey = (typeof PARAM_KEYS)[number];
export type ParamValues = Record<ParamKey, number>;

export interface ParamMeta {
  label: string;
  unit: 'm/s' | 'rad' | 'rad/s' | 'm' | '-';
}

export const PARAM_META: Record<ParamKey, ParamMeta> = {
  v1: { label: 'v₁ (zderzenie)', unit: 'm/s' },
  v2: { label: 'v₂ (zderzenie)', unit: 'm/s' },
  beta1: { label: 'β₁ kąt wektora prędkości', unit: 'rad' },
  beta2: { label: 'β₂ kąt wektora prędkości', unit: 'rad' },
  omega1: { label: 'ω₁ przed zderzeniem', unit: 'rad/s' },
  omega2: { label: 'ω₂ przed zderzeniem', unit: 'rad/s' },
  contactShift: { label: 'przesunięcie punktu P', unit: 'm' },
  contactAngle: { label: 'korekta kąta płaszczyzny styku', unit: 'rad' },
  e: { label: 'restytucja e', unit: '-' },
  muC: { label: 'tarcie karoserii μc', unit: '-' },
  muRoad: { label: 'tarcie jezdni μ', unit: '-' },
  impactDx: { label: 'miejsce zderzenia: przesunięcie x', unit: 'm' },
  impactDy: { label: 'miejsce zderzenia: przesunięcie y', unit: 'm' },
  psi1Off: { label: 'korekta kierunku jazdy P1', unit: 'rad' },
  psi2Off: { label: 'korekta kierunku jazdy P2', unit: 'rad' },
  kb1: { label: 'hamowanie P1 po zderzeniu (udział przyczepności)', unit: '-' },
  kb2: { label: 'hamowanie P2 po zderzeniu (udział przyczepności)', unit: '-' },
  meet: { label: 'kto pierwszy (0–1 w zakresie, w którym auta się stykają)', unit: '-' },
  off1: { label: 'odsunięcie P1 od toru (+ w lewo)', unit: 'm' },
  off2: { label: 'odsunięcie P2 od toru (+ w lewo)', unit: 'm' },
};

/** One unknown of the inverse problem. */
export interface ParamSpec {
  key: ParamKey;
  lo: number;
  hi: number;
  /** Optional Gaussian prior (adds ((x−mean)/sigma)² to J). */
  prior?: { mean: number; sigma: number };
}

export interface RestEvidence {
  x: number;
  y: number;
  psi: number;
  sigmaPos: number;
  sigmaPsi: number;
  /** If true, psi is the total (unwrapped) heading including full turns. */
  unwrapped?: boolean;
}

export interface ScalarEvidence {
  value: number;
  sigma: number;
}

export interface Evidence {
  rest: [RestEvidence | null, RestEvidence | null];
  /** Energy Equivalent Speed per vehicle [m/s]. */
  ees: [ScalarEvidence | null, ScalarEvidence | null];
  /** PDOF "from" angle per vehicle [rad, body frame]. */
  pdof: [ScalarEvidence | null, ScalarEvidence | null];
  /** How each wreck lies at rest and where its roll-over began, from the scene (null = not stated). */
  roll?: [RollEvidence | null, RollEvidence | null];
  /** Vehicle ↔ object contacts found at the scene (index into Scenario.obstacles). */
  contacts?: ContactEvidence[];
  /** Tyre and scrape marks measured at the scene, assigned to a vehicle. */
  marks?: MarkEvidence[];
  /** Where each vehicle was struck, as seen on the wreck: a check of an impact found by driving (Scenario.rails). */
  struck?: [StruckEvidence | null, StruckEvidence | null];
  /** Place of the impact found at the scene (debris, gouges), also only a check. */
  place?: { x: number; y: number; sigma: number };
  /** Measured crush profile (CRASH3 stations C1..Cn) of each vehicle's struck face. */
  crush?: [CrushEvidence | null, CrushEvidence | null];
}

/** Damage as marked on the wreck: the worst place and the other damaged faces. */
export interface StruckEvidence {
  main: DamageSpec;
  also: Face[];
}

/** Crush measured at stations along a face (s: body y for front / rear, body x for the sides, CoG frame) [m]. */
export interface CrushEvidence {
  face: Face;
  s: number[];
  c: number[];
  /** Measurement uncertainty of one station [m]. */
  sigma: number;
}

/**
 * A mark on the road left by one vehicle. 'after': the simulated wheel tracks (tyre marks) or body path (scrapes)
 * must pass along it. 'before': a braking mark ending at the impact — its end lies under a wheel at the POI.
 */
export interface MarkEvidence {
  vehicle: 0 | 1;
  pts: Vec2[];
  when: 'before' | 'after';
  kind: 'tyre' | 'scrape';
  /** Measurement / drawing uncertainty of the mark position [m]. */
  sigma: number;
}

export interface RollEvidence {
  /** Resting attitude (undefined = not stated). */
  rest?: 'wheels' | 'side' | 'roof';
  /** Where the roll-over began. */
  start?: Vec2;
  sigmaStart?: number;
}

export interface ContactEvidence {
  vehicle: 0 | 1;
  obstacle: number;
  /** The object was broken off / knocked down (true), stood (false), or not stated (null). */
  broken: boolean | null;
}

export interface Scenario {
  name: string;
  description?: string;
  vehicles: [VehicleParams, VehicleParams];
  wheels: [WheelConfig[], WheelConfig[]];
  /** CoG poses at the instant of impact. */
  poi: [Pose, Pose];
  /**
   * Optional user-level description of the impact. When present, POI poses and the contact plane are
   * derived from it (see layoutGeometry) and `poi`/`contact` hold the nominal derived values.
   */
  layout?: ImpactLayout;
  /** The vehicles drive along these paths until they touch; replaces `layout`, `poi` and `contact` (see railImpact). */
  rails?: Rails;
  /** Nominal impact point and contact-plane (tangent) angle. */
  contact: { point: Vec2; angle: number };
  /** Values used for every parameter not being solved for. */
  values: ParamValues;
  /** Unknowns for the inverse solver. */
  unknowns: ParamSpec[];
  evidence: Evidence;
  /**
   * wheelDamage: crush reaching a wheel bends / jams it after the impact (default on).
   * impactModel: 'impulse' — instantaneous Kudlich–Slibar impulse of two rigid bodies (fast, default);
   * 'deformable' — time-domain impact of two bodies with deformable outlines (structure model, ≈ 2× the run time).
   * full: springs, dampers and turning wheels in the motion, and every later impact of the two cars worked out with the
   * deformable structures as they are by then (without it the solver finds speeds that are off by several km/h when the cars strike again or tilt).
   * impactDt: time step of the deformable impact [s] (default 4e-4).
   */
  sim: { dt: number; tMax: number; wheelDamage?: boolean; impactModel?: 'impulse' | 'deformable'; impactDt?: number; full?: boolean };
  /**
   * Peak over sliding friction of the road surface (μ_peak / μ_slide: dry asphalt ≈ 1.2, wet ≈ 1.15, snow / ice ≈ 1).
   * values.muRoad is the sliding friction (what a locked-wheel skid mark measures). Default 1.
   */
  muPeak?: number;
  /** Only the first vehicle is there (free run); the second one stands out of everybody's reach and is not shown. */
  alone?: boolean;
  /** Road gradient over the scene: plane z = x·slope.x + y·slope.y (a 5 % rise towards +x: { x: 0.05, y: 0 }). */
  slope?: { x: number; y: number };
  /**
   * Braking of vehicle i after the impact not known: its wheels brake with the share pv.kb1 / pv.kb2 of the grip
   * (0 = rolling, 0.93 = full ABS; an unknown of the solver), before the crush damage to the wheels is applied.
   */
  postBrake?: [boolean, boolean];
  /** Kerbs on the scene (raised pavement / verges). */
  curbs?: Curb[];
  /**
   * Drawn paths of travel before the impact, per vehicle (points from far away towards the impact; replay only —
   * the physics starts at the impact). null / missing: straight approach along the pre-impact velocity.
   */
  approach?: Array<Array<{ x: number; y: number }> | null>;
  /** Lane along which a vehicle without a drawn path came (replay only, never evidence). */
  guide?: Array<Array<{ x: number; y: number }> | null>;
  /**
   * Braking just before the impact along the drawn path, per vehicle: distance [m] and the share of μg it took
   * (ABS ≈ 0.85). Used to check that the path can be driven at the speed before the braking, and by the replay.
   */
  approachBrake?: Array<{ dist: number; share: number; locked?: boolean } | null>;
  /** Roadside objects (posts, trees, shelters, barriers, ditches). */
  obstacles?: Obstacle[];
  /** Ground truth (only for synthetic/twin scenarios). */
  truth?: ParamValues;
}
