import { computeCost, type Marginal } from '@crashit/cem-solver';
import { OBSTACLE_PROPS, pdofToClock, speedBeforeBraking } from '@crashit/physics-core';
import { VEH_COLORS } from '../colors';
import { SafetyPanel } from '../components/Safety';
import { useApp } from '../store';
import { SURFACES, vehicleName } from './case';
import { headingWord } from './Wizard';

const kmh = (v: number) => Math.round(v * 3.6);

/** Plain-language result: speeds with uncertainty, what happened, how well the model fits the traces. */
export function Report() {
  const { built, caseData, solver, setMode, setView, setTime, setPlaying } = useApp();
  if (!built) return null;
  const { scenario: sc, outcome: out } = built;
  const post = solver.posterior && !solver.stale ? solver.posterior : null;
  const marg = (key: string): Marginal | undefined => post?.marginals.find((m) => m.key === key);
  const cost = computeCost(sc, sc.values, out);
  const ratio = cost.J / Math.max(1, cost.nResiduals);
  const worst = [...cost.terms].sort((a, b) => b.contribution - a.contribution)[0];
  const quality =
    out.status !== 'OK'
      ? { cls: 'status-critical', text: 'Model nie odtworzył zderzenia — sprawdź ustawienie pojazdów i miejsce zderzenia.' }
      : ratio < 2
        ? { cls: 'status-good', text: 'Dobre dopasowanie — symulacja zgadza się ze śladami.' }
        : ratio < 6
          ? { cls: 'status-warning', text: `Przybliżone dopasowanie — największa rozbieżność: ${worst?.label ?? '—'}.` }
          : { cls: 'status-serious', text: `Słabe dopasowanie — sprawdź dane (${worst?.label ?? '—'}).` };
  const mu = sc.values.muRoad;
  const moved = [0, 1].map((i) => Math.hypot(out.rest[i].x - out.poi[i].x, out.rest[i].y - out.poi[i].y));

  return (
    <div className="report" data-testid="report">
      <div className="hero">
        {caseData.vehicles.map((cv, i) => {
          const m = marg(i === 0 ? 'v1' : 'v2');
          const v = sc.values[i === 0 ? 'v1' : 'v2'];
          const before = cv.skidBefore > 0 && !cv.stationary ? speedBeforeBraking(v, cv.skidBefore, mu, cv.braking === 'abs' ? 0.85 : 1) : null;
          return (
            <div key={i} className="hero-card" style={{ borderColor: VEH_COLORS[i] }} data-testid={`hero${i}`}>
              <div className="hero-name">
                <i className="sw" style={{ background: VEH_COLORS[i] }} /> P{i + 1} · {vehicleName(cv, i)}
              </div>
              {cv.stationary && v < 0.6 ? (
                <div className="hero-num">stał</div>
              ) : (
                <>
                  <div className="hero-num">
                    {kmh(m ? m.q50 : v)} <small>km/h</small>
                  </div>
                  <div className="hero-sub">
                    {m ? (
                      <>
                        prawdopodobnie <b>{kmh(m.q05)}–{kmh(m.q95)} km/h</b>
                      </>
                    ) : (
                      'najlepsze dopasowanie (przelicz, aby zobaczyć przedział)'
                    )}
                  </div>
                  {before !== null && <div className="hero-sub">przed hamowaniem ok. {kmh(before)} km/h</div>}
                </>
              )}
              <div className="hero-foot muted small">prędkość w chwili zderzenia</div>
            </div>
          );
        })}
      </div>

      <div className={`status ${quality.cls}`}>{quality.text}</div>

      <div className="story">
        <h3>Najbardziej prawdopodobny przebieg</h3>
        <p>
          {caseData.vehicles.map((cv, i) => (
            <span key={i}>
              <b style={{ color: VEH_COLORS[i] }}>{vehicleName(cv, i)}</b>{' '}
              {cv.stationary && sc.values[i === 0 ? 'v1' : 'v2'] < 0.6 ? 'stał' : `jechał ${headingWord(caseData.vehicles[i].heading ?? 0)} z prędkością ok. ${kmh(sc.values[i === 0 ? 'v1' : 'v2'])} km/h`}
              {i === 0 ? '. ' : '. '}
            </span>
          ))}
          W chwili zderzenia prędkość {vehicleName(caseData.vehicles[0], 0)} zmieniła się o <b>{kmh(Math.hypot(out.impact.dv[0].x, out.impact.dv[0].y))} km/h</b>, a{' '}
          {vehicleName(caseData.vehicles[1], 1)} o <b>{kmh(Math.hypot(out.impact.dv[1].x, out.impact.dv[1].y))} km/h</b>.
        </p>
        <p>
          Po zderzeniu pojazdy przemieściły się o {moved[0].toFixed(1)} m i {moved[1].toFixed(1)} m i zatrzymały się po {out.post?.tStop[0].toFixed(1)} s i {out.post?.tStop[1].toFixed(1)} s. Przyjęta
          przyczepność nawierzchni ({SURFACES[caseData.surface].label}): {mu.toFixed(2)}.
        </p>
        {(out.post?.obstacleEvents.length ?? 0) > 0 && (
          <p data-testid="obstacle-events">
            {out.post!.obstacleEvents.map((ev, k) => {
              const o = sc.obstacles?.[ev.obstacle];
              if (!o) return null;
              return (
                <span key={k}>
                  <b style={{ color: VEH_COLORS[ev.vehicle] }}>{vehicleName(caseData.vehicles[ev.vehicle], ev.vehicle)}</b> uderzył w obiekt: {OBSTACLE_PROPS[o.kind].label} (pochłonięte ok.{' '}
                  {Math.round(ev.energy / 1000)} kJ{ev.deflection > 0.05 ? `, ugięcie i zgniot ok. ${Math.round(ev.deflection * 100)} cm` : ''}){ev.broken ? ' — obiekt został ścięty / przewrócony' : ''}.{' '}
                </span>
              );
            })}
          </p>
        )}
        {out.post?.roll.some((r) => r.quarterTurns > 0 || r.maxRoll > 0.35) && (
          <p data-testid="rollover">
            {out.post.roll.map((r, i) =>
              r.quarterTurns > 0 ? (
                <span key={i}>
                  <b style={{ color: VEH_COLORS[i] }}>{vehicleName(caseData.vehicles[i], i)}</b> <b>dachował</b>: {r.quarterTurns} {r.quarterTurns === 1 ? 'ćwierćobrót' : r.quarterTurns < 5 ? 'ćwierćobroty' : 'ćwierćobrotów'}, zatrzymał się{' '}
                  {r.rest === 'roof' ? 'na dachu' : r.rest === 'side' ? 'na boku' : 'na kołach'}.{' '}
                </span>
              ) : r.maxRoll > 0.35 ? (
                <span key={i}>
                  <b style={{ color: VEH_COLORS[i] }}>{vehicleName(caseData.vehicles[i], i)}</b> przechylił się o {Math.round((r.maxRoll * 180) / Math.PI)}° (uniósł koła), ale nie przewrócił się.{' '}
                </span>
              ) : null,
            )}
          </p>
        )}
      </div>

      <table className="tbl">
        <thead>
          <tr>
            <th />
            <th style={{ color: VEH_COLORS[0] }}>P1</th>
            <th style={{ color: VEH_COLORS[1] }}>P2</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td title="zmiana prędkości w zderzeniu — miara obciążenia osób w pojeździe">Δv (zmiana prędkości)</td>
            {out.impact.dv.map((d, i) => (
              <td key={i}>{kmh(Math.hypot(d.x, d.y))} km/h</td>
            ))}
          </tr>
          <tr>
            <td title="energia zgniotu wyrażona jako prędkość uderzenia w sztywną ścianę">EES (z modelu / z uszkodzeń)</td>
            {[0, 1].map((i) => (
              <td key={i}>
                {kmh(out.ees[i])} / {kmh(built.ees[i])} km/h
              </td>
            ))}
          </tr>
          <tr>
            <td title="kierunek siły uderzenia, godzina 12 = czołowo">kierunek uderzenia</td>
            {out.impact.pdof.map((p, i) => (
              <td key={i}>godz. {Math.round(pdofToClock(p))}</td>
            ))}
          </tr>
          <tr>
            <td>droga po zderzeniu</td>
            {moved.map((d, i) => (
              <td key={i}>{d.toFixed(1)} m</td>
            ))}
          </tr>
          <tr>
            <td>czas do zatrzymania</td>
            {[0, 1].map((i) => (
              <td key={i}>{out.post?.tStop[i].toFixed(1)} s</td>
            ))}
          </tr>
        </tbody>
      </table>

      <SafetyPanel sc={sc} out={out} names={caseData.vehicles.map((cv, i) => vehicleName(cv, i))} />

      <div className="row wrap">
        <button
          className="primary"
          onClick={() => {
            setView('2d');
            setTime(-1);
            setPlaying(true);
          }}
          data-testid="replay"
        >
          ▶ Odtwórz na mapie
        </button>
        <button
          onClick={() => {
            setView('3d');
            setTime(-1);
            setPlaying(true);
          }}
        >
          Zobacz w 3D
        </button>
        <button onClick={() => setMode('expert')} title="Wszystkie parametry, dowody, rozkłady a posteriori i bilans energii">
          Szczegóły dla eksperta →
        </button>
      </div>

      <p className="disclaimer">
        Wynik to rekonstrukcja modelowa (impulsowy model zderzenia Kudlicha–Slibara i symulacja ruchu po zderzeniu) — zależy od jakości wprowadzonych danych. Nie zastępuje opinii biegłego.
      </p>
    </div>
  );
}
