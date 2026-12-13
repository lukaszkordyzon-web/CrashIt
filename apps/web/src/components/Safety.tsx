import { assessSafety, type ElementCrush, type ImpactKind, type IntrusionRating, type OccupantLoads, pdofToClock, type Scenario, type SimOutcome, type VehicleParams, type WheelDamage } from '@crashit/physics-core';
import { useMemo, useState } from 'react';
import { VEH_COLORS } from '../colors';

const G = 9.81;
const WHEEL_NAME = ['przednie lewe', 'przednie prawe', 'tylne lewe', 'tylne prawe'];
const KIND: Record<ImpactKind, string> = {
  frontal: 'czołowe',
  'near-side': 'boczne od strony kierowcy',
  'far-side': 'boczne od strony pasażera',
  rear: 'w tył',
};
const RATING: Record<IntrusionRating, { cls: string; icon: string; text: string }> = {
  none: { cls: 'status-good', icon: '✓', text: 'zachowana — zgniot zatrzymał się w strefie kontrolowanego zgniotu' },
  minor: { cls: 'status-warning', icon: '!', text: 'lekko naruszona' },
  major: { cls: 'status-serious', icon: '!!', text: 'naruszona' },
  severe: { cls: 'status-critical', icon: '✕', text: 'poważnie naruszona' },
};
const riskCls = (p: number) => (p < 0.1 ? 'status-good' : p < 0.3 ? 'status-warning' : p < 0.6 ? 'status-serious' : 'status-critical');
const asiClass = (a: number) => (a <= 1 ? 'A' : a <= 1.4 ? 'B' : a <= 1.9 ? 'C' : 'poza klasami');
const cm = (m: number) => `${Math.round(m * 100)} cm`;
const deg = (r: number) => Math.round((Math.abs(r) * 180) / Math.PI);

function wheelText(w: WheelDamage): string {
  if (w.state === 'jammed') return `zablokowane — wciśnięte o ${cm(w.intrusion)} (uszkodzone zawieszenie)`;
  const dir = w.toe > 0 ? 'w lewo' : 'w prawo';
  return `wygięte — skręcone o ok. ${deg(w.toe)}° ${dir}, trze i hamuje`;
}

const SIDE_M: Record<string, [string, string]> = { left: ['lewy', 'lewa'], right: ['prawy', 'prawa'] };

/** Crushed structural parts of one vehicle (detailed model), deepest first. */
export function crushedParts(v: VehicleParams, profile: ElementCrush[]): Array<{ name: string; depth: number }> {
  const best = new Map<string, number>();
  for (const e of profile) {
    if (e.crush < 0.03) continue;
    const lr = e.face === 'front' || e.face === 'rear' ? (e.s >= 0 ? 'left' : 'right') : e.face;
    const [m, f] = SIDE_M[lr];
    const where = e.face === 'front' ? 'przód' : e.face === 'rear' ? 'tył' : e.face === 'left' ? 'lewy bok' : 'prawy bok';
    let name: string;
    switch (e.part) {
      case 'bumper':
        name = `${where}: belka zderzaka`;
        break;
      case 'rail':
        name = `${where}: podłużnica ${f}`;
        break;
      case 'fender':
        name = `${where}: błotnik ${m}`;
        break;
      case 'corner':
        name = `${where}: narożnik ${m}`;
        break;
      case 'pillar':
        name = `${where}: słupek ${Math.abs(e.s - (v.lf - 0.5)) < 0.2 ? 'A' : Math.abs(e.s - (v.lf - 1.35)) < 0.2 ? 'B' : 'C'}`;
        break;
      case 'wheel':
        name = `${where}: nadkole ${e.s > 0 ? 'przednie' : 'tylne'}`;
        break;
      case 'door':
        name = `${where}: drzwi ${e.s > v.lf - 1.35 ? 'przednie' : 'tylne'}`;
        break;
      default:
        name = `${where}: błotnik ${e.s > 0 ? 'przedni' : 'tylny'}`;
    }
    best.set(name, Math.max(best.get(name) ?? 0, e.crush));
  }
  return [...best.entries()].map(([name, depth]) => ({ name, depth })).sort((a, b) => b.depth - a.depth);
}

