/**
 * Styling of particular models, drawn as outlines on the body: lamps, grilles, light signatures, creases, window line.
 * Own approximations of the proportions (no manufacturer data, no logos), meant to make a car recognisable, not exact.
 * Purely visual: the physics uses the catalogue dimensions only.
 *
 * Outlines on the front and rear are lists of [w, z] in metres: w runs from the centre line outwards and round the corner
 * along the bumper, z is the height above the road; both sides are mirrored. A negative w closes the shape across the centre.
 */
export type Pt = [number, number];
export interface Line {
  pts: Pt[];
  /** Width [m]. */
  t: number;
}
export type Finish = 'gloss' | 'chrome' | 'satin' | 'trim' | 'paint';
export interface Grille {
  poly: Pt[];
  /** Corner radius [m]. */
  r?: number;
  /** Bars: horizontal, vertical, diagonal mesh or none. */
  bars?: 'h' | 'v' | 'mesh';
  pitch?: number;
  /** Bright bars. */
  barFinish?: 'chrome' | 'satin';
  frame?: Finish;
  frameW?: number;
}
export interface Panel {
  poly: Pt[];
  finish: Finish;
  r?: number;
}
export interface Look {
  /** Side view. Heights as a share of the vehicle height, lengths in metres. */
  sil?: {
    hoodN?: number;
    hoodC?: number;
    /** Windscreen base behind the front axle, and its horizontal length. */
    cowl?: number;
    screen?: number;
    /** End of the roof and lower edge of the rear screen: [m from the rear bumper, share of the height]. */
    roofEnd?: Pt;
    deck?: Pt;
    /** Window line: height, rise towards the rear [m]. */
    belt?: number;
    rise?: number;
    tumble?: number;
    /** Roundness of the front in plan [m at the corners]. */
    kf?: number;
    kr?: number;
    haunch?: number;
  };
  win?: {
    /** Rear end of the side windows, metres ahead of the rear axle (− = behind it), and its slant. */
    end?: number;
    slant?: number;
    /** Forward sweep of the lower rear corner (window line kinks up). */
    kink?: number;
    /** Door / quarter pillars: ahead of the rear axle [m]. */
    c?: number;
    trim?: 'chrome' | 'satin';
    trimAll?: boolean;
  };
  /** Side creases: [share of the wheelbase from the rear axle, z] and height of the ridge. */
  creases?: Array<{ pts: Pt[]; a: number }>;
  /** Bonnet creases: half distance at the windscreen and at the nose. */
  hood?: Array<{ y0: number; y1: number; a: number }>;
  head: { poly: Pt[]; r?: number; drl: Line[]; beams: Array<[number, number, number]> };
  grilles: Grille[];
  /** Daytime lights set in the grille. */
  cells?: Line[];
  panels?: Panel[];
  tail: { polys: Pt[][]; r?: number; led: Line[]; rev?: Line[] };
  rearPanels?: Panel[];
  /** Height of the number plates (centre) and badges; null = no badge. */
  plate: [number, number];
  badge: [number | null, number | null];
  /** Height of the plastic at the rear bumper above the road clearance. */
  valance?: number;
  /** Plastic round the arches of an SUV [m]; 0 = painted. */
  cladding?: number;
  rails?: 'trim' | 'chrome' | null;
  wheel: number;
}

const golf7: Look = {
  sil: { hoodN: 0.525, hoodC: 0.67, cowl: 0.33, screen: 0.8, roofEnd: [0.3, 0.95], deck: [0.12, 0.685], belt: 0.616, rise: 0.05, haunch: 0.022 },
  win: { end: -0.03, slant: 0.3 },
  creases: [{ pts: [[-0.3, 0.845], [1.25, 0.775]], a: 0.009 }, { pts: [[0.12, 0.33], [0.86, 0.3]], a: 0.007 }],
  hood: [{ y0: 0.52, y1: 0.36, a: 0.008 }],
  head: {
    poly: [[0.43, 0.612], [0.8, 0.606], [1.06, 0.655], [1.15, 0.735], [0.86, 0.742], [0.47, 0.7]],
    r: 0.02,
    drl: [{ pts: [[0.5, 0.682], [0.5, 0.63], [0.68, 0.627], [0.68, 0.692]], t: 0.012 }, { pts: [[0.72, 0.694], [0.72, 0.628], [0.86, 0.634], [0.9, 0.706]], t: 0.012 }],
    beams: [[0.59, 0.662, 0.026], [0.8, 0.67, 0.026]],
  },
  grilles: [
    { poly: [[-0.1, 0.622], [0.425, 0.622], [0.455, 0.692], [-0.1, 0.692]], r: 0.01, bars: 'h', pitch: 0.03, frame: 'gloss' },
    { poly: [[-0.1, 0.222], [0.5, 0.222], [0.44, 0.4], [-0.1, 0.4]], r: 0.025, bars: 'mesh', pitch: 0.05 },
    { poly: [[0.58, 0.25], [0.86, 0.27], [0.88, 0.36], [0.54, 0.38]], r: 0.02, bars: 'h', pitch: 0.035 },
  ],
  panels: [{ poly: [[-0.1, 0.612], [0.43, 0.612], [0.43, 0.621], [-0.1, 0.621]], finish: 'chrome' }],
  tail: {
    polys: [[[0.4, 0.85], [0.62, 0.838], [0.64, 0.8], [1.0, 0.812], [1.05, 0.985], [0.7, 0.985], [0.44, 0.955]]],
    r: 0.018,
    led: [{ pts: [[0.47, 0.93], [0.47, 0.872], [0.66, 0.868]], t: 0.014 }, { pts: [[0.73, 0.96], [0.73, 0.83], [0.94, 0.838]], t: 0.014 }],
    rev: [{ pts: [[0.52, 0.915], [0.64, 0.92]], t: 0.024 }],
  },
  plate: [0.472, 0.69],
  badge: [0.66, 0.92],
  valance: 0.13,
  wheel: 0,
};

