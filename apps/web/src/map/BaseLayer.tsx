import { useMemo } from 'react';
import { type Curb, type Obstacle, obstacleOutline, SHELTER_HALF } from '@crashit/physics-core';
import type { Basemap } from '../simple/case';
import { type Site, type TileSource, tilesFor } from './geo';

export interface ViewTx {
  sx: (x: number) => number;
  sy: (y: number) => number;
  k: number;
  bounds: { x0: number; x1: number; y0: number; y1: number };
}

/** Map background: slippy-map tiles, a schematic intersection, or a metric grid. */
export function BaseLayer({ basemap, src, site, tx, size, sketch = false, roads = false }: { /** The case has its own roads: no schematic crossing under them. */ roads?: boolean; basemap: Basemap; src: TileSource | null; site: Site; tx: ViewTx; size: { w: number; h: number }; sketch?: boolean }) {
  if (sketch)
    // plan sytuacyjny: paper with a light metric grid; a map underneath only as a faint reference
    return (
      <g>
        <GridLayer tx={tx} size={size} sketch />
        {src && (
          <g opacity={basemap === 'ortho' ? 0.4 : 0.22} style={{ filter: 'grayscale(1)' }}>
            <TileLayer src={src} site={site} tx={tx} />
          </g>
        )}
        {basemap === 'schema' && !roads && <SchemaLayer tx={tx} size={size} sketch />}
      </g>
    );
  if (src)
    return (
      <g>
        {/* the grid shows until the tiles arrive (or when they cannot) */}
        <GridLayer tx={tx} size={size} />
        <TileLayer src={src} site={site} tx={tx} />
      </g>
    );
  if (basemap === 'schema' && !roads) return <SchemaLayer tx={tx} size={size} />;
  return <GridLayer tx={tx} size={size} />;
}

