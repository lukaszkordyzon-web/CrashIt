import { impactGeometry, NEUTRAL_VALUES } from '@crashit/physics-core';
import { useApp } from '../store';
import { useUi } from '../store-extra';
import { emptyCase, layoutPreview, type Missing, missingFor, onRails, pathHeading, type SimpleCase } from './case';
import { freeMissing, runFree } from './freerun';

/** What is still needed for the chosen way of working. */
export const missingIn = (c: SimpleCase, mode: 'solve' | 'free'): Missing[] => (mode === 'free' ? freeMissing(c) : missingFor(c));

/**
 * The free run knows no impact point: the paths alone say where the cars go. A case described for the reconstruction
 * keeps its meaning: paths that led to the point are drawn up to it, a car that stood there gets a short path (0 km/h).
 */
export function pathsWithoutImpact(c: SimpleCase): boolean {
  const P = c.impact;
  if (!P || onRails(c)) return false;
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

/**
 * Switch between solving along the paths and from a marked impact point. What was already said is carried over: a point
 * and directions become straight paths through it, a path that ended at the point goes on beyond it; and back.
 */
export function setRails(c: SimpleCase, on: boolean): void {
  c.rails = on;
  const P = c.impact;
  c.vehicles.forEach((v) => {
    const pts = v.path ?? [];
    if (on) {
      if (!P) return;
      const near = pts.findIndex((p) => Math.hypot(p.x - P.x, p.y - P.y) < 4);
      if (pts.length && near >= 0 && near < pts.length - 1) return;
      const l = pts.at(-1);
      const h = l && Math.hypot(P.x - l.x, P.y - l.y) > 1 ? Math.atan2(P.y - l.y, P.x - l.x) : pts.length > 1 ? pathHeading(v) : v.heading;
      if (h === null) return;
      const go = (d: number) => ({ x: P.x + d * Math.cos(h), y: P.y + d * Math.sin(h) });
      v.path = [...(pts.length ? pts : [go(-40)]), ...(near < 0 ? [{ ...P }] : []), go(25)];
    } else if (P && pts.length > 1) {
      // only the way up to the point matters there
      let k = 0;
      pts.forEach((p, j) => Math.hypot(p.x - P.x, p.y - P.y) < Math.hypot(pts[k].x - P.x, pts[k].y - P.y) && (k = j));
      const before = pts.slice(0, Math.max(1, k + 1)).filter((p) => Math.hypot(p.x - P.x, p.y - P.y) > 1);
      const l = before.at(-1);
      if (!l) return;
      v.path = before;
      v.heading = Math.atan2(P.y - l.y, P.x - l.x);
    }
  });
}

/** Two cars on crossing paths: something to let go at once and to change. */
export function sampleCars(c: SimpleCase, at: { x: number; y: number } = { x: 0, y: 0 }): void {
  const way: Array<Array<[number, number]>> = [
    [[-35, 0], [0, 0], [25, 0]],
    [[0, -28], [0, 0], [0, 20]],
  ];
  delete c.alone;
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
    if (sample && cars(c) === sample) {
      app.updateCase((q) =>
        q.vehicles.forEach((v) => {
          v.modelId = null;
          delete v.path;
        }),
      );
      app.setStep('place');
    }
    // cars let go along their paths: the reconstruction uses the same paths
    else if (!c.impact && c.vehicles.every((v) => (v.path?.length ?? 0) > 1)) app.updateCase((q) => void (q.rails = true));
    sample = '';
    return;
  }
  app.setStep('result');
  // the second car was given a path for the reconstruction: it is there again
  if (c.alone && c.vehicles[1].path?.length) app.updateCase((q) => void delete q.alone);
  if (!c.impact && !c.vehicles.some((v) => v.path?.length)) {
    const fresh = !c.vehicles.some((v) => v.modelId);
    app.updateCase((q) => sampleCars(q, useUi.getState().mapCenter));
    if (fresh) sample = cars(useApp.getState().caseData);
  } else if (pathsWithoutImpact(structuredClone(c))) app.updateCase((q) => void pathsWithoutImpact(q));
}

/** A new case: straight onto the board, two cars ready to be let go; the reconstruction is one click away. */
export function startNew(): void {
  const app = useApp.getState();
  app.setCase(emptyCase());
  app.setView('2d');
  useUi.setState({ mapCenter: { x: 0, y: 0 } });
  chooseMode('free');
  // nothing to take back yet
  useApp.setState({ firstVisit: false, past: [], future: [] });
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
