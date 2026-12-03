/** Right-hand side f(t, s) → ds, writing into `out` (no allocation). */
export type Rhs = (t: number, s: Float64Array, out: Float64Array) => void;

/** Pre-allocated classic RK4 stepper for a fixed state dimension. */
export class Rk4 {
  private readonly k1: Float64Array;
  private readonly k2: Float64Array;
  private readonly k3: Float64Array;
  private readonly k4: Float64Array;
  private readonly tmp: Float64Array;

  constructor(readonly dim: number) {
    this.k1 = new Float64Array(dim);
    this.k2 = new Float64Array(dim);
    this.k3 = new Float64Array(dim);
    this.k4 = new Float64Array(dim);
    this.tmp = new Float64Array(dim);
  }

  /** Advance `s` in place by one step h. */
  step(f: Rhs, t: number, s: Float64Array, h: number): void {
    const { k1, k2, k3, k4, tmp, dim } = this;
    f(t, s, k1);
    for (let i = 0; i < dim; i++) tmp[i] = s[i] + 0.5 * h * k1[i];
    f(t + 0.5 * h, tmp, k2);
    for (let i = 0; i < dim; i++) tmp[i] = s[i] + 0.5 * h * k2[i];
    f(t + 0.5 * h, tmp, k3);
    for (let i = 0; i < dim; i++) tmp[i] = s[i] + h * k3[i];
    f(t + h, tmp, k4);
    const h6 = h / 6;
    for (let i = 0; i < dim; i++) s[i] += h6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
  }
}
