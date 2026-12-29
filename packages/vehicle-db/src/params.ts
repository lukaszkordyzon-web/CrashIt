import { type Face, type VehicleParams } from '@crashit/physics-core';
import { type BodyType, type VehicleModel, VEHICLES } from './models';
import { BODY_PROFILES } from './shape';

/**
 * CRASH3 stiffness [A N/m, B N/m²] by body class and face. Front: set so that a car run into a rigid wall at 56 km/h is
 * crushed as in the NHTSA NCAP reports of cars from this list (Golf VII 36 cm, Golf VII estate 45, Tiguan II 40,
 * X5 G05 41); the older tables gave 60 cm. Sides: against the NHTSA barrier at 62 km/h (Tiguan 16 cm, Model 3 18,
 * Mazda 3 20, Edge 20, Santa Fe 22, LaCrosse 33). Rear: indicative, not checked against tests.
 */
const STIFFNESS: Record<'small' | 'mid' | 'large' | 'suv' | 'van', Record<'front' | 'rear' | 'side', [number, number]>> = {
  small: { front: [40_000, 910_000], rear: [25_000, 230_000], side: [18_000, 330_000] },
  mid: { front: [48_000, 1_080_000], rear: [30_000, 280_000], side: [21_000, 390_000] },
  large: { front: [54_000, 1_250_000], rear: [33_000, 320_000], side: [22_000, 435_000] },
  suv: { front: [60_000, 1_440_000], rear: [36_000, 360_000], side: [25_000, 480_000] },
  van: { front: [66_000, 1_560_000], rear: [40_000, 420_000], side: [26_000, 510_000] },
};

const sizeClass = (body: BodyType, mass: number): keyof typeof STIFFNESS =>
  body === 'van' ? 'van' : body === 'suv' ? 'suv' : mass < 1150 ? 'small' : mass < 1400 ? 'mid' : 'large';

export function stiffnessFor(model: VehicleModel, face: Face): { A: number; B: number } {
  const [A, B] = STIFFNESS[sizeClass(model.body, model.mass)][face === 'left' || face === 'right' ? 'side' : face];
  return { A, B };
}

export const findModel = (id: string): VehicleModel | undefined => VEHICLES.find((v) => v.id === id);

export const modelLabel = (m: VehicleModel): string =>
  m.make === 'Ogólny' ? `${m.model} (${m.gen})` : `${m.make} ${m.model} ${m.gen !== '—' ? m.gen : ''}`.trim();

/**
 * Physical parameters of a catalogue model. Yaw inertia: Iz ≈ k·m·(L² + W²)/12 with k = 0.82
 * (mass concentrated between the axles); CoG from the axle-load split; +driver/occupants/load.
 */
export function toVehicleParams(model: VehicleModel, extraMass = 75, damagedFace: Face = 'front'): VehicleParams {
  const mass = model.mass + extraMass;
  const front = model.frontShare ?? (model.body === 'van' ? 0.56 : model.drive === 'RWD' ? 0.52 : model.drive === 'AWD' ? 0.57 : 0.6);
  const lf = model.wheelbase * (1 - front);
  const overhangs = model.length - model.wheelbase;
  const frontShareOverhang = model.body === 'van' ? 0.45 : model.body === 'kombi' || model.body === 'liftback' || model.body === 'sedan' ? 0.47 : 0.55;
  const { A, B } = stiffnessFor(model, damagedFace);
  const profile = BODY_PROFILES[model.body];
  return {
    name: modelLabel(model),
    mass,
    Iz: (0.82 * mass * (model.length ** 2 + model.width ** 2)) / 12,
    lf,
    lr: model.wheelbase - lf,
    track: model.width - 0.25,
    length: model.length,
    width: model.width,
    height: model.height,
    frontOverhang: model.frontOverhang ?? overhangs * frontShareOverhang,
    cAlpha: 55_000 + 15 * (mass - 1200),
    // front axle: steering compliance and roll steer lower the effective stiffness (understeer ≈ 2–2.5°/g)
    cAlphaFront: 0.8 * (55_000 + 15 * (mass - 1200)),
    cAlphaRear: 55_000 + 15 * (mass - 1200),
    turnCircle: model.turnCircle ?? 3.9 * model.wheelbase,
    drive: model.drive ?? 'FWD',
    rollingResistance: 0.015,
    crushA: A,
    crushB: B,
    stiffness: {
      front: stiffnessFor(model, 'front'),
      rear: stiffnessFor(model, 'rear'),
      side: stiffnessFor(model, 'left'),
    },
    damageWidth: 1.2,
    bodyType: model.body,
    modelId: model.id,
    wheelRadius: model.wheelRadius ?? profile.wheelRadius,
  };
}

export function searchVehicles(q: string, limit = 50): VehicleModel[] {
  const terms = q
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .split(/\s+/)
    .filter(Boolean);
  const key = (v: VehicleModel) =>
    `${v.make} ${v.model} ${v.gen} ${v.years} ${v.body}`.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
  return VEHICLES.filter((v) => terms.every((t) => key(v).includes(t))).slice(0, limit);
}
