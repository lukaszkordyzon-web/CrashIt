import type { Pose, VehicleParams } from '@crashit/physics-core';
import { useMemo } from 'react';
import { type CrushField, computeDisplacements } from '../ui-3d/deformation';
import { type Pt, shade, topShape } from './topShape';

export type CarVariant = 'solid' | 'wreck' | 'ghost' | 'outline' | 'sketch';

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
 * Flat plan view of a car (body, glasshouse, roof, lamps, mirrors, crisp shadow) in body
 * coordinates — the group transform maps it onto the map (pose + view scale), so strokes use non-scaling-stroke.
 */
export function CarTop({
  v,
  pose,
  color,
  variant = 'solid',
  crush = null,
  progress = 1,
  steer = null,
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
  /** Steering angle of the front wheels [rad]; the wheels are drawn through the body when given. */
  steer?: number | null;
  sx: (x: number) => number;
  sy: (y: number) => number;
  k: number;
  onPointerDown?: (e: React.PointerEvent) => void;
  title?: string;
  testId?: string;
}) {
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
        {/* dark halo: the dashes stay readable on a light map */}
        {!ghost && <polygon points={poly(d.body.pts)} fill="none" stroke="#17181a" strokeOpacity={0.55} strokeWidth={3.2} vectorEffect="non-scaling-stroke" />}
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

  if (variant === 'sketch') {
    // plan sytuacyjny: line drawing — outline in the vehicle colour, windscreen, front marked, crush in red
    const damaged = d.body.pts.filter((_, i) => d.body.hit[i]);
    return (
      <g transform={transform} onPointerDown={onPointerDown} style={style} data-testid={testId}>
        {title && <title>{title}</title>}
        <polygon points={poly(d.body.pts)} fill="#ffffff" fillOpacity={0.92} stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        <polygon points={poly(d.glass)} fill="none" stroke="#6b7280" strokeWidth={0.8} vectorEffect="non-scaling-stroke" />
        {d.headlights.map((h, i) => (
          <polygon key={`h${i}`} points={poly(h)} fill={color} />
        ))}
        {damaged.length > 1 && <polyline points={poly(damaged)} fill="none" stroke="#d11a2a" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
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
      {/* crisp, offset shadow (flat style: no blur, no gradients) */}
      <polygon points={poly(d.body.pts)} fill="#000" opacity={0.28} transform="translate(0.07,-0.09)" />
      {d.mirrors.map((m, i) => (
        <polygon key={`m${i}`} points={poly(m)} fill={shade(paint, -0.18)} />
      ))}
      <polygon points={poly(d.body.pts)} fill={paint} stroke={shade(paint, -0.45)} strokeWidth={1} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      {detail && d.bumpers.map((b, i) => <polygon key={`b${i}`} points={poly(b)} fill="#202226" />)}
      {detail &&
        d.creases.map((c, i) => <polyline key={`c${i}`} points={poly(c)} fill="none" stroke={shade(paint, -0.22)} strokeWidth={0.8} vectorEffect="non-scaling-stroke" />)}
      <polygon points={poly(d.glass)} fill="#1c2530" />
      <polygon points={poly(d.roof)} fill={shade(paint, 0.12)} />
      {d.headlights.map((h, i) => (
        <polygon key={`h${i}`} points={poly(h)} fill="#f2f5f8" />
      ))}
      {d.taillights.map((h, i) => (
        <polygon key={`t${i}`} points={poly(h)} fill="#c8232c" />
      ))}
      {steer !== null &&
        [
          [v.lf, 1, steer],
          [v.lf, -1, steer],
          [-v.lr, 1, 0],
          [-v.lr, -1, 0],
        ].map(([x, side, a], i) => {
          const r = v.wheelRadius ?? 0.31;
          return (
            <rect
              key={`w${i}`}
              className="car-wheel"
              x={-r}
              y={-0.13}
              width={2 * r}
              height={0.26}
              rx={0.06}
              transform={`translate(${x},${side * (v.track / 2)}) rotate(${(a * 180) / Math.PI})`}
              fill="#0d0e10"
              stroke="#ffffff"
              strokeOpacity={0.75}
              strokeWidth={0.8}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      {damaged.length > 1 && progress > 0 && (
        <>
          <polyline points={poly(damaged)} fill="none" stroke="#ff5a4d" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </>
      )}
    </g>
  );
}
