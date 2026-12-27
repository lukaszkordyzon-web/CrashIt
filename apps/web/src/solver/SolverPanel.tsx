import { computeCost } from '@crashit/cem-solver';
import { PARAM_META } from '@crashit/physics-core';
import { useState } from 'react';
import { Histogram, LineChart } from '../components/charts';
import { NumberInput } from '../components/fields';
import { VEH_COLORS } from '../colors';
import { useStill } from '../store';
import { DISPLAY, fmt } from '../units';
import { defaultWorkers, useSolver } from './useSolver';

export function SolverPanel() {
  const { solver, scenario } = useStill();
  const { start, stop } = useSolver();
  const [settings, setSettings] = useState({ samples: 500, maxIter: 40, seed: 1, workers: defaultWorkers() });
  const set = (k: keyof typeof settings) => (v: number) => setSettings({ ...settings, [k]: Math.round(v) });
  const hist = solver.history;
  const last = hist[hist.length - 1];

  return (
    <section className="card">
      <h3>Solver odwrotny — CEM</h3>
      <div className="grid2">
        <NumberInput label="próbek / iterację" value={settings.samples} onChange={set('samples')} step={50} min={50} />
        <NumberInput label="maks. iteracji" value={settings.maxIter} onChange={set('maxIter')} step={5} min={2} />
        <NumberInput label="seed" value={settings.seed} onChange={set('seed')} step={1} min={0} />
        <NumberInput label="Web Workery" value={settings.workers} onChange={set('workers')} step={1} min={1} />
      </div>
      <div className="row">
        {!solver.running ? (
          <button className="primary" onClick={() => start(settings)} data-testid="solve">
            ▶ Rozwiąż ({scenario.unknowns.length} niewiadomych)
          </button>
        ) : (
          <button className="danger" onClick={stop}>
            ■ Zatrzymaj
          </button>
        )}
        {solver.running && <span className="muted">iteracja {last ? last.iter + 1 : 0}…</span>}
      </div>
      {solver.error && <div className="status status-critical">⛔ {solver.error}</div>}
      {hist.length > 0 && (
        <>
          <div className="subhead">Zbieżność (koszt J, skala log)</div>
          <LineChart
            log
            xLabel="iteracja"
            series={[
              { name: 'J najlepsze', color: VEH_COLORS[0], values: hist.map((h) => h.bestJ) },
              { name: 'J elity (średnia)', color: VEH_COLORS[1], values: hist.map((h) => h.eliteMeanJ) },
            ]}
          />
          <div className="legend">
            <span>
              <i className="sw" style={{ background: VEH_COLORS[0] }} /> J najlepsze
            </span>
            <span>
              <i className="sw" style={{ background: VEH_COLORS[1] }} /> J elity (średnia)
            </span>
          </div>
        </>
      )}
      <Results />
    </section>
  );
}

