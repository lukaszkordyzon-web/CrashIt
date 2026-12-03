import type { Pose, VehicleParams } from '@crashit/physics-core';
import { useId, useMemo } from 'react';
import { type CrushField, computeDisplacements } from '../ui-3d/deformation';
import { type Pt, shade, topShape } from './topShape';

export type CarVariant = 'solid' | 'wreck' | 'ghost' | 'outline';

/** Deform plan-view polygons (body frame) with the 3D crush field evaluated at mid height. */
function makeDeformer(v: VehicleParams, field: CrushField | null, progress: number) {
  return (pts: Pt[]): { pts: Pt[]; hit: boolean[] } => {
    if (!field || progress <= 0) return { pts, hit: pts.map(() => false) };
    const pos = new Float32Array(pts.length * 3);
    pts.forEach(([x, y], i) => pos.set([x, y, v.height * 0.45], 3 * i));
    const d = computeDisplacements(field, pos, v.height, false);
    return {
      pts: pts.map(([x, y], i) => [x + progress * d[3 * i], y + progress * d[3 * i + 1]] as Pt),
      hit: pts.map((_, i) => Math.hypot(d[3 * i], d[3 * i + 1]) > 0.03),
    };
  };
}

const poly = (pts: Pt[]) => pts.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(' ');

/**
 * Plan view of a car (lacquered body with shading, glasshouse, roof, lamps, mirrors, soft shadow) in body
 * coordinates — the group transform maps it onto the map (pose + view scale), so strokes use non-scaling-stroke.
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
  const uid = useId().replace(/:/g, '');
  const shape = useMemo(() => topShape(v), [v]);
  const d = useMemo(() => {
    const def = makeDeformer(v, crush, progress);
    const body = def(shape.body);
    const one = (p: Pt[]) => def(p).pts;
    return {
      body,
      glass: one(shape.glass),
      roof: one(shape.roof),
      glare: one(shape.glare),
      headlights: shape.headlights.map(one),
      taillights: shape.taillights.map(one),
      mirrors: shape.mirrors.map(one),
      creases: shape.creases.map(one),
      bumpers: shape.bumpers.map(one),
    };
  }, [shape, v, crush, progress]);
  const transform = `translate(${sx(pose.x)},${sy(pose.y)}) rotate(${(-pose.psi * 180) / Math.PI}) scale(${k},${-k})`;
  const style = onPointerDown ? { cursor: 'move' } : undefined;

  if (variant === 'outline' || variant === 'ghost') {
    const ghost = variant === 'ghost';
    return (
      <g transform={transform} onPointerDown={onPointerDown} style={style} data-testid={testId}>
        {title && <title>{title}</title>}
        <polygon
          points={poly(d.body.pts)}
          fill={ghost ? color : 'transparent'}
          fillOpacity={ghost ? 0.22 : 1}
          stroke={ghost ? color : '#e8e8e8'}
          strokeWidth={1.6}
          strokeDasharray="5 4"
          vectorEffect="non-scaling-stroke"
        />
        {ghost && <polygon points={poly(d.glass)} fill={color} fillOpacity={0.18} />}
        {ghost && <polygon points={poly(d.headlights[0])} fill="#fff" fillOpacity={0.35} />}
        {ghost && <polygon points={poly(d.headlights[1])} fill="#fff" fillOpacity={0.35} />}
      </g>
    );
  }

  const wreck = variant === 'wreck';
  const paint = wreck ? shade(color, -0.08) : color;
  const damaged = d.body.pts.filter((_, i) => d.body.hit[i]);
  const detail = k > 6; // skip fine details when zoomed far out
  return (
    <g transform={transform} onPointerDown={onPointerDown} style={style} data-testid={testId}>
      {title && <title>{title}</title>}
      <defs>
        <linearGradient id={`paint${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={shade(paint, -0.45)} />
          <stop offset="0.14" stopColor={shade(paint, -0.08)} />
          <stop offset="0.42" stopColor={shade(paint, 0.22)} />
          <stop offset="0.58" stopColor={shade(paint, 0.22)} />
          <stop offset="0.86" stopColor={shade(paint, -0.08)} />
          <stop offset="1" stopColor={shade(paint, -0.45)} />
        </linearGradient>
        <linearGradient id={`roof${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={shade(paint, -0.2)} />
          <stop offset="0.5" stopColor={shade(paint, 0.3)} />
          <stop offset="1" stopColor={shade(paint, -0.2)} />
        </linearGradient>
        <linearGradient id={`glass${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#0d141d" />
          <stop offset="0.5" stopColor="#24344a" />
          <stop offset="1" stopColor="#0d141d" />
        </linearGradient>
        <filter id={`sh${uid}`} x="-30%" y="-40%" width="160%" height="180%">
          <feGaussianBlur stdDeviation="0.13" />
        </filter>
      </defs>
      {/* soft contact shadow */}
      <polygon points={poly(d.body.pts)} fill="#000" opacity={0.45} filter={`url(#sh${uid})`} transform="scale(1.04,1.1)" />
      {d.mirrors.map((m, i) => (
        <polygon key={`m${i}`} points={poly(m)} fill={shade(paint, -0.15)} stroke="#000" strokeOpacity={0.5} strokeWidth={0.8} vectorEffect="non-scaling-stroke" />
      ))}
      <polygon points={poly(d.body.pts)} fill={`url(#paint${uid})`} stroke={shade(paint, -0.6)} strokeWidth={1} vectorEffect="non-scaling-stroke" />
      {detail &&
        d.bumpers.map((b, i) => <polygon key={`b${i}`} points={poly(b)} fill="#1b1d20" opacity={0.85} />)}
      {detail &&
        d.creases.map((c, i) => <polyline key={`c${i}`} points={poly(c)} fill="none" stroke={shade(paint, -0.3)} strokeOpacity={0.55} strokeWidth={0.8} vectorEffect="non-scaling-stroke" />)}
      <polygon points={poly(d.glass)} fill={`url(#glass${uid})`} stroke="#05070a" strokeWidth={0.8} vectorEffect="non-scaling-stroke" />
      {detail && <polygon points={poly(d.glare)} fill="#fff" opacity={0.13} />}
      <polygon points={poly(d.roof)} fill={`url(#roof${uid})`} stroke={shade(paint, -0.35)} strokeWidth={0.6} vectorEffect="non-scaling-stroke" />
      {d.headlights.map((h, i) => (
        <polygon key={`h${i}`} points={poly(h)} fill="#f4f7fb" stroke="#6b7480" strokeWidth={0.6} vectorEffect="non-scaling-stroke" />
      ))}
      {d.taillights.map((h, i) => (
        <polygon key={`t${i}`} points={poly(h)} fill="#d3202a" stroke="#5a0b10" strokeWidth={0.6} vectorEffect="non-scaling-stroke" />
      ))}
      {damaged.length > 1 && progress > 0 && (
        <>
          <polyline points={poly(damaged)} fill="none" stroke="#2a2a2a" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" opacity={0.7} />
          <polyline points={poly(damaged)} fill="none" stroke="#ff5a4d" strokeWidth={2} strokeDasharray="3 2" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </>
      )}
    </g>
  );
}
