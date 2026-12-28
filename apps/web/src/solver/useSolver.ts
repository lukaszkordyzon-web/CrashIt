import { computePosterior, OUT, OUT_STRIDE, ParamSpace, runCem } from '@crashit/cem-solver';
import { createEvalWorker, WorkerPool } from '@crashit/worker';
import { useRef } from 'react';
import { getActive, useApp } from '../store';
import { replayStart } from '../playback';
import { type LiveRow, useUi } from '../store-extra';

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
    // a description changed meanwhile: this answer would belong to the old one
    let outdated = false;
    const watch = useApp.subscribe((st) => {
      if (simple && !outdated && st.caseData !== caseAtStart) {
        outdated = true;
        ctl.abort();
      }
    });
    const t0 = performance.now();
    setSolver({ running: true, history: [], result: null, posterior: null, error: null, elapsed: 0, stale: false, settings: { ...s } });
    useUi.getState().clearLive();
    try {
      await pool.init(scenario, space.keys);
      const result = await runCem(scenario, pool, {
        samples: s.samples,
        firstSamples: scenario.rails ? 3 * s.samples : undefined,
        maxIter: s.maxIter,
        seed: s.seed,
        signal: ctl.signal,
        onBatch: (iter, x, out, n) => {
          // a handful of the variants of this batch (and its best one) for the live log
          const d = space.d;
          const pick: number[] = [];
          let best = 0;
          for (let i = 0; i < n; i++) if (out[i * OUT_STRIDE + OUT.J] < out[best * OUT_STRIDE + OUT.J]) best = i;
          const every = Math.max(1, Math.floor(n / 14));
          for (let i = 0; i < n; i += every) pick.push(i);
          pick.push(best);
          const row = (i: number): LiveRow => {
            const o = i * OUT_STRIDE;
            return {
              iter,
              n: i,
              x: Array.from(x.subarray(i * d, i * d + d)),
              J: out[o + OUT.J],
              edef: out[o + OUT.EDEF],
              dv: [out[o + OUT.DV1], out[o + OUT.DV2]],
              rest: [
                { x: out[o + OUT.RX1], y: out[o + OUT.RY1] },
                { x: out[o + OUT.RX2], y: out[o + OUT.RY2] },
              ],
              status: out[o + OUT.STATUS],
              best: i === best,
            };
          };
          useUi.getState().pushLive(pick.map(row));
        },
        onProgress: (p) => {
          const st = useApp.getState().solver;
          useApp.getState().setSolver({ history: [...st.history, p], elapsed: (performance.now() - t0) / 1000 });
        },
      });
      if (outdated || !result.bestX.length) {
        // stopped before the first round was finished: there is nothing to show
        useApp.getState().setSolver({ running: false, elapsed: (performance.now() - t0) / 1000 });
        return;
      }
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
      const shown = getActive();
      useApp.getState().setTime(shown ? replayStart(shown.scenario, shown.outcome) : -1);
      if (simple && !stale) useApp.getState().setPlaying(true);
    } catch (e) {
      useApp.getState().setSolver({ running: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      watch();
      pool.terminate();
      abort.current = null;
    }
  };

  const stop = () => abort.current?.abort();
  return { start, stop };
}
