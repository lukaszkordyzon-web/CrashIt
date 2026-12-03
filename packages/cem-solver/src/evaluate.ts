import { type ParamValues, type Scenario, simulate } from '@crashit/physics-core';
import { computeCost } from './cost';
import type { ParamSpace } from './parameter-space';

/** Layout of one evaluated sample in the output buffer. */
export const OUT = {
  J: 0,
  EDEF: 1,
  DV1: 2,
  DV2: 3,
  RX1: 4,
  RY1: 5,
  RX2: 6,
  RY2: 7,
  PSI1: 8,
  PSI2: 9,
  STATUS: 10,
} as const;
export const OUT_STRIDE = 11;

export const STATUS_CODE = { OK: 0, NO_CONTACT: 1, JAM: 2, NOT_STOPPED: 3 } as const;

/** Anything able to score a batch of physical parameter vectors (n × d) → n × OUT_STRIDE. */
export interface Evaluator {
  evaluate(xs: Float64Array, n: number): Promise<Float64Array>;
}

/**
 * Pure batch evaluation: identical for the synchronous evaluator, Node CLI and Web Workers.
 * Each sample is independent ⇒ results never depend on how a batch is split.
 */
export function evaluateBatch(sc: Scenario, keys: string[], base: ParamValues, xs: Float64Array, n: number, out: Float64Array, outOff = 0): void {
  const d = keys.length;
  const pv = { ...base } as Record<string, number>;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < d; k++) pv[keys[k]] = xs[i * d + k];
    const o = outOff + i * OUT_STRIDE;
    const p = pv as ParamValues;
    const res = simulate(sc, p);
    const cost = computeCost(sc, p, res);
    out[o + OUT.J] = cost.J;
    out[o + OUT.EDEF] = res.impact.eDef;
    out[o + OUT.DV1] = Math.hypot(res.impact.dv[0].x, res.impact.dv[0].y);
    out[o + OUT.DV2] = Math.hypot(res.impact.dv[1].x, res.impact.dv[1].y);
    out[o + OUT.RX1] = res.rest[0].x;
    out[o + OUT.RY1] = res.rest[0].y;
    out[o + OUT.RX2] = res.rest[1].x;
    out[o + OUT.RY2] = res.rest[1].y;
    out[o + OUT.PSI1] = res.rest[0].psi;
    out[o + OUT.PSI2] = res.rest[1].psi;
    out[o + OUT.STATUS] = STATUS_CODE[res.status];
  }
}

/** Single-threaded evaluator (tests, CLI). */
export class SyncEvaluator implements Evaluator {
  constructor(
    private readonly sc: Scenario,
    private readonly space: ParamSpace,
  ) {}

  async evaluate(xs: Float64Array, n: number): Promise<Float64Array> {
    const out = new Float64Array(n * OUT_STRIDE);
    evaluateBatch(this.sc, this.space.keys, this.sc.values, xs, n, out);
    return out;
  }
}
