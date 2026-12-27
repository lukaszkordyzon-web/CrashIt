import type { Vec2 } from '@crashit/physics-core';
import type { Road } from './roads';

const REACH = 90;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * The way back from the impact along the road the car came by, keeping its distance from the centre line: for the
 * replay of a car whose path was not drawn. Far to near; null = no road in that direction.
 */
export function laneBack(roads: readonly Road[], P: Vec2, heading: number, carWidth: number): Vec2[] | null {
  let best: { score: number; pts: Vec2[] } | null = null;
  for (const r of roads)
    for (const st of r.strips)
      for (const line of [st.pts, [...st.pts].reverse()]) {
        const s = [0];
        for (let k = 1; k < line.length; k++) s.push(s[k - 1] + Math.hypot(line[k].x - line[k - 1].x, line[k].y - line[k - 1].y));
        const point = (a: number) => {
          let k = 0;
          while (k < line.length - 2 && s[k + 1] < a) k++;
          const L = s[k + 1] - s[k] || 1;
          const t = { x: (line[k + 1].x - line[k].x) / L, y: (line[k + 1].y - line[k].y) / L };
          return { x: line[k].x + t.x * (a - s[k]), y: line[k].y + t.y * (a - s[k]), t };
        };
        const total = s[s.length - 1];
        let at = 0;
        let dMin = Infinity;
        for (let a = 0; a <= total; a += 0.5) {
          const q = point(a);
          const d = Math.hypot(q.x - P.x, q.y - P.y);
          if (d < dMin) [dMin, at] = [d, a];
        }
        const q = point(at);
        const diff = Math.abs(wrap(Math.atan2(q.t.y, q.t.x) - heading));
        const lat = q.t.x * (P.y - q.y) - q.t.y * (P.x - q.x);
        const along = q.t.x * (P.x - q.x) + q.t.y * (P.y - q.y);
        if (diff > 0.45 || at < 12 || Math.abs(lat) > st.width / 2 + 0.5 || Math.abs(along) > 15) continue;
        const room = Math.max(0, st.width / 2 - carWidth / 2 - 0.3);
        const off = Math.max(-room, Math.min(room, lat));
        const pts: Vec2[] = [];
        for (let d = 8; d <= Math.min(REACH, at + along); d += 3) {
          const p = point(at + along - d);
          pts.unshift({ x: p.x - p.t.y * off, y: p.y + p.t.x * off });
        }
        const score = Math.min(REACH, at) - 40 * diff;
        if (pts.length > 1 && (!best || score > best.score)) best = { score, pts };
      }
  return best?.pts ?? null;
}
