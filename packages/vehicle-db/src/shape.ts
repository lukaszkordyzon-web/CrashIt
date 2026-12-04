import type { BodyType } from './models';

/**
 * Normalised side-profile of a body type. x ∈ [0,1] from the rear bumper to the front bumper,
 * z as a fraction of the overall height. The lower body ends at the belt line; the greenhouse
 * (windows + roof) exists where `roof` is above `belt`.
 */
export interface BodyProfile {
  belt: Array<[number, number]>;
  roof: Array<[number, number]>;
  /** Greenhouse width at roof level relative to body width. */
  tumble: number;
  /** Plan-view corner rounding (fraction of length over which width tapers at each end). */
  taperFront: number;
  taperRear: number;
  /** Width reduction at the very ends (0..1). */
  taperAmount: number;
  /** Ground clearance [m] and wheel radius [m]. */
  clearance: number;
  wheelRadius: number;
}

const P = (belt: Array<[number, number]>, roof: Array<[number, number]>, o: Partial<BodyProfile> = {}): BodyProfile => ({
  belt,
  roof,
  tumble: 0.78,
  taperFront: 0.12,
  taperRear: 0.08,
  taperAmount: 0.16,
  clearance: 0.16,
  wheelRadius: 0.31,
  ...o,
});

export const BODY_PROFILES: Record<BodyType, BodyProfile> = {
  city: P(
    [[0, 0.5], [0.04, 0.6], [0.2, 0.62], [0.72, 0.6], [0.92, 0.55], [1, 0.4]],
    [[0.02, 0.6], [0.08, 0.98], [0.5, 1], [0.7, 0.62]],
    { taperFront: 0.14, wheelRadius: 0.29, tumble: 0.8 },
  ),
  hatchback: P(
    [[0, 0.52], [0.04, 0.64], [0.25, 0.65], [0.66, 0.62], [0.9, 0.56], [1, 0.42]],
    [[0.03, 0.64], [0.1, 0.97], [0.5, 1], [0.66, 0.62]],
  ),
  liftback: P(
    [[0, 0.5], [0.05, 0.66], [0.2, 0.66], [0.66, 0.63], [0.9, 0.56], [1, 0.42]],
    [[0.06, 0.66], [0.26, 0.97], [0.5, 1], [0.67, 0.63]],
    { wheelRadius: 0.32 },
  ),
  sedan: P(
    [[0, 0.52], [0.04, 0.68], [0.17, 0.69], [0.27, 0.66], [0.66, 0.63], [0.9, 0.56], [1, 0.42]],
    [[0.17, 0.69], [0.28, 0.97], [0.5, 1], [0.67, 0.63]],
    { wheelRadius: 0.32 },
  ),
  kombi: P(
    [[0, 0.52], [0.03, 0.65], [0.3, 0.65], [0.66, 0.62], [0.9, 0.56], [1, 0.42]],
    [[0.02, 0.65], [0.05, 0.97], [0.48, 1], [0.67, 0.62]],
    { wheelRadius: 0.32 },
  ),
  suv: P(
    [[0, 0.55], [0.03, 0.66], [0.3, 0.66], [0.68, 0.63], [0.9, 0.6], [1, 0.48]],
    [[0.02, 0.66], [0.06, 0.97], [0.5, 1], [0.69, 0.63]],
    { clearance: 0.2, wheelRadius: 0.36, tumble: 0.82, taperAmount: 0.12 },
  ),
  // panel van: one roof line from the rear doors to a raked windscreen, short sloping bonnet
  van: P(
    [[0, 0.5], [0.015, 0.53], [0.885, 0.53], [0.96, 0.47], [1, 0.37]],
    [[0, 0.53], [0.006, 0.97], [0.02, 0.99], [0.72, 0.99], [0.765, 0.95], [0.885, 0.54]],
    { clearance: 0.2, wheelRadius: 0.34, tumble: 0.96, taperAmount: 0.07, taperFront: 0.07, taperRear: 0.02 },
  ),
};

/** Piecewise-linear lookup in a profile curve (clamped; returns −∞ outside a roof curve). */
export function profileAt(curve: Array<[number, number]>, x: number, outside = -Infinity): number {
  if (x < curve[0][0] || x > curve[curve.length - 1][0]) return outside;
  for (let i = 0; i < curve.length - 1; i++) {
    const [x0, z0] = curve[i];
    const [x1, z1] = curve[i + 1];
    if (x >= x0 && x <= x1) return x1 === x0 ? z1 : z0 + ((z1 - z0) * (x - x0)) / (x1 - x0);
  }
  return outside;
}

/** Plan-view width factor at normalised x (rounded corners). */
export function widthFactor(p: BodyProfile, x: number): number {
  const ef = (1 - x) / p.taperFront;
  const er = x / p.taperRear;
  const e = Math.min(ef, er, 1);
  return 1 - p.taperAmount * (1 - Math.sqrt(Math.max(0, 1 - (1 - e) * (1 - e))));
}