const golf8: Look = {
  ...golf7,
  sil: { hoodN: 0.505, hoodC: 0.665, cowl: 0.34, screen: 0.82, roofEnd: [0.32, 0.945], deck: [0.13, 0.69], belt: 0.618, rise: 0.05, kf: 0.19, haunch: 0.022 },
  creases: [{ pts: [[-0.3, 0.85], [1.25, 0.785]], a: 0.011 }, { pts: [[0.1, 0.35], [0.88, 0.3]], a: 0.008 }],
  hood: [{ y0: 0.5, y1: 0.28, a: 0.009 }],
  head: {
    poly: [[0.4, 0.628], [0.56, 0.604], [0.72, 0.612], [0.88, 0.606], [1.06, 0.66], [1.17, 0.745], [0.9, 0.728], [0.42, 0.672]],
    r: 0.02,
    drl: [{ pts: [[0.42, 0.655], [0.62, 0.68], [0.88, 0.712], [1.08, 0.728]], t: 0.013 }, { pts: [[0.5, 0.626], [0.58, 0.616], [0.7, 0.626]], t: 0.009 }, { pts: [[0.78, 0.63], [0.88, 0.62], [1.0, 0.655]], t: 0.009 }],
    beams: [[0.6, 0.646, 0.02], [0.78, 0.658, 0.022]],
  },
  grilles: [
    { poly: [[-0.1, 0.632], [0.4, 0.632], [0.4, 0.668], [-0.1, 0.668]], r: 0.006, frame: 'gloss', frameW: 0.004 },
    { poly: [[-0.1, 0.2], [0.72, 0.2], [0.86, 0.28], [0.8, 0.4], [0.6, 0.455], [-0.1, 0.455]], r: 0.03, bars: 'mesh', pitch: 0.055, frame: 'gloss' },
  ],
  panels: [{ poly: [[-0.1, 0.658], [0.4, 0.652], [0.4, 0.662], [-0.1, 0.668]], finish: 'chrome' }],
  tail: {
    polys: [[[0.38, 0.87], [0.58, 0.852], [0.66, 0.812], [1.0, 0.82], [1.07, 0.975], [0.7, 0.975], [0.4, 0.945]]],
    r: 0.018,
    led: [{ pts: [[0.42, 0.925], [0.6, 0.93], [0.66, 0.875], [0.44, 0.885]], t: 0.013 }, { pts: [[0.74, 0.95], [0.94, 0.952], [0.92, 0.845], [0.74, 0.845]], t: 0.013 }],
    rev: [{ pts: [[0.78, 0.9], [0.9, 0.9]], t: 0.022 }],
  },
  plate: [0.4, 0.68],
  badge: [0.7, 0.925],
  wheel: 1,
};

const octavia3: Look = {
  sil: { hoodN: 0.535, hoodC: 0.675, cowl: 0.36, screen: 0.8, belt: 0.620, rise: 0.055, haunch: 0.016 },
  win: { end: -0.2, slant: 0.7, c: 0.16, trim: 'chrome' },
  creases: [{ pts: [[-0.35, 0.86], [1.25, 0.785]], a: 0.01 }, { pts: [[0.1, 0.34], [0.88, 0.31]], a: 0.007 }],
  hood: [{ y0: 0.5, y1: 0.42, a: 0.012 }, { y0: 0.16, y1: 0.1, a: 0.007 }],
  head: {
    poly: [[0.53, 0.606], [0.62, 0.575], [0.9, 0.6], [1.08, 0.64], [1.16, 0.738], [0.86, 0.738], [0.535, 0.708]],
    r: 0.012,
    drl: [{ pts: [[0.57, 0.695], [0.58, 0.612], [0.64, 0.594], [0.88, 0.618]], t: 0.013 }, { pts: [[0.76, 0.712], [0.76, 0.628]], t: 0.01 }],
    beams: [[0.67, 0.655, 0.031], [0.85, 0.668, 0.031]],
  },
  grilles: [
    { poly: [[-0.1, 0.506], [0.4, 0.506], [0.49, 0.585], [0.51, 0.705], [-0.1, 0.715]], r: 0.014, bars: 'v', pitch: 0.052, frame: 'chrome', frameW: 0.016 },
    { poly: [[-0.1, 0.215], [0.6, 0.215], [0.55, 0.345], [-0.1, 0.345]], r: 0.02, bars: 'mesh', pitch: 0.05 },
    { poly: [[0.66, 0.255], [0.92, 0.27], [0.9, 0.36], [0.63, 0.35]], r: 0.012, bars: 'h', pitch: 0.035 },
  ],
  tail: {
    polys: [[[0.47, 0.862], [0.6, 0.805], [0.98, 0.79], [1.03, 0.965], [0.5, 0.965]]],
    r: 0.012,
    led: [{ pts: [[0.97, 0.93], [0.6, 0.935], [0.56, 0.878], [0.66, 0.828], [0.95, 0.82]], t: 0.018 }],
    rev: [{ pts: [[0.68, 0.88], [0.9, 0.876]], t: 0.032 }],
  },
  plate: [0.44, 0.75],
  badge: [0.755, 0.97],
  valance: 0.12,
  wheel: 0,
};

