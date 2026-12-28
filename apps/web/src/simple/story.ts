import { useApp } from '../store';
import { useUi } from '../store-extra';
import type { Ask, SimpleCase, StepId } from './case';
import { freeMissing } from './freerun';
import { missingFor, onRails } from './case';

/**
 * The description of an accident as a list of plain facts: any of them can be opened and set in any order; the program
 * only points at what is still missing. `StepId` stays the stage the map and the saved case know.
 */
type Mode = 'solve' | 'free';

/** Questions in the order they are asked. */
export const ASKS: Record<Mode, Ask[]> = {
  solve: ['place', 'roads', 'weather', 'car0', 'car1', 'impact', 'from0', 'from1', 'rest0', 'rest1', 'damage0', 'damage1', 'more', 'result'],
  free: ['place', 'roads', 'weather', 'car0', 'car1', 'path0', 'path1', 'result'],
};

/** The same list for a case solved along the paths: a path in place of a direction. */
const asksOf = (mode: Mode, c: SimpleCase): Ask[] => (mode === 'solve' && onRails(c) ? ASKS.solve.map((a) => a.replace('from', 'path') as Ask) : ASKS[mode]);

export const stepOfAsk = (a: Ask): StepId =>
  a === 'result' ? 'result' : a === 'place' || a === 'roads' || a === 'weather' ? 'place' : a.startsWith('car') || a.startsWith('damage') ? 'cars' : 'crash';

/** Vehicle a question is about. */
export const carOfAsk = (a: Ask): 0 | 1 | null => (/[01]$/.test(a) ? (Number(a.at(-1)) as 0 | 1) : null);

/** Questions without which nothing can be computed. */
export const required = (a: Ask) => !['place', 'roads', 'weather', 'more', 'result'].includes(a);

/** Is the question settled? The optional ones are once they were seen (or the case was described further before). */
export function answered(a: Ask, c: SimpleCase, seen: readonly Ask[]): boolean {
  if (required(a)) return ![...missingFor(c), ...freeMissing(c)].some((m) => m.ask === a);
  if (a === 'result') return false;
  if (seen.includes(a)) return true;
  const begun = !!c.impact || c.vehicles.some((v) => v.modelId || v.path?.length);
  if (a === 'place') return begun || !!c.roads?.length || !!c.surround;
  return a !== 'more' && begun;
}

/** The nearest thing still missing, looking on from `cur` and then from the beginning. */
export function nextBlank(cur: Ask, c: SimpleCase, mode: Mode): Ask | null {
  const list = asksOf(mode, c);
  const i = list.indexOf(cur);
  return [...list.slice(i + 1), ...list.slice(0, Math.max(0, i))].find((a) => required(a) && !answered(a, c, [])) ?? null;
}

/** After a thing was placed on the map: the next one that a click on the map can place. */
export function nextOnMap(cur: Ask, c: SimpleCase): Ask | null {
  const list: Ask[] = ['impact', 'from0', 'from1', 'rest0', 'rest1'];
  return list.slice(list.indexOf(cur) + 1).find((a) => !answered(a, c, []) && (!a.startsWith('rest') || c.vehicles[carOfAsk(a)!].modelId)) ?? null;
}

/** What is open for editing: the chosen thing, or (after opening a case) the first open one of the stage. */
export function askFor(ask: Ask | null, step: StepId, mode: Mode, c: SimpleCase): Ask {
  // the free run has no stages: everything lies on one board
  if (mode === 'free') return ask && ['roads', 'weather'].includes(ask) ? ask : 'result';
  if (ask && stepOfAsk(ask) === step) return ask;
  const here = asksOf(mode, c).filter((a) => stepOfAsk(a) === step);
  return here.find((a) => !answered(a, c, [])) ?? here[0];
}

export const useAsk = (): Ask => {
  const ask = useUi((s) => s.ask);
  const mode = useUi((s) => s.simMode);
  const step = useApp((s) => s.step);
  const c = useApp((s) => s.caseData);
  return askFor(ask, step, mode, c);
};

/** Go to a question. */
export function go(a: Ask): void {
  const u = useUi.getState();
  const app = useApp.getState();
  const from = askFor(u.ask, app.step, u.simMode, app.caseData);
  const car = carOfAsk(a);
  useUi.setState({ ask: a, seen: [...new Set([...u.seen, from])], ...(car !== null ? { car } : {}), ...(a === 'roads' ? {} : { selRoad: null }) });
  if (u.simMode === 'free') {
    if (a === 'roads') app.setView('2d');
    if (app.step !== 'result') app.setStep('result');
  } else app.setStep(stepOfAsk(a));
}
