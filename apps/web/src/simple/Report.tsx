import { computeCost, type Marginal, markFit } from '@crashit/cem-solver';
import { BRAKE_BUILD_UP, crushAt, type ObstacleEvent, OBSTACLE_PROPS, pdofToClock, type SimOutcome, speedBeforeBraking } from '@crashit/physics-core';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { VEH_COLORS } from '../colors';
import { Tabs } from '../components/fields';
import { SafetyPanel } from '../components/Safety';
import { objectHits } from '../playback';
import { useStill } from '../store';
import { caseMu, CONTACT_EFFECT, gradeAlong, headingOf, LIGHT, REST_ATTITUDE, SKY, skidBeforeOf, solveItem, SURFACES, vehicleName } from './case';
import { solveAlerts } from './solve-check';
import { CourtReport } from './CourtReport';
import { TimeSpacePanel } from './TimeSpace';
import { headingWord } from './Questions';

/** Dent an object left in the car [m]. */
const dentOf = (o: SimOutcome, ev: ObstacleEvent) => Math.max(0, ...(o.dents ?? []).filter((d) => d.vehicle === ev.vehicle && d.obstacle === ev.obstacle).map((d) => d.depth));

const kmh = (v: number) => Math.round(v * 3.6);

/** Plain-language result: speeds with uncertainty, what happened, how well the model fits the traces. */
export function Report() {
  const { built, caseData, solver, setMode, setView, setTime, setPlaying } = useStill();
  const [print, setPrint] = useState(false);
  const [tab, setTab] = useState<'run' | 'time' | 'forces'>('run');
  if (!built) return null;
  const { scenario: sc, outcome: out } = built;
  const post = solver.posterior && !solver.stale ? solver.posterior : null;
  const marg = (key: string): Marginal | undefined => post?.marginals.find((m) => m.key === key);
  const cost = computeCost(sc, sc.values, out);
  const ratio = cost.J / Math.max(1, cost.nResiduals);
  const worst = [...cost.terms].sort((a, b) => b.contribution - a.contribution)[0];
  // degrees of freedom: measured residuals left over after fitting the unknowns
  const alerts = post ? solveAlerts(caseData, sc, post.marginals, ratio) : [];
  const nu = cost.nResiduals - sc.unknowns.length;
  const thin = nu <= 2;
  // plain words for the usual culprits; the others are named by the solver
  const wk = /^(x|y|pos|rest|psi)([12])$/.exec(worst?.key ?? '');
  const worstText = !wk ? (worst?.label ?? '—') : wk[1] === 'psi' ? `w którą stronę auto P${wk[2]} stanęło przodem` : `gdzie stanęło auto P${wk[2]}`;
  const quality =
    out.status !== 'OK'
      ? { cls: 'status-critical', text: 'Model nie odtworzył zderzenia — sprawdź ustawienie pojazdów i miejsce zderzenia.' }
      : ratio < 2
        ? thin
          ? { cls: 'status-warning', text: 'Symulacja zgadza się ze śladami, ale danych jest za mało, by to był mocny test — wynik zależy od przyjętych założeń.' }
          : alerts.length
            ? { cls: 'status-warning', text: 'Symulacja zgadza się ze śladami, ale coś w podanych danych do nich nie pasuje. Zobacz uwagi poniżej.' }
          : { cls: 'status-good', text: 'Dobre dopasowanie — symulacja zgadza się ze śladami.' }
        : ratio < 6
          ? { cls: 'status-warning', text: `Przybliżone dopasowanie — największa rozbieżność: ${worstText}.` }
          : { cls: 'status-serious', text: `Słabe dopasowanie. Sprawdź dane: ${worstText}.` };
  const mu = sc.values.muRoad;
  const peak = sc.muPeak ?? 1;
  const warnings: Array<{ key: string; text: string }> = [...alerts];
  if (thin)
    warnings.push({
      key: 'nu',
      text: `Dane niewystarczające: ${cost.nResiduals} pomiarów na ${sc.unknowns.length} niewiadomych (nadmiar ν = ${nu}). Wynik zależy od założeń — dodaj ślady hamowania lub znoszenia, dokładne położenia końcowe i uszkodzenia.`,
    });
  if (post && post.ess < 200)
    warnings.push({ key: 'ess', text: `Przedziały oparte na małej liczbie efektywnych próbek (ESS ≈ ${Math.round(post.ess)}) — są przybliżone; przelicz ponownie lub dodaj dane.` });
  caseData.vehicles.forEach((cv, i) => {
    if (cv.braking === 'abs' && skidBeforeOf(cv) > 0)
      warnings.push({
        key: `abs${i}`,
        text: `P${i + 1}: zaznaczono hamowanie z ABS i ślad hamowania — ABS zwykle nie zostawia wyraźnych śladów blokowania kół. Sprawdź, czy auto miało sprawny ABS (ślad może świadczyć o blokadzie).`,
      });
  });
  // share of μg, the grade included (uphill adds g·sinθ to the deceleration)
  const brakeShare = (cv: (typeof caseData.vehicles)[number]) => Math.max(0.05, (cv.braking === 'abs' ? 0.93 * peak : 1) + gradeAlong(caseData, headingOf(caseData, caseData.vehicles.indexOf(cv)) ?? 0) / mu);
  const speedOf = (i: number) => marg(i === 0 ? 'v1' : 'v2')?.q50 ?? sc.values[i === 0 ? 'v1' : 'v2'];
  const der = (key: string) => post?.derived.find((m) => m.key === key);
  const afterText = (i: number) => {
    const m = marg(i === 0 ? 'kb1' : 'kb2');
    if (!m) return null;
    const what = m.q50 < 0.15 ? 'koła raczej toczyły się' : m.q50 > 0.6 ? 'raczej hamował dalej' : 'nie wiadomo, czy hamował';
    return { text: `Po zderzeniu ${what}.`, detail: `współczynnik hamowania po zderzeniu k_b ≈ ${m.q50.toFixed(2)} (90%: ${m.q05.toFixed(2)}–${m.q95.toFixed(2)})` };
  };
  const modelText =
    sc.sim.impactModel === 'deformable'
      ? 'szczegółowy model zderzenia odkształcalnych konstrukcji (siły z charakterystyk sztywności CRASH3 na obrysach pojazdów)'
      : 'impulsowy model zderzenia Kudlicha–Slibara (ciała sztywne, chwilowy impuls)';
  const moved = [0, 1].map((i) => Math.hypot(out.rest[i].x - out.poi[i].x, out.rest[i].y - out.poi[i].y));

  return (
    <div className="report" data-testid="report">
      <div className="hero">
        {caseData.vehicles.map((cv, i) => {
          const m = marg(i === 0 ? 'v1' : 'v2');
          const v = sc.values[i === 0 ? 'v1' : 'v2'];
          const skid = skidBeforeOf(cv);
          const sb = (vi: number) => speedBeforeBraking(vi, skid, mu, brakeShare(cv), 9.81, BRAKE_BUILD_UP);
          const before = skid > 0 && !cv.stationary ? sb(m ? m.q50 : v) : null;
          const after = afterText(i);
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
                    ) : solveItem(caseData, i === 0 ? 'v1' : 'v2').mode === 'known' ? (
                      'podana przez Ciebie, nie obliczona'
                    ) : (
                      'najlepsze dopasowanie (przelicz, aby zobaczyć przedział)'
                    )}
                  </div>
                  {before !== null && (
                    <div className="hero-sub" title={`ślad ${skid.toFixed(1)} m, opóźnienie ${(brakeShare(cv) * mu).toFixed(2)}·g, narastanie ${BRAKE_BUILD_UP} s`}>
                      przed hamowaniem ok. {kmh(before)} km/h{m ? ` (${kmh(sb(m.q05))}–${kmh(sb(m.q95))})` : ''}
                    </div>
                  )}
                  {after && (
                    <div className="hero-sub" title={after.detail} data-testid={`after-est${i}`}>
                      {after.text}
                    </div>
                  )}
                </>
              )}
              <div className="hero-foot muted small">prędkość w chwili zderzenia</div>
            </div>
          );
        })}
      </div>

      <div className={`status ${quality.cls}`} data-testid="quality">
        {quality.text}
      </div>
      {warnings.map((w) => (
        <div key={w.key} className="status status-warning small" data-testid={`warn-${w.key}`}>
          {w.text}
        </div>
      ))}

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
          Odtwórz na mapie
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
        <button onClick={() => setPrint(true)} data-testid="court-open" title="Raport do akt: dane, założenia, model, wyniki z przedziałami, szkic w skali, dane do odtworzenia obliczeń">
          Raport do akt
        </button>
        <button onClick={() => setMode('expert')} title="Wszystkie parametry, dowody, rozkłady a posteriori i bilans energii">
          Tryb ekspercki
        </button>
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          ['run', 'Przebieg'],
          ['time', 'Czas i droga'],
          ['forces', 'Siły i osoby'],
        ]}
      />

      {tab === 'run' && (<>
      <div className="story">
        <h3>Najbardziej prawdopodobny przebieg</h3>
        <p>
          {caseData.vehicles.map((cv, i) => (
            <span key={i}>
              <b style={{ color: VEH_COLORS[i] }}>{vehicleName(cv, i)}</b>{' '}
              {cv.stationary && speedOf(i) < 0.6 ? 'stał' : `jechał ${headingWord(headingOf(caseData, i) ?? 0)} z prędkością ok. ${kmh(speedOf(i))} km/h`}
              {i === 0 ? '. ' : '. '}
            </span>
          ))}
          {post && [0, 1].some((i) => Math.abs(kmh(speedOf(i)) - kmh(sc.values[i === 0 ? 'v1' : 'v2'])) >= 2) && (
            <span className="muted">
              (Prędkości to mediany rozkładu; pokazana symulacja jest najlepiej dopasowanym wariantem: {kmh(sc.values.v1)} i {kmh(sc.values.v2)} km/h.){' '}
            </span>
          )}
          W chwili zderzenia prędkość {vehicleName(caseData.vehicles[0], 0)} zmieniła się o <b>{kmh(Math.hypot(out.impact.dv[0].x, out.impact.dv[0].y))} km/h</b>, a{' '}
          {vehicleName(caseData.vehicles[1], 1)} o <b>{kmh(Math.hypot(out.impact.dv[1].x, out.impact.dv[1].y))} km/h</b>.
        </p>
        {sc.rails && (
          <p data-testid="rails-note">
            Auta jechały po narysowanych torach:{' '}
            {[sc.values.off1, sc.values.off2].map((o, i) => `P${i + 1} ${Math.abs(o) < 0.05 ? 'dokładnie po linii' : `${Math.abs(o).toFixed(1).replace('.', ',')} m w ${o > 0 ? 'lewo' : 'prawo'} od linii`}`).join(', ')}. Miejsce i kąt zderzenia wynikły z jazdy.
          </p>
        )}
        <p>
          Po zderzeniu pojazdy przemieściły się o {moved[0].toFixed(1)} m i {moved[1].toFixed(1)} m i zatrzymały się po {out.post?.tStop[0].toFixed(1)} s i {out.post?.tStop[1].toFixed(1)} s.{' '}
          {caseMu(caseData).measured ? 'Przyczepność zmierzona na miejscu' : `Przyjęta przyczepność nawierzchni (${SURFACES[caseData.surface].label})`}: {mu.toFixed(2)}
          {marg('muRoad') ? ` (90%: ${marg('muRoad')!.q05.toFixed(2)}–${marg('muRoad')!.q95.toFixed(2)})` : ''}.
          {caseData.slope?.grade ? ` Pochylenie drogi ${caseData.slope.grade} %.` : ''}
          {caseData.weather && (
            <>
              {' '}
              Warunki: {SKY[caseData.weather.sky].label}, {LIGHT[caseData.weather.light]}
              {caseData.weather.temp !== undefined ? `, ${caseData.weather.temp} °C` : ''}
              {caseData.weather.sky === 'fog' ? `, widoczność ok. ${caseData.weather.visibility ?? 100} m` : ''}.
            </>
          )}
        </p>
        {objectHits(out).length > 0 && (
          <p data-testid="obstacle-events">
            {objectHits(out).map((ev, k) => {
              const o = sc.obstacles?.[ev.obstacle];
              if (!o) return null;
              return (
                <span key={k}>
                  <b style={{ color: VEH_COLORS[ev.vehicle] }}>{vehicleName(caseData.vehicles[ev.vehicle], ev.vehicle)}</b> uderzył w obiekt: {OBSTACLE_PROPS[o.kind].label} (pochłonięte ok.{' '}
                  {Math.round(ev.energy / 1000)} kJ{ev.deflection > 0.05 ? `, ugięcie i zgniot ok. ${Math.round(ev.deflection * 100)} cm` : ''}{dentOf(out, ev) > 0.02 ? `, wgniecenie w aucie ${Math.round(dentOf(out, ev) * 100)} cm` : ''}){ev.broken ? ' — obiekt został ścięty / przewrócony' : ''}.{' '}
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
        <PlanCheck />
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
            {out.impact.dv.map((d, i) => {
              const m = der(i === 0 ? 'dv1' : 'dv2');
              return (
                <td key={i}>
                  {m ? `${kmh(m.q50)} km/h (${kmh(m.q05)}–${kmh(m.q95)})` : `${kmh(Math.hypot(d.x, d.y))} km/h`}
                </td>
              );
            })}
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

      </>)}
      {tab === 'time' && <TimeSpacePanel marg={marg} />}
      {tab === 'forces' && <SafetyPanel sc={sc} out={out} names={caseData.vehicles.map((cv, i) => vehicleName(cv, i))} />}

      {print && createPortal(<CourtReport onClose={() => setPrint(false)} />, document.body)}

      <p className="disclaimer">
        Wynik to rekonstrukcja modelowa: {modelText} oraz symulacja ruchu po zderzeniu (opony z przyczepnością szczytową i poślizgową, ABS). Prędkości podano jako medianę i przedział 90%
        rozkładu a posteriori — przedział obejmuje niepewność danych tylko w zakresie przyjętych niewiadomych. Wynik zależy od jakości wprowadzonych danych i nie zastępuje opinii biegłego.
      </p>
    </div>
  );
}

const ROLL_REST: Record<string, string> = { wheels: 'na kołach', side: 'na boku', roof: 'na dachu' };

/** How the simulation agrees with what the plan says: wreck attitude, start of the roll-over, objects struck. */
function PlanCheck() {
  const { built, caseData } = useStill();
  if (!built?.outcome.post) return null;
  const post = built.outcome.post;
  const items: Array<{ ok: boolean | null; text: string; key: string }> = [];
  caseData.vehicles.forEach((cv, i) => {
    const R = post.roll[i];
    if (cv.restAttitude) {
      const want = cv.restAttitude === 'left' || cv.restAttitude === 'right' ? 'side' : cv.restAttitude;
      items.push({ key: `a${i}`, ok: R.rest === want, text: `P${i + 1} ${REST_ATTITUDE[cv.restAttitude]} — w symulacji ${ROLL_REST[R.rest]}` });
    }
    if (cv.rollStart) {
      const d = R.start ? Math.hypot(R.start.x - cv.rollStart.x, R.start.y - cv.rollStart.y) : null;
      items.push({
        key: `r${i}`,
        ok: d !== null && d < 4,
        text: d === null ? `P${i + 1}: w symulacji nie dachował (plan: początek dachowania zaznaczony)` : `P${i + 1}: dachowanie zaczyna się ${d.toFixed(1)} m od zaznaczonego miejsca`,
      });
    }
  });
  (caseData.contacts ?? []).forEach((c, k) => {
    const o = caseData.obstacles?.[c.obstacle];
    if (!o) return;
    const ev = post.obstacleEvents.filter((e) => e.vehicle === c.vehicle && e.obstacle === c.obstacle);
    const broken = ev.some((e) => e.broken);
    const label = `P${c.vehicle + 1} → ${OBSTACLE_PROPS[o.kind].label} #${c.obstacle + 1} (${CONTACT_EFFECT[c.effect]})`;
    if (!ev.length) {
      const near = post.obstacleNear?.[c.vehicle]?.[c.obstacle];
      items.push({ key: `c${k}`, ok: false, text: `${label}: w symulacji brak kontaktu${near !== undefined && Number.isFinite(near) ? ` (najbliżej ${near.toFixed(1)} m od środka pojazdu)` : ''}` });
    } else
      items.push({
        key: `c${k}`,
        ok: c.effect === 'touched' ? true : c.effect === 'broken' ? broken : !broken,
        text: `${label}: w symulacji uderzenie, ${Math.round(ev.reduce((a, e) => a + e.energy, 0) / 1000)} kJ${broken ? ', obiekt ścięty' : ', obiekt stoi'}`,
      });
  });
  built.scenario.evidence.crush?.forEach((cr, i) => {
    const prof = built.outcome.detail?.profile[i];
    if (!cr || !prof) return;
    const sim = cr.s.map((s) => crushAt(prof, cr.face, s));
    const rms = Math.sqrt(sim.reduce((a, x, k) => a + (x - cr.c[k]) ** 2, 0) / sim.length);
    items.push({
      key: `cr${i}`,
      ok: rms < 2 * cr.sigma,
      text: `P${i + 1}: profil zgniotu C1–C6 zmierzony ${cr.c.map((x) => Math.round(x * 100)).join('/')} cm, w symulacji ${sim.map((x) => Math.round(x * 100)).join('/')} cm (średnio ${Math.round(rms * 100)} cm różnicy)`,
    });
  });
  built.scenario.evidence.pdof.forEach((p, i) => {
    if (!p) return;
    const d = Math.abs(Math.atan2(Math.sin(built.outcome.impact.pdof[i] - p.value), Math.cos(built.outcome.impact.pdof[i] - p.value)));
    items.push({
      key: `pd${i}`,
      ok: d < 2 * p.sigma,
      text: `P${i + 1}: kierunek uderzenia z oględzin godz. ${Math.round(pdofToClock(p.value))}, w symulacji godz. ${Math.round(pdofToClock(built.outcome.impact.pdof[i]))}`,
    });
  });
  built.scenario.evidence.marks?.forEach((m, k) => {
    const f = markFit(built.scenario, built.outcome, m);
    if (f.missing) return;
    items.push({
      key: `m${k}`,
      ok: f.rms < 2 * m.sigma,
      text:
        m.when === 'before'
          ? `P${m.vehicle + 1}: ślad hamowania kończy się ${f.rms.toFixed(1)} m od przedniego koła w chwili zderzenia`
          : `P${m.vehicle + 1}: ${m.kind === 'tyre' ? 'ślad opon' : 'rysy nawierzchni'} po zderzeniu — tor w symulacji średnio ${f.rms.toFixed(1)} m od śladu (najdalej ${f.max.toFixed(1)} m)`,
    });
  });
  if (!items.length) return null;
  return (
    <div data-testid="plan-check">
      <h3>Zgodność z planem sytuacyjnym</h3>
      <ul className="plan-check">
        {items.map((it) => (
          <li key={it.key} className={it.ok ? 'ok' : 'bad'}>
            {it.ok ? '✓' : '✗'} {it.text}
          </li>
        ))}
      </ul>
    </div>
  );
}
