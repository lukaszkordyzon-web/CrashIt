export type BodyType = 'city' | 'hatchback' | 'liftback' | 'sedan' | 'kombi' | 'suv' | 'van';

export const BODY_LABEL: Record<BodyType, string> = {
  city: 'miejski',
  hatchback: 'hatchback',
  liftback: 'liftback',
  sedan: 'sedan',
  kombi: 'kombi',
  suv: 'SUV',
  van: 'dostawczy',
};

/**
 * Catalogue entry. Dimensions [m] and curb mass [kg] are indicative values for the most common
 * version — the user can adjust mass (occupants, load) in the case.
 */
export interface VehicleModel {
  id: string;
  make: string;
  model: string;
  /** Generation / code. */
  gen: string;
  years: string;
  body: BodyType;
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  /** Curb mass without driver [kg]. */
  mass: number;
  /** Share of the weight on the front axle (default by drive). */
  frontShare?: number;
  drive?: 'FWD' | 'RWD' | 'AWD';
  /** Turning circle, kerb to kerb [m] (manufacturer's figure, when known). */
  turnCircle?: number;
  /** Front bumper to front axle [m] (default: a typical share for the body type). */
  frontOverhang?: number;
  /** Rolling radius of the wheels [m] (default by body type). */
  wheelRadius?: number;
}

const m = (
  id: string,
  make: string,
  model: string,
  gen: string,
  years: string,
  body: BodyType,
  length: number,
  width: number,
  height: number,
  wheelbase: number,
  mass: number,
  drive: VehicleModel['drive'] = 'FWD',
): VehicleModel => ({ id, make, model, gen, years, body, length, width, height, wheelbase, mass, drive });