function Results() {
  const { solver, scenario, outcome } = useStill();
  const { result, posterior } = solver;
  if (!result || !posterior) return null;
  const nRes = computeCost(scenario, scenario.values, outcome).nResiduals;
  const nu = nRes - result.space.d;
  const chi = nu > 0 ? result.bestJ / nu : NaN;
  const essOk = posterior.ess >= 200;
  return (
    <div data-testid="results">
      <div className="subhead">Wynik</div>
      <div className="kv">
        <span>status</span>
        <b>
          {result.stopReason === 'converged' ? '✓ zbieżny' : result.stopReason === 'aborted' ? '■ przerwany' : '⚠ limit iteracji'} · {result.iterations} iter. · {result.evaluations} symulacji ·{' '}
          {solver.elapsed.toFixed(1)} s
        </b>
        <span>J_min</span>
        <b>{result.bestJ.toFixed(3)}</b>
        <span>J_min / ν</span>
        <b>
          {nu > 0 ? `${chi.toFixed(2)} (ν = ${nu})` : `— (ν = ${nu} ≤ 0: problem niedookreślony, wynik to rozkład)`}
        </b>
        <span>ESS posteriora</span>
        <b className={essOk ? '' : 'warn-text'}>
          {posterior.ess.toFixed(0)} / {posterior.nSamples} {essOk ? '' : '⚠ mało efektywnych próbek — zwiększ liczbę próbek'}
        </b>
      </div>
      {solver.stale && <div className="status status-warning">⚠ Scenariusz zmieniono po obliczeniu — wynik nieaktualny.</div>}
      <table className="tbl">
        <thead>
          <tr>
            <th>parametr</th>
            <th>najlepszy</th>
            <th>P5</th>
            <th>P50</th>
            <th>P95</th>
            {scenario.truth && <th>prawda</th>}
          </tr>
        </thead>
        <tbody>
          {posterior.marginals.map((m) => (
            <tr key={m.key}>
              <td>{PARAM_META[m.key as keyof typeof PARAM_META].label}</td>
              <td>{fmt(m.best, m.unit)}</td>
              <td>{fmt(m.q05, m.unit, false)}</td>
              <td>{fmt(m.q50, m.unit, false)}</td>
              <td>{fmt(m.q95, m.unit, false)}</td>
              {scenario.truth && <td className="muted">{fmt(scenario.truth[m.key as keyof typeof scenario.truth], m.unit, false)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="subhead">Rozkłady a posteriori (pasmo: P5–P95, biała linia: najlepszy{scenario.truth ? ', zielona: prawda' : ''})</div>
      <div className="hists">
        {posterior.marginals.map((m, k) => (
          <div key={m.key} className="hist">
            <div className="hist-title">
              {PARAM_META[m.key as keyof typeof PARAM_META].label} [{DISPLAY[m.unit].unit || '–'}]
            </div>
            <Histogram
              counts={m.hist.counts}
              lo={m.hist.lo}
              hi={m.hist.hi}
              q05={m.q05}
              q95={m.q95}
              best={m.best}
              truth={scenario.truth?.[m.key as keyof typeof scenario.truth]}
              color={k === 1 ? VEH_COLORS[1] : VEH_COLORS[0]}
              format={(v) => fmt(v, m.unit, false)}
            />
          </div>
        ))}
      </div>
      <div className="subhead">Korelacje parametrów</div>
      <CorrMatrix keys={posterior.marginals.map((m) => m.key)} corr={posterior.corr} />
    </div>
  );
}

function CorrMatrix({ keys, corr }: { keys: string[]; corr: number[][] }) {
  const c = 26;
  const pad = 78;
  // Diverging blue ↔ red with a neutral gray midpoint.
  const color = (r: number) => {
    const a = Math.min(1, Math.abs(r));
    const pole = r >= 0 ? [51, 140, 237] : [235, 98, 99];
    const mid = [56, 56, 56];
    return `rgb(${pole.map((p, i) => Math.round(mid[i] + (p - mid[i]) * a)).join(',')})`;
  };
  return (
    <svg width={pad + c * keys.length} height={c * keys.length} className="corr">
      {keys.map((k, i) => (
        <text key={k} x={pad - 4} y={i * c + c / 2 + 4} className="tick" textAnchor="end">
          {k}
        </text>
      ))}
      {corr.map((row, i) =>
        row.map((r, j) => (
          <g key={`${i}-${j}`}>
            <rect x={pad + j * c + 1} y={i * c + 1} width={c - 2} height={c - 2} rx={3} fill={color(r)}>
              <title>{`corr(${keys[i]}, ${keys[j]}) = ${r.toFixed(2)}`}</title>
            </rect>
            {Math.abs(r) > 0.5 && i !== j && (
              <text x={pad + j * c + c / 2} y={i * c + c / 2 + 3} className="cell-label" textAnchor="middle">
                {r.toFixed(1)}
              </text>
            )}
          </g>
        )),
      )}
    </svg>
  );
}
