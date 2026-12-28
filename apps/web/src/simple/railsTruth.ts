import { crushAt, faceLength, type Face } from '@crashit/physics-core';
import { caseVehicleParams, damageEes, emptyCase, SEVERITY, type Severity, type SimpleCase } from './case';
import { type FreeRunView, runFree, setLag } from './freerun';

type P = { x: number; y: number };
export interface Truth {
  paths: [P[], P[]];
  speeds: [number, number];
  lag: number;
  models?: [string, string];
  brakeAt?: [number | null, number | null];
  /** Braking after the impact. */
  after?: 'none' | 'abs';
}

/**
 * Twin experiment for solving along the paths: the full free run (drivers who steer, tyres that slip) makes the accident;
 * the case gets only what would be found at the scene: where the cars stopped, which parts are damaged and how badly.
 */
export function twin(t: Truth): { c: SimpleCase; run: FreeRunView } {
  const c = emptyCase();
  c.vehicles.forEach((v, i) => {
    v.modelId = t.models?.[i] ?? (i ? 'toyota-yaris-4' : 'skoda-octavia-3');
    v.path = t.paths[i];
    v.drive = { speed: t.speeds[i], brakeAt: t.brakeAt?.[i] ?? null, brake: 'abs' };
    v.braking = 'none';
    v.afterImpact = t.after ?? 'none';
  });
  setLag(c, t.lag);
  const run = runFree(c)!;
  if (!run.result.contact) throw new Error('the cars miss each other');
  if (run.outcome.status !== 'OK') throw new Error('the cars are still moving at the end: no rest position');
  const r1 = (x: number) => Math.round(x * 10) / 10;
  c.vehicles.forEach((v, i) => {
    const r = run.outcome.rest[i];
    v.rest = { x: r1(r.x), y: r1(r.y), psi: Math.round(Math.atan2(Math.sin(r.psi), Math.cos(r.psi)) * 20) / 20 };
    const prof = run.outcome.detail!.profile[i];
    const vp = caseVehicleParams(v)!;
    // crush in the thirds of every face, as one would mark it on the wreck
    const seen: Array<{ sum: number; face: Face; z: number[] }> = [];
    let best = { sum: 0, face: 'front' as Face, z: [0, 0, 0] };
    for (const face of ['front', 'rear', 'left', 'right'] as Face[]) {
      const L = faceLength(vp, face);
      const mid = face === 'left' || face === 'right' ? vp.lf + vp.frontOverhang - vp.length / 2 : 0;
      const z = [0, 1, 2].map((k) => [-0.3, 0, 0.3].reduce((m, q) => m + crushAt(prof, face, mid + ((1 - k + q) * L) / 3), 0) / 3);
      const sum = (z[0] + z[1] + z[2]) * L;
      seen.push({ sum, face, z });
      if (sum > best.sum) best = { sum, face, z };
    }
    const marked = (z: number[]) => [0, 1, 2].filter((k) => z[k] > 0.35 * Math.max(...z));
    const zones = marked(best.z);
    const other = Object.fromEntries(seen.filter((q) => q !== best && q.face !== best.face && q.sum > 0.15 * best.sum).map((q) => [q.face, marked(q.z)]));
    let sev: Severity = 'light';
    let err = Infinity;
    for (const s of Object.keys(SEVERITY) as Severity[]) {
      const e = Math.abs(damageEes({ ...v, damage: { face: best.face, zones, severity: s } })! - run.outcome.ees[i]);
      if (e < err) [err, sev] = [e, s];
    }
    v.damage = { face: best.face, zones, severity: sev, ...(Object.keys(other).length ? { other } : {}) };
  });
  c.rails = true;
  return { c, run };
}
