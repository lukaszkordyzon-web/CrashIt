import type { Vec2 } from '@crashit/physics-core';
import { useMemo } from 'react';
import { type Road, roadCentreLines, roadEdgeLines, roadIslands, stripPolygon } from '../simple/roads';
import type { ViewTx } from './BaseLayer';

/**
 * Roads of the scene: carriageways, pavements, roundabout islands, kerbs (bold) and edges without a kerb (thin),
 * centre lines. `sketch` = plan sytuacyjny (black lines on paper), otherwise an asphalt look.
 */
export function RoadLayer({ roads, tx, sketch, draft }: { roads: Road[]; tx: ViewTx; sketch: boolean; draft?: Road | null }) {
  const geo = useMemo(
    () => ({
      polys: roads.flatMap((r) => r.strips.map((s) => ({ p: stripPolygon(s), kerb: r.kerb > 0, w: s.width, s }))),
      islands: roadIslands(roads),
      edges: roadEdgeLines(roads),
      centre: roadCentreLines(roads),
    }),
    [roads],
  );
  const { sx, sy, k } = tx;
  const d = (pts: Vec2[], close = false) => pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('') + (close ? 'Z' : '');
  const pal = sketch
    ? { road: '#e6e7ea', walk: '#f6f6f4', island: '#dfeadb', kerb: '#1d1f23', edge: '#6b7280', centre: '#8a8f98' }
    : { road: '#3d4147', walk: '#5d6268', island: '#3f5a37', kerb: '#e4e7eb', edge: '#d9dce0', centre: '#e9e9e9' };
  const draftGeo = useMemo(() => (draft ? draft.strips.map((s) => stripPolygon(s)) : []), [draft]);
  return (
    <g pointerEvents="none" data-testid="road-layer">
      {/* pavements behind kerbed carriageways */}
      {geo.polys
        .filter((q) => q.kerb && !q.s.closed)
        .map((q, i) => (
          <path key={`w${i}`} d={d(q.s.pts)} fill="none" stroke={pal.walk} strokeWidth={(q.w + 6) * k} strokeLinejoin="round" />
        ))}
      {geo.polys
        .filter((q) => q.kerb && q.s.closed)
        .map((q, i) => (
          <path key={`wr${i}`} d={d(q.s.pts, true)} fill="none" stroke={pal.walk} strokeWidth={(q.w + 6) * k} />
        ))}
      {geo.polys.map((q, i) => (
        <path key={`r${i}`} d={q.p.map((p) => d(p, true)).join('')} fill={pal.road} fillRule="evenodd" stroke={pal.road} strokeWidth={0.5} />
      ))}
      {geo.islands.map((p, i) => (
        <path key={`i${i}`} d={d(p, true)} fill={pal.island} />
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
          strokeWidth={e.kerb ? Math.max(sketch ? 1.8 : 1.5, Math.min(4, 0.15 * k)) : Math.max(1, 0.1 * k)}
          strokeDasharray={e.kerb ? undefined : sketch ? '6 4' : undefined}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      {draftGeo.map((p, i) => (
        <path key={`dr${i}`} d={p.map((q) => d(q, true)).join('')} fill={sketch ? '#9aa3ad' : '#7aa7ff'} fillOpacity={0.35} fillRule="evenodd" stroke="#7aa7ff" strokeDasharray="6 4" strokeWidth={1.5} />
      ))}
    </g>
  );
}
