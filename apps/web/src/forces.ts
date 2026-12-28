import type { ElementCrush, Scenario, SimOutcome, VehicleParams } from '@crashit/physics-core';

/** Forces on the parts of a car: what the replay, the force panel and the 3D arrows show. */

const SIDE_M: Record<string, [string, string]> = { left: ['lewy', 'lewa'], right: ['prawy', 'prawa'] };

/** Name of the structural part an element of the outline belongs to. */
export function partName(v: VehicleParams, e: Pick<ElementCrush, 'face' | 's' | 'part'>): string {
  const lr = e.face === 'front' || e.face === 'rear' ? (e.s >= 0 ? 'left' : 'right') : e.face;
  const [m, f] = SIDE_M[lr];
  const where = e.face === 'front' ? 'przód' : e.face === 'rear' ? 'tył' : e.face === 'left' ? 'lewy bok' : 'prawy bok';
  switch (e.part) {
    case 'bumper':
      return `${where}: belka zderzaka`;
    case 'rail':
      return `${where}: podłużnica ${f}`;
    case 'fender':
      return `${where}: błotnik ${m}`;
    case 'corner':
      return `${where}: narożnik ${m}`;
    case 'pillar':
      return `${where}: słupek ${Math.abs(e.s - (v.lf - 0.5)) < 0.2 ? 'A' : Math.abs(e.s - (v.lf - 1.35)) < 0.2 ? 'B' : 'C'}`;
    case 'wheel':
      return `${where}: nadkole ${e.s > 0 ? 'przednie' : 'tylne'}`;
    case 'door':
      return `${where}: drzwi ${e.s > v.lf - 1.35 ? 'przednie' : 'tylne'}`;
    default:
      return `${where}: błotnik ${e.s > 0 ? 'przedni' : 'tylny'}`;
  }
}

/** Crushed structural parts of one vehicle (detailed model), deepest first. */
export function crushedParts(v: VehicleParams, profile: ElementCrush[]): Array<{ name: string; depth: number }> {
  const best = new Map<string, number>();
  for (const e of profile) {
    if (e.crush < 0.03) continue;
    const name = partName(v, e);
    best.set(name, Math.max(best.get(name) ?? 0, e.crush));
  }
  return [...best.entries()].map(([name, depth]) => ({ name, depth })).sort((a, b) => b.depth - a.depth);
}

/**
 * What lies behind the crushed skin and was reached by the crush, for the usual layout of a car (not the drawing of the
 * particular model): distances behind the bumper.
 */
export function reachedInside(v: VehicleParams, profile: ElementCrush[]): string[] {
  const deep = (face: 'front' | 'rear', half: number) => Math.max(0, ...profile.filter((e) => e.face === face && Math.abs(e.s) < half).map((e) => e.crush));
  const out: string[] = [];
  const f = deep('front', 0.4);
  if (f > 0.2) out.push('pas przedni');
  if (f > 0.25) out.push('chłodnica');
  if (f > 0.42) out.push(v.bodyType === 'van' ? 'silnik i osprzęt' : 'silnik (dosunięty)');
  if (deep('rear', 0.5) > 0.2) out.push('pas tylny');
  return out;
}

export interface PartLoad {
  name: string;
  /** Force over the contact, one value per sample [N], and its largest value. */
  series: Float32Array;
  peak: number;
  /** Middle of the part on the outline and its outward normal (body frame). */
  x: number;
  y: number;
  nx: number;
  ny: number;
  /** Permanent crush [m]. */
  crush: number;
}

const cache = new WeakMap<object, [PartLoad[], PartLoad[]]>();

/** Force on every part of vehicle i during the contact, the most loaded first. */
export function partLoads(sc: Scenario, o: SimOutcome, i: number): PartLoad[] {
  const d = o.detail;
  if (!d?.samples.some((s) => s.load)) return [];
  let r = cache.get(d);
  if (!r) {
    r = [0, 1].map((k) => {
      const by = new Map<string, PartLoad & { w: number }>();
      d.profile[k].forEach((e, j) => {
        const name = partName(sc.vehicles[k], e);
        let p = by.get(name);
        if (!p) by.set(name, (p = { name, series: new Float32Array(d.samples.length), peak: 0, x: 0, y: 0, nx: 0, ny: 0, crush: 0, w: 0 }));
        let sum = 0;
        d.samples.forEach((s, m) => {
          const f = s.load?.[k][j] ?? 0;
          p.series[m] += f;
          sum += f;
        });
        const w = sum + 1e-3;
        p.x += e.x * w;
        p.y += e.y * w;
        p.nx += e.nx * w;
        p.ny += e.ny * w;
        p.w += w;
        p.crush = Math.max(p.crush, e.crush);
      });
      return [...by.values()]
        .map((p) => ({ ...p, x: p.x / p.w, y: p.y / p.w, nx: p.nx / p.w, ny: p.ny / p.w, peak: p.series.reduce((a, b) => Math.max(a, b), 0) }))
        .filter((p) => p.peak > 1000)
        .sort((a, b) => b.peak - a.peak);
    }) as unknown as [PartLoad[], PartLoad[]];
    cache.set(d, r);
  }
  return r[i];
}

/** Sample of the contact at replay time t; null: the bodies do not press on each other. */
export function contactIndex(o: SimOutcome, t: number): number | null {
  const d = o.detail;
  return d && t >= 0 && t <= d.duration && d.samples.length ? Math.min(d.samples.length - 1, Math.round(t / d.sampleDt)) : null;
}

export interface WheelLoad {
  /** Force of the road on the tyre in the car's axes: forward, to the left [N]. */
  fx: number;
  fy: number;
  /** Load on the wheel [N] and the share of the grip in use (1 = at the limit). */
  n: number;
  used: number;
}

/** Tyre forces of vehicle i at replay time t; null during the contact and where they were not recorded. */
export function wheelLoads(sc: Scenario, o: SimOutcome, t: number, i: number): WheelLoad[] | null {
  const tr = t < 0 || !o.post?.trajectory?.length ? o.pre : o.post.trajectory;
  if (!tr?.length) return null;
  const at = Math.min(t, tr[tr.length - 1].t);
  let lo = 0;
  let hi = tr.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (tr[m].t <= at) lo = m;
    else hi = m;
  }
  const q = (at - tr[lo].t < tr[hi].t - at ? tr[lo] : tr[hi]).w?.[i];
  if (!q) return null;
  const mu = sc.values.muRoad * (sc.muPeak ?? 1);
  return [0, 1, 2, 3].map((j) => {
    const [fx, fy, n] = q.slice(3 * j, 3 * j + 3);
    return { fx, fy, n, used: n > 50 ? Math.min(1, Math.hypot(fx, fy) / (mu * n)) : 0 };
  });
}
