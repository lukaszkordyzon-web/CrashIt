import { impactGeometry, NEUTRAL_VALUES } from '@crashit/physics-core';
import { useApp } from '../store';
import { useUi } from '../store-extra';
import { layoutPreview, type Missing, missingFor, type SimpleCase } from './case';
import { freeMissing, runFree } from './freerun';

/** What is still needed for the chosen way of working. */
export const missingIn = (c: SimpleCase, mode: 'solve' | 'free'): Missing[] => (mode === 'free' ? freeMissing(c) : missingFor(c));

/**
 * The free run knows no impact point: the paths alone say where the cars go. A case described for the reconstruction
 * keeps its meaning: paths that led to the point are drawn up to it, a car that stood there gets a short path (0 km/h).
 */
export function pathsWithoutImpact(c: SimpleCase): boolean {
  const P = c.impact;
  if (!P) return false;
  let changed = false;
  const lay = layoutPreview(c);
  const poi = lay ? impactGeometry({ vehicles: lay.vehicles, layout: lay.layout, poi: [], contact: { point: P, angle: 0 } } as never, NEUTRAL_VALUES as never).poi : null;
  c.vehicles.forEach((v, i) => {
    const pts = v.path ?? [];
    const l = pts[pts.length - 1];
    if (v.stationary && pts.length < 2 && poi) {
      const p = poi[i];
      v.path = [0, 6].map((d) => ({ x: p.x + d * Math.cos(p.psi), y: p.y + d * Math.sin(p.psi) }));
      v.drive = { speed: 0, brakeAt: null, brake: 'abs' };
      changed = true;
    } else if (l && !v.stationary && Math.hypot(l.x - P.x, l.y - P.y) > 1) {
      v.path = [...pts, { ...P }];
      changed = true;
    }
  });
  return changed;
}

/** Two cars on crossing paths: something to let go at once and to change. */
export function sampleCars(c: SimpleCase, at: { x: number; y: number } = { x: 0, y: 0 }): void {
  const way: Array<Array<[number, number]>> = [
    [[-35, 0], [0, 0], [25, 0]],
    [[0, -28], [0, 0], [0, 20]],
  ];
  c.vehicles.forEach((v, i) => {
    v.modelId ??= i ? 'toyota-yaris-4' : 'skoda-octavia-3';
    v.path = way[i].map(([x, y]) => ({ x: x + Math.round(at.x), y: y + Math.round(at.y) }));
  });
}

/** Cars still exactly as `sampleCars` put them (JSON); they are no answers for the reconstruction. */
let sample = '';
const cars = (c: SimpleCase) => JSON.stringify(c.vehicles.map((v) => [v.modelId, v.path]));

export function chooseMode(m: 'solve' | 'free'): void {
  const app = useApp.getState();
  const c = app.caseData;
  useUi.setState({ pathDraw: null, skidDraw: null, rollDraw: null, ask: m === 'free' ? 'result' : null });
  useUi.getState().setSimMode(m);
  if (m === 'solve') {
    app.setFreeRun(null);
    if (sample && cars(c) === sample)
      app.updateCase((q) =>
        q.vehicles.forEach((v) => {
          v.modelId = null;
          delete v.path;
        }),
      );
    sample = '';
    return;
  }
  app.setStep('result');
  if (!c.impact && !c.vehicles.some((v) => v.path?.length)) {
    const fresh = !c.vehicles.some((v) => v.modelId);
    app.updateCase((q) => sampleCars(q, useUi.getState().mapCenter));
    if (fresh) sample = cars(useApp.getState().caseData);
  } else if (pathsWithoutImpact(structuredClone(c))) app.updateCase((q) => void pathsWithoutImpact(q));
}

/** Compute the free run for the present settings; the cars wait at the start. */
export function refreshFreeRun(): boolean {
  const app = useApp.getState();
  const r = runFree(app.caseData);
  if (r) app.setFreeRun(r);
  return !!r;
}

/** Let the cars go and play what happened. */
export function startFreeRun(): void {
  const app = useApp.getState();
  const r = app.freeRun ?? runFree(app.caseData);
  app.setFreeRun(r);
  if (r) app.setPlaying(true);
}