const octavia4: Look = {
  ...octavia3,
  sil: { hoodN: 0.525, hoodC: 0.67, cowl: 0.38, screen: 0.84, belt: 0.620, rise: 0.055, kf: 0.18, haunch: 0.02 },
  creases: [{ pts: [[-0.35, 0.87], [1.25, 0.79]], a: 0.012 }, { pts: [[0.1, 0.36], [0.88, 0.3]], a: 0.009 }],
  head: {
    poly: [[0.565, 0.628], [0.7, 0.608], [0.95, 0.63], [1.1, 0.672], [1.19, 0.745], [0.9, 0.738], [0.57, 0.708]],
    r: 0.01,
    drl: [{ pts: [[0.6, 0.65], [0.71, 0.625], [0.94, 0.648], [1.09, 0.69]], t: 0.013 }, { pts: [[0.6, 0.698], [0.61, 0.655]], t: 0.012 }],
    beams: [[0.7, 0.67, 0.024], [0.86, 0.688, 0.024]],
  },
  grilles: [
    { poly: [[-0.1, 0.49], [0.43, 0.49], [0.53, 0.58], [0.555, 0.7], [-0.1, 0.712]], r: 0.012, bars: 'v', pitch: 0.048, frame: 'chrome', frameW: 0.013 },
    { poly: [[-0.1, 0.2], [0.68, 0.2], [0.6, 0.34], [-0.1, 0.34]], r: 0.02, bars: 'mesh', pitch: 0.045 },
    { poly: [[0.75, 0.23], [0.95, 0.27], [0.95, 0.42], [0.86, 0.4]], r: 0.012 },
  ],
  tail: {
    polys: [[[0.4, 0.885], [0.62, 0.838], [1.0, 0.81], [1.07, 0.95], [0.72, 0.965], [0.43, 0.95]]],
    r: 0.01,
    led: [{ pts: [[0.45, 0.928], [0.64, 0.87], [0.67, 0.945]], t: 0.014 }, { pts: [[0.75, 0.94], [0.79, 0.852], [1.0, 0.838]], t: 0.014 }, { pts: [[0.84, 0.94], [0.88, 0.875], [1.02, 0.866]], t: 0.01 }],
    rev: [{ pts: [[0.5, 0.942], [0.62, 0.946]], t: 0.012 }],
  },
  plate: [0.42, 0.76],
  badge: [0.752, null],
  wheel: 1,
};
const estate = (l: Look, rails: Look['rails'], roofEnd: Pt, deck: Pt, end = -0.72, slant = 0.3): Look => ({ ...l, sil: { ...l.sil, roofEnd, deck }, win: { ...l.win, end, slant, c: 0.14 }, rails });

const yaris: Look = {
  sil: { hoodN: 0.52, hoodC: 0.655, cowl: 0.24, screen: 0.78, roofEnd: [0.3, 0.94], deck: [0.12, 0.69], belt: 0.598, rise: 0.085, kf: 0.22, haunch: 0.034 },
  win: { end: 0.0, slant: 0.28, kink: 0.16 },
  creases: [{ pts: [[-0.32, 0.93], [0.25, 0.83], [0.6, 0.79]], a: 0.011 }, { pts: [[0.14, 0.36], [0.5, 0.36], [0.86, 0.45]], a: 0.012 }],
  hood: [{ y0: 0.42, y1: 0.2, a: 0.012 }],
  head: {
    poly: [[0.4, 0.655], [0.62, 0.62], [0.86, 0.622], [1.08, 0.7], [1.3, 0.83], [1.02, 0.802], [0.66, 0.735], [0.42, 0.69]],
    r: 0.02,
    drl: [{ pts: [[0.46, 0.668], [0.63, 0.64], [0.85, 0.642], [1.04, 0.71], [1.18, 0.79]], t: 0.014 }],
    beams: [[0.62, 0.685, 0.026], [0.8, 0.7, 0.03]],
  },
  grilles: [
    { poly: [[-0.1, 0.205], [0.6, 0.205], [0.62, 0.27], [0.42, 0.56], [-0.1, 0.575]], r: 0.03, bars: 'mesh', pitch: 0.048, frame: 'gloss', frameW: 0.018 },
    { poly: [[-0.1, 0.655], [0.38, 0.655], [0.38, 0.676], [-0.1, 0.676]], r: 0.004 },
    { poly: [[0.7, 0.26], [0.94, 0.29], [0.96, 0.46], [0.84, 0.43]], r: 0.02 },
  ],
  tail: {
    polys: [[[0.3, 0.935], [0.56, 0.905], [0.92, 0.87], [1.12, 0.95], [1.2, 1.03], [0.8, 1.0], [0.3, 0.965]]],
    r: 0.014,
    led: [{ pts: [[0.6, 0.935], [0.9, 0.9], [1.06, 0.962]], t: 0.018 }, { pts: [[0.66, 0.97], [0.9, 0.955]], t: 0.01 }],
    rev: [{ pts: [[0.42, 0.945], [0.54, 0.935]], t: 0.016 }],
  },
  rearPanels: [{ poly: [[-0.1, 0.93], [0.3, 0.93], [0.3, 0.97], [-0.1, 0.97]], finish: 'gloss' }],
  plate: [0.42, 0.75],
  badge: [0.72, 0.9],
  valance: 0.2,
  wheel: 4,
};

