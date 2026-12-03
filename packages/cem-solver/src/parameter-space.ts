import { PARAM_META, type ParamKey, type ParamSpec, type ParamValues } from '@crashit/physics-core';

const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));

/**
 * Box-constrained parameter space with logistic transform x = lo + (hi−lo)·σ(z).
 * CEM works in unbounded z; reports are made in physical x.
 */
export class ParamSpace {
  readonly d: number;
  readonly keys: ParamKey[];
  readonly lo: Float64Array;
  readonly hi: Float64Array;

  constructor(readonly specs: ParamSpec[]) {
    this.d = specs.length;
    this.keys = specs.map((s) => s.key);
    this.lo = Float64Array.from(specs.map((s) => s.lo));
    this.hi = Float64Array.from(specs.map((s) => s.hi));
    specs.forEach((s) => {
      if (!(s.hi > s.lo)) throw new Error(`ParamSpace: invalid bounds for ${s.key}`);
    });
  }

  toX(z: ArrayLike<number>, out: Float64Array, zOff = 0, xOff = 0): void {
    for (let k = 0; k < this.d; k++) {
      out[xOff + k] = this.lo[k] + (this.hi[k] - this.lo[k]) * sigmoid(z[zOff + k]);
    }
  }

  toZ(x: ArrayLike<number>): Float64Array {
    const z = new Float64Array(this.d);
    for (let k = 0; k < this.d; k++) {
      const p = Math.min(1 - 1e-9, Math.max(1e-9, (x[k] - this.lo[k]) / (this.hi[k] - this.lo[k])));
      z[k] = Math.log(p / (1 - p));
    }
    return z;
  }

  /** log |dx/dz| (Jacobian of the transform). */
  logJacobian(z: ArrayLike<number>, zOff = 0): number {
    let s = 0;
    for (let k = 0; k < this.d; k++) {
      const p = sigmoid(z[zOff + k]);
      s += Math.log((this.hi[k] - this.lo[k]) * p * (1 - p) + 1e-300);
    }
    return s;
  }

  /** Merge a physical vector into a full ParamValues record. */
  apply(base: ParamValues, x: ArrayLike<number>, off = 0): ParamValues {
    const pv = { ...base };
    for (let k = 0; k < this.d; k++) pv[this.keys[k]] = x[off + k];
    return pv;
  }

  label(k: number): string {
    return PARAM_META[this.keys[k]].label;
  }
}
