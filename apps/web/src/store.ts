import { type CemProgress, type CemResult, type Posterior } from '@crashit/cem-solver';
import { type ParamValues, presetSideImpact, type Scenario, simulate, type SimOutcome } from '@crashit/physics-core';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { buildScenario, emptyCase, type SimpleCase, type StepId } from './simple/case';
import type { FreeRunView } from './simple/freerun';
import { makeRoad } from './simple/roads';

/**
 * Roads keep their computed outline in the case; a case saved by an older version would show the old shapes
 * (corners, roundabouts). Rebuild every road from its control points with the current geometry.
 */
function freshRoads(c: SimpleCase): SimpleCase {
  if (!c.roads?.length) return c;
  return {
    ...c,
    roads: c.roads.map((r) => {
      try {
        const n = makeRoad(r.kind, r.ctrl, r.opts ?? { width: r.strips?.[0]?.width ?? 7, kerb: r.kerb });
        return n ? { ...r, ...n } : r;
      } catch {
        return r;
      }
    }),
  };
}

export type View = '2d' | '3d';
export type Mode = 'simple' | 'expert';

export interface SolverState {
  running: boolean;
  history: CemProgress[];
  result: CemResult | null;
  posterior: Posterior | null;
  error: string | null;
  elapsed: number;
  /** Scenario/case changed after the result was computed. */
  stale: boolean;
  /** Settings of the run that produced the result (for the printed report). */
  settings?: { samples: number; maxIter: number; seed: number; workers: number };
}

export interface Built {
  scenario: Scenario;
  outcome: SimOutcome;
  /** EES implied by the marked damage [m/s]. */
  ees: [number, number];
}

interface AppState {
  mode: Mode;
  // simple mode
  caseData: SimpleCase;
  /** Grows when another case is opened (views start afresh). */
  caseNo: number;
  step: StepId;
  /** Solved parameter values for the case (null = not solved yet). */
  caseValues: ParamValues | null;
  built: Built | null;
  firstVisit: boolean;
  /** Start computing as soon as the result step is shown (example case). */
  autoSolve: boolean;
  // expert mode
  scenario: Scenario;
  outcome: SimOutcome;
  // shared
  view: View;
  time: number;
  playing: boolean;
  solver: SolverState;
  /** Result of letting the vehicles go without the solver (shown instead of the solved case while set). */
  freeRun: FreeRunView | null;
  /** Earlier / undone states of the case (undo, redo). */
  past: SimpleCase[];
  future: SimpleCase[];

  setMode: (m: Mode) => void;
  setStep: (s: StepId) => void;
  setCase: (c: SimpleCase, values?: ParamValues | null) => void;
  updateCase: (fn: (draft: SimpleCase) => void) => void;
  /** Starts the description over; one undo brings the old one back (without its computed result). */
  clearCase: (c: SimpleCase) => void;
  /** Change the case without touching the reconstruction (analysis assumptions, notes). */
  updateCaseMeta: (fn: (draft: SimpleCase) => void) => void;
  applyCaseSolution: (values: ParamValues) => void;
  setFirstVisit: (w: boolean) => void;
  setAutoSolve: (a: boolean) => void;
  setScenario: (sc: Scenario, keepResult?: boolean) => void;
  update: (fn: (draft: Scenario) => void) => void;
  setView: (v: View) => void;
  setTime: (t: number) => void;
  setPlaying: (p: boolean) => void;
  setSolver: (s: Partial<SolverState>) => void;
  setFreeRun: (f: FreeRunView | null) => void;
  undo: () => void;
  redo: () => void;
}

export const RECORD_DT = 0.02;
export const PRE_IMPACT_T = 1.0;
const STORAGE_KEY = 'crashit.case.v1';

const run = (sc: Scenario) => simulate(sc, sc.values, { recordDt: RECORD_DT, dt: Math.min(sc.sim.dt, 0.002) });

function build(c: SimpleCase, values: ParamValues | null): Built | null {
  const b = buildScenario(c, values ?? undefined);
  return b ? { scenario: b.scenario, outcome: run(b.scenario), ees: b.ees } : null;
}

const emptySolver: SolverState = { running: false, history: [], result: null, posterior: null, error: null, elapsed: 0, stale: false };

