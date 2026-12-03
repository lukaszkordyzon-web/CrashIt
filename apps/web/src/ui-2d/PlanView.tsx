import { bodyCorners, type Pose, type VehicleParams } from '@crashit/physics-core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EVIDENCE_COLOR, VEH_COLORS } from '../colors';
import { posesAt, toWorld, wheelPaths } from '../playback';
import { useApp } from '../store';
import { degStr, kmhStr } from '../units';

interface ViewBox {
  cx: number;
  cy: number;
  /** pixels per metre */
  k: number;
}

const outline = (v: VehicleParams, p: Pose) => bodyCorners(v).map((c) => toWorld(p, c.x, c.y));

export function PlanView() {
  const { scenario, outcome, time, solver, update } = useApp();
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [vb, setVb] = useState<ViewBox | null>(null);
  const drag = useRef<{ kind: 'pan' | 'ev'; i?: number; x0: number; y0: number; vb: ViewBox } | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Auto-fit when the scenario identity changes.
  const fitKey = scenario.name;
  const fit = useMemo(() => {
    const pts = [...scenario.poi, ...outcome.rest, ...scenario.evidence.rest.filter(Boolean)] as Pose[];
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const pad = 4;
    const x0 = Math.min(...xs) - pad;
    const x1 = Math.max(...xs) + pad;
    const y0 = Math.min(...ys) - pad;
    const y1 = Math.max(...ys) + pad;
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, k: Math.min(size.w / (x1 - x0), size.h / (y1 - y0)) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, size.w, size.h]);
  useEffect(() => setVb(null), [fitKey]);
  const view = vb ?? fit;

  const sx = (x: number) => size.w / 2 + (x - view.cx) * view.k;
  const sy = (y: number) => size.h / 2 - (y - view.cy) * view.k;
  const toM = (px: number, py: number) => ({ x: view.cx + (px - size.w / 2) / view.k, y: view.cy - (py - size.h / 2) / view.k });
  const poly = (pts: Array<{ x: number; y: number }>) => pts.map((p) => `${sx(p.x)},${sy(p.y)}`).join(' ');
  const path = (pts: Array<{ x: number; y: number }>) => pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('');

  const poses = posesAt(scenario, outcome, time);
  const tracks = useMemo(() => [0, 1].map((i) => wheelPaths(scenario.vehicles[i], outcome, i)), [scenario, outcome]);
  const cog = useMemo(
    () => [0, 1].map((i) => (outcome.post?.trajectory ?? []).map((q) => ({ x: q.s[i][0], y: q.s[i][1] }))),
    [outcome],
  );

  // Grid
  const step = view.k > 25 ? 1 : view.k > 8 ? 5 : 10;
  const tl = toM(0, 0);
  const br = toM(size.w, size.h);
  const gx: number[] = [];
  const gy: number[] = [];
  for (let x = Math.ceil(tl.x / step) * step; x <= br.x; x += step) gx.push(x);
  for (let y = Math.ceil(br.y / step) * step; y <= tl.y; y += step) gy.push(y);

  const onWheel = (e: React.WheelEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const m = toM(e.clientX - r.left, e.clientY - r.top);
    const f = Math.exp(-e.deltaY * 0.0015);
    const k = view.k * f;
    setVb({ k, cx: m.x - (m.x - view.cx) / f, cy: m.y - (m.y - view.cy) / f });
  };
  const onDown = (e: React.PointerEvent, kind: 'pan' | 'ev', i?: number) => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { kind, i, x0: e.clientX, y0: e.clientY, vb: view };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.x0) / d.vb.k;
    const dy = (e.clientY - d.y0) / d.vb.k;
    if (d.kind === 'pan') setVb({ ...d.vb, cx: d.vb.cx - dx, cy: d.vb.cy + dy });
    else {
      const r = ref.current!.getBoundingClientRect();
      const m = toM(e.clientX - r.left, e.clientY - r.top);
      update((sc) => {
        const ev = sc.evidence.rest[d.i!];
        if (ev) {
          ev.x = Math.round(m.x * 20) / 20;
          ev.y = Math.round(m.y * 20) / 20;
        }
      });
    }
  };
  const onUp = () => {
    drag.current = null;
  };

  const im = outcome.impact;
  const P = outcome.contactPoint;
  const arrowScale = 0.12; // m per (km/h)
  const cloud = solver.posterior?.restCloud ?? [];

  return (
    <div className="plan">
      <svg
        ref={ref}
        className="plan-svg"
        onWheel={onWheel}
        onPointerDown={(e) => onDown(e, 'pan')}
        onPointerMove={onMove}
        onPointerUp={onUp}
        data-testid="plan2d"
      >
        <defs>
          {VEH_COLORS.map((c, i) => (
            <marker key={i} id={`arrow${i}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill={c} />
            </marker>
          ))}
          <marker id="arrowP" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="#ffd54a" />
          </marker>
        </defs>
        <rect width={size.w} height={size.h} className="plan-bg" />
        {gx.map((x) => (
          <line key={`gx${x}`} x1={sx(x)} x2={sx(x)} y1={0} y2={size.h} className={x === 0 ? 'grid0' : 'grid'} />
        ))}
        {gy.map((y) => (
          <line key={`gy${y}`} y1={sy(y)} y2={sy(y)} x1={0} x2={size.w} className={y === 0 ? 'grid0' : 'grid'} />
        ))}

        {/* posterior cloud of rest positions */}
        {cloud.map((c, k) => (
          <g key={k}>
            <circle cx={sx(c.x1)} cy={sy(c.y1)} r={2} fill={VEH_COLORS[0]} opacity={0.25} />
            <circle cx={sx(c.x2)} cy={sy(c.y2)} r={2} fill={VEH_COLORS[1]} opacity={0.25} />
          </g>
        ))}

        {/* tyre marks */}
        {tracks.map((ws, i) =>
          ws.map((p, j) => (
            <path
              key={`${i}-${j}`}
              d={path(p)}
              fill="none"
              stroke={scenario.wheels[i][j].mode === 'rolling' ? '#6b6f76' : '#0c0d0f'}
              strokeWidth={scenario.wheels[i][j].mode === 'rolling' ? 1 : 2.5}
              opacity={0.85}
            />
          )),
        )}
        {cog.map((p, i) => (
          <path key={i} d={path(p)} fill="none" stroke={VEH_COLORS[i]} strokeWidth={2} strokeDasharray="6 4" />
        ))}

        {/* evidence rest (draggable) */}
        {scenario.evidence.rest.map((r, i) =>
          r ? (
            <g key={i} className="ev" onPointerDown={(e) => onDown(e, 'ev', i)} onPointerEnter={() => setHover(`ev${i}`)} onPointerLeave={() => setHover(null)}>
              <circle cx={sx(r.x)} cy={sy(r.y)} r={Math.max(4, r.sigmaPos * view.k)} className="sigma" />
              <polygon points={poly(outline(scenario.vehicles[i], r))} fill="none" stroke={EVIDENCE_COLOR} strokeWidth={2} strokeDasharray="5 4" />
              <circle cx={sx(r.x)} cy={sy(r.y)} r={5} fill={EVIDENCE_COLOR} />
              <title>{`Dowód: pozycja końcowa P${i + 1}\nx=${r.x.toFixed(2)} m, y=${r.y.toFixed(2)} m, ψ=${degStr(r.psi)}\nσ=${r.sigmaPos} m — przeciągnij, aby zmienić`}</title>
            </g>
          ) : null,
        )}

        {/* POI outlines */}
        {scenario.poi.map((p, i) => (
          <polygon key={`poi${i}`} points={poly(outline(scenario.vehicles[i], p))} fill="none" stroke={VEH_COLORS[i]} strokeWidth={1.5} strokeDasharray="2 3" opacity={0.8} />
        ))}
        {/* simulated rest outlines */}
        {outcome.rest.map((p, i) => (
          <polygon key={`rest${i}`} points={poly(outline(scenario.vehicles[i], p))} fill="none" stroke={VEH_COLORS[i]} strokeWidth={2} />
        ))}
        {/* current (playback) pose */}
        {poses.map((p, i) => {
          const nose = toWorld(p, bodyCorners(scenario.vehicles[i])[0].x, 0);
          return (
            <g key={`cur${i}`}>
              <polygon points={poly(outline(scenario.vehicles[i], p))} fill={VEH_COLORS[i]} fillOpacity={0.55} stroke={VEH_COLORS[i]} strokeWidth={2} />
              <line x1={sx(p.x)} y1={sy(p.y)} x2={sx(nose.x)} y2={sy(nose.y)} stroke="#fff" strokeWidth={1.5} />
              <text x={sx(p.x)} y={sy(p.y) - 8} className="veh-label">
                P{i + 1}
              </text>
            </g>
          );
        })}

        {/* impact: contact plane, Δv arrows, impulse */}
        {outcome.status !== 'NO_CONTACT' && (
          <g>
            <line
              x1={sx(P.x - 1.2 * im.t.x)}
              y1={sy(P.y - 1.2 * im.t.y)}
              x2={sx(P.x + 1.2 * im.t.x)}
              y2={sy(P.y + 1.2 * im.t.y)}
              stroke="#ffd54a"
              strokeWidth={1.5}
              strokeDasharray="3 2"
            />
            {im.dv.map((dv, i) => {
              const g = scenario.poi[i];
              return (
                <line
                  key={i}
                  x1={sx(g.x)}
                  y1={sy(g.y)}
                  x2={sx(g.x + dv.x * 3.6 * arrowScale)}
                  y2={sy(g.y + dv.y * 3.6 * arrowScale)}
                  stroke={VEH_COLORS[i]}
                  strokeWidth={3}
                  markerEnd={`url(#arrow${i})`}
                >
                  <title>{`Δv${i + 1} = ${kmhStr(Math.hypot(dv.x, dv.y))}`}</title>
                </line>
              );
            })}
            <circle cx={sx(P.x)} cy={sy(P.y)} r={5} fill="#ffd54a">
              <title>{`Punkt zderzenia P (${P.x.toFixed(2)}, ${P.y.toFixed(2)})\nTryb: ${im.mode === 'stick' ? 'pełne (sticking)' : 'poślizgowe (sliding)'}`}</title>
            </circle>
          </g>
        )}
      </svg>
      <div className="plan-legend">
        <span>
          <i className="sw" style={{ background: VEH_COLORS[0] }} />
          P1
        </span>
        <span>
          <i className="sw" style={{ background: VEH_COLORS[1] }} />
          P2
        </span>
        <span>
          <i className="sw dash" /> dowód (pozycja końcowa ± σ)
        </span>
        <span>
          <i className="sw thin" /> obrys w POI · pełny: spoczynek z symulacji
        </span>
        <span>
          <i className="sw" style={{ background: '#ffd54a' }} /> punkt P, płaszczyzna styku
        </span>
        <span>strzałki: Δv w CoG · siatka {step} m</span>
        {hover && <span className="hint">przeciągnij dowód myszą</span>}
      </div>
    </div>
  );
}
