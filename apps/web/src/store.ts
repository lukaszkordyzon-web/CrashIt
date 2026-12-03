import { type CemProgress, type CemResult, type Posterior } from '@crashit/cem-solver';
import { presetSideImpact, type Scenario, simulate, type SimOutcome } from '@crashit/physics-core';
import { create } from 'zustand';

export type View = '2d' | '3d';

export interface SolverState {
  running: boolean;
  history: CemProgress[];
  result: CemResult | null;
  posterior: Posterior | null;
  error: string | null;
  elapsed: number;
  /** Scenario changed after the result was computed. */
  stale: boolean;
}

interface AppState {
  scenario: Scenario;
  outcome: SimOutcome;
  view: View;
  time: number;
  playing: boolean;
  solver: SolverState;
  setScenario: (sc: Scenario, keepResult?: boolean) => void;
  update: (fn: (draft: Scenario) => void) => void;
  setView: (v: View) => void;
  setTime: (t: number) => void;
  setPlaying: (p: boolean) => void;
  setSolver: (s: Partial<SolverState>) => void;
}

export const RECORD_DT = 0.02;
export const PRE_IMPACT_T = 1.0;

const run = (sc: Scenario) => simulate(sc, sc.values, { recordDt: RECORD_DT, dt: Math.min(sc.sim.dt, 0.002) });

const emptySolver: SolverState = { running: false, history: [], result: null, posterior: null, error: null, elapsed: 0, stale: false };

const initial = presetSideImpact();

export const useApp = create<AppState>((set, get) => ({
  scenario: initial,
  outcome: run(initial),
  view: '2d',
  time: -PRE_IMPACT_T,
  playing: false,
  solver: emptySolver,
  setScenario: (sc, keepResult = false) =>
    set({
      scenario: sc,
      outcome: run(sc),
      solver: keepResult ? get().solver : emptySolver,
    }),
  update: (fn) => {
    const sc = structuredClone(get().scenario);
    fn(sc);
    const solver = get().solver;
    set({ scenario: sc, outcome: run(sc), solver: solver.result ? { ...solver, stale: true } : solver });
  },
  setView: (view) => set({ view }),
  setTime: (time) => set({ time }),
  setPlaying: (playing) => set({ playing }),
  setSolver: (s) => set({ solver: { ...get().solver, ...s } }),
}));

/** Total replay duration [s] (after impact). */
export const replayEnd = (o: SimOutcome) => {
  const tr = o.post?.trajectory;
  return tr && tr.length ? tr[tr.length - 1].t : 0;
};