/** Indicative data (manufacturer catalogues, base engine versions). */
export const VEHICLES: VehicleModel[] = [
  m('skoda-fabia-3', 'Škoda', 'Fabia', 'III', '2014–2021', 'hatchback', 3.997, 1.732, 1.467, 2.47, 1080),
  m('skoda-fabia-4', 'Škoda', 'Fabia', 'IV', '2021–', 'hatchback', 4.108, 1.78, 1.459, 2.564, 1150),
  m('skoda-octavia-3', 'Škoda', 'Octavia', 'III', '2013–2020', 'liftback', 4.659, 1.814, 1.461, 2.686, 1250),
  m('skoda-octavia-3-combi', 'Škoda', 'Octavia Combi', 'III', '2013–2020', 'kombi', 4.659, 1.814, 1.465, 2.686, 1290),
  m('skoda-octavia-4', 'Škoda', 'Octavia', 'IV', '2020–', 'liftback', 4.689, 1.829, 1.47, 2.686, 1320),
  m('skoda-octavia-4-combi', 'Škoda', 'Octavia Combi', 'IV', '2020–', 'kombi', 4.689, 1.829, 1.468, 2.686, 1360),
  m('skoda-superb-3', 'Škoda', 'Superb', 'III', '2015–2023', 'liftback', 4.861, 1.864, 1.468, 2.841, 1430),
  m('skoda-kodiaq-1', 'Škoda', 'Kodiaq', 'I', '2016–2023', 'suv', 4.697, 1.882, 1.676, 2.791, 1550),
  m('vw-polo-6', 'Volkswagen', 'Polo', 'VI', '2017–', 'hatchback', 4.053, 1.751, 1.461, 2.548, 1100),
  m('vw-golf-7', 'Volkswagen', 'Golf', 'VII', '2012–2019', 'hatchback', 4.255, 1.799, 1.452, 2.637, 1230),
  m('vw-golf-8', 'Volkswagen', 'Golf', 'VIII', '2019–', 'hatchback', 4.284, 1.789, 1.456, 2.636, 1280),
  m('vw-passat-b8', 'Volkswagen', 'Passat', 'B8', '2014–2022', 'sedan', 4.767, 1.832, 1.456, 2.791, 1430),
  m('vw-passat-b8-variant', 'Volkswagen', 'Passat Variant', 'B8', '2014–2023', 'kombi', 4.767, 1.832, 1.477, 2.791, 1450),
  m('vw-tiguan-2', 'Volkswagen', 'Tiguan', 'II', '2016–2024', 'suv', 4.486, 1.839, 1.673, 2.681, 1500),
  m('vw-t6', 'Volkswagen', 'Transporter', 'T6', '2015–', 'van', 4.904, 1.904, 1.99, 3.0, 1900),
  m('toyota-yaris-4', 'Toyota', 'Yaris', 'IV', '2020–', 'hatchback', 3.94, 1.745, 1.5, 2.56, 1050),
  m('toyota-corolla-e210', 'Toyota', 'Corolla', 'E210 hatchback', '2018–', 'hatchback', 4.37, 1.79, 1.435, 2.64, 1300),
  m('toyota-corolla-e210-sedan', 'Toyota', 'Corolla', 'E210 sedan', '2018–', 'sedan', 4.63, 1.78, 1.435, 2.7, 1300),
  m('toyota-rav4-5', 'Toyota', 'RAV4', 'V', '2018–', 'suv', 4.6, 1.855, 1.685, 2.69, 1650, 'AWD'),
  m('opel-corsa-f', 'Opel', 'Corsa', 'F', '2019–', 'hatchback', 4.06, 1.765, 1.435, 2.538, 1090),
  m('opel-astra-k', 'Opel', 'Astra', 'K', '2015–2021', 'hatchback', 4.37, 1.809, 1.485, 2.662, 1250),
  m('ford-fiesta-7', 'Ford', 'Fiesta', 'VII', '2017–2023', 'hatchback', 4.04, 1.735, 1.476, 2.493, 1080),
  m('ford-focus-4', 'Ford', 'Focus', 'IV', '2018–2025', 'hatchback', 4.378, 1.825, 1.454, 2.7, 1250),
  m('ford-transit-custom', 'Ford', 'Transit Custom', 'I', '2012–2023', 'van', 4.973, 1.986, 1.98, 2.933, 2000),
  m('renault-clio-5', 'Renault', 'Clio', 'V', '2019–', 'hatchback', 4.05, 1.798, 1.44, 2.583, 1100),
  m('renault-megane-4', 'Renault', 'Mégane', 'IV', '2016–2024', 'hatchback', 4.359, 1.814, 1.447, 2.669, 1250),
  m('dacia-sandero-3', 'Dacia', 'Sandero', 'III', '2020–', 'hatchback', 4.088, 1.848, 1.499, 2.604, 1050),
  m('dacia-duster-2', 'Dacia', 'Duster', 'II', '2017–2024', 'suv', 4.341, 1.804, 1.693, 2.676, 1250),
  m('kia-ceed-3', 'Kia', 'Ceed', 'III', '2018–', 'hatchback', 4.31, 1.8, 1.447, 2.65, 1250),
  m('kia-sportage-4', 'Kia', 'Sportage', 'IV', '2015–2021', 'suv', 4.48, 1.855, 1.645, 2.67, 1500),
  m('hyundai-i30-3', 'Hyundai', 'i30', 'III', '2017–', 'hatchback', 4.34, 1.795, 1.455, 2.65, 1250),
  m('hyundai-tucson-4', 'Hyundai', 'Tucson', 'IV', '2020–', 'suv', 4.5, 1.865, 1.65, 2.68, 1550),
  m('fiat-500', 'Fiat', '500', '312', '2007–2024', 'city', 3.571, 1.627, 1.488, 2.3, 940),
  m('fiat-panda-3', 'Fiat', 'Panda', 'III', '2012–', 'city', 3.653, 1.643, 1.551, 2.3, 950),
  m('bmw-3-g20', 'BMW', 'Seria 3', 'G20', '2018–', 'sedan', 4.709, 1.827, 1.442, 2.851, 1500, 'RWD'),
  m('bmw-x3-g01', 'BMW', 'X3', 'G01', '2017–2024', 'suv', 4.708, 1.891, 1.676, 2.864, 1750, 'AWD'),
  m('bmw-x5-g05', 'BMW', 'X5', 'G05', '2018–', 'suv', 4.922, 2.004, 1.745, 2.975, 2110, 'AWD'),
  m('audi-a4-b9', 'Audi', 'A4', 'B9', '2015–', 'sedan', 4.762, 1.842, 1.428, 2.82, 1450),
  m('audi-a4-b9-avant', 'Audi', 'A4 Avant', 'B9', '2015–', 'kombi', 4.762, 1.842, 1.435, 2.82, 1500),
  m('audi-a6-c8', 'Audi', 'A6', 'C8', '2018–2025', 'sedan', 4.939, 1.886, 1.457, 2.924, 1640),
  m('audi-a6-c8-avant', 'Audi', 'A6 Avant', 'C8', '2018–2025', 'kombi', 4.939, 1.886, 1.467, 2.924, 1690),
  m('audi-q3-f3', 'Audi', 'Q3', 'II (F3)', '2018–2025', 'suv', 4.484, 1.849, 1.616, 2.68, 1450),
  m('audi-q5-fy', 'Audi', 'Q5', 'II (FY)', '2017–2024', 'suv', 4.663, 1.893, 1.659, 2.819, 1745, 'AWD'),
  m('mercedes-c-w205', 'Mercedes-Benz', 'Klasa C', 'W205', '2014–2021', 'sedan', 4.686, 1.81, 1.442, 2.84, 1500, 'RWD'),
  m('tesla-model-3', 'Tesla', 'Model 3', '—', '2017–', 'sedan', 4.694, 1.849, 1.443, 2.875, 1750, 'RWD'),
  // Generic classes (when the exact model is unknown).
  m('generic-city', 'Ogólny', 'samochód miejski', 'klasa A', '—', 'city', 3.65, 1.65, 1.5, 2.35, 950),
  m('generic-compact', 'Ogólny', 'kompakt', 'klasa C', '—', 'hatchback', 4.3, 1.8, 1.46, 2.65, 1250),
  m('generic-midsize', 'Ogólny', 'średni sedan/liftback', 'klasa D', '—', 'liftback', 4.75, 1.83, 1.46, 2.78, 1450),
  m('generic-suv', 'Ogólny', 'SUV kompaktowy', 'klasa C-SUV', '—', 'suv', 4.5, 1.85, 1.66, 2.68, 1550),
  m('generic-van', 'Ogólny', 'dostawczy', 'do 3,5 t', '—', 'van', 4.95, 1.95, 1.98, 3.0, 1950),
];