function loadSaved(): { caseData: SimpleCase; caseValues: ParamValues | null; step: StepId } | null {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Steps of cases saved before the wizard was reduced to four stages. */
const OLD_STEPS: Record<string, StepId> = { roads: 'place', conditions: 'place', vehicles: 'cars', damage: 'cars', impact: 'crash', wrecks: 'crash', traces: 'crash' };
const stepOf = (s: string | undefined): StepId => (s ? (OLD_STEPS[s] ?? (s as StepId)) : 'place');

/** Changes closer together than this [ms] (a drag, typing) are undone as one. */
const UNDO_GAP = 600;
const UNDO_MAX = 60;
let lastEdit = 0;
// every press starts a new step: one click or one whole drag is one undo
if (typeof window !== 'undefined') window.addEventListener('pointerdown', () => (lastEdit = 0), true);

const saved = loadSaved();
const initialCase = saved?.caseData ? freshRoads(saved.caseData) : emptyCase();
const initialExpert = presetSideImpact();

export const useApp = create<AppState>((set, get) => ({
  mode: 'simple',
  caseData: initialCase,
  caseNo: 0,
  step: stepOf(saved?.step),
  caseValues: saved?.caseValues ?? null,
  built: build(initialCase, saved?.caseValues ?? null),
  firstVisit: !saved,
  autoSolve: false,
  scenario: initialExpert,
  outcome: run(initialExpert),
  view: '2d',
  time: -PRE_IMPACT_T,
  playing: false,
  solver: emptySolver,
  freeRun: null,
  past: [],
  future: [],

  setMode: (mode) => {
    const st = get();
    if (st.freeRun) set({ freeRun: null });
    if (mode === 'expert' && st.built) {
      set({ mode, scenario: st.built.scenario, outcome: st.built.outcome });
    } else set({ mode });
  },
  // describing the place and the collision happens on the map
  setStep: (step) => set(step === 'place' || step === 'crash' ? { step, view: '2d' } : { step }),
  setCase: (c0, values = null) => {
    const c = freshRoads(c0);
    lastEdit = 0;
    set({ caseData: c, caseNo: get().caseNo + 1, caseValues: values, built: build(c, values), solver: emptySolver, freeRun: null, time: -PRE_IMPACT_T, playing: false, past: [], future: [] });
  },
  clearCase: (c) => {
    const st = get();
    st.setCase(c);
    set({ past: [...st.past, st.caseData].slice(-UNDO_MAX), autoSolve: false });
  },
  updateCase: (fn) => {
    const c = structuredClone(get().caseData);
    fn(c);
    const st = get();
    const now = Date.now();
    const joined = now - lastEdit < UNDO_GAP && st.past.length > 0 && !st.future.length;
    lastEdit = now;
    set({
      past: joined ? st.past : [...st.past, st.caseData].slice(-UNDO_MAX),
      future: [],
      caseData: c,
      built: build(c, st.caseValues),
      solver: st.solver.result ? { ...st.solver, stale: true } : st.solver,
      freeRun: null,
    });
  },
  undo: () => {
    const st = get();
    const c = st.past[st.past.length - 1];
    if (!c) return;
    lastEdit = 0;
    set({ past: st.past.slice(0, -1), future: [st.caseData, ...st.future], caseData: c, built: build(c, st.caseValues), solver: st.solver.result ? { ...st.solver, stale: true } : st.solver, freeRun: null });
  },
  redo: () => {
    const st = get();
    const c = st.future[0];
    if (!c) return;
    lastEdit = 0;
    set({ past: [...st.past, st.caseData], future: st.future.slice(1), caseData: c, built: build(c, st.caseValues), solver: st.solver.result ? { ...st.solver, stale: true } : st.solver, freeRun: null });
  },
  updateCaseMeta: (fn) => {
    const c = structuredClone(get().caseData);
    fn(c);
    set({ caseData: c });
  },
  applyCaseSolution: (values) => {
    const c = get().caseData;
    set({ caseValues: values, built: build(c, values), freeRun: null, time: -PRE_IMPACT_T });
  },
  setFirstVisit: (firstVisit) => set({ firstVisit }),
  setAutoSolve: (autoSolve) => set({ autoSolve }),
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
  setFreeRun: (freeRun) => set({ freeRun, playing: false, time: freeRun ? Math.min(-0.5, freeRun.outcome.pre?.[0]?.t ?? -PRE_IMPACT_T) : -PRE_IMPACT_T }),
}));

// Autosave the user's case in the browser.
useApp.subscribe((st, prev) => {
  if (st.caseData !== prev.caseData || st.caseValues !== prev.caseValues || st.step !== prev.step) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ caseData: st.caseData, caseValues: st.caseValues, step: st.step }));
    } catch {
      /* storage unavailable */
    }
  }
});

/** Scenario/outcome currently shown (simple: built from the case; expert: edited scenario). */
export function useActive(): { scenario: Scenario; outcome: SimOutcome } | null {
  const mode = useApp((s) => s.mode);
  const built = useApp((s) => s.built);
  const scenario = useApp((s) => s.scenario);
  const outcome = useApp((s) => s.outcome);
  const free = useApp((s) => s.freeRun);
  return mode === 'simple' ? (free ?? built) : { scenario, outcome };
}

export function getActive(): { scenario: Scenario; outcome: SimOutcome } | null {
  const s = useApp.getState();
  return s.mode === 'simple' ? (s.freeRun ?? s.built) : { scenario: s.scenario, outcome: s.outcome };
}

/** Whether the (simple-mode) case has a computed solution to replay. */
export const hasSolution = (s: Omit<AppState, 'time'>) => (s.mode === 'expert' ? true : !!s.freeRun || (!!s.caseValues && !!s.built));

/** The picture goes on for a moment after the cars have stopped: the bodies settle on their springs. */
export const SETTLE_T = 1.2;
/** A hard impact is shown at least this long: parts thrown off are still tumbling when the cars already stand. */
const PARTS_T = 3.6;
/** End of the replay [s after the impact]. */
export const replayEnd = (o: SimOutcome) => {
  const tr = o.post?.trajectory;
  return tr && tr.length ? Math.max(tr[tr.length - 1].t + SETTLE_T, o.energy[0] + o.energy[1] > 60e3 ? PARTS_T : 0) : 0;
};

/** The whole state except the replay time: a component using it is not redrawn in every frame of the replay. */
export const useStill = (): Omit<AppState, 'time'> =>
  useApp(
    useShallow((s) => {
      const { time: _, ...rest } = s;
      return rest;
    }),
  );
