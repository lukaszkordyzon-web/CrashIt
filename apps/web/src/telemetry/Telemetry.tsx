import { computeCost } from '@crashit/cem-solver';
import { pdofToClock } from '@crashit/physics-core';
import { PdofDial, StackBar } from '../components/charts';
import { VEH_COLORS } from '../colors';
import { useApp } from '../store';
import { degStr, kmhStr } from '../units';

const G = 9.81;
const DT_C = [0.08, 0.1, 0.15];

export function Telemetry() {
  const { scenario, outcome } = useApp();
  const im = outcome.impact;
  const cost = computeCost(scenario, scenario.values, outcome);
  const statusText: Record<string, [string, string]> = {
    OK: ['status-good', '✓ OK'],
    NO_CONTACT: ['status-critical', '⛔ brak kontaktu: pojazdy się oddalają w punkcie P (u_n ≤ 0)'],
    JAM: ['status-warning', '⚠ JAM: model poślizgowy bez rozwiązania (duży mimośród i μc)'],
    NOT_STOPPED: ['status-warning', '⚠ pojazdy nie zatrzymały się przed t_max'],
  };
  const [cls, txt] = statusText[outcome.status];
  const kJ = (v: number) => `${(v / 1000).toFixed(1)} kJ`;
  const W = outcome.post ? outcome.post.kinetic0 : [0, 0];
  const residual = outcome.post ? outcome.post.kineticEnd[0] + outcome.post.kineticEnd[1] : 0;

  return (
    <section className="card" data-testid="telemetry">
      <h3>Telemetria zderzenia</h3>
      <div className={`status ${cls}`}>{txt}</div>
      {outcome.status !== 'NO_CONTACT' && (
        <>
          <table className="tbl">
            <thead>
              <tr>
                <th />
                <th>
                  <i className="sw" style={{ background: VEH_COLORS[0] }} /> P1
                </th>
                <th>
                  <i className="sw" style={{ background: VEH_COLORS[1] }} /> P2
                </th>
              </tr>
            </thead>
            <tbody>
              <Row label="prędkość w chwili zderzenia" a={kmhStr(scenario.values.v1)} b={kmhStr(scenario.values.v2)} />
              <Row label="prędkość po zderzeniu" a={kmhStr(Math.hypot(im.post[0].vx, im.post[0].vy))} b={kmhStr(Math.hypot(im.post[1].vx, im.post[1].vy))} />
              <Row label="|Δv|" a={kmhStr(Math.hypot(im.dv[0].x, im.dv[0].y))} b={kmhStr(Math.hypot(im.dv[1].x, im.dv[1].y))} strong />
              <Row label="Δω (zmiana prędk. kątowej)" a={`${degStr(im.dOmega[0])}/s`} b={`${degStr(im.dOmega[1])}/s`} />
              <Row label="PDOF (godzina)" a={`${pdofToClock(im.pdof[0]).toFixed(1)} h`} b={`${pdofToClock(im.pdof[1]).toFixed(1)} h`} />
              <Row label="EES (model, podział wg sztywności)" a={kmhStr(outcome.ees[0])} b={kmhStr(outcome.ees[1])} />
              <Row
                label="EES (dowód)"
                a={scenario.evidence.ees[0] ? `${kmhStr(scenario.evidence.ees[0].value)} ± ${(scenario.evidence.ees[0].sigma * 3.6).toFixed(1)}` : '—'}
                b={scenario.evidence.ees[1] ? `${kmhStr(scenario.evidence.ees[1].value)} ± ${(scenario.evidence.ees[1].sigma * 3.6).toFixed(1)}` : '—'}
              />
              <Row
                label={`śr. przeciążenie (Δt_c = ${DT_C[1] * 1000} ms; ${DT_C[0] * 1000}–${DT_C[2] * 1000})`}
                a={gStr(Math.hypot(im.dv[0].x, im.dv[0].y))}
                b={gStr(Math.hypot(im.dv[1].x, im.dv[1].y))}
              />
              <Row label="czas do zatrzymania" a={`${outcome.post?.tStop[0].toFixed(2)} s`} b={`${outcome.post?.tStop[1].toFixed(2)} s`} />
            </tbody>
          </table>
          <div className="kv">
            <span>tryb zderzenia</span>
            <b>{im.mode === 'stick' ? 'pełne (sticking) — prędkość względna w P zanika' : 'poślizgowe (sliding) — impuls na krawędzi stożka tarcia μc'}</b>
            <span>prędkość zbliżania u_n</span>
            <b>{kmhStr(im.un)}</b>
            <span>masa efektywna (normalna)</span>
            <b>{im.massEffN.toFixed(0)} kg</b>
            <span>impuls |S|</span>
            <b>{(Math.hypot(im.S.x, im.S.y) / 1000).toFixed(2)} kN·s</b>
          </div>

          <div className="subhead">Bilans energii: T₀ = {kJ(im.kineticBefore)} (kontrola: |E_def − ΔT| = {Math.abs(im.eDef - im.eDefCheck).toExponential(1)} J)</div>
          <StackBar
            total={im.kineticBefore}
            unit={kJ}
            parts={[
              { name: 'deformacja E_def', value: Math.max(0, im.eDef), color: '#00a888' },
              { name: 'tarcie P1 (do zatrzymania)', value: W[0] - (outcome.post?.kineticEnd[0] ?? 0), color: VEH_COLORS[0] },
              { name: 'tarcie P2 (do zatrzymania)', value: W[1] - (outcome.post?.kineticEnd[1] ?? 0), color: VEH_COLORS[1] },
              ...(residual > 1 ? [{ name: 'pozostała energia kin.', value: residual, color: '#d28e05' }] : []),
            ]}
          />

          <div className="subhead">PDOF (kierunek, z którego działa siła)</div>
          <div className="row">
            <PdofDial pdof={im.pdof[0]} color={VEH_COLORS[0]} label="P1" />
            <PdofDial pdof={im.pdof[1]} color={VEH_COLORS[1]} label="P2" />
          </div>
        </>
      )}

      <div className="subhead">
        Funkcja kosztu J = {cost.J.toFixed(3)} ({cost.nResiduals} residuów)
      </div>
      <table className="tbl cost">
        <thead>
          <tr>
            <th>składnik</th>
            <th>odchyłka</th>
            <th>wkład do J</th>
          </tr>
        </thead>
        <tbody>
          {cost.terms.map((t) => (
            <tr key={t.key}>
              <td>{t.label}</td>
              <td>{t.dof > 0 ? `${t.sigma >= 0 ? '' : '−'}${Math.abs(t.sigma).toFixed(2)} σ` : t.key.startsWith('prior') ? `${t.sigma.toFixed(2)} σ` : ''}</td>
              <td>
                <span className="cbar" style={{ width: `${Math.min(100, (t.contribution / Math.max(cost.J, 1e-9)) * 100)}%` }} />
                {t.contribution.toFixed(3)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const gStr = (dv: number) => `${(dv / (G * DT_C[1])).toFixed(1)} g (${(dv / (G * DT_C[2])).toFixed(1)}–${(dv / (G * DT_C[0])).toFixed(1)})`;

function Row({ label, a, b, strong }: { label: string; a: string; b: string; strong?: boolean }) {
  return (
    <tr className={strong ? 'strong' : ''}>
      <td>{label}</td>
      <td>{a}</td>
      <td>{b}</td>
    </tr>
  );
}
