import type { Vec2 } from '@crashit/physics-core';
import { useMemo } from 'react';
import { type Road, type RoadGeometry, roadGeometry, stripPolygon, walkPolygon } from '../simple/roads';
import type { ViewTx } from './BaseLayer';

/**
 * Roads of the scene: carriageways (with the rounded junction corners), pavements behind the kerbs, roundabout
 * apron / island and splitter islands, kerbs (bold) and edges without a kerb (thin), centre lines.
 * `sketch` = plan sytuacyjny (black lines on paper), otherwise an asphalt look.
 */
export function RoadLayer({
  roads,
  radii,
  tx,
  sketch,
  photo = false,
  draft,
  selected,
}: {
  roads: Road[];
  radii?: Record<string, number>;
  tx: ViewTx;
  sketch: boolean;
  /** Drawn over an orthophoto: only tinted, so that the road below can be traced. */
  photo?: boolean;
  draft?: Road | null;
  selected?: number | null;
}) {
  const geo: RoadGeometry = useMemo(() => roadGeometry(roads, radii), [roads, radii]);
  const polys = useMemo(() => roads.map((r) => r.strips.map((s) => stripPolygon(s))), [roads]);
  const { sx, sy, k } = tx;
  const d = (pts: Vec2[], close = false) => pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('') + (close ? 'Z' : '');
  const pal = sketch
    ? { road: '#e6e7ea', walk: '#f6f6f4', island: '#dfeadb', apron: '#eceae4', splitter: '#eef0ea', kerb: '#1d1f23', edge: '#6b7280', centre: '#8a8f98' }
    : photo
      ? { road: 'rgba(70,140,255,0.16)', walk: 'rgba(255,255,255,0.12)', island: 'rgba(80,200,90,0.2)', apron: 'rgba(255,190,90,0.2)', splitter: 'rgba(255,255,255,0.15)', kerb: '#ffe14d', edge: '#ffffff', centre: '#ffffff' }
      : { road: '#3d4147', walk: '#6a6e73', island: '#3f5a37', apron: '#8a7f72', splitter: '#6a6e73', kerb: '#e4e7eb', edge: '#d9dce0', centre: '#e9e9e9' };
  const draftGeo = useMemo(() => (draft ? draft.strips.map((s) => stripPolygon(s)) : []), [draft]);
  return (
    <g pointerEvents="none" data-testid="road-layer">
      {geo.edges
        .filter((e) => e.kerb && !e.island && !e.noWalk)
        .map((e, i) => (
          <path key={`w${i}`} d={d(walkPolygon(e), true)} fill={pal.walk} stroke={pal.walk} strokeWidth={0.6} />
        ))}
      {polys.map((ps, ri) =>
        ps.map((p, si) => <path key={`r${ri}-${si}`} d={p.map((q) => d(q, true)).join('')} fill={pal.road} fillRule="evenodd" stroke={pal.road} strokeWidth={0.6} />),
      )}
      {geo.fills.map((p, i) => (
        <path key={`f${i}`} d={d(p, true)} fill={pal.road} stroke={pal.road} strokeWidth={0.6} />
      ))}
      {geo.discs.map((p, i) => (
        <path key={`a${i}`} d={d(p.pts, true)} fill={p.kind === 'apron' ? pal.apron : pal.island} />
      ))}
      {geo.islands.map((p, i) => (
        <path key={`i${i}`} d={d(p.pts, true)} fill={p.kind === 'splitter' ? pal.splitter : pal.island} />
      ))}
      {geo.centre.map((p, i) => (
        <path key={`c${i}`} d={d(p)} fill="none" stroke={pal.centre} strokeWidth={Math.max(1, 0.12 * k)} strokeDasharray={`${3 * k} ${4 * k}`} />
      ))}
      {geo.edges.map((e, i) => (
        <path
          key={`e${i}`}
          d={d(e.pts)}
          fill="none"
          stroke={e.kerb ? pal.kerb : pal.edge}
          strokeWidth={e.kerb ? Math.max(sketch ? 1.8 : 1.5, Math.min(4, (e.height < 0.08 ? 0.09 : 0.15) * k)) : Math.max(1, 0.1 * k)}
          strokeDasharray={e.kerb ? (e.height < 0.08 ? `${Math.max(3, 0.6 * k)} ${Math.max(2, 0.3 * k)}` : undefined) : sketch ? '6 4' : undefined}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      {selected !== null &&
        selected !== undefined &&
        polys[selected]?.map((p, i) => <path key={`sel${i}`} d={p.map((q) => d(q, true)).join('')} fill="#7aa7ff" fillOpacity={0.12} fillRule="evenodd" stroke="#3b82f6" strokeWidth={1.5} strokeDasharray="5 4" />)}
      {draftGeo.map((p, i) => (
        <path key={`dr${i}`} d={p.map((q) => d(q, true)).join('')} fill={sketch ? '#9aa3ad' : '#7aa7ff'} fillOpacity={0.35} fillRule="evenodd" stroke="#7aa7ff" strokeDasharray="6 4" strokeWidth={1.5} />
      ))}
    </g>
  );
}