/** Faceted cells of the front: rhombi whose outer ones are the daytime lights. */
const jewel = (w: number, z: number): Line => ({ pts: [[w - 0.008, z - 0.024], [w + 0.03, z + 0.024]], t: 0.04 });
const tucson: Look = {
  sil: { hoodN: 0.572, hoodC: 0.674, cowl: 0.34, screen: 0.8, roofEnd: [0.34, 0.945], deck: [0.12, 0.66], belt: 0.638, rise: 0.06, kf: 0.19, haunch: 0.03 },
  win: { end: -0.36, slant: 0.35, kink: 0.55, c: 0.12, trim: 'satin' },
  creases: [{ pts: [[-0.32, 0.86], [0.12, 0.93], [0.42, 0.72]], a: 0.017 }, { pts: [[0.3, 0.62], [0.72, 0.93], [1.25, 0.88]], a: 0.017 }, { pts: [[0.16, 0.46], [0.84, 0.42]], a: 0.012 }],
  hood: [{ y0: 0.5, y1: 0.34, a: 0.014 }],
  // the lamps proper sit low in the bumper
  head: {
    poly: [[0.72, 0.5], [0.98, 0.52], [1.02, 0.62], [0.76, 0.64]],
    r: 0.02,
    drl: [],
    beams: [[0.75, 0.572, 0.027], [0.85, 0.576, 0.027]],
  },
  grilles: [
    { poly: [[-0.1, 0.55], [0.5, 0.55], [0.66, 0.66], [1.08, 0.74], [1.16, 0.85], [0.7, 0.865], [-0.1, 0.8]], r: 0.02, bars: 'mesh', pitch: 0.085, frame: 'gloss' },
    { poly: [[-0.1, 0.36], [0.62, 0.36], [0.56, 0.46], [-0.1, 0.46]], r: 0.02, bars: 'h', pitch: 0.036 },
  ],
  cells: [jewel(0.6, 0.79), jewel(0.68, 0.735), jewel(0.77, 0.775), jewel(0.86, 0.795), jewel(0.95, 0.805)],
  panels: [{ poly: [[-0.1, 0.26], [0.5, 0.26], [0.6, 0.33], [-0.1, 0.33]], finish: 'satin', r: 0.02 }],
  tail: {
    polys: [[[-0.1, 0.99], [0.6, 0.99], [0.66, 0.86], [0.78, 0.82], [0.8, 0.88], [0.86, 0.84], [0.98, 0.83], [1.1, 1.03], [0.7, 1.045], [-0.1, 1.03]]],
    r: 0.008,
    led: [{ pts: [[0.72, 1.0], [0.75, 0.85]], t: 0.026 }, { pts: [[0.88, 1.0], [0.94, 0.86]], t: 0.026 }, { pts: [[-0.1, 1.01], [0.98, 1.015]], t: 0.012 }],
  },
  rearPanels: [{ poly: [[-0.1, 0.33], [0.52, 0.33], [0.56, 0.4], [-0.1, 0.4]], finish: 'satin', r: 0.015 }],
  plate: [0.49, 0.8],
  badge: [0.885, null],
  valance: 0.32,
  cladding: 0.055,
  rails: 'trim',
  wheel: 4,
};

const passat: Look = {
  sil: { hoodN: 0.515, hoodC: 0.665, cowl: 0.42, screen: 0.84, belt: 0.620, rise: 0.045, haunch: 0.018 },
  win: { end: 0.02, slant: 0.5, c: 0.17, trim: 'chrome', trimAll: true },
  creases: [{ pts: [[-0.38, 0.855], [1.27, 0.775]], a: 0.013 }, { pts: [[0.1, 0.33], [0.88, 0.3]], a: 0.007 }],
  hood: [{ y0: 0.54, y1: 0.44, a: 0.012 }, { y0: 0.3, y1: 0.2, a: 0.007 }],
  head: {
    poly: [[0.45, 0.592], [0.82, 0.594], [1.06, 0.64], [1.16, 0.728], [0.88, 0.728], [0.45, 0.708]],
    r: 0.012,
    drl: [{ pts: [[0.47, 0.608], [0.82, 0.61], [1.04, 0.655]], t: 0.013 }, { pts: [[0.47, 0.69], [0.62, 0.695]], t: 0.01 }],
    beams: [[0.64, 0.658, 0.026], [0.81, 0.668, 0.026]],
  },
  grilles: [
    { poly: [[-0.1, 0.585], [0.44, 0.585], [0.44, 0.706], [-0.1, 0.712]], r: 0.008, bars: 'h', pitch: 0.031, barFinish: 'chrome', frame: 'chrome', frameW: 0.008 },
    { poly: [[-0.1, 0.215], [0.56, 0.215], [0.5, 0.38], [-0.1, 0.38]], r: 0.02, bars: 'h', pitch: 0.035 },
    { poly: [[0.62, 0.25], [0.93, 0.27], [0.93, 0.35], [0.58, 0.36]], r: 0.012, bars: 'h', pitch: 0.035 },
  ],
  panels: [{ poly: [[0.6, 0.232], [0.96, 0.254], [0.96, 0.264], [0.6, 0.243]], finish: 'chrome' }],
  tail: {
    polys: [[[0.4, 0.85], [0.62, 0.812], [1.02, 0.8], [1.08, 0.935], [0.72, 0.95], [0.4, 0.945]]],
    r: 0.012,
    led: [{ pts: [[0.45, 0.925], [0.45, 0.868], [0.64, 0.836]], t: 0.015 }, { pts: [[0.7, 0.925], [0.7, 0.832], [0.98, 0.824]], t: 0.015 }],
    rev: [{ pts: [[0.5, 0.905], [0.63, 0.9]], t: 0.022 }],
  },
  rearPanels: [{ poly: [[0.4, 0.262], [0.66, 0.268], [0.68, 0.312], [0.42, 0.306]], finish: 'chrome', r: 0.012 }, { poly: [[-0.1, 0.36], [0.72, 0.36], [0.72, 0.37], [-0.1, 0.37]], finish: 'chrome' }],
  plate: [0.47, 0.76],
  badge: [0.665, 0.93],
  valance: 0.16,
  wheel: 1,
};