export function TileLayer({ src, site, tx }: { src: TileSource; site: Site; tx: ViewTx }) {
  const tiles = useMemo(() => tilesFor(site, src, tx.bounds, tx.k), [site, src, tx.bounds, tx.k]);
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

export function GridLayer({ tx, size, sketch = false }: { tx: ViewTx; size: { w: number; h: number }; sketch?: boolean }) {
  const step = tx.k > 25 ? 1 : tx.k > 8 ? 5 : 10;
  const gx: number[] = [];
  const gy: number[] = [];
  for (let x = Math.ceil(tx.bounds.x0 / step) * step; x <= tx.bounds.x1; x += step) gx.push(x);
  for (let y = Math.ceil(tx.bounds.y0 / step) * step; y <= tx.bounds.y1; y += step) gy.push(y);
  return (
    <g>
      <rect width={size.w} height={size.h} fill={sketch ? '#fbfbf9' : '#c9ccc6'} />
      {gx.map((x) => (
        <line key={`x${x}`} x1={tx.sx(x)} x2={tx.sx(x)} y1={0} y2={size.h} className={sketch ? 'grid-paper' : x === 0 ? 'grid0' : 'grid'} />
      ))}
      {gy.map((y) => (
        <line key={`y${y}`} y1={tx.sy(y)} y2={tx.sy(y)} x1={0} x2={size.w} className={sketch ? 'grid-paper' : y === 0 ? 'grid0' : 'grid'} />
      ))}
    </g>
  );
}

/** Schematic four-arm intersection (two 7 m carriageways, sidewalks, markings) centred at the origin. */
function SchemaLayer({ tx, size, sketch = false }: { tx: ViewTx; size: { w: number; h: number }; sketch?: boolean }) {
  const pal = sketch ? { bg: 'none', walk: '#f6f6f4', road: '#e6e7ea', mark: '#8a8f98' } : { bg: '#2a3a2c', walk: '#5d6268', road: '#3d4147', mark: '#e9e9e9' };
  const E = 400;
  const half = 3.5;
  const walk = 3;
  const R = (x0: number, y0: number, x1: number, y1: number, fill: string, key?: string) => (
    <rect key={key} x={tx.sx(Math.min(x0, x1))} y={tx.sy(Math.max(y0, y1))} width={Math.abs(x1 - x0) * tx.k} height={Math.abs(y1 - y0) * tx.k} fill={fill} />
  );
  const line = (x0: number, y0: number, x1: number, y1: number, dash: boolean, w = 0.15, key?: string) => (
    <line key={key} x1={tx.sx(x0)} y1={tx.sy(y0)} x2={tx.sx(x1)} y2={tx.sy(y1)} stroke={pal.mark} strokeWidth={Math.max(1, w * tx.k)} strokeDasharray={dash ? `${3 * tx.k} ${6 * tx.k}` : undefined} opacity={0.85} />
  );
  const zebra = (axis: 'x' | 'y', at: number) => {
    const out = [];
    for (let s = -half + 0.25; s < half; s += 1) {
      out.push(axis === 'x' ? R(at, s, at + (at > 0 ? 4 : -4), s + 0.5, sketch ? '#c9ccd1' : '#e2e2e2', `z${axis}${at}${s}`) : R(s, at, s + 0.5, at + (at > 0 ? 4 : -4), sketch ? '#c9ccd1' : '#e2e2e2', `z${axis}${at}${s}`));
    }
    return out;
  };
  const off = half + 1.5;
  return (
    <g>
      <rect width={size.w} height={size.h} fill={pal.bg} />
      {R(-E, -half - walk, E, half + walk, pal.walk)}
      {R(-half - walk, -E, half + walk, E, pal.walk)}
      {R(-E, -half, E, half, pal.road)}
      {R(-half, -E, half, E, pal.road)}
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
export function CurbLayer({ curbs, tx, draft, sketch = false }: { curbs: Curb[]; tx: ViewTx; draft: Curb | null; sketch?: boolean }) {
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
        <path d={ticks.join('')} stroke={sketch ? '#6b7280' : '#c9ced6'} strokeWidth={1} opacity={0.55} />
        <line x1={tx.sx(A.x)} y1={tx.sy(A.y)} x2={tx.sx(B.x)} y2={tx.sy(B.y)} stroke={sketch ? '#1d1f23' : '#e4e7eb'} strokeWidth={w} strokeLinecap="round" strokeDasharray={isDraft ? '6 5' : undefined} />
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

/** Roadside objects in plan view; `broken` objects (sheared off in the replay) are drawn faded and crossed. */
export function ObstacleLayer({ obstacles, tx, draft, broken }: { obstacles: Obstacle[]; tx: ViewTx; draft: Obstacle | null; broken: number[] }) {
  const { sx, sy, k } = tx;
  const px = (m: number) => Math.max(2, m * k);
  const draw = (o: Obstacle, key: string, isDraft = false, isBroken = false) => {
    const op = isDraft ? 0.6 : isBroken ? 0.35 : 1;
    const X = sx(o.a.x);
    const Y = sy(o.a.y);
    const cross = isBroken ? <path d={`M${X - 6},${Y - 6}L${X + 6},${Y + 6}M${X - 6},${Y + 6}L${X + 6},${Y - 6}`} stroke="#ff5252" strokeWidth={2} /> : null;
    switch (o.kind) {
      case 'lamp':
        return (
          <g key={key} opacity={op} className="obj">
            <circle cx={X} cy={Y} r={px(0.9)} fill="#ffd54a" opacity={0.18} />
            <circle cx={X} cy={Y} r={Math.max(3, px(0.12))} fill="#c9ced6" stroke="#222" strokeWidth={1} />
            {cross}
            <title>Latarnia</title>
          </g>
        );
      case 'utility':
        return (
          <g key={key} opacity={op} className="obj">
            <circle cx={X} cy={Y} r={Math.max(4, px(0.18))} fill="#8d9096" stroke="#222" strokeWidth={1} />
            <path d={`M${X - 7},${Y}L${X + 7},${Y}`} stroke="#222" strokeWidth={2} />
            {cross}
            <title>Słup energetyczny</title>
          </g>
        );
      case 'signal':
        return (
          <g key={key} opacity={op} className="obj">
            <rect x={X - 4} y={Y - 9} width={8} height={18} rx={2} fill="#1d1f23" stroke="#c9ced6" />
            {['#ff4b3e', '#ffc23e', '#36d16a'].map((c, j) => (
              <circle key={j} cx={X} cy={Y - 5 + j * 5} r={1.8} fill={c} />
            ))}
            {cross}
            <title>Słup sygnalizacji</title>
          </g>
        );
      case 'tree':
        return (
          <g key={key} opacity={op} className="obj">
            <circle cx={X} cy={Y} r={px(2.2)} fill="#3f7d3a" opacity={0.55} stroke="#2a5426" />
            <circle cx={X} cy={Y} r={Math.max(3, px(0.2))} fill="#5b3b22" />
            <title>Drzewo</title>
          </g>
        );
      case 'shelter': {
        const poly = obstacleOutline(o)!;
        void SHELTER_HALF;
        return (
          <g key={key} opacity={op} className="obj">
            <polygon points={poly.map((p) => `${sx(p.x)},${sy(p.y)}`).join(' ')} fill="#9cc7e6" fillOpacity={0.35} stroke="#4f7fa3" strokeWidth={2} />
            {cross}
            <title>Wiata przystanku</title>
          </g>
        );
      }
      case 'guardrail':
      case 'concrete': {
        if (!o.b) return null;
        const concrete = o.kind === 'concrete';
        const L = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
        const ticks: string[] = [];
        if (!concrete && k > 4)
          for (let s = 0; s <= L; s += 2) {
            const f = s / (L || 1);
            const x = o.a.x + (o.b.x - o.a.x) * f;
            const y = o.a.y + (o.b.y - o.a.y) * f;
            ticks.push(`M${sx(x) - 2},${sy(y) - 2}h4v4h-4z`);
          }
        return (
          <g key={key} opacity={op} className="obj">
            <line x1={X} y1={Y} x2={sx(o.b.x)} y2={sy(o.b.y)} stroke={concrete ? '#d6d3cc' : '#aeb6bf'} strokeWidth={concrete ? Math.max(4, px(0.6)) : Math.max(2.5, px(0.3))} strokeLinecap={concrete ? 'butt' : 'round'} />
            {concrete && <line x1={X} y1={Y} x2={sx(o.b.x)} y2={sy(o.b.y)} stroke="#8f8b83" strokeWidth={1} />}
            {!concrete && <path d={ticks.join('')} fill="#5d6670" />}
            <title>{concrete ? 'Bariera betonowa' : 'Bariera stalowa energochłonna'}</title>
          </g>
        );
      }
      case 'ditch': {
        if (!o.b) return null;
        const w = Math.max(4, px(o.width ?? 2));
        return (
          <g key={key} opacity={op} className="obj">
            <line x1={X} y1={Y} x2={sx(o.b.x)} y2={sy(o.b.y)} stroke="#5f6b3a" strokeWidth={w} opacity={0.75} />
            <line x1={X} y1={Y} x2={sx(o.b.x)} y2={sy(o.b.y)} stroke="#3c4424" strokeWidth={Math.max(1.5, w * 0.35)} strokeDasharray="6 4" />
            <title>Rów (głębokość {(o.depth ?? 0.8).toFixed(1)} m)</title>
          </g>
        );
      }
    }
  };
  return (
    <g>
      {obstacles.filter((o) => o.kind === 'ditch').map((o) => draw(o, `d${obstacles.indexOf(o)}`))}
      {obstacles.map((o, i) => (o.kind === 'ditch' ? null : draw(o, `o${i}`, false, broken.includes(i))))}
      {draft && draw(draft, 'draft', true)}
    </g>
  );
}
