import { PARAM_KEYS, PARAM_META, type ParamKey } from '@crashit/physics-core';
import { NumberInput } from '../components/fields';
import { useStill } from '../store';
import { DISPLAY } from '../units';

const DEFAULT_BOUNDS: Record<ParamKey, [number, number]> = {
  v1: [1, 35],
  v2: [0, 30],
  beta1: [-0.25, 0.25],
  beta2: [-0.25, 0.25],
  omega1: [-0.5, 0.5],
  omega2: [-0.5, 0.5],
  contactShift: [-0.5, 0.5],
  contactAngle: [-0.26, 0.26],
  e: [0, 0.4],
  muC: [0.2, 0.9],
  muRoad: [0.6, 0.95],
  impactDx: [-2, 2],
  impactDy: [-2, 2],
  psi1Off: [-0.3, 0.3],
  psi2Off: [-0.3, 0.3],
  kb1: [0, 0.93],
  kb2: [0, 0.93],
  meet: [0, 1],
  off1: [-1, 1],
  off2: [-1, 1],
};

/** Current parameter values (forward simulation) + which ones are unknowns for CEM (with bounds). */
export function ParamsEditor() {
  const { scenario, update } = useStill();
  return (
    <div>
      <p className="hint-text">
        Wartości poniżej sterują symulacją wprost (podgląd na żywo). Zaznacz <b>?</b>, aby uczynić parametr niewiadomą solvera i ustaw zakres poszukiwań.
      </p>
      <table className="tbl params">
        <thead>
          <tr>
            <th>parametr</th>
            <th>wartość</th>
            <th title="niewiadoma CEM">?</th>
            <th>min</th>
            <th>max</th>
          </tr>
        </thead>
        <tbody>
          {PARAM_KEYS.filter((k) => !['meet', 'off1', 'off2'].includes(k)).map((key) => {
            const meta = PARAM_META[key];
            const d = DISPLAY[meta.unit];
            const u = scenario.unknowns.find((q) => q.key === key);
            return (
              <tr key={key}>
                <td>
                  {meta.label}
                  {d.unit && <span className="muted"> [{d.unit}]</span>}
                </td>
                <td>
                  <NumberInput
                    value={scenario.values[key] * d.k}
                    digits={d.digits + 1}
                    step={d.k === 1 ? 0.01 : 1}
                    onChange={(v) => update((sc) => void (sc.values[key] = v / d.k))}
                  />
                </td>
                <td>
                  <input
                    type="checkbox"
                    checked={!!u}
                    aria-label={`${key} niewiadomy`}
                    onChange={(e) =>
                      update((sc) => {
                        if (e.target.checked) sc.unknowns.push({ key, lo: DEFAULT_BOUNDS[key][0], hi: DEFAULT_BOUNDS[key][1] });
                        else sc.unknowns = sc.unknowns.filter((q) => q.key !== key);
                      })
                    }
                  />
                </td>
                <td>
                  {u && (
                    <NumberInput
                      value={u.lo * d.k}
                      digits={d.digits}
                      step={d.k === 1 ? 0.05 : 1}
                      onChange={(v) => update((sc) => void (sc.unknowns.find((q) => q.key === key)!.lo = v / d.k))}
                    />
                  )}
                </td>
                <td>
                  {u && (
                    <NumberInput
                      value={u.hi * d.k}
                      digits={d.digits}
                      step={d.k === 1 ? 0.05 : 1}
                      onChange={(v) => update((sc) => void (sc.unknowns.find((q) => q.key === key)!.hi = v / d.k))}
                    />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
