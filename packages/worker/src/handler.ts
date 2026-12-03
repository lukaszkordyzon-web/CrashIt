import type { Scenario } from '@crashit/physics-core';
import { evaluateBatch, OUT_STRIDE } from '@crashit/cem-solver';
import type { WorkerRequest, WorkerResponse } from './protocol';

/** Pure message handler (testable without a Worker). Keeps the scenario between messages. */
export function createHandler(): (msg: WorkerRequest) => WorkerResponse {
  let scenario: Scenario | null = null;
  let keys: string[] = [];
  return (msg) => {
    if (msg.type === 'init') {
      scenario = msg.scenario;
      keys = msg.keys;
      return { type: 'ready' };
    }
    try {
      if (!scenario) throw new Error('worker not initialised');
      const out = new Float64Array(msg.n * OUT_STRIDE);
      evaluateBatch(scenario, keys, scenario.values, msg.xs, msg.n, out);
      return { type: 'result', id: msg.id, out };
    } catch (e) {
      return { type: 'error', id: msg.id, message: e instanceof Error ? e.message : String(e) };
    }
  };
}
