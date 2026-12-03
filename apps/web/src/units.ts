import { PARAM_META, type ParamKey } from '@crashit/physics-core';

/** Display conversion per SI unit (UI only — the core is pure SI). */
export const DISPLAY: Record<string, { unit: string; k: number; digits: number }> = {
  'm/s': { unit: 'km/h', k: 3.6, digits: 1 },
  rad: { unit: '°', k: 180 / Math.PI, digits: 1 },
  'rad/s': { unit: '°/s', k: 180 / Math.PI, digits: 1 },
  m: { unit: 'm', k: 1, digits: 2 },
  '-': { unit: '', k: 1, digits: 2 },
  J: { unit: 'kJ', k: 1e-3, digits: 1 },
};

export const paramDisplay = (key: ParamKey) => DISPLAY[PARAM_META[key].unit];

export function fmt(v: number, siUnit: string, withUnit = true): string {
  const d = DISPLAY[siUnit] ?? { unit: siUnit, k: 1, digits: 2 };
  if (!Number.isFinite(v)) return '—';
  const s = (v * d.k).toFixed(d.digits);
  return withUnit && d.unit ? `${s} ${d.unit}` : s;
}

export const kmhStr = (v: number) => `${(v * 3.6).toFixed(1)} km/h`;
export const degStr = (r: number) => `${((r * 180) / Math.PI).toFixed(1)}°`;
