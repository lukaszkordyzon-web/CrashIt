import type { Pose, VehicleParams } from '@crashit/physics-core';
import { useMemo } from 'react';
import { type CrushField, computeDisplacements } from '../ui-3d/deformation';
import { topView } from '../ui-3d/carShape';

export type CarVariant = 'solid' | 'wreck' | 'ghost' | 'outline';

/** Deform a 2D polygon (body frame) with the 3D crush field evaluated at mid height. */
function crushPolygon(pts: Array<[number, number]>, v: VehicleParams, field: CrushField | null, progress: number): { pts: Array<[number, number]>; hit: boolean[] } {
  if (!field || progress <= 0) return { pts, hit: pts.map(() => false) };
  const pos = new Float32Array(pts.length * 3);
  pts.forEach(([x, y], i) => pos.set([x, y, v.height * 0.45], 3 * i));
  const d = computeDisplacements(field, pos, v.height, false);
  return {
    pts: pts.map(([x, y], i) => [x + progress * d[3 * i], y + progress * d[3 * i + 1]]),
    hit: pts.map((_, i) => Math.hypot(d[3 * i], d[3 * i + 1]) > 0.02),
  };
}

const poly = (pts: Array<[number, number]>) => pts.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(' ');

/**
 * Realistic top view of a vehicle drawn in body coordinates (metres) — the group transform maps it onto the
 * map (pose + view scale), so all strokes use non-scaling-stroke.
 */
export function CarTop({
  v,
  pose,
  color,
  variant = 'solid',
  crush = null,
  progress = 1,
  sx,
  sy,
  k,
  onPointerDown,
  title,
  testId,
}: {
  v: VehicleParams;
  pose: Pose;
  color: string;
  variant?: CarVariant;
  crush?: CrushField | null;
  progress?: number;
  sx: (x: number) => number;
  sy: (y: number) => number;
  k: number;
  onPointerDown?: (e: React.PointerEvent) => void;
  title?: string;
  testId?: string;
}) {
  const tv = useMemo(() => topView(v), [v]);
  const body = useMemo(() => crushPolygon(tv.body, v, crush, progress), [tv, v, crush, progress]);
  const glass = useMemo(() => crushPolygon(tv.glass, v, crush, progress).pts, [tv, v, crush, progress]);
  const transform = `translate(${sx(pose.x)},${sy(pose.y)}) rotate(${(-pose.psi * 180) / Math.PI}) scale(${k},${-k})`;
  const damaged = body.pts.filter((_, i) => body.hit[i]);
  const outlineOnly = variant === 'outline';
  return (
    <g transform={transform} onPointerDown={onPointerDown} style={onPointerDown ? { cursor: 'move' } : undefined} data-testid={testId}>
      {title && <title>{title}</title>}
      <polygon
        points={poly(body.pts)}
        fill={outlineOnly ? 'transparent' : color}
        fillOpacity={variant === 'ghost' ? 0.28 : variant === 'wreck' ? 0.85 : 1}
        stroke={outlineOnly ? '#e8e8e8' : '#0b0d10'}
        strokeOpacity={variant === 'ghost' ? 0.6 : 1}
        strokeWidth={outlineOnly ? 1.6 : 1.2}
        strokeDasharray={outlineOnly || variant === 'ghost' ? '5 4' : undefined}
        vectorEffect="non-scaling-stroke"
      />
      {!outlineOnly && variant !== 'ghost' && (
        <>
          <polygon points={poly(glass)} fill="#16202b" fillOpacity={0.9} />
          {tv.roof.length > 0 && <polygon points={poly(tv.roof)} fill={color} fillOpacity={0.95} stroke="#ffffff30" strokeWidth={0.8} vectorEffect="non-scaling-stroke" />}
          {/* headlights / taillights */}
          {[1, -1].map((s) => (
            <g key={s}>
              <circle cx={tv.body[tv.body.length / 2 - 1][0] - 0.08} cy={s * v.width * 0.33} r={0.09} fill="#fff6c8" />
              <circle cx={tv.body[0][0] + 0.06} cy={s * v.width * 0.36} r={0.08} fill="#ff3b3b" />
            </g>
          ))}
        </>
      )}
      {damaged.length > 1 && progress > 0 && !outlineOnly && (
        <polyline points={poly(damaged)} fill="none" stroke="#ff4d4d" strokeWidth={4} strokeLinecap="round" vectorEffect="non-scaling-stroke" opacity={0.9} />
      )}
    </g>
  );
}
