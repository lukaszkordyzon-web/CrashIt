import { useApp } from '../store';
import { useUi } from '../store-extra';
import type { Ask, SimpleCase, StepId } from './case';
import { freeMissing } from './freerun';
import { missingFor } from './case';

/**
 * The description of an accident as a story: the program asks one plain question at a time and every answer becomes a
 * phrase of the story, which can be clicked to change it. `StepId` stays the stage the map and the saved case know.
 */
type Mode = 'solve' | 'free';

/** Questions in the order they are asked. */
export const ASKS: Record<Mode, Ask[]> = {
  solve: ['place', 'roads', 'weather', 'car0', 'car1', 'impact', 'from0', 'from1', 'rest0', 'rest1', 'damage0', 'damage1', 'more', 'result'],
  free: ['place', 'roads', 'weather', 'car0', 'car1', 'path0', 'path1', 'result'],
};

export const stepOfAsk = (a: Ask): StepId =>
  a === 'result' ? 'result' : a === 'place' || a === 'roads' || a === 'weather' || a === 'goal' ? 'place' : a.startsWith('car') || a.startsWith('damage') ? 'cars' : 'crash';

/** Vehicle a question is about. */
export const carOfAsk = (a: Ask): 0 | 1 | null => (/[01]$/.test(a) ? (Number(a.at(-1)) as 0 | 1) : null);

/** Questions without which nothing can be computed. */
const required = (a: Ask) => !['goal', 'place', 'roads', 'weather', 'more', 'result'].includes(a);

/** Is the question settled? The optional ones are once they were seen (or the case was described further before). */
export function answered(a: Ask, c: SimpleCase, seen: readonly Ask[]): boolean {
  if (required(a)) return ![...missingFor(c), ...freeMissing(c)].some((m) => m.ask === a);
  if (a === 'result') return false;
  if (seen.includes(a)) return true;
  const begun = !!c.impact || c.vehicles.some((v) => v.modelId || v.path?.length);
  if (a === 'place') return begun || !!c.roads?.length || !!c.surround;
  return a !== 'more' && begun;
}

/** Where to go after the question `cur`: on to the next open one, then to those skipped before, at last to the result. */
export function nextAsk(cur: Ask, c: SimpleCase, mode: Mode, seen: readonly Ask[]): Ask {
  const list = ASKS[mode];
  const i = list.indexOf(cur);
  const open = (a: Ask) => a !== cur && a !== 'result' && !answered(a, c, seen);
  return list.slice(i + 1).find(open) ?? list.slice(0, Math.max(0, i)).find((a) => required(a) && open(a)) ?? 'result';
}

/** The question on the screen: the chosen one, or (after opening a case) the first open one of the stage. */
export function askFor(ask: Ask | null, step: StepId, mode: Mode, c: SimpleCase): Ask {
  if (ask && stepOfAsk(ask) === step && (ask === 'goal' || ASKS[mode].includes(ask))) return ask;
  const here = ASKS[mode].filter((a) => stepOfAsk(a) === step);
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
  app.setStep(stepOfAsk(a));
}
