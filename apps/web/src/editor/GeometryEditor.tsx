import { NumberInput } from '../components/fields';
import { VEH_COLORS } from '../colors';
import { useApp } from '../store';

const D = 180 / Math.PI;

export function GeometryEditor() {
  const { scenario, update } = useApp();
  return (
    <div>
      <p className="hint-text">Konfiguracja w chwili zderzenia (POI): położenia środków mas, kąty odchylenia, punkt P i kierunek płaszczyzny styku (styczna).</p>
      {scenario.poi.map((p, i) => (
        <div key={i}>
          <div className="subhead">
            <i className="sw" style={{ background: VEH_COLORS[i] }} /> {scenario.vehicles[i].name}
          </div>
          <div className="grid3">
            <NumberInput label="x" unit="m" step={0.05} value={p.x} onChange={(v) => update((sc) => void (sc.poi[i].x = v))} />
            <NumberInput label="y" unit="m" step={0.05} value={p.y} onChange={(v) => update((sc) => void (sc.poi[i].y = v))} />
            <NumberInput label="ψ" unit="°" step={1} digits={1} value={p.psi * D} onChange={(v) => update((sc) => void (sc.poi[i].psi = v / D))} />
          </div>
        </div>
      ))}
      <div className="subhead">Punkt zderzenia P</div>
      <div className="grid3">
        <NumberInput label="x" unit="m" step={0.05} value={scenario.contact.point.x} onChange={(v) => update((sc) => void (sc.contact.point.x = v))} />
        <NumberInput label="y" unit="m" step={0.05} value={scenario.contact.point.y} onChange={(v) => update((sc) => void (sc.contact.point.y = v))} />
        <NumberInput label="φ styczna" unit="°" step={1} digits={1} value={scenario.contact.angle * D} onChange={(v) => update((sc) => void (sc.contact.angle = v / D))} />
      </div>
      <div className="subhead">Integracja</div>
      <div className="grid3">
        <NumberInput label="krok dt (CEM)" unit="ms" step={1} min={0.5} max={10} value={scenario.sim.dt * 1000} onChange={(v) => update((sc) => void (sc.sim.dt = v / 1000))} />
        <NumberInput label="t_max" unit="s" step={1} min={1} value={scenario.sim.tMax} onChange={(v) => update((sc) => void (sc.sim.tMax = v))} />
      </div>
    </div>
  );
}
