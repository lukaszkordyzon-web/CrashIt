const TWO_PI = 2 * Math.PI;

/** Wrap an angle to (−π, π]. */
export function wrapToPi(a: number): number {
  let r = (a + Math.PI) % TWO_PI;
  if (r < 0) r += TWO_PI;
  r -= Math.PI;
  return r === -Math.PI ? Math.PI : r;
}

export const deg = (rad: number): number => (rad * 180) / Math.PI;
export const rad = (degrees: number): number => (degrees * Math.PI) / 180;
export const kmh = (ms: number): number => ms * 3.6;
export const ms = (kmhValue: number): number => kmhValue / 3.6;

/**
 * PDOF "from" angle (rad, CCW from the vehicle's forward axis; 0 = force from the front)
 * → SAE clock hour in [0.5, 12.5): 12 = frontal, 9 = from the left, 3 = from the right, 6 = rear.
 */
export function pdofToClock(pdofRad: number): number {
  let h = 12 - deg(wrapToPi(pdofRad)) / 30;
  while (h <= 0.5) h += 12;
  while (h > 12.5) h -= 12;
  return h;
}

export function clockToPdof(hour: number): number {
  return wrapToPi(rad((12 - hour) * 30));
}
