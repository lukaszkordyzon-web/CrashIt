import { computePosterior, ParamSpace, runCem } from '@crashit/cem-solver';
import { createEvalWorker, WorkerPool } from '@crashit/worker';
import { useRef } from 'react';
import { useApp } from '../store';

export interface SolverSettings {
  samples: number;
  maxIter: number;
  seed: number;
  workers: number;
}

export const defaultWorkers = () => Math.max(1, Math.min(16, (navigator.hardwareConcurrency || 4) - 1));

/** CEM coordinator on the main thread; physics evaluated in a Web Worker pool. */
export function useSolver() {
  const abort = useRef<AbortController | null>(null);

  const start = async (s: SolverSettings) => {
    const st0 = useApp.getState();
    const simple = st0.mode === 'simple';
    const scenario = simple ? st0.built?.scenario : st0.scenario;
    const caseAtStart = st0.caseData;
    const { setSolver } = st0;
    if (!scenario) {
      setSolver({ error: 'Opis zdarzenia jest niekompletny.' });
      return;
    }
    if (!scenario.unknowns.length) {
      setSolver({ error: 'Zaznacz co najmniej jeden nieznany parametr.' });
      return;
    }
    const space = new ParamSpace(scenario.unknowns);
    const pool = new WorkerPool(createEvalWorker, s.workers, space.d);
    const ctl = new AbortController();
    abort.current = ctl;
    const t0 = performance.now();
    setSolver({ running: true, history: [], result: null, posterior: null, error: null, elapsed: 0, stale: false });
    try {
      await pool.init(scenario, space.keys);
      const result = await runCem(scenario, pool, {
        samples: s.samples,
        maxIter: s.maxIter,
        seed: s.seed,
        signal: ctl.signal,
        onProgress: (p) => {
          const st = useApp.getState().solver;
          useApp.getState().setSolver({ history: [...st.history, p], elapsed: (performance.now() - t0) / 1000 });
        },
      });
      const posterior = computePosterior(result);
      const app = useApp.getState();
      // Apply the winning scenario (only if the user did not edit the scenario/case meanwhile).
      let stale: boolean;
      if (simple) {
        stale = app.caseData !== caseAtStart;
        if (!stale && result.bestX.length) app.applyCaseSolution(result.bestValues);
      } else {
        stale = app.scenario !== scenario;
        if (!stale && result.bestX.length) app.setScenario({ ...scenario, values: result.bestValues }, true);
      }
      useApp.getState().setSolver({ running: false, result, posterior, elapsed: (performance.now() - t0) / 1000, stale });
      useApp.getState().setTime(-1);
      if (simple && !stale) useApp.getState().setPlaying(true);
    } catch (e) {
      useApp.getState().setSolver({ running: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      pool.terminate();
      abort.current = null;
    }
  };

  const stop = () => abort.current?.abort();
  return { start, stop };
}
