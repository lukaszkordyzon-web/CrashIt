/** Speed before braking from impact speed and documented braking distance (spec §2.8). */
export function speedBeforeBraking(vImpact: number, brakeDistance: number, mu: number, brakeFactor = 1, g = 9.81): number {
  return Math.sqrt(vImpact * vImpact + 2 * brakeFactor * mu * g * brakeDistance);
}
