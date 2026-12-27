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

export function chooseMode(m: 'solve' | 'free'): void {
  const app = useApp.getState();
  useUi.setState({ pathDraw: null, skidDraw: null, rollDraw: null });
  useUi.getState().setSimMode(m);
  if (m === 'solve') app.setFreeRun(null);
  else if (pathsWithoutImpact(structuredClone(app.caseData))) app.updateCase((c) => void pathsWithoutImpact(c));
}

/** Let the cars go and play what happened. */
export function startFreeRun(): void {
  const app = useApp.getState();
  const r = runFree(app.caseData);
  app.setFreeRun(r);
  if (r) app.setPlaying(true);
}
