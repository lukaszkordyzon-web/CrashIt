import { useMemo } from 'react';
import type { Curb } from '@crashit/physics-core';
import type { Basemap } from '../simple/case';
import { type Site, TILE_SOURCES, tilesFor } from './geo';

export interface ViewTx {
  sx: (x: number) => number;
  sy: (y: number) => number;
  k: number;
  bounds: { x0: number; x1: number; y0: number; y1: number };
}

/** Map background: slippy-map tiles, a schematic intersection, or a metric grid. */
export function BaseLayer({ basemap, site, tx, size }: { basemap: Basemap; site: Site; tx: ViewTx; size: { w: number; h: number } }) {
  if (basemap === 'osm' || basemap === 'satellite') return <TileLayer src={basemap} site={site} tx={tx} />;
  if (basemap === 'schema') return <SchemaLayer tx={tx} size={size} />;
  return <GridLayer tx={tx} size={size} />;
}

function TileLayer({ src, site, tx }: { src: 'osm' | 'satellite'; site: Site; tx: ViewTx }) {
  const tiles = useMemo(() => tilesFor(site, TILE_SOURCES[src], tx.bounds, tx.k), [site, src, tx.bounds, tx.k]);
  return (
    <g className="tiles">
      {tiles.map((t) => (
        <image
          key={t.key}
          href={t.url}
          x={tx.sx(t.x0) - 0.5}
          y={tx.sy(t.y1) - 0.5}
          width={(t.x1 - t.x0) * tx.k + 1}
          height={(t.y1 - t.y0) * tx.k + 1}
          preserveAspectRatio="none"
          crossOrigin="anonymous"
        />
      ))}
    </g>
  );
}

export function GridLayer({ tx, size }: { tx: ViewTx; size: { w: number; h: number } }) {
  const step = tx.k > 25 ? 1 : tx.k > 8 ? 5 : 10;
  const gx: number[] = [];
  const gy: number[] = [];
  for (let x = Math.ceil(tx.bounds.x0 / step) * step; x <= tx.bounds.x1; x += step) gx.push(x);
  for (let y = Math.ceil(tx.bounds.y0 / step) * step; y <= tx.bounds.y1; y += step) gy.push(y);
  return (
    <g>
      <rect width={size.w} height={size.h} fill="#1d2024" />
      {gx.map((x) => (
        <line key={`x${x}`} x1={tx.sx(x)} x2={tx.sx(x)} y1={0} y2={size.h} className={x === 0 ? 'grid0' : 'grid'} />
      ))}
      {gy.map((y) => (
        <line key={`y${y}`} y1={tx.sy(y)} y2={tx.sy(y)} x1={0} x2={size.w} className={y === 0 ? 'grid0' : 'grid'} />
      ))}
    </g>
  );
}

/** Schematic four-arm intersection (two 7 m carriageways, sidewalks, markings) centred at the origin. */
function SchemaLayer({ tx, size }: { tx: ViewTx; size: { w: number; h: number } }) {
  const E = 400;
  const half = 3.5;
  const walk = 3;
  const R = (x0: number, y0: number, x1: number, y1: number, fill: string, key?: string) => (
    <rect key={key} x={tx.sx(Math.min(x0, x1))} y={tx.sy(Math.max(y0, y1))} width={Math.abs(x1 - x0) * tx.k} height={Math.abs(y1 - y0) * tx.k} fill={fill} />
  );
  const line = (x0: number, y0: number, x1: number, y1: number, dash: boolean, w = 0.15, key?: string) => (
    <line key={key} x1={tx.sx(x0)} y1={tx.sy(y0)} x2={tx.sx(x1)} y2={tx.sy(y1)} stroke="#e9e9e9" strokeWidth={Math.max(1, w * tx.k)} strokeDasharray={dash ? `${3 * tx.k} ${6 * tx.k}` : undefined} opacity={0.85} />
  );
  const zebra = (axis: 'x' | 'y', at: number) => {
    const out = [];
    for (let s = -half + 0.25; s < half; s += 1) {
      out.push(axis === 'x' ? R(at, s, at + (at > 0 ? 4 : -4), s + 0.5, '#e2e2e2', `z${axis}${at}${s}`) : R(s, at, s + 0.5, at + (at > 0 ? 4 : -4), '#e2e2e2', `z${axis}${at}${s}`));
    }
    return out;
  };
  const off = half + 1.5;
  return (
    <g>
      <rect width={size.w} height={size.h} fill="#2a3a2c" />
      {R(-E, -half - walk, E, half + walk, '#5d6268')}
      {R(-half - walk, -E, half + walk, E, '#5d6268')}
      {R(-E, -half, E, half, '#3d4147')}
      {R(-half, -E, half, E, '#3d4147')}
      {/* centre lines (dashed) outside the junction box, stop lines, zebra crossings */}
      {line(-E, 0, -off - 4, 0, true)}
      {line(off + 4, 0, E, 0, true)}
      {line(0, -E, 0, -off - 4, true)}
      {line(0, off + 4, 0, E, true)}
      {line(-off - 4.5, -half, -off - 4.5, 0, false, 0.4)}
      {line(off + 4.5, 0, off + 4.5, half, false, 0.4)}
      {line(0, -off - 4.5, half, -off - 4.5, false, 0.4)}
      {line(-half, off + 4.5, 0, off + 4.5, false, 0.4)}
      {zebra('x', -off)}
      {zebra('x', off)}
      {zebra('y', -off)}
      {zebra('y', off)}
    </g>
  );
}

