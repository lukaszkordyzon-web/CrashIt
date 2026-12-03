import { presetSideImpact } from '@crashit/physics-core';
import { ParamSpace, runCem, SyncEvaluator } from '@crashit/cem-solver';
import { describe, expect, it } from 'vitest';
import { createHandler, type WorkerLike, WorkerPool } from '../src';
import type { WorkerRequest, WorkerResponse } from '../src/protocol';

/** In-process fake worker: async message passing + structured clone, same handler as the real worker. */
class FakeWorker implements WorkerLike {
  onmessage: ((ev: MessageEvent<WorkerResponse>) => void) | null = null;
  private readonly handle = createHandler();
  postMessage(msg: WorkerRequest): void {
    const copy = structuredClone(msg);
    setTimeout(() => this.onmessage?.({ data: this.handle(copy) } as MessageEvent<WorkerResponse>), Math.random() * 3);
  }
  terminate(): void {}
}

describe('WorkerPool', () => {
  it('gives bit-identical CEM results for 1, 3 and 8 workers and the synchronous evaluator', async () => {
    const sc = presetSideImpact();
    const sp = new ParamSpace(sc.unknowns);
    const opts = { samples: 60, maxIter: 4, seed: 3, postRounds: 0 };
    const ref = await runCem(sc, new SyncEvaluator(sc, sp), opts);
    for (const size of [1, 3, 8]) {
      const pool = new WorkerPool(() => new FakeWorker(), size, sp.d);
      await pool.init(sc, sp.keys);
      const res = await runCem(sc, pool, opts);
      expect(res.bestX).toEqual(ref.bestX);
      expect(res.history).toEqual(ref.history);
      pool.terminate();
    }
  });

  it('reports worker errors', async () => {
    const pool = new WorkerPool(() => new FakeWorker(), 2, 1);
    await expect(pool.evaluate(new Float64Array([1, 2]), 2)).rejects.toThrow('not initialised');
  });
});
