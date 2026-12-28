import type { Marginal } from '@crashit/cem-solver';
import type { Scenario } from '@crashit/physics-core';
import { type SimpleCase, solveItem, type SolveKey } from './case';

export interface SolveAlert {
  key: string;
  text: string;
}
const NAMES: Record<SolveKey, string> = {
  v1: 'prędkość P1',
  v2: 'prędkość P2',
  psi1: 'kierunek P1',
  psi2: 'kierunek P2',
  impact: 'miejsce zderzenia',
  mu: 'przyczepność',
  contact: 'szczegóły zderzenia',
};

/**
 * Signs that something the user gave contradicts the evidence: the solver had to pull it far from the given value, or it
 * is pressed against the end of the allowed range, or the fit is poor while quantities are held fixed. A wrong input can
 * otherwise hide behind a good overall fit.
 */
export function solveAlerts(c: SimpleCase, sc: Scenario, marginals: readonly Marginal[], fit: number): SolveAlert[] {
  const out: SolveAlert[] = [];
  const deg = (r: number) => Math.round(Math.abs(r) * (180 / Math.PI));
  for (const u of sc.unknowns) {
    const m = marginals.find((q) => q.key === u.key);
    if (!m) continue;
    const edge = Math.min(m.q50 - u.lo, u.hi - m.q50) < 0.07 * (u.hi - u.lo);
    if (sc.rails) {
      if ((u.key === 'off1' || u.key === 'off2') && u.prior && Math.abs(m.q50) > 1.3 * u.prior.sigma) {
        const i = u.key === 'off1' ? 0 : 1;
        out.push({ key: u.key, text: `Ślady pasowałyby lepiej, gdyby P${i + 1} jechało ok. ${Math.abs(m.q50).toFixed(1).replace('.', ',')} m bardziej w ${m.q50 > 0 ? 'lewo' : 'prawo'} od narysowanego toru. Popraw tor${c.vehicles[i].pathWidth === 'road' ? '' : ' albo zaznacz przy nim „gdzieś na jezdni”'} i przelicz.` });
      }
      if (u.key.startsWith('psi')) continue;
    }
    if (u.key === 'psi1Off' || u.key === 'psi2Off') {
      if (u.prior && Math.abs(m.q50) > 1.3 * u.prior.sigma)
        out.push({
          key: u.key,
          text: `Ślady nie pasują do podanego kierunku jazdy P${u.key === 'psi1Off' ? 1 : 2}: program odchylił go o ${deg(m.q50)}° w ${m.q50 > 0 ? 'lewo' : 'prawo'}. Sprawdź strzałkę na mapie; jeśli nie masz pewności, zaznacz „tylko ogólny kierunek” i przelicz.`,
        });
    } else if (u.key === 'v1' || u.key === 'v2') {
      if (edge && solveItem(c, u.key).mode === 'range')
        out.push({ key: u.key, text: `Prędkość P${u.key === 'v1' ? 1 : 2} wychodzi na granicy podanego zakresu. Rozszerz zakres i przelicz.` });
    } else if (u.key === 'muRoad' && u.prior && Math.abs(m.q50 - u.prior.mean) > 1.3 * u.prior.sigma)
      out.push({ key: u.key, text: `Ślady wskazują na inną przyczepność (${m.q50.toFixed(2)}) niż przyjęta (${u.prior.mean.toFixed(2)}). Sprawdź nawierzchnię i pogodę.` });
    else if ((u.key === 'impactDx' || u.key === 'impactDy') && edge && !out.some((a) => a.key === 'impact'))
      out.push({ key: 'impact', text: 'Miejsce zderzenia wychodzi na skraju zaznaczonego obszaru. Przesuń punkt albo powiększ obszar i przelicz.' });
  }
  if (sc.rails && fit >= 2 && !out.some((a) => a.key.startsWith('off')))
    out.push({ key: 'rails', text: 'Przy tych torach żadne prędkości nie dają takich śladów. Sprawdź tory, uszkodzenia i miejsca, w których auta stanęły.' });
  const known = (Object.keys(NAMES) as SolveKey[]).filter((k) => solveItem(c, k).mode === 'known');
  if (known.length && fit >= 2) out.push({ key: 'known', text: `Przy ustalonych wartościach (${known.map((k) => NAMES[k]).join(', ')}) ślady nie zgadzają się dobrze. Ustaw którąś na „Szukaj” i porównaj wyniki.` });
  return out;
}
