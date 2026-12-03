import type { VehicleParams } from './vehicle';

export type WheelMode = 'rolling' | 'braked' | 'locked';

export interface WheelConfig {
  mode: WheelMode;
  /** Braking demand k_b ∈ [0,1] as a fraction of μN (mode 'braked'). */
  brakeFactor: number;
  /** Steering angle δ [rad]. */
  steer: number;
  /** Multiplier on road μ for this wheel (e.g. >1 for a gouging damaged wheel). */
  muFactor: number;
}

/** Wheel order: FL, FR, RL, RR. */
export const WHEEL_NAMES = ['FL', 'FR', 'RL', 'RR'] as const;

export const wheel = (mode: WheelMode, brakeFactor = 0.8, steer = 0, muFactor = 1): WheelConfig => ({
  mode,
  brakeFactor,
  steer,
  muFactor,
});

export const allWheels = (mode: WheelMode, brakeFactor = 0.8): WheelConfig[] =>
  [0, 1, 2, 3].map(() => wheel(mode, brakeFactor));

/** Wheel contact positions (a_j, b_j) in body frame. */
export function wheelPositions(v: VehicleParams): Array<{ a: number; b: number }> {
  const h = v.track / 2;
  return [
    { a: v.lf, b: h },
    { a: v.lf, b: -h },
    { a: -v.lr, b: h },
    { a: -v.lr, b: -h },
  ];
}

/** Static normal loads [N] per wheel (FL, FR, RL, RR). */
export function staticNormalLoads(v: VehicleParams, g = 9.81): number[] {
  const L = v.lf + v.lr;
  const front = (v.mass * g * v.lr) / (2 * L);
  const rear = (v.mass * g * v.lf) / (2 * L);
  return [front, front, rear, rear];
}
