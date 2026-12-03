import { type Pose, preImpactStates, type Scenario, type SimOutcome, wheelPositions, type VehicleParams } from '@crashit/physics-core';

/** Poses of both vehicles at replay time t (t < 0: straight-line approach with pre-impact velocity). */
export function posesAt(sc: Scenario, o: SimOutcome, t: number): [Pose, Pose] {
  if (t < 0 || !o.post?.trajectory?.length) {
    const pre = preImpactStates(sc, sc.values);
    const tt = Math.min(t, 0);
    return pre.map((s) => ({ x: s.x + s.vx * tt, y: s.y + s.vy * tt, psi: s.psi + s.omega * tt })) as [Pose, Pose];
  }
  const tr = o.post.trajectory;
  if (t >= tr[tr.length - 1].t) return [0, 1].map((i) => sampleToPose(tr[tr.length - 1].s[i])) as [Pose, Pose];
  let lo = 0;
  let hi = tr.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (tr[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = tr[lo];
  const b = tr[hi];
  const f = (t - a.t) / (b.t - a.t || 1);
  return [0, 1].map((i) => {
    const p = a.s[i];
    const q = b.s[i];
    return { x: p[0] + (q[0] - p[0]) * f, y: p[1] + (q[1] - p[1]) * f, psi: p[2] + (q[2] - p[2]) * f };
  }) as [Pose, Pose];
}

const sampleToPose = (s: number[]): Pose => ({ x: s[0], y: s[1], psi: s[2] });

/** Speed (m/s) of vehicle i at time t. */
export function speedAt(sc: Scenario, o: SimOutcome, t: number, i: number): number {
  if (t < 0 || !o.post?.trajectory?.length) {
    const s = preImpactStates(sc, sc.values)[i];
    return Math.hypot(s.vx, s.vy);
  }
  const tr = o.post.trajectory;
  let k = tr.findIndex((q) => q.t >= t);
  if (k < 0) k = tr.length - 1;
  return Math.hypot(tr[k].s[i][3], tr[k].s[i][4]);
}

/** World-frame wheel contact paths (for tyre marks). */
export function wheelPaths(v: VehicleParams, o: SimOutcome, i: number): Array<Array<{ x: number; y: number }>> {
  const tr = o.post?.trajectory ?? [];
  return wheelPositions(v).map((w) =>
    tr.map((q) => {
      const [x, y, psi] = q.s[i];
      const c = Math.cos(psi);
      const s = Math.sin(psi);
      return { x: x + c * w.a - s * w.b, y: y + s * w.a + c * w.b };
    }),
  );
}

export const toWorld = (p: Pose, lx: number, ly: number) => {
  const c = Math.cos(p.psi);
  const s = Math.sin(p.psi);
  return { x: p.x + c * lx - s * ly, y: p.y + s * lx + c * ly };
};

/**
 * Visual crush progress at replay time t: the impulse model has no duration, so the deformation is grown during
 * the last instants of approach (bodies engage) and is complete at the moment of impact.
 */
export const CRUSH_ENGAGE = 0.05;
export const crushProgress = (t: number) => Math.max(0, Math.min(1, (t + CRUSH_ENGAGE) / CRUSH_ENGAGE));