function OccupantRows({ o, kind }: { o: OccupantLoads; kind: ImpactKind }) {
  const g = (a: number) => `${Math.round(a / G)} g`;
  return (
    <>
      {(kind === 'frontal' || kind === 'rear') && (
        <tr>
          <td title="najwyższa średnia z 3 ms przyspieszenia klatki piersiowej od pasa i poduszki; limit homologacyjny FMVSS 208: 60 g">klatka piersiowa (3 ms)</td>
          <td className={o.chest3ms > 60 * G ? 'warn' : ''}>{g(o.chest3ms)}</td>
        </tr>
      )}
      {kind === 'frontal' && (
        <tr>
          <td title="przemieszczenie tułowia do przodu względem fotela (luz pasa, wydłużenie pasa, ugięcie poduszki)">przemieszczenie tułowia</td>
          <td className={o.wheelContact ? 'warn' : ''}>
            {cm(Math.max(0, o.excursion))}
            {o.wheelContact ? ' — poduszka dobita, uderzenie w kierownicę' : ''}
          </td>
        </tr>
      )}
      {kind === 'near-side' && (
        <tr>
          <td title="prędkość, z jaką wnętrze drzwi uderza w bark kierowcy (luz ok. 14 cm zmniejszony przez wgniecenie drzwi)">uderzenie drzwi w kierowcę</td>
          <td className={(o.doorSpeed ?? 0) * 3.6 > 25 ? 'warn' : ''}>
            {o.doorSpeed !== null ? `${Math.round(o.doorSpeed * 3.6)} km/h po ${Math.round((o.doorTime ?? 0) * 1000)} ms` : 'brak kontaktu'}
            <span className="muted"> (wgniecenie drzwi {cm(o.doorIntrusion)})</span>
          </td>
        </tr>
      )}
    </>
  );
}

