import { NumberInput } from '../components/fields';
import { VEH_COLORS } from '../colors';
import { useStill } from '../store';

const D = 180 / Math.PI;

export function GeometryEditor() {
  const { scenario, update } = useStill();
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
      <div className="subhead">Model zderzenia</div>
      <label className="field">
        <select
          aria-label="model zderzenia"
          value={scenario.sim.impactModel ?? 'impulse'}
          onChange={(e) => update((sc) => void (sc.sim.impactModel = e.target.value as 'impulse' | 'deformable'))}
        >
          <option value="impulse">impulsowy — dwie bryły sztywne, zderzenie chwilowe (szybki)</option>
          <option value="deformable">szczegółowy — odkształcalne konstrukcje, przebieg w czasie</option>
        </select>
      </label>
      <p className="hint-text">
        {scenario.sim.impactModel === 'deformable'
          ? 'Każde auto ma obrys z ok. 100 elementów zgniotu (zderzak, podłużnice, silnik, koła, słupki, drzwi, progi) o własnej sztywności. Zderzenie liczone co 0,4 ms od pierwszego styku do rozdzielenia; siła, zgniot, energia i przeciążenia wynikają z konstrukcji. Ok. 2× wolniej.'
          : 'Wymiana pędu w jednej chwili (Kudlich–Slibar); zgniot i czas trwania szacowane z energii (CRASH3).'}
      </p>
      <div className="subhead">Integracja</div>
      <div className="grid3">
        <NumberInput label="krok dt (CEM)" unit="ms" step={1} min={0.5} max={10} value={scenario.sim.dt * 1000} onChange={(v) => update((sc) => void (sc.sim.dt = v / 1000))} />
        <NumberInput label="t_max" unit="s" step={1} min={1} value={scenario.sim.tMax} onChange={(v) => update((sc) => void (sc.sim.tMax = v))} />
      </div>
    </div>
  );
}
