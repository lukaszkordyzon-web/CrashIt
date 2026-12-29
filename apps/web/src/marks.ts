import { cogHeightOf, rollCorners, type Scenario, type SimOutcome, wheelPositions } from '@crashit/physics-core';
import { tornOff } from './loose';
import { rollAt, toWorld } from './playback';

type P2 = { x: number; y: number };
export interface GroundMark {
  /** Tyre rubber, a groove cut by a broken wheel or a bare hub, scratches of the body on its side or roof. */
  kind: 'tyre' | 'gouge' | 'scrape';
  path: P2[];
  times: number[];
}

/** Slip across the wheel from which a tyre leaves a mark: share of its speed, and speed [m/s]. */
const SLIP = 0.14;
const SLOW = 0.6;

/**
 * What car i leaves on the ground after the impact. A wheel leaves a mark only while it is on the ground and slides;
 * a rolling one leaves none. A car on its side or roof scratches the ground with its body.
 */
export function groundMarks(sc: Scenario, o: SimOutcome, i: number): GroundMark[] {
  const tr = o.post?.trajectory ?? [];
  const v = sc.vehicles[i];
  const section = { b: v.track / 2 + 0.08, h: cogHeightOf(v), br: 0.36 * v.width, H: v.height };
  const out: GroundMark[] = [];
  const runs = new Map<string, GroundMark>();
  const put = (key: string, kind: GroundMark['kind'] | null, p: P2, t: number) => {
    let r = runs.get(key);
    if (!kind || (r && r.kind !== kind)) runs.delete(key), (r = undefined);
    if (!kind) return;
    if (!r) runs.set(key, (r = { kind, path: [], times: [] })), out.push(r);
    r.path.push(p);
    r.times.push(t);
  };
  const off = tornOff(sc, o, i);
  const wheels = wheelPositions(v);
  for (const q of tr) {
    const [x, y, psi, u, w, r] = q.s[i];
    const pose = { x, y, psi };
    const phi = rollAt(o, q.t, i);
    const corners = rollCorners(section, phi);
    const low = Math.min(...corners.map((c) => c.z));
    const moving = Math.hypot(u, w) > 0.5 || Math.abs(r) > 0.4;
    wheels.forEach((p, j) => {
      const corner = corners[p.b > 0 ? 0 : 3];
      // both wheels of a side leave the ground together when the car tips over
      const down = Math.abs(phi) < 1.2 && corner.z - low < 0.04 && (q.w?.[i][3 * j + 2] ?? 1000) > 150;
      let kind: GroundMark['kind'] | null = null;
      if (down && moving) {
        const kerb = (o.wheelBreaks ?? []).filter((b) => b.vehicle === i && b.wheel === j && b.t <= q.t).at(-1)?.damage;
        const cfg = sc.wheels[i][j];
        const dmg = o.damage?.[i].wheels[j];
        if (kerb?.state === 'broken' || (off[j] !== null && off[j]! <= q.t)) kind = 'gouge';
        else {
          const a = cfg.steer + (kerb?.toe ?? 0) + (dmg?.state === 'bent' ? dmg.toe : 0);
          const [vx, vy] = [u - r * p.b, w + r * p.a];
          const across = Math.abs(-Math.sin(a) * vx + Math.cos(a) * vy);
          const speed = Math.hypot(vx, vy);
          const turning = q.a?.[i];
          if (turning) kind = (turning[7] >> j) & 1 ? 'tyre' : null;
          else if (speed > 0.4 && (cfg.mode === 'locked' || dmg?.state === 'jammed' || (across > SLOW && across > SLIP * speed))) kind = 'tyre';
        }
      }
      put(`w${j}`, kind, toWorld(pose, p.a, p.b), q.t);
    });
    // the edge of the roof or side that touches the ground, at two places along the car
    const tipped = Math.abs(Math.atan2(Math.sin(phi), Math.cos(phi))) > 0.9;
    corners.forEach((c, k) => {
      const on = tipped && moving && (k === 1 || k === 2) && c.z - low < 0.06;
      for (const a of [0.45, -0.75]) put(`b${k}${a}`, on ? 'scrape' : null, toWorld(pose, a, c.y), q.t);
    });
  }
  return out.filter((m) => m.path.length > 2);
}
