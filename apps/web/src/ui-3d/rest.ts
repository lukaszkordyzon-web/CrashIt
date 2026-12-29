type V3 = [number, number, number];

/** Outermost points of a body about its centre of gravity, enough to lay it on the ground at any angle. */
export function outerPoints(each: (add: (x: number, y: number, z: number) => void) => void): V3[] {
  // extremes of 4 cm columns first, up and sideways
  const col = new Map<number, V3>();
  const keep = (key: number, p: V3, c: 1 | 2, up: boolean) => {
    const q = col.get(key);
    if (!q || (up ? p[c] > q[c] : p[c] < q[c])) col.set(key, p);
  };
  each((x, y, z) => {
    const p: V3 = [x, y, z];
    const [i, j, k] = [Math.round(x * 25) + 200, Math.round(y * 25) + 200, Math.round(z * 25) + 200];
    keep(4 * (i * 400 + j), p, 2, true);
    keep(4 * (i * 400 + j) + 1, p, 2, false);
    keep(4 * (i * 400 + k) + 2, p, 1, true);
    keep(4 * (i * 400 + k) + 3, p, 1, false);
  });
  const P = [...col.values()];
  const out = new Set<V3>();
  const N = 900;
  for (let n = 0; n < N && P.length; n++) {
    const z = 1 - (2 * n + 1) / N;
    const r = Math.sqrt(1 - z * z);
    const [dx, dy] = [r * Math.cos(n * 2.39996), r * Math.sin(n * 2.39996)];
    let best = P[0];
    let top = -Infinity;
    for (const p of P) {
      const d = p[0] * dx + p[1] * dy + p[2] * z;
      if (d > top) (top = d), (best = p);
    }
    out.add(best);
  }
  return [...out];
}

/** Height of the centre of gravity above the ground when the body is rolled by phi and then pitched by theta. */
export function heightOn(P: V3[], phi: number, theta = 0): number {
  const [sf, cf, st, ct] = [Math.sin(phi), Math.cos(phi), Math.sin(theta), Math.cos(theta)];
  let h = -Infinity;
  for (const [x, y, z] of P) h = Math.max(h, st * x - ct * (sf * y + cf * z));
  return h;
}

/** Where a body left at roll phi comes to lie: the nearest attitude with its centre of gravity lowest. */
export function lieDown(P: V3[], phi: number): { phi: number; theta: number } {
  let [f, t] = [phi, 0];
  let h = heightOn(P, f, t);
  for (let step = 0.05; step > 5e-4; ) {
    let [bf, bt, bh] = [f, t, h];
    for (let a = 0; a < 16; a++) {
      const [nf, nt] = [f + step * Math.cos((a * Math.PI) / 8), t + step * Math.sin((a * Math.PI) / 8)];
      if (Math.abs(nf - phi) > 0.7 || Math.abs(nt) > 0.5) continue;
      const nh = heightOn(P, nf, nt);
      if (nh < bh - 1e-7) (bf = nf), (bt = nt), (bh = nh);
    }
    if (bh === h) step /= 2;
    else (f = bf), (t = bt), (h = bh);
  }
  return { phi: f, theta: t };
}
