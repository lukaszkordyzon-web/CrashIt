import type { WorkerLike } from './pool';

/** Browser factory for the evaluation worker (bundled by Vite). */
export const createEvalWorker = (): WorkerLike =>
  new Worker(new URL('./eval.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike;