const a4: Look = {
  sil: { hoodN: 0.52, hoodC: 0.668, cowl: 0.42, screen: 0.86, roofEnd: [1.24, 0.94], deck: [0.6, 0.755], belt: 0.622, rise: 0.04, kf: 0.18, haunch: 0.022 },
  win: { end: -0.12, slant: 0.65, c: 0.17, trim: 'chrome', trimAll: true },
  creases: [{ pts: [[-0.38, 0.845], [0.0, 0.852], [1.0, 0.8], [1.27, 0.745]], a: 0.014 }, { pts: [[0.12, 0.36], [0.88, 0.3]], a: 0.009 }],
  hood: [{ y0: 0.56, y1: 0.5, a: 0.013 }, { y0: 0.3, y1: 0.22, a: 0.007 }],
  head: {
    poly: [[0.565, 0.625], [0.62, 0.588], [0.76, 0.594], [0.84, 0.622], [1.02, 0.63], [1.18, 0.728], [0.9, 0.73], [0.57, 0.695]],
    r: 0.008,
    drl: [{ pts: [[0.6, 0.684], [0.61, 0.632], [0.64, 0.606], [0.76, 0.611], [0.84, 0.64], [1.02, 0.648], [1.11, 0.7]], t: 0.014 }],
    beams: [[0.71, 0.658, 0.026], [0.87, 0.682, 0.024]],
  },
  grilles: [
    { poly: [[-0.1, 0.345], [0.42, 0.345], [0.545, 0.58], [0.49, 0.72], [-0.1, 0.725]], r: 0.014, bars: 'h', pitch: 0.036, frame: 'chrome', frameW: 0.013 },
    { poly: [[-0.1, 0.215], [0.5, 0.215], [0.46, 0.29], [-0.1, 0.29]], r: 0.012, bars: 'mesh', pitch: 0.04 },
    { poly: [[0.62, 0.24], [0.95, 0.27], [0.95, 0.42], [0.86, 0.43], [0.66, 0.33]], r: 0.012, bars: 'mesh', pitch: 0.045, frame: 'gloss' },
  ],
  tail: {
    polys: [[[0.44, 0.872], [0.66, 0.862], [0.7, 0.81], [1.04, 0.8], [1.12, 0.915], [0.78, 0.94], [0.45, 0.94]]],
    r: 0.01,
    led: [{ pts: [[0.48, 0.922], [0.74, 0.922], [0.77, 0.832], [1.02, 0.825]], t: 0.015 }, { pts: [[0.84, 0.915], [0.86, 0.87], [1.04, 0.862]], t: 0.012 }],
    rev: [{ pts: [[0.5, 0.892], [0.64, 0.888]], t: 0.018 }],
  },
  rearPanels: [{ poly: [[0.42, 0.25], [0.62, 0.255], [0.6, 0.305], [0.44, 0.3]], finish: 'chrome', r: 0.012 }],
  plate: [0.44, 0.75],
  badge: [0.655, 0.955],
  valance: 0.16,
  wheel: 0,
};

const a6: Look = {
  ...a4,
  sil: { hoodN: 0.515, hoodC: 0.66, cowl: 0.46, screen: 0.9, roofEnd: [1.3, 0.935], deck: [0.56, 0.755], belt: 0.618, rise: 0.045, kf: 0.18, haunch: 0.032 },
  win: { end: -0.3, slant: 0.75, c: 0.2, trim: 'chrome', trimAll: true },
  creases: [{ pts: [[-0.38, 0.87], [0.0, 0.875], [0.35, 0.845]], a: 0.016 }, { pts: [[0.65, 0.83], [1.0, 0.82], [1.27, 0.75]], a: 0.015 }, { pts: [[0.1, 0.38], [0.88, 0.31]], a: 0.012 }],
  hood: [{ y0: 0.58, y1: 0.52, a: 0.013 }, { y0: 0.34, y1: 0.28, a: 0.009 }],
  head: {
    poly: [[0.63, 0.612], [0.76, 0.592], [1.02, 0.63], [1.2, 0.728], [0.94, 0.725], [0.635, 0.69]],
    r: 0.008,
    drl: [0, 1, 2, 3, 4].map((k): Line => ({ pts: [[0.665 + 0.045 * k, 0.612 + 0.006 * k], [0.668 + 0.045 * k, 0.645 + 0.004 * k]], t: 0.013 })).concat([{ pts: [[0.66, 0.682], [0.93, 0.71], [1.12, 0.715]], t: 0.012 }]),
    beams: [[0.76, 0.668, 0.02], [0.88, 0.684, 0.02]],
  },
  grilles: [
    { poly: [[-0.1, 0.335], [0.46, 0.335], [0.61, 0.56], [0.55, 0.69], [-0.1, 0.7]], r: 0.01, bars: 'h', pitch: 0.036, frame: 'chrome', frameW: 0.012 },
    { poly: [[-0.1, 0.205], [0.54, 0.205], [0.5, 0.28], [-0.1, 0.28]], r: 0.012, bars: 'mesh', pitch: 0.04 },
    { poly: [[0.66, 0.23], [0.98, 0.26], [0.98, 0.45], [0.88, 0.45], [0.68, 0.32]], r: 0.012, bars: 'mesh', pitch: 0.045, frame: 'gloss' },
  ],
  tail: {
    polys: [[[0.42, 0.865], [0.72, 0.82], [1.06, 0.815], [1.13, 0.925], [0.76, 0.945], [0.42, 0.945]]],
    r: 0.008,
    led: [...[0, 1, 2, 3, 4, 5].map((k): Line => ({ pts: [[0.74 + 0.05 * k, 0.925], [0.76 + 0.05 * k, 0.84]], t: 0.018 })), { pts: [[0.46, 0.928], [0.7, 0.928]], t: 0.012 }],
    rev: [{ pts: [[0.5, 0.888], [0.66, 0.876]], t: 0.018 }],
  },
  rearPanels: [{ poly: [[-0.1, 0.905], [0.42, 0.905], [0.42, 0.918], [-0.1, 0.918]], finish: 'chrome' }, { poly: [[0.44, 0.255], [0.7, 0.262], [0.72, 0.31], [0.46, 0.305]], finish: 'chrome', r: 0.01 }],
  plate: [0.42, 0.75],
  badge: [0.63, 0.965],
  wheel: 1,
};

