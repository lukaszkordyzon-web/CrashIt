import { type Face, type VehicleParams } from '@crashit/physics-core';
import { type VehicleModel, VEHICLES } from './models';
import { BODY_PROFILES } from './shape';

/**
 * CRASH3 stiffness [A N/m, B N/m²] per kilogram of the car as tested (curb mass + 180 kg) and metre of the face. Set so
 * that cars run through the standard tests on the model (physics-core/structure/rigs.ts) are crushed as in some 160 NHTSA
 * reports (docs/walidacja/testy-nhtsa.json): rigid wall at 56 km/h, trolley into the side at 62 km/h, post at 32 km/h.
 * Makers build cars to pass these tests, so the stiffness goes with the mass. Rear: indicative, not checked against tests.
 */
const PER_MASS = { front: [80, 1200], rear: [38, 370], side: [190, 3300] } as const;

/**
 * Models of the list that were tested themselves: stiffness against the average car of their mass. Two tests of one car
 * can differ by 10 cm, so the factors are kept within 0.7–1.4. Made with apps/web/scripts/crashtests.ts --tune.
 */
const TESTED: Record<string, { front?: number; side?: number }> = {
  'toyota-corolla-e210': { front: 0.95, side: 1.35 },
  'toyota-corolla-e210-sedan': { front: 0.95, side: 1.35 },
  'audi-a4-b9': { front: 1.15, side: 0.85 },
  'audi-a4-b9-avant': { front: 1.15, side: 0.85 },
  'audi-q5-fy': { front: 1.05, side: 0.85 },
  'vw-tiguan-2': { front: 1.4, side: 1.4 },
  'hyundai-tucson-4': { front: 1.3, side: 0.95 },
  'bmw-x5-g05': { front: 1.25, side: 0.8 },
};

export function stiffnessFor(model: VehicleModel, face: Face): { A: number; B: number } {
  const key = face === 'left' || face === 'right' ? 'side' : face;
  const q = (model.mass + 180) / (key === 'side' ? model.length : model.width);
  const own = key === 'rear' ? 1 : (TESTED[model.id]?.[key] ?? 1);
  const [a, b] = PER_MASS[key];
  return { A: Math.round((own * a * q) / 100) * 100, B: Math.round((own * b * q) / 1000) * 1000 };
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
