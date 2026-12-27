import { pdofToClock } from '@crashit/physics-core';
import { useState } from 'react';

const M = { l: 44, r: 12, t: 10, b: 24 };

export interface Series {
  name: string;
  color: string;
  values: number[];
}

/** Multi-series line chart with a single (optionally log) y-axis, crosshair + tooltip. */
export function LineChart({ series, width = 340, height = 150, log = false, xLabel = '' }: { series: Series[]; width?: number; height?: number; log?: boolean; xLabel?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = Math.max(0, ...series.map((s) => s.values.length));
  const f = (v: number) => (log ? Math.log10(Math.max(v, 1e-4)) : v);
  const all = series.flatMap((s) => s.values.map(f)).filter(Number.isFinite);
  if (!n || !all.length) return <div className="chart-empty">brak danych</div>;
  let y0 = Math.min(...all);
  let y1 = Math.max(...all);
  if (log) {
    y0 = Math.floor(y0);
    y1 = Math.ceil(y1);
  }
  if (y1 - y0 < 1e-9) y1 = y0 + 1;
  const W = width - M.l - M.r;
  const H = height - M.t - M.b;
  const X = (i: number) => M.l + (n > 1 ? (i / (n - 1)) * W : W / 2);
  const Y = (v: number) => M.t + H - ((f(v) - y0) / (y1 - y0)) * H;
  const ticks = log ? Array.from({ length: y1 - y0 + 1 }, (_, k) => y0 + k) : [y0, (y0 + y1) / 2, y1];
  const tickLabel = (t: number) => (log ? (10 ** t >= 1 ? String(10 ** t) : (10 ** t).toPrecision(1)) : t.toFixed(1));
  return (
    <div className="chart">
      <svg
        width={width}
        height={height}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGElement).getBoundingClientRect();
          const i = Math.round(((e.clientX - r.left - M.l) / W) * (n - 1));
          setHover(i >= 0 && i < n ? i : null);
        }}
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((t) => {
          const y = M.t + H - ((t - y0) / (y1 - y0)) * H;
          return (
            <g key={t}>
              <line x1={M.l} x2={M.l + W} y1={y} y2={y} className="grid" />
              <text x={M.l - 4} y={y + 3} className="tick" textAnchor="end">
                {tickLabel(t)}
              </text>
            </g>
          );
        })}
        <line x1={M.l} x2={M.l + W} y1={M.t + H} y2={M.t + H} className="axis" />
        <text x={M.l + W} y={height - 6} className="tick" textAnchor="end">
          {xLabel}
        </text>
        {series.map((s) => (
          <g key={s.name}>
            <path d={s.values.map((v, i) => `${i ? 'L' : 'M'}${X(i)},${Y(v)}`).join('')} fill="none" stroke={s.color} strokeWidth={2} />
            {s.values.length > 0 && (
              <text x={X(s.values.length - 1) - 2} y={Y(s.values[s.values.length - 1]) - 5} className="direct-label" textAnchor="end">
                {s.name}
              </text>
            )}
          </g>
        ))}
        {hover !== null && (
          <g>
            <line x1={X(hover)} x2={X(hover)} y1={M.t} y2={M.t + H} className="crosshair" />
            {series.map((s) => (s.values[hover] !== undefined ? <circle key={s.name} cx={X(hover)} cy={Y(s.values[hover])} r={4} fill={s.color} stroke="var(--surface-1)" strokeWidth={2} /> : null))}
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="tooltip">
          <b>iteracja {hover}</b>
          {series.map((s) => (
            <div key={s.name}>
              <i className="sw" style={{ background: s.color }} /> {s.name}: {s.values[hover]?.toFixed(3)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Weighted histogram with P5–P95 band, best and (optional) truth markers. */
export function Histogram({
  counts,
  lo,
  hi,
  color,
  q05,
  q95,
  best,
  truth,
  format,
  width = 160,
  height = 70,
}: {
  counts: number[];
  lo: number;
  hi: number;
  color: string;
  q05: number;
  q95: number;
  best: number;
  truth?: number;
  format: (v: number) => string;
  width?: number;
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...counts, 1e-12);
  const b = { l: 4, r: 4, t: 6, b: 14 };
  const W = width - b.l - b.r;
  const H = height - b.t - b.b;
  const bw = W / counts.length;
  const X = (v: number) => b.l + ((v - lo) / (hi - lo)) * W;
  return (
    <div className="chart">
      <svg width={width} height={height} onMouseLeave={() => setHover(null)}>
        <rect x={X(Math.max(lo, q05))} y={b.t} width={Math.max(0, X(Math.min(hi, q95)) - X(Math.max(lo, q05)))} height={H} className="band" />
        {counts.map((c, k) => {
          const h = (c / max) * H;
          return (
            <g key={k} onMouseEnter={() => setHover(k)}>
              <rect x={b.l + k * bw} y={b.t} width={bw} height={H} fill="transparent" />
              <rect x={b.l + k * bw + 1} y={b.t + H - h} width={Math.max(0.5, bw - 2)} height={h} rx={Math.min(2, bw / 4)} fill={color} opacity={hover === k ? 1 : 0.85} />
            </g>
          );
        })}
        <line x1={b.l} x2={b.l + W} y1={b.t + H} y2={b.t + H} className="axis" />
        {Number.isFinite(best) && <line x1={X(best)} x2={X(best)} y1={b.t - 3} y2={b.t + H} className="best-marker" />}
        {truth !== undefined && <line x1={X(truth)} x2={X(truth)} y1={b.t - 3} y2={b.t + H} className="truth-marker" />}
        <text x={b.l} y={height - 2} className="tick">
          {format(lo)}
        </text>
        <text x={b.l + W} y={height - 2} className="tick" textAnchor="end">
          {format(hi)}
        </text>
      </svg>
      {hover !== null && (
        <div className="tooltip">
          {format(lo + (hover * (hi - lo)) / counts.length)} – {format(lo + ((hover + 1) * (hi - lo)) / counts.length)}
          <br />
          udział: {(100 * counts[hover]).toFixed(1)}%
        </div>
      )}
    </div>
  );
}

/** Single stacked bar: parts of a whole with direct labels + legend. */
export function StackBar({ parts, total, unit }: { parts: Array<{ name: string; value: number; color: string }>; total: number; unit: (v: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 340;
  const h = 22;
  let x = 0;
  return (
    <div className="chart">
      <svg width={width} height={h + 2} onMouseLeave={() => setHover(null)}>
        {parts.map((p, k) => {
          const w = Math.max(0, (p.value / total) * width);
          const el = (
            <g key={k} onMouseEnter={() => setHover(k)}>
              <rect x={x + (k ? 1 : 0)} y={1} width={Math.max(0, w - (k ? 2 : 1))} height={h} rx={3} fill={p.color} opacity={hover === null || hover === k ? 1 : 0.6} />
              {w > 46 && (
                <text x={x + w / 2} y={h / 2 + 5} className="bar-label" textAnchor="middle">
                  {unit(p.value)}
                </text>
              )}
            </g>
          );
          x += w;
          return el;
        })}
      </svg>
      <div className="legend">
        {parts.map((p) => (
          <span key={p.name}>
            <i className="sw" style={{ background: p.color }} /> {p.name}: {unit(p.value)}
          </span>
        ))}
      </div>
      {hover !== null && (
        <div className="tooltip">
          {parts[hover].name}: {unit(parts[hover].value)} ({((100 * parts[hover].value) / total).toFixed(1)}%)
        </div>
      )}
    </div>
  );
}

/** PDOF dial: top view of the vehicle with the force arrow and SAE clock. */
export function PdofDial({ pdof, color, label }: { pdof: number; color: string; label: string }) {
  const s = 96;
  const c = s / 2;
  const R = 40;
  // "from" direction in body frame (x forward = up on the dial, y left = left on the dial)
  const fx = Math.cos(pdof);
  const fy = Math.sin(pdof);
  const sx = (_bx: number, by: number) => c - by * R;
  const sy = (bx: number) => c - bx * R;
  const clock = pdofToClock(pdof);
  return (
    <div className="dial">
      <svg width={s} height={s}>
        <circle cx={c} cy={c} r={R} className="dial-ring" />
        {[12, 3, 6, 9].map((h) => {
          const a = ((12 - h) * Math.PI) / 6;
          return (
            <text key={h} x={sx(Math.cos(a) * 1.2, Math.sin(a) * 1.2) + (h === 3 ? -6 : h === 9 ? 6 : 0)} y={sy(Math.cos(a) * 1.08) + 4} className="tick" textAnchor="middle">
              {h}
            </text>
          );
        })}
        <rect x={c - 8} y={c - 18} width={16} height={36} rx={4} fill={color} opacity={0.7} />
        <line x1={sx(fx, fy)} y1={sy(fx)} x2={sx(fx * 0.3, fy * 0.3)} y2={sy(fx * 0.3)} stroke="var(--text-primary)" strokeWidth={2.5} markerEnd="url(#dialArrow)" />
        <defs>
          <marker id="dialArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,0 L10,5 L0,10 z" fill="var(--text-primary)" />
          </marker>
        </defs>
      </svg>
      <div className="dial-label">
        {label}: <b>{clock.toFixed(1)} h</b> ({((pdof * 180) / Math.PI).toFixed(0)}°)
      </div>
    </div>
  );
}
