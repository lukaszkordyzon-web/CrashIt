/** Smooth sign: z / sqrt(z² + ε²). Odd, C∞, |·| < 1. */
export const sgnEps = (z: number, eps: number): number => z / Math.sqrt(z * z + eps * eps);

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}