/** Contact force and the deceleration of both vehicles over the impact (one axis: acceleration in g). */
function PulseChart({ pulse, names }: { pulse: ReturnType<typeof assessSafety>['pulse']; names: string[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const w = 360;
  const h = 170;
  const m = { l: 40, r: 14, t: 12, b: 28 };
  const W = w - m.l - m.r;
  const H = h - m.t - m.b;
  const s = pulse.samples;
  const tMax = s[s.length - 1].t;
  const aMax = Math.max(...s.flatMap((p) => p.a)) / G;
  const top = Math.ceil(aMax / 5) * 5 || 5;
  const X = (t: number) => m.l + (t / tMax) * W;
  const Y = (g: number) => m.t + H - (g / top) * H;
  const ticks = [0, top / 2, top];
  const xt = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round((f * tMax * 1000) / 10) * 10);
  return (
    <div className="chart">
      <div className="legend">
        {names.map((n, i) => (
          <span key={i}>
            <i className="sw" style={{ background: VEH_COLORS[i] }} /> {n}
          </span>
        ))}
      </div>
      <svg
        width={w}
        height={h}
        role="img"
        aria-label="przebieg przeciążenia w czasie zderzenia"
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGElement).getBoundingClientRect();
          const t = ((e.clientX - r.left - m.l) / W) * tMax;
          let k = 0;
          while (k < s.length - 1 && s[k].t < t) k++;
          setHover(t >= 0 && t <= tMax ? k : null);
        }}
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={m.l} x2={m.l + W} y1={Y(t)} y2={Y(t)} className="grid" />
            <text x={m.l - 4} y={Y(t) + 3} className="tick" textAnchor="end">
              {t} g
            </text>
          </g>
        ))}
        <line x1={m.l} x2={m.l + W} y1={m.t + H} y2={m.t + H} className="axis" />
        {xt.map((t) => (
          <text key={t} x={X(t / 1000)} y={h - 12} className="tick" textAnchor="middle">
            {t}
          </text>
        ))}
        <text x={m.l + W} y={h - 1} className="tick" textAnchor="end">
          czas od pierwszego kontaktu [ms]
        </text>
        {[0, 1].map((i) => (
          <path key={i} d={s.map((p, k) => `${k ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.a[i] / G).toFixed(1)}`).join('')} fill="none" stroke={VEH_COLORS[i]} strokeWidth={2} strokeLinejoin="round" />
        ))}
        {(() => {
          // direct labels at each peak, pushed apart when the peaks nearly coincide
          const pk = [0, 1].map((i) => s.reduce((b, p, j) => (p.a[i] > s[b].a[i] ? j : b), 0));
          const ys = pk.map((k, i) => Y(s[k].a[i] / G) - 6);
          if (Math.abs(ys[0] - ys[1]) < 13) {
            const lo = ys[0] < ys[1] ? 0 : 1;
            ys[lo] = Math.min(ys[0], ys[1]) - 4;
            ys[1 - lo] = ys[lo] + 13;
            if (ys[1 - lo] > Y(s[pk[1 - lo]].a[1 - lo] / G) - 6) ys[1 - lo] = Y(s[pk[1 - lo]].a[1 - lo] / G) + 14;
          }
          return [0, 1].map((i) => (
            <text key={`l${i}`} x={X(s[pk[i]].t) - 6} y={ys[i]} className="direct-label" textAnchor="end">
              P{i + 1} {(s[pk[i]].a[i] / G).toFixed(0)} g
            </text>
          ));
        })()}
        {hover !== null && (
          <g>
            <line x1={X(s[hover].t)} x2={X(s[hover].t)} y1={m.t} y2={m.t + H} className="crosshair" />
            {[0, 1].map((i) => (
              <circle key={i} cx={X(s[hover].t)} cy={Y(s[hover].a[i] / G)} r={4} fill={VEH_COLORS[i]} stroke="var(--surface-1)" strokeWidth={2} />
            ))}
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="tooltip">
          <b>{(s[hover].t * 1000).toFixed(0)} ms</b>
          <div>siła: {(s[hover].F / 1000).toFixed(0)} kN</div>
          {[0, 1].map((i) => (
            <div key={i}>
              <i className="sw" style={{ background: VEH_COLORS[i] }} /> P{i + 1}: {(s[hover].a[i] / G).toFixed(1)} g
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Forces in the impact, state of the running gear and whether the structure protected the occupants
 * (compartment intrusion, occupant loads, indicative injury risk).
 */
export function SafetyPanel({ sc, out, names }: { sc: Scenario; out: SimOutcome; names: string[] }) {
  const res = useMemo(() => (out.damage && out.status !== 'NO_CONTACT' ? assessSafety(sc.vehicles, out.impact, out.damage, sc.values.e, out.detail) : null), [sc, out]);
  if (!res || !out.damage) return null;
  const { pulse, vehicles: vs } = res;
  return (
    <section className="safety" data-testid="safety">
      <h3>
        Siły i bezpieczeństwo pasażerów{' '}
        <span className={`badge ${pulse.source === 'structure' ? 'badge-detail' : ''}`} data-testid="impact-model">
          {pulse.source === 'structure' ? 'model szczegółowy konstrukcji' : 'model impulsowy (szacunek)'}
        </span>
      </h3>
      <p className="status status-warning small" data-testid="safety-note">
        Ocena orientacyjna — poza zakresem rekonstrukcji ruchu. Skala obrażeń (MAIS) pochodzi z ogólnych zależności statystycznych od Δv i przyspieszeń, nie uwzględnia pasów, poduszek,
        pozycji ani wieku osób i nie była walidowana na danych medycznych. O obrażeniach rozstrzyga dokumentacja medyczna i biegły lekarz.
      </p>
      <p className="muted small">
        Zderzenie trwało ok. <b>{(pulse.duration * 1000).toFixed(0)} ms</b>. Siła między pojazdami narastała do ok. <b>{(pulse.peakForce / 1000).toFixed(0)} kN</b> (średnio{' '}
        {(pulse.meanForce / 1000).toFixed(0)} kN) — to ciężar ok. {Math.round(pulse.peakForce / G / 1000)} t. Na oba auta działała ta sama siła, ale lżejsze doznało większego przeciążenia.
      </p>
      <PulseChart pulse={pulse} names={names} />

      <div className="safety-cards">
        {vs.map((x, i) => {
          const r = RATING[x.rating];
          const wheels = out.damage![i].wheels.map((w, j) => ({ w, j })).filter(({ w }) => w.state !== 'ok');
          return (
            <div key={i} className="safety-card" style={{ borderColor: VEH_COLORS[i] }} data-testid={`safety${i}`}>
              <div className="hero-name">
                <i className="sw" style={{ background: VEH_COLORS[i] }} /> P{i + 1} · {names[i]}
              </div>
              <div className={`status ${r.cls}`}>
                <b>{r.icon}</b> Przestrzeń pasażerska {r.text}
                {x.intrusion > 0.03 && ` (odkształcenie kabiny ok. ${cm(x.intrusion)})`}.
              </div>
              <table className="tbl compact">
                <tbody>
                  <tr>
                    <td>uderzenie</td>
                    <td>
                      {KIND[x.kind]}, godz. {Math.round(pdofToClock(x.pdof))}
                    </td>
                  </tr>
                  <tr>
                    <td title="zmiana prędkości w zderzeniu">Δv</td>
                    <td>{Math.round(x.dv * 3.6)} km/h</td>
                  </tr>
                  <tr>
                    <td title="przyspieszenie środka masy pojazdu">przeciążenie</td>
                    <td>
                      średnio {(x.meanAcc / G).toFixed(0)} g, szczyt {(x.peakAcc / G).toFixed(0)} g
                    </td>
                  </tr>
                  <tr>
                    <td title="głębokość zgniotu wynikająca z energii deformacji (CRASH3) / długość konstrukcji pochłaniającej energię przed kabiną">zgniot / strefa zgniotu</td>
                    <td>
                      {cm(x.crush)} / {cm(x.crumple)} <span className="muted">({Math.round(x.used * 100)}%)</span>
                    </td>
                  </tr>
                  <tr>
                    <td title="Theoretical Head Impact Velocity (EN 1317): prędkość, z jaką głowa niezapiętej osoby uderzyłaby we wnętrze; próg 33 km/h">THIV</td>
                    <td className={x.thiv * 3.6 > 33 ? 'warn' : ''}>{Math.round(x.thiv * 3.6)} km/h</td>
                  </tr>
                  <tr>
                    <td title="Acceleration Severity Index (EN 1317): klasa A ≤ 1,0, B ≤ 1,4, C ≤ 1,9">ASI</td>
                    <td className={x.asi > 1.4 ? 'warn' : ''}>
                      {x.asi.toFixed(2)} <span className="muted">(klasa {asiClass(x.asi)})</span>
                    </td>
                  </tr>
                </tbody>
              </table>
              <div className="subhead">Kierowca w pasach, z poduszką</div>
              <table className="tbl compact">
                <tbody>
                  <OccupantRows o={x.occupant} kind={x.kind} />
                </tbody>
              </table>
              <div className={`status ${riskCls(x.risk)}`}>
                Ryzyko poważnych obrażeń kierowcy (MAIS 3+, pas zapięty): <b>ok. {Math.round(x.risk * 100)}%</b>
              </div>
              {out.damage![i].profile && (
                <>
                  <div className="subhead">Co się zgniotło</div>
                  <ul className="parts">
                    {crushedParts(sc.vehicles[i], out.damage![i].profile!)
                      .slice(0, 5)
                      .map((p) => (
                        <li key={p.name}>
                          {p.name} <b>{cm(p.depth)}</b>
                        </li>
                      ))}
                  </ul>
                </>
              )}
              <div className="subhead">Koła po zderzeniu</div>
              {wheels.length ? (
                <ul className="wheels">
                  {wheels.map(({ w, j }) => (
                    <li key={j} className={w.state}>
                      <b>{WHEEL_NAME[j]}</b>: {wheelText(w)}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="muted small">bez uszkodzeń — zgniot nie sięgnął kół</div>
              )}
            </div>
          );
        })}
      </div>
      <p className="disclaimer">
        {pulse.source === 'structure'
          ? 'Przebieg siły, zgniot każdego fragmentu nadwozia i przeciążenia pochodzą z modelu szczegółowego: obrys auta podzielony na ok. 100 elementów zgniotu o sztywności zależnej od tego, co jest za poszyciem (podłużnice, silnik, koła, słupki, progi), z odkształceniem plastycznym i sprężystym powrotem. '
          : 'Czas trwania i siła zderzenia wynikają z głębokości zgniotu obu aut (model sprężysto-plastyczny). '}
        THIV i ASI liczone w miejscu kierowcy jak w badaniach barier drogowych (EN 1317). Kierowca to model jednowymiarowy z typowym pasem (napinacz, ogranicznik 4,5 kN) i poduszką — orientacyjnie, bez manekina.
        Ryzyko obrażeń to orientacyjne krzywe z badań wypadków dla kierowcy w zapiętych pasach — nie uwzględniają wieku ani pozycji osób. Strefy zgniotu przyjęto z typowych proporcji nadwozia.
      </p>
    </section>
  );
}
