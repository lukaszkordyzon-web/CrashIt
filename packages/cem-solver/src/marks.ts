import type { MarkEvidence, Scenario, SimOutcome, Vec2 } from '@crashit/physics-core';

/** Points evenly spaced along a polyline (by arc length), ends included. */
export function samplePolyline(pts: Vec2[], n: number): Vec2[] {
  if (pts.length < 2) return pts.slice();
  const cum = [0];
  for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y));
  const L = cum[cum.length - 1];
  const res: Vec2[] = [];
  let seg = 1;
  for (let j = 0; j < n; j++) {
    const s = (L * j) / Math.max(1, n - 1);
    while (seg < pts.length - 1 && cum[seg] < s) seg++;
    const a = pts[seg - 1];
    const b = pts[seg];
    const len = cum[seg] - cum[seg - 1];
    const f = len > 1e-9 ? (s - cum[seg - 1]) / len : 0;
    res.push({ x: a.x + f * (b.x - a.x), y: a.y + f * (b.y - a.y) });
  }
  return res;
}

function segDist(p: Vec2, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 1e-12 ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / l2)) : 0;
  return Math.hypot(p.x - ax - t * dx, p.y - ay - t * dy);
}

/** Wheel centres in the body frame: FL, FR, RL, RR. */
const wheelOffsets = (v: Scenario['vehicles'][number]): Array<[number, number]> => [
  [v.lf, v.track / 2],
  [v.lf, -v.track / 2],
  [-v.lr, v.track / 2],
  [-v.lr, -v.track / 2],
];

export interface MarkFit {
  /** RMS distance of the mark from the simulated track [m]. */
  rms: number;
  /** Largest distance [m]. */
  max: number;
  /** Track not available (no simulated motion): fit unknown. */
  missing: boolean;
}

/** Samples per mark: enough to follow a curved yaw mark, few enough for the solver's hot loop. */
const MARK_SAMPLES = 7;

/**
 * How well the simulation reproduces a mark. After the impact: each sample of the mark to the nearest point of the
 * nearest wheel track (tyre mark) or of the body's path (scrape: CoG path widened by half the body width).
 * Before the impact (braking mark ending at the impact): the mark's end nearest the POI to the nearest front wheel at the POI.
 */
export function markFit(sc: Scenario, out: SimOutcome, m: MarkEvidence): MarkFit {
  const v = sc.vehicles[m.vehicle];
  if (m.pts.length < 2) return { rms: 0, max: 0, missing: true };
  if (m.when === 'before') {
    const pose = out.poi[m.vehicle];
    const a = m.pts[0];
    const b = m.pts[m.pts.length - 1];
    const end = Math.hypot(a.x - pose.x, a.y - pose.y) < Math.hypot(b.x - pose.x, b.y - pose.y) ? a : b;
    const c = Math.cos(pose.psi);
    const s = Math.sin(pose.psi);
    let d = Infinity;
    // rear-wheel marks run over the front ones: the mark ending nearest the impact is a front wheel's
    for (const [bx, by] of wheelOffsets(v).slice(0, 2)) d = Math.min(d, Math.hypot(pose.x + c * bx - s * by - end.x, pose.y + s * bx + c * by - end.y));
    return { rms: d, max: d, missing: false };
  }
  const tr = out.post?.trajectory;
  if (!tr || tr.length < 2) return { rms: 0, max: 0, missing: true };
  const samples = samplePolyline(m.pts, MARK_SAMPLES);
  const offs: Array<[number, number]> = m.kind === 'tyre' ? wheelOffsets(v) : [[0, 0]];
  const widen = m.kind === 'scrape' ? 0.5 * v.width : 0;
  const best = samples.map(() => Infinity);
  let px: number[] = [];
  let py: number[] = [];
  for (let k = 0; k < tr.length; k++) {
    const st = tr[k].s[m.vehicle];
    const c = Math.cos(st[2]);
    const s = Math.sin(st[2]);
    const nx = offs.map(([bx, by]) => st[0] + c * bx - s * by);
    const ny = offs.map(([bx, by]) => st[1] + s * bx + c * by);
    if (k > 0)
      for (let w = 0; w < offs.length; w++)
        for (let j = 0; j < samples.length; j++) {
          const d = segDist(samples[j], px[w], py[w], nx[w], ny[w]);
          if (d < best[j]) best[j] = d;
        }
    px = nx;
    py = ny;
  }
  const ds = best.map((d) => Math.max(0, d - widen));
  return { rms: Math.sqrt(ds.reduce((a, d) => a + d * d, 0) / ds.length), max: Math.max(...ds), missing: false };
}
