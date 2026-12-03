import type { Scenario } from '@crashit/physics-core';

/** Main thread → worker. */
export type WorkerRequest =
  | { type: 'init'; scenario: Scenario; keys: string[] }
  | { type: 'eval'; id: number; xs: Float64Array; n: number };

/** Worker → main thread. */
export type WorkerResponse =
  | { type: 'ready' }
  | { type: 'result'; id: number; out: Float64Array }
  | { type: 'error'; id: number; message: string };