const q3: Look = {
  sil: { hoodN: 0.577, hoodC: 0.684, cowl: 0.33, screen: 0.78, roofEnd: [0.36, 0.95], deck: [0.12, 0.665], belt: 0.643, rise: 0.045, kf: 0.19, haunch: 0.034 },
  win: { end: -0.38, slant: 0.4, c: 0.12, trim: 'satin' },
  creases: [{ pts: [[-0.3, 1.0], [0.0, 1.0], [0.4, 0.955]], a: 0.014 }, { pts: [[0.6, 0.955], [1.0, 0.95], [1.25, 0.89]], a: 0.014 }, { pts: [[0.14, 0.5], [0.86, 0.42]], a: 0.014 }],
  hood: [{ y0: 0.56, y1: 0.5, a: 0.015 }, { y0: 0.32, y1: 0.26, a: 0.009 }],
  head: {
    poly: [[0.62, 0.745], [0.86, 0.722], [1.06, 0.76], [1.18, 0.885], [0.92, 0.888], [0.62, 0.832]],
    r: 0.01,
    drl: [{ pts: [[0.65, 0.822], [0.92, 0.868], [1.1, 0.87]], t: 0.015 }, { pts: [[0.92, 0.868], [0.9, 0.79]], t: 0.011 }],
    beams: [[0.75, 0.785, 0.024], [0.93, 0.812, 0.024]],
  },
  grilles: [
    { poly: [[-0.1, 0.465], [0.42, 0.465], [0.545, 0.57], [0.56, 0.75], [0.46, 0.875], [-0.1, 0.885]], r: 0.012, bars: 'v', pitch: 0.075, barFinish: 'satin', frame: 'satin', frameW: 0.02 },
    { poly: [[-0.1, 0.33], [0.56, 0.33], [0.5, 0.415], [-0.1, 0.415]], r: 0.012, bars: 'mesh', pitch: 0.045 },
    { poly: [[0.66, 0.35], [0.95, 0.37], [1.0, 0.62], [0.88, 0.63], [0.7, 0.5]], r: 0.02, bars: 'mesh', pitch: 0.05, frame: 'gloss', frameW: 0.018 },
  ],
  tail: {
    polys: [[[0.46, 0.975], [0.74, 0.925], [1.0, 0.925], [1.1, 1.045], [0.78, 1.06], [0.46, 1.035]]],
    r: 0.01,
    led: [{ pts: [[0.5, 1.012], [0.76, 1.03], [1.02, 1.025]], t: 0.015 }, { pts: [[0.78, 1.03], [0.78, 0.95], [0.98, 0.95]], t: 0.014 }],
    rev: [{ pts: [[0.54, 0.985], [0.7, 0.968]], t: 0.016 }],
  },
  rearPanels: [{ poly: [[-0.1, 0.33], [0.55, 0.33], [0.58, 0.39], [-0.1, 0.39]], finish: 'satin', r: 0.012 }],
  plate: [0.55, 0.82],
  badge: [0.8, 1.0],
  valance: 0.27,
  cladding: 0.045,
  rails: 'chrome',
  wheel: 0,
};

