import { type VehicleParams, WHEEL_NAMES, type WheelMode } from '@crashit/physics-core';
import { NumberInput } from '../components/fields';
import { VEH_COLORS } from '../colors';
import { useStill } from '../store';

const FIELDS: Array<[keyof VehicleParams, string, string, number]> = [
  ['mass', 'masa', 'kg', 10],
  ['Iz', 'moment bezwładności I_z', 'kg·m²', 50],
  ['length', 'długość', 'm', 0.05],
  ['width', 'szerokość', 'm', 0.05],
  ['height', 'wysokość', 'm', 0.05],
  ['lf', 'CoG → oś przednia', 'm', 0.05],
  ['lr', 'CoG → oś tylna', 'm', 0.05],
  ['frontOverhang', 'zwis przedni', 'm', 0.05],
  ['track', 'rozstaw kół', 'm', 0.02],
  ['cAlpha', 'sztywność boczna opony C_α', 'N/rad', 1000],
  ['rollingResistance', 'opór toczenia f_r', '–', 0.005],
  ['crushA', 'CRASH3 A', 'N/m', 1000],
  ['crushB', 'CRASH3 B', 'N/m²', 10000],
  ['damageWidth', 'szerokość strefy zgniotu L', 'm', 0.1],
];

const MODES: Array<[WheelMode, string]> = [
  ['rolling', 'toczy się'],
  ['braked', 'hamowane'],
  ['locked', 'zablokowane'],
];

export function VehiclesEditor() {
  const { scenario, update } = useStill();
  return (
    <div className="veh-cols">
      {scenario.vehicles.map((v, i) => (
        <div key={i} className="veh-col">
          <h4>
            <i className="sw" style={{ background: VEH_COLORS[i] }} />
            <input className="name" value={v.name} onChange={(e) => update((sc) => void (sc.vehicles[i].name = e.target.value))} />
          </h4>
          {FIELDS.map(([k, label, unit, step]) => (
            <NumberInput
              key={k}
              label={label}
              unit={unit}
              step={step}
              min={0}
              value={v[k] as number}
              onChange={(val) =>
                update((sc) => {
                  const veh = sc.vehicles[i];
                  // CRASH3 A/B shown here are those of the damaged face: the structure model reads the per-face table, so keep it in step
                  if ((k === 'crushA' || k === 'crushB') && veh.stiffness) {
                    const f = k === 'crushA' ? 'A' : 'B';
                    for (const face of ['front', 'rear', 'side'] as const) {
                      const st = veh.stiffness[face];
                      if (st && st.A === veh.crushA && st.B === veh.crushB) veh.stiffness[face] = { ...st, [f]: val };
                    }
                  }
                  (veh[k] as number) = val;
                })
              }
            />
          ))}
          <div className="subhead">Stan kół po zderzeniu</div>
          {scenario.wheels[i].map((w, j) => (
            <div key={j} className="wheel-row">
              <span className="wheel-name">{WHEEL_NAMES[j]}</span>
              <select value={w.mode} onChange={(e) => update((sc) => void (sc.wheels[i][j].mode = e.target.value as WheelMode))}>
                {MODES.map(([m, l]) => (
                  <option key={m} value={m}>
                    {l}
                  </option>
                ))}
              </select>
              {w.mode === 'braked' && (
                <NumberInput title="stopień hamowania k_b" value={w.brakeFactor} step={0.05} min={0} max={1} onChange={(val) => update((sc) => void (sc.wheels[i][j].brakeFactor = val))} />
              )}
              {w.mode === 'locked' && (
                <NumberInput title="mnożnik μ (np. koło uszkodzone, żłobiące)" value={w.muFactor} step={0.05} min={0} onChange={(val) => update((sc) => void (sc.wheels[i][j].muFactor = val))} />
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