/** Turning circles kerb to kerb [m] (manufacturer catalogues; others: ≈ 3.9 × wheelbase). */
const TURN: Record<string, number> = {
  'skoda-fabia-3': 9.8,
  'skoda-octavia-3': 10.4,
  'skoda-octavia-3-combi': 10.4,
  'skoda-octavia-4': 10.9,
  'skoda-octavia-4-combi': 10.9,
  'skoda-superb-3': 11.1,
  'vw-golf-7': 10.9,
  'vw-golf-8': 10.9,
  'toyota-yaris-4': 10.2,
  'fiat-500': 9.3,
  'fiat-panda-3': 9.3,
  'tesla-model-3': 11.6,
  'vw-passat-b8': 11.7,
  'vw-passat-b8-variant': 11.7,
  'audi-a6-c8': 12.1,
  'audi-a6-c8-avant': 12.1,
  'audi-q3-f3': 11.8,
  'audi-q5-fy': 11.7,
  'bmw-x3-g01': 12,
  'bmw-x5-g05': 12.6,
};
/** Front overhang and wheel radius [m] where the typical value for the body type is off (overhang of the Audis and the Tucson: estimate). */
const SHAPE: Record<string, [number, number?]> = {
  'hyundai-tucson-4': [0.9],
  'audi-a6-c8': [0.92, 0.335],
  'audi-a6-c8-avant': [0.92, 0.335],
  'audi-q3-f3': [0.9, 0.345],
  'audi-q5-fy': [0.89, 0.36],
  'bmw-x3-g01': [0.856, 0.36],
  'bmw-x5-g05': [0.874, 0.38],
};
for (const v of VEHICLES) {
  if (TURN[v.id]) v.turnCircle = TURN[v.id];
  if (SHAPE[v.id]) [v.frontOverhang, v.wheelRadius] = SHAPE[v.id];
}