const q5: Look = {
  ...q3,
  sil: { hoodN: 0.567, hoodC: 0.679, cowl: 0.4, screen: 0.82, roofEnd: [0.38, 0.95], deck: [0.12, 0.665], belt: 0.640, rise: 0.035, kf: 0.18, haunch: 0.03 },
  win: { end: -0.42, slant: 0.42, c: 0.14, trim: 'chrome', trimAll: true },
  creases: [{ pts: [[-0.33, 0.975], [0.0, 1.01], [0.45, 0.955], [1.0, 0.975], [1.25, 0.9]], a: 0.016 }, { pts: [[0.12, 0.47], [0.88, 0.4]], a: 0.012 }],
  head: {
    poly: [[0.58, 0.755], [0.66, 0.722], [0.8, 0.728], [0.88, 0.758], [1.04, 0.768], [1.18, 0.872], [0.92, 0.875], [0.58, 0.838]],
    r: 0.009,
    drl: [{ pts: [[0.61, 0.826], [0.615, 0.765], [0.67, 0.74], [0.8, 0.746], [0.88, 0.775], [1.04, 0.786], [1.12, 0.84]], t: 0.015 }],
    beams: [[0.73, 0.79, 0.027], [0.89, 0.822, 0.025]],
  },
  grilles: [
    { poly: [[-0.1, 0.45], [0.43, 0.45], [0.565, 0.7], [0.5, 0.862], [-0.1, 0.868]], r: 0.014, bars: 'h', pitch: 0.044, frame: 'chrome', frameW: 0.017 },
    { poly: [[-0.1, 0.32], [0.5, 0.32], [0.46, 0.395], [-0.1, 0.395]], r: 0.012, bars: 'mesh', pitch: 0.045 },
    { poly: [[0.64, 0.35], [0.98, 0.38], [0.98, 0.52], [0.86, 0.53], [0.66, 0.44]], r: 0.012, bars: 'h', pitch: 0.04, frame: 'gloss' },
  ],
  tail: {
    polys: [[[0.4, 0.985], [0.66, 0.968], [0.72, 0.915], [1.02, 0.91], [1.1, 1.04], [0.76, 1.062], [0.4, 1.058]]],
    r: 0.01,
    led: [{ pts: [[0.44, 1.04], [0.76, 1.042], [0.78, 0.938], [1.0, 0.934]], t: 0.016 }, { pts: [[0.86, 1.03], [0.87, 0.982], [1.04, 0.976]], t: 0.012 }],
    rev: [{ pts: [[0.48, 1.006], [0.64, 0.996]], t: 0.018 }],
  },
  plate: [0.52, 0.84],
  badge: [0.79, 1.02],
  valance: 0.24,
  cladding: 0.035,
  wheel: 1,
};

const x3: Look = {
  sil: { hoodN: 0.584, hoodC: 0.684, cowl: 0.46, screen: 0.8, roofEnd: [0.36, 0.955], deck: [0.13, 0.67], belt: 0.640, rise: 0.05, kf: 0.17, haunch: 0.03 },
  win: { end: -0.44, slant: 0.3, kink: 0.5, c: 0.14, trim: 'satin', trimAll: true },
  creases: [{ pts: [[-0.33, 0.99], [0.3, 0.965], [1.2, 0.9]], a: 0.014 }, { pts: [[0.12, 0.5], [0.5, 0.41], [0.86, 0.4]], a: 0.013 }],
  hood: [{ y0: 0.52, y1: 0.36, a: 0.016 }, { y0: 0.24, y1: 0.12, a: 0.01 }],
  head: {
    poly: [[0.46, 0.79], [0.6, 0.752], [0.92, 0.758], [1.08, 0.8], [1.19, 0.9], [0.9, 0.905], [0.46, 0.885]],
    r: 0.012,
    drl: [0.61, 0.82].map((w): Line => ({ pts: [[w - 0.05, 0.862], [w - 0.068, 0.82], [w - 0.045, 0.776], [w + 0.045, 0.778], [w + 0.068, 0.824], [w + 0.052, 0.866]], t: 0.013 })),
    beams: [[0.6, 0.822, 0.029], [0.77, 0.826, 0.029]],
  },
  grilles: [
    { poly: [[0.022, 0.64], [0.3, 0.64], [0.375, 0.74], [0.36, 0.868], [0.32, 0.895], [0.022, 0.895]], r: 0.03, bars: 'v', pitch: 0.036, frame: 'chrome', frameW: 0.016 },
    { poly: [[-0.1, 0.33], [0.5, 0.33], [0.6, 0.41], [0.52, 0.5], [-0.1, 0.5]], r: 0.02, bars: 'mesh', pitch: 0.05 },
    { poly: [[0.68, 0.37], [0.96, 0.4], [1.0, 0.56], [0.88, 0.55], [0.7, 0.47]], r: 0.02 },
  ],
  panels: [{ poly: [[-0.1, 0.27], [0.5, 0.27], [0.56, 0.31], [-0.1, 0.31]], finish: 'satin', r: 0.01 }],
  tail: {
    polys: [[[0.4, 1.0], [0.6, 0.965], [0.66, 0.9], [1.0, 0.9], [1.08, 1.06], [0.74, 1.075], [0.41, 1.06]]],
    r: 0.014,
    led: [{ pts: [[0.44, 1.02], [0.66, 1.0], [0.7, 0.925], [0.98, 0.925]], t: 0.022 }],
    rev: [{ pts: [[0.5, 1.045], [0.64, 1.045]], t: 0.016 }],
  },
  rearPanels: [{ poly: [[0.44, 0.33], [0.64, 0.33], [0.64, 0.4], [0.44, 0.4]], finish: 'chrome', r: 0.03 }],
  plate: [0.55, 0.86],
  badge: [0.955, 1.05],
  valance: 0.24,
  cladding: 0.045,
  rails: 'trim',
  wheel: 0,
};

