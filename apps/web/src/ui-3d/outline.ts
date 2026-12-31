/** Way out of the outline for a point inside it: distance and direction; null: it is outside. */
export function exitOf(P: Array<{ x: number; y: number }>, x: number, y: number): { d: number; nx: number; ny: number } | null {
  let inside = false;
  let d = Infinity;
  let [nx, ny] = [0, 0];
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [a, b] = [P[j], P[i]];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    const [ex, ey] = [b.x - a.x, b.y - a.y];
    const u = Math.max(0, Math.min(1, ((x - a.x) * ex + (y - a.y) * ey) / (ex * ex + ey * ey || 1)));
    const [qx, qy] = [a.x + u * ex - x, a.y + u * ey - y];
    const l = Math.hypot(qx, qy);
    if (l < d) (d = l), ([nx, ny] = [qx / (l || 1), qy / (l || 1)]);
  }
  return inside && d > 1e-3 ? { d, nx, ny } : null;
}
