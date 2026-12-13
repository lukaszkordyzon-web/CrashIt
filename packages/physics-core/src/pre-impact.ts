/**
 * Speed before braking from impact speed and documented braking distance (spec §2.8).
 * The marks show full deceleration a = k_b·μ·g; before them the deceleration builds up linearly over tBuild
 * (≈ 0.15–0.3 s for a passenger car), which takes a further a·tBuild/2 off the speed.
 */
export function speedBeforeBraking(vImpact: number, brakeDistance: number, mu: number, brakeFactor = 1, g = 9.81, tBuild = 0): number {
  const a = brakeFactor * mu * g;
  return Math.sqrt(vImpact * vImpact + 2 * a * brakeDistance) + 0.5 * a * tBuild;
}

/** Deceleration build-up time of a passenger car's brakes [s] (typical 0.15–0.3 s). */
export const BRAKE_BUILD_UP = 0.2;
