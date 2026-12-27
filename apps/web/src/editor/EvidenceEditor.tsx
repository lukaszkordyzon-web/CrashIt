import { NumberInput } from '../components/fields';
import { VEH_COLORS } from '../colors';
import { useStill } from '../store';

const D = 180 / Math.PI;

export function EvidenceEditor() {
  const { scenario, outcome, update } = useStill();
  return (
    <div>
      <p className="hint-text">
        Dowody i ich niepewności σ. Koszt J mierzy rozbieżność w liczbie σ (χ²) — nie trzeba ważyć metrów względem radianów. Pozycje końcowe można też przeciągać na planie 2D.
      </p>
      {[0, 1].map((i) => {
        const r = scenario.evidence.rest[i];
        const e = scenario.evidence.ees[i];
        const p = scenario.evidence.pdof[i];
        return (
          <div key={i} className="ev-block">
            <div className="subhead">
              <i className="sw" style={{ background: VEH_COLORS[i] }} /> {scenario.vehicles[i].name}
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={!!r}
                onChange={(ev) =>
                  update((sc) => {
                    const o = outcome.rest[i];
                    sc.evidence.rest[i] = ev.target.checked ? { x: o.x, y: o.y, psi: o.psi, sigmaPos: 0.3, sigmaPsi: 5 / D, unwrapped: true } : null;
                  })
                }
              />
              pozycja końcowa
            </label>
            {r && (
              <>
                <div className="grid3">
                  <NumberInput label="x" unit="m" step={0.05} value={r.x} onChange={(v) => update((sc) => void (sc.evidence.rest[i]!.x = v))} />
                  <NumberInput label="y" unit="m" step={0.05} value={r.y} onChange={(v) => update((sc) => void (sc.evidence.rest[i]!.y = v))} />
                  <NumberInput label="ψ" unit="°" step={1} digits={1} value={r.psi * D} onChange={(v) => update((sc) => void (sc.evidence.rest[i]!.psi = v / D))} />
                  <NumberInput label="σ poz." unit="m" step={0.05} min={0.01} value={r.sigmaPos} onChange={(v) => update((sc) => void (sc.evidence.rest[i]!.sigmaPos = v))} />
                  <NumberInput label="σ ψ" unit="°" step={0.5} min={0.1} digits={1} value={r.sigmaPsi * D} onChange={(v) => update((sc) => void (sc.evidence.rest[i]!.sigmaPsi = v / D))} />
                  <label className="check small" title="ψ zawiera pełne obroty (znane ze śladów). Inaczej porównanie modulo 360°.">
                    <input type="checkbox" checked={!!r.unwrapped} onChange={(ev) => update((sc) => void (sc.evidence.rest[i]!.unwrapped = ev.target.checked))} />
                    ψ z obrotami
                  </label>
                </div>
              </>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={!!e}
                onChange={(ev) =>
                  update((sc) => {
                    const v = outcome.ees[i];
                    sc.evidence.ees[i] = ev.target.checked ? { value: v, sigma: Math.max(1.5, 0.15 * v) } : null;
                  })
                }
              />
              EES (energia zgniotu)
            </label>
            {e && (
              <div className="grid3">
                <NumberInput label="EES" unit="km/h" step={1} digits={1} value={e.value * 3.6} onChange={(v) => update((sc) => void (sc.evidence.ees[i]!.value = v / 3.6))} />
                <NumberInput label="σ EES" unit="km/h" step={0.5} min={0.5} digits={1} value={e.sigma * 3.6} onChange={(v) => update((sc) => void (sc.evidence.ees[i]!.sigma = v / 3.6))} />
              </div>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={!!p}
                onChange={(ev) => update((sc) => void (sc.evidence.pdof[i] = ev.target.checked ? { value: outcome.impact.pdof[i], sigma: 12 / D } : null))}
              />
              PDOF z oceny uszkodzeń
            </label>
            {p && (
              <div className="grid3">
                <NumberInput label="PDOF" unit="°" step={5} digits={0} value={p.value * D} onChange={(v) => update((sc) => void (sc.evidence.pdof[i]!.value = v / D))} />
                <NumberInput label="σ" unit="°" step={1} min={1} digits={0} value={p.sigma * D} onChange={(v) => update((sc) => void (sc.evidence.pdof[i]!.sigma = v / D))} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
