import type { Face } from '@crashit/physics-core';
import { findModel, toVehicleParams } from '@crashit/vehicle-db';
import { useMemo } from 'react';
import { CarTop } from '../ui-2d/CarTop';
import { fieldFromDamage } from '../ui-3d/deformation';
import { type CaseDamage, damageSpec, type CaseVehicle, type DamageFace, FACE_LABEL, ROOF_ZONES, ZONE_LABELS } from './case';

/** Toggle one zone. The first face clicked is the main impact face; zones on other faces are added as further damage. */
export function toggleZone(d: CaseDamage | null, face: DamageFace, i: number, severity: CaseDamage['severity'] = 'medium'): CaseDamage | null {
  if (!d) return face === 'roof' ? null : { face, zones: [i], severity };
  if (face === d.face) {
    let zs = d.zones.includes(i) ? d.zones.filter((z) => z !== i) : [...d.zones, i].sort();
    // keep zones contiguous
    if (zs.length === 2 && Math.abs(zs[0] - zs[1]) === 2) zs = [0, 1, 2];
    if (zs.length) return { ...d, zones: zs };
    // main face cleared: the next damaged side becomes the main one
    const other = { ...(d.other ?? {}) };
    const next = (Object.keys(other) as DamageFace[]).find((f) => f !== 'roof' && other[f]?.length) as Exclude<DamageFace, 'roof'> | undefined;
    if (!next) return { ...d, zones: [] };
    const zn = other[next]!;
    delete other[next];
    return { ...d, face: next, zones: zn, other };
  }
  const other = { ...(d.other ?? {}) };
  const cur = other[face] ?? [];
  const zs = cur.includes(i) ? cur.filter((z) => z !== i) : [...cur, i].sort();
  if (zs.length) other[face] = zs;
  else delete other[face];
  return { ...d, other };
}

/** Make another damaged side the main impact face (the old main face joins the further damage). */
export function setMainFace(d: CaseDamage, face: Exclude<DamageFace, 'roof'>): CaseDamage {
  if (face === d.face) return d;
  const other = { ...(d.other ?? {}) };
  const zs = other[face] ?? [1];
  delete other[face];
  if (d.zones.length) other[d.face] = d.zones;
  return { ...d, face, zones: zs, other };
}

const W = 300;
const H = 170;

/**
 * Car seen from above (front to the right) with 12 clickable zones (3 per side). Clicking a zone on another side
 * adds it as further damage (corner hit, roll-over, a post); the main face is crushed on the drawing at the chosen severity.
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

  const toggle = (face: DamageFace, i: number) => {
    const n = toggleZone(d, face, i, d?.severity);
    if (n) onChange(n);
  };
  const isOn = (face: DamageFace, i: number) => !!d && ((d.face === face && d.zones.includes(i)) || !!d.other?.[face]?.includes(i));
  const isMain = (face: DamageFace, i: number) => !!d && d.face === face && d.zones.includes(i);

  return (
    <div className="dd-wrap">
    <div className="dd-label">przód auta po prawej</div>
    <svg width={W} height={H} className="damage-diagram" data-testid="damage-diagram">
      <CarTop v={v} pose={{ x: 0, y: 0, psi: 0 }} color={color} variant="wreck" crush={field} sx={sx} sy={sy} k={k} />
      {zones.map((z) => {
        const on = isOn(z.face, z.i);
        return (
          <g key={`${z.face}${z.i}`} className={`dz ${on ? 'on' : ''} ${on && !isMain(z.face, z.i) ? 'other' : ''}`} onClick={() => toggle(z.face, z.i)} data-testid={`zone-${z.face}-${z.i}`}>
            <rect x={z.x} y={z.y} width={z.w} height={z.h} rx={5} />
            <title>{`${FACE_LABEL[z.face]} — ${ZONE_LABELS[z.face][z.i]}`}</title>
          </g>
        );
      })}
    </svg>
    <div className="dd-roof" data-testid="roof-zones">
      <span>Dach:</span>
      {ROOF_ZONES.map((l, i) => (
        <button key={i} className={`chip ${isOn('roof', i) ? 'on' : ''}`} disabled={!d} onClick={() => toggle('roof', i)} data-testid={`zone-roof-${i}`}>
          {l.replace(' dachu', '')}
        </button>
      ))}
    </div>
    </div>
  );
}
