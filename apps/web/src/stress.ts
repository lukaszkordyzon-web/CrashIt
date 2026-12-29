import type { Scenario, SimOutcome } from '@crashit/physics-core';
import { type CarFrame, carFrame } from './ui-3d/carFrame';

/**
 * Stress in the load-bearing frame of a car during the impact: the contact forces of the simulation put on a beam frame
 * of typical sections, balanced by the inertia of the car. An estimate for the usual build of a car of this size.
 */
export interface MemberStress {
  name: string;
  /** Highest equivalent stress in the part, one value per step [MPa], not above the yield strength. */
  series: Float32Array;
  /** Largest value [MPa] and yield strength of the steel [MPa]. */
  peak: number;
  limit: number;
  /** The part yielded: it stays bent. */
  yields: boolean;
  member: number;
}
export interface CarStress {
  frame: CarFrame;
  /** Time between steps [s]. */
  dt: number;
  steps: number;
  /** Stress over yield strength of every bar at every step (may exceed 1), and the largest over the impact. */
  ratio: Float32Array[];
  most: Float32Array;
  /** Parts of the frame, the most strained first. */
  members: MemberStress[];
}

const cache = new WeakMap<object, [CarStress | null, CarStress | null]>();
/** Number of steps the impact is divided into at most. */
const STEPS = 60;

export function carStress(sc: Scenario, o: SimOutcome, i: number): CarStress | null {
  const d = o.detail;
  if (!d?.samples.some((s) => s.load)) return null;
  let r = cache.get(d);
  if (!r) cache.set(d, (r = [null, null]));
  return (r[i] ??= solve(sc, d, i));
}

function solve(sc: Scenario, d: NonNullable<SimOutcome['detail']>, i: number): CarStress {
  const v = sc.vehicles[i];
  const frame = carFrame(v);
  const { nodes, bars, members, member, solver, skin } = frame;
  const last = Math.max(1, Math.min(d.samples.length - 1, Math.round(d.duration / d.sampleDt)));
  const every = Math.max(1, Math.ceil(last / STEPS));
  const steps = Math.floor(last / every) + 1;
  // share of every node in the load on an element of the outline: the hit is spread over the parts next to it
  const high = Math.max(0.35, Math.min(0.7, d.height.at));
  const share = d.profile[i].map((e) => {
    const ids = skin[e.face];
    const w = ids.map((k) => Math.exp(-(((nodes[k][0] - e.x) ** 2 + (nodes[k][1] - e.y) ** 2) / 0.09) - ((nodes[k][2] - high) / 0.22) ** 2) + 1e-9);
    const sum = w.reduce((a, b) => a + b, 0);
    return ids.map((k, q) => [k, w[q] / sum] as const).filter(([, q]) => q > 0.01);
  });
  const ratio: Float32Array[] = [];
  const most = new Float32Array(bars.length);
  for (let n = 0; n < steps; n++) {
    const s = d.samples[Math.min(last, n * every)];
    const f = s.load?.[i];
    const total = f?.reduce((a, b) => a + b, 0) ?? 0;
    const q = new Float32Array(bars.length);
    if (f && total > 1) {
      const u = new Float64Array(6 * nodes.length);
      const [Fx, Fy] = [v.mass * s.veh[i].ax, v.mass * s.veh[i].ay];
      share.forEach((to, e) => {
        if (!(f[e] > 0)) return;
        for (const [k, w] of to) {
          u[6 * k] += (Fx * f[e] * w) / total;
          u[6 * k + 1] += (Fy * f[e] * w) / total;
        }
      });
      solver.balance(u);
      solver.stress(solver.displace(u), q);
      for (let b = 0; b < q.length; b++) {
        // joints take the colour of the weaker part next to them: they are stouter than the parts
        q[b] = member[b] < 0 ? 0 : q[b] / members[member[b]].yield;
        most[b] = Math.max(most[b], q[b]);
      }
    }
    ratio.push(q);
  }
  const list = members.map((m, k): MemberStress => {
    const limit = m.yield / 1e6;
    const series = new Float32Array(steps);
    let top = 0;
    for (let n = 0; n < steps; n++) {
      let a = 0;
      for (let b = m.from; b < m.from + m.count; b++) a = Math.max(a, ratio[n][b]);
      top = Math.max(top, a);
      series[n] = Math.min(1, a) * limit;
    }
    return { name: m.name, series, peak: Math.min(1, top) * limit, limit, yields: top >= 1, member: k, top } as MemberStress & { top: number };
  }) as Array<MemberStress & { top: number }>;
  list.sort((a, b) => b.top - a.top);
  return { frame, dt: every * d.sampleDt, steps, ratio, most, members: list };
}

/** Step of the stress history at replay time t; null: outside the impact. */
export const stressStep = (s: CarStress, t: number): number | null => (t >= 0 && t <= (s.steps - 1) * s.dt + 1e-9 ? Math.min(s.steps - 1, Math.round(t / s.dt)) : null);
