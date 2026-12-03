import type { Face } from '@crashit/physics-core';
import { findModel, toVehicleParams } from '@crashit/vehicle-db';
import { useMemo } from 'react';
import { CarTop } from '../ui-2d/CarTop';
import { fieldFromDamage } from '../ui-3d/deformation';
import { type CaseDamage, damageSpec, type CaseVehicle, FACE_LABEL, ZONE_LABELS } from './case';

const W = 300;
const H = 170;

/**
 * Car seen from above (front to the right) with 12 clickable zones (3 per side). Clicking a zone on another side
 * moves the damage to that side; the marked area is crushed on the drawing at the chosen severity.
 */
export function DamageDiagram({ cv, color, onChange }: { cv: CaseVehicle; color: string; onChange: (d: CaseDamage) => void }) {
  const model = cv.modelId ? findModel(cv.modelId) : undefined;
  const v = useMemo(() => (model ? toVehicleParams(model, cv.extraMass, cv.damage?.face ?? 'front') : null), [model, cv.extraMass, cv.damage?.face]);
  if (!model || !v) return <div className="muted">Najpierw wybierz model pojazdu.</div>;
  const k = Math.min((W - 90) / v.length, (H - 70) / v.width);
  const f = v.lf + v.frontOverhang;
  const r = v.length - f;
  const cx = (f - r) / 2;
  const sx = (x: number) => W / 2 + (x - cx) * k;
  const sy = (y: number) => H / 2 - y * k;
  const spec = damageSpec(cv);
  const field = spec ? fieldFromDamage({ ...v, damageWidth: spec.width }, spec) : null;
  const d = cv.damage;

  // zone rectangles (screen coords), 3 per face
  const zones: Array<{ face: Face; i: number; x: number; y: number; w: number; h: number }> = [];
  const gap = 6;
  const band = 26;
  const Lx = v.length * k;
  const Wy = v.width * k;
  for (let i = 0; i < 3; i++) {
    // front: right edge, zones from left (top of screen = +y) to right (bottom)
    zones.push({ face: 'front', i, x: sx(f) + gap, y: sy(v.width / 2) + (i * Wy) / 3, w: band, h: Wy / 3 - 2 });
    zones.push({ face: 'rear', i, x: sx(-r) - gap - band, y: sy(v.width / 2) + (i * Wy) / 3, w: band, h: Wy / 3 - 2 });
    // sides: zones from front (right of screen) to rear
    zones.push({ face: 'left', i, x: sx(f) - ((i + 1) * Lx) / 3 + 1, y: sy(v.width / 2) - gap - band, w: Lx / 3 - 2, h: band });
    zones.push({ face: 'right', i, x: sx(f) - ((i + 1) * Lx) / 3 + 1, y: sy(-v.width / 2) + gap, w: Lx / 3 - 2, h: band });
  }

  const toggle = (face: Face, i: number) => {
    if (!d || d.face !== face) return onChange({ face, zones: [i], severity: d?.severity ?? 'medium' });
    let zs = d.zones.includes(i) ? d.zones.filter((z) => z !== i) : [...d.zones, i].sort();
    // keep zones contiguous
    if (zs.length === 2 && Math.abs(zs[0] - zs[1]) === 2) zs = [0, 1, 2];
    onChange({ ...d, zones: zs });
  };

  return (
    <div className="dd-wrap">
    <div className="dd-label">widok z góry · przód auta po prawej ▶</div>
    <svg width={W} height={H} className="damage-diagram" data-testid="damage-diagram">
      <CarTop v={v} pose={{ x: 0, y: 0, psi: 0 }} color={color} variant="wreck" crush={field} sx={sx} sy={sy} k={k} />
      {zones.map((z) => {
        const on = d?.face === z.face && d.zones.includes(z.i);
        return (
          <g key={`${z.face}${z.i}`} className={`dz ${on ? 'on' : ''}`} onClick={() => toggle(z.face, z.i)} data-testid={`zone-${z.face}-${z.i}`}>
            <rect x={z.x} y={z.y} width={z.w} height={z.h} rx={5} />
            <title>{`${FACE_LABEL[z.face]} — ${ZONE_LABELS[z.face][z.i]}`}</title>
          </g>
        );
      })}
    </svg>
    </div>
  );
}