const x5: Look = {
  ...x3,
  sil: { hoodN: 0.590, hoodC: 0.686, cowl: 0.5, screen: 0.82, roofEnd: [0.4, 0.955], deck: [0.14, 0.672], belt: 0.640, rise: 0.045, kf: 0.17, haunch: 0.034 },
  win: { end: -0.5, slant: 0.3, kink: 0.5, c: 0.16, trim: 'satin', trimAll: true },
  creases: [{ pts: [[-0.35, 1.06], [0.0, 1.05], [0.3, 0.98]], a: 0.017 }, { pts: [[0.2, 0.9], [0.7, 0.98], [1.2, 0.95]], a: 0.014 }, { pts: [[0.12, 0.55], [0.5, 0.44], [0.86, 0.43]], a: 0.013 }],
  head: {
    poly: [[0.49, 0.842], [0.64, 0.806], [0.96, 0.808], [1.12, 0.848], [1.24, 0.95], [0.94, 0.95], [0.49, 0.93]],
    r: 0.01,
    drl: [0.66, 0.88].map((w): Line => ({ pts: [[w - 0.075, 0.9], [w - 0.06, 0.826], [w + 0.065, 0.828], [w + 0.08, 0.906]], t: 0.014 })),
    beams: [[0.64, 0.872, 0.026], [0.81, 0.876, 0.026]],
  },
  grilles: [
    { poly: [[0.012, 0.61], [0.32, 0.61], [0.43, 0.73], [0.42, 0.915], [0.37, 0.95], [0.012, 0.95]], r: 0.03, bars: 'v', pitch: 0.042, barFinish: 'satin', frame: 'chrome', frameW: 0.018 },
    { poly: [[-0.1, 0.33], [0.5, 0.33], [0.62, 0.42], [0.54, 0.5], [-0.1, 0.5]], r: 0.02, bars: 'mesh', pitch: 0.055 },
    { poly: [[0.72, 0.36], [1.0, 0.4], [1.02, 0.62], [0.9, 0.62], [0.74, 0.48]], r: 0.02, bars: 'h', pitch: 0.045 },
  ],
  tail: {
    polys: [[[0.38, 1.05], [0.62, 1.03], [0.7, 0.985], [1.04, 0.98], [1.14, 1.09], [0.8, 1.125], [0.38, 1.115]]],
    r: 0.012,
    led: [{ pts: [[0.42, 1.09], [0.72, 1.088], [0.78, 1.008], [1.03, 1.004]], t: 0.022 }],
    rev: [{ pts: [[0.46, 1.063], [0.62, 1.058]], t: 0.014 }],
  },
  rearPanels: [{ poly: [[0.42, 0.34], [0.72, 0.34], [0.72, 0.41], [0.42, 0.41]], finish: 'chrome', r: 0.018 }],
  plate: [0.55, 0.9],
  badge: [1.01, 1.04],
  valance: 0.25,
  wheel: 4,
};

export const LOOKS: Record<string, Look> = {
  'vw-golf-7': golf7,
  'vw-golf-8': golf8,
  'skoda-octavia-3': octavia3,
  'skoda-octavia-3-combi': estate(octavia3, 'trim', [0.28, 0.95], [0.1, 0.69]),
  'skoda-octavia-4': octavia4,
  'skoda-octavia-4-combi': estate(octavia4, 'trim', [0.32, 0.945], [0.1, 0.69]),
  'toyota-yaris-4': yaris,
  'hyundai-tucson-4': tucson,
  'vw-passat-b8': { ...passat, sil: { ...passat.sil, roofEnd: [1.28, 0.94], deck: [0.6, 0.755] }, win: { ...passat.win, end: -0.12, slant: 0.7 } },
  'vw-passat-b8-variant': { ...estate(passat, 'chrome', [0.32, 0.95], [0.1, 0.69]), plate: [0.47, 0.78] },
  'audi-a4-b9': a4,
  'audi-a4-b9-avant': { ...estate(a4, 'chrome', [0.38, 0.945], [0.1, 0.69], -0.7, 0.55), badge: [0.655, 0.93] },
  'audi-a6-c8': a6,
  'audi-a6-c8-avant': { ...estate(a6, 'chrome', [0.46, 0.94], [0.1, 0.69], -0.74, 0.7), badge: [0.63, 0.955] },
  'audi-q3-f3': q3,
  'audi-q5-fy': q5,
  'bmw-x3-g01': x3,
  'bmw-x5-g05': x5,
};

/** Rounded copy of an outline: every corner becomes a short arc. */
export function fillet(p: Pt[], r: number): Pt[] {
  if (!r) return p;
  const out: Pt[] = [];
  p.forEach((b, i) => {
    const a = p[(i + p.length - 1) % p.length];
    const c = p[(i + 1) % p.length];
    const la = Math.hypot(a[0] - b[0], a[1] - b[1]);
    const lc = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const q = Math.min(r, la * 0.45, lc * 0.45);
    const s: Pt = [b[0] + ((a[0] - b[0]) * q) / la, b[1] + ((a[1] - b[1]) * q) / la];
    const e: Pt = [b[0] + ((c[0] - b[0]) * q) / lc, b[1] + ((c[1] - b[1]) * q) / lc];
    for (const t of [0, 0.5, 1]) out.push([(1 - t) ** 2 * s[0] + 2 * t * (1 - t) * b[0] + t * t * e[0], (1 - t) ** 2 * s[1] + 2 * t * (1 - t) * b[1] + t * t * e[1]]);
  });
  return out;
}

export const segDist = (x: number, y: number, a: Pt, b: Pt): number => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
};
/** Signed distance to a closed outline (< 0 inside). */
export function polyDist(p: Pt[], x: number, y: number): number {
  let d = 1e9;
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    d = Math.min(d, segDist(x, y, p[j], p[i]));
    if (p[i][1] > y !== p[j][1] > y && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) inside = !inside;
  }
  return inside ? -d : d;
}
export const lineDist = (l: Line, x: number, y: number): number => {
  let d = 1e9;
  for (let i = 1; i < l.pts.length; i++) d = Math.min(d, segDist(x, y, l.pts[i - 1], l.pts[i]));
  return d - l.t / 2;
};