/** Kerbs: the face as a light edge, short hatching on the raised (pavement) side. */
export function CurbLayer({ curbs, tx, draft }: { curbs: Curb[]; tx: ViewTx; draft: Curb | null }) {
  const { x0, x1, y0, y1 } = tx.bounds;
  const draw = (c: Curb, key: string, isDraft = false) => {
    // clip the face to the view (schema kerbs run for hundreds of metres)
    const dx = c.b.x - c.a.x;
    const dy = c.b.y - c.a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return null;
    const ex = dx / len;
    const ey = dy / len;
    let t0 = 0;
    let t1 = len;
    for (const [p, d, lo, hi] of [
      [c.a.x, ex, x0 - 2, x1 + 2],
      [c.a.y, ey, y0 - 2, y1 + 2],
    ] as Array<[number, number, number, number]>) {
      if (Math.abs(d) < 1e-9) {
        if (p < lo || p > hi) return null;
        continue;
      }
      const ta = (lo - p) / d;
      const tb = (hi - p) / d;
      t0 = Math.max(t0, Math.min(ta, tb));
      t1 = Math.min(t1, Math.max(ta, tb));
    }
    if (t1 <= t0) return null;
    const P = (t: number, off = 0) => ({ x: c.a.x + ex * t - ey * off, y: c.a.y + ey * t + ex * off });
    const A = P(t0);
    const B = P(t1);
    const step = tx.k > 30 ? 0.5 : tx.k > 12 ? 1 : 2.5;
    const ticks: string[] = [];
    if (tx.k > 4)
      for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) {
        const p = P(t);
        const q = P(t + step * 0.35, Math.min(0.4, 9 / tx.k));
        ticks.push(`M${tx.sx(p.x).toFixed(1)},${tx.sy(p.y).toFixed(1)}L${tx.sx(q.x).toFixed(1)},${tx.sy(q.y).toFixed(1)}`);
      }
    const w = Math.max(1.5, Math.min(4, 0.15 * tx.k));
    return (
      <g key={key} className="curb" opacity={isDraft ? 0.75 : 1}>
        <path d={ticks.join('')} stroke="#c9ced6" strokeWidth={1} opacity={0.55} />
        <line x1={tx.sx(A.x)} y1={tx.sy(A.y)} x2={tx.sx(B.x)} y2={tx.sy(B.y)} stroke="#e4e7eb" strokeWidth={w} strokeLinecap="round" strokeDasharray={isDraft ? '6 5' : undefined} />
        {c.height >= 0.18 && <line x1={tx.sx(A.x)} y1={tx.sy(A.y)} x2={tx.sx(B.x)} y2={tx.sy(B.y)} stroke="#1b1d21" strokeWidth={Math.max(0.6, w * 0.25)} />}
      </g>
    );
  };
  return (
    <g pointerEvents="none" data-testid="curb-layer">
      {curbs.map((c, i) => draw(c, `c${i}`))}
      {draft && draw(draft, 'draft', true)}
    </g>
  );
}
