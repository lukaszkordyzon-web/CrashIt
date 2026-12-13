/**
 * CRASH3 crush energy for a profile of N equally spaced crush depths C_1..C_N over width L.
 * E = (1 + tan²α) Σ Δ [A (C_k+C_{k+1})/2 + B/2 (C_k² + C_k C_{k+1} + C_{k+1}²)/3 + G],  G = A²/(2B).
 * @param alpha angle between PDOF and the damaged face normal (clamped to ±45°)
 */
export function crash3Energy(profile: number[], width: number, A: number, B: number, alpha = 0): number {
  if (profile.length < 2) throw new Error('crash3Energy: need at least 2 crush measurements');
  const G = (A * A) / (2 * B);
  const delta = width / (profile.length - 1);
  let E = 0;
  for (let k = 0; k < profile.length - 1; k++) {
    const c0 = Math.max(0, profile[k]);
    const c1 = Math.max(0, profile[k + 1]);
    E += delta * (A * 0.5 * (c0 + c1) + (B / 2) * ((c0 * c0 + c0 * c1 + c1 * c1) / 3) + G);
  }
  return E * pdofCorrection(alpha);
}

export function pdofCorrection(alpha: number): number {
  const a = Math.min(Math.abs(alpha), Math.PI / 4);
  const t = Math.tan(a);
  return 1 + t * t;
}

/** Inverse for uniform crush: C̄ = (sqrt(2 B E / (L (1+tan²α))) − A) / B, clamped at 0. */
export function uniformCrushFromEnergy(E: number, width: number, A: number, B: number, alpha = 0): number {
  const e = Math.max(0, E) / (width * pdofCorrection(alpha));
  return Math.max(0, (Math.sqrt(2 * B * e) - A) / B);
}

/** EES [m/s] from energy [J] and mass [kg]. */
export const eesFromEnergy = (E: number, mass: number): number => Math.sqrt((2 * Math.max(0, E)) / mass);
export const energyFromEes = (ees: number, mass: number): number => 0.5 * mass * ees * ees;

/**
 * Split total deformation energy between two vehicles modelled as springs in series
 * (equal force ⇒ E_i ∝ 1/k_i). k_i ≈ B_i·L_i.
 */
export function splitEnergy(eDef: number, k1: number, k2: number): [number, number] {
  const c1 = 1 / k1;
  const c2 = 1 / k2;
  return [(eDef * c1) / (c1 + c2), (eDef * c2) / (c1 + c2)];
}

/** Stations C1..Cn of a measured crush profile: equally spaced over width L around centre s0, C1 at the + end. */
export function crushStations(center: number, width: number, n = 6): number[] {
  return Array.from({ length: n }, (_, k) => center + width / 2 - (k * width) / (n - 1));
}

/**
 * Permanent crush of a simulated outline at coordinate s along a face (linear between the element centres; 0 beyond
 * the face). elements: the detailed structure model's crush profile of one vehicle.
 */
export function crushAt(elements: ReadonlyArray<{ face: string; s: number; crush: number }>, face: string, s: number): number {
  const es = elements.filter((e) => e.face === face).sort((a, b) => a.s - b.s);
  if (!es.length || s < es[0].s - 0.05 || s > es[es.length - 1].s + 0.05) return 0;
  if (s <= es[0].s) return es[0].crush;
  for (let k = 1; k < es.length; k++)
    if (s <= es[k].s) {
      const f = (s - es[k - 1].s) / (es[k].s - es[k - 1].s || 1);
      return es[k - 1].crush + f * (es[k].crush - es[k - 1].crush);
    }
  return es[es.length - 1].crush;
}
