import { computeCost, type Marginal, markFit } from '@crashit/cem-solver';
import { BRAKE_BUILD_UP, OBSTACLE_PROPS, PARAM_META, pdofToClock, type Pose, type Scenario, type SimOutcome, speedBeforeBraking, timeSpace, type Vec2 } from '@crashit/physics-core';
import { findModel, modelLabel } from '@crashit/vehicle-db';
import { useEffect, useMemo, useState } from 'react';
import { useStill } from '../store';
import {
  ACCURACY,
  AFTER_IMPACT,
  BRAKING,
  caseCurbs,
  caseMu,
  caseRoadGeometry,
  caseStiffness,
  DEFAULT_ANALYSIS,
  FACE_LABEL,
  gradeAlong, headingOf, pathWidthOf,
  measuredProfile,
  SEVERITY,
  SKID_KINDS,
  skidBeforeOf, solveKnown,
  SURFACES,
  type SimpleCase,
  vehicleName,
} from './case';

const kmh = (v: number) => Math.round(v * 3.6);
const D = 180 / Math.PI;
const ver = () => ({
  version: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev',
  rev: typeof __GIT_REV__ !== 'undefined' ? __GIT_REV__ : 'dev',
  built: typeof __BUILD_DATE__ !== 'undefined' ? __BUILD_DATE__ : '—',
});

/** Canonical JSON (sorted keys) so the same case always gives the same fingerprint. */
function canonical(x: unknown): string {
  if (x === null || typeof x !== 'object') return JSON.stringify(x ?? null);
  if (Array.isArray(x)) return `[${x.map(canonical).join(',')}]`;
  const o = x as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
    .join(',')}}`;
}

async function sha256(text: string): Promise<string> {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    // no WebCrypto (insecure context): 64-bit FNV-1a, marked as such
    let h = 0xcbf29ce484222325n;
    for (const ch of new TextEncoder().encode(text)) h = BigInt.asUintN(64, (h ^ BigInt(ch)) * 0x100000001b3n);
    return `fnv64:${h.toString(16)}`;
  }
}

/** Printable report for the case file: inputs, assumptions, model, results with intervals, a scale sketch, reproducibility data. */
export function CourtReport({ onClose }: { onClose: () => void }) {
  const { built, caseData, caseValues, solver } = useStill();
  const [hash, setHash] = useState('…');
  const input = useMemo(() => canonical({ caseData, caseValues }), [caseData, caseValues]);
  useEffect(() => {
    let live = true;
    void sha256(input).then((h) => live && setHash(h));
    return () => {
      live = false;
    };
  }, [input]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  if (!built) return null;
  const { scenario: sc, outcome: out } = built;
  const post = solver.posterior && !solver.stale ? solver.posterior : null;
  const marg = (key: string): Marginal | undefined => post?.marginals.find((m) => m.key === key);
  const cost = computeCost(sc, sc.values, out);
  const v = ver();
  const now = new Date();
  const mu = caseMu(caseData);

  const download = () => {
    const blob = new Blob([JSON.stringify({ app: 'CrashIt', ...v, sha256: hash, caseData, caseValues, solver: solver.settings ?? null }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(caseData.title || 'sprawa').replace(/[^\p{L}\p{N}]+/gu, '_')}.crashit.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div className="court-overlay" data-testid="court-report">
      <div className="court-tools no-print">
        <button className="primary" onClick={() => window.print()} data-testid="court-print">
          🖨 Drukuj / zapisz PDF
        </button>
        <button onClick={download} data-testid="court-json">
          ⬇ Dane sprawy (JSON)
        </button>
        <span className="grow" />
        <button onClick={onClose}>✕ Zamknij</button>
      </div>
      <article className="court">
        <header>
          <h1>Rekonstrukcja zdarzenia drogowego — raport obliczeniowy</h1>
          <div className="court-meta">
            <div>
              <b>Sprawa:</b> {caseData.title || '—'} · <b>Miejsce:</b> {caseData.site.label} ({caseData.site.lat.toFixed(5)}, {caseData.site.lon.toFixed(5)})
            </div>
            <div>
              <b>Wygenerowano:</b> {now.toLocaleString('pl-PL')} · <b>Program:</b> CrashIt {v.version} (rewizja {v.rev}, kompilacja {v.built})
            </div>
            <div className="mono small">
              <b>Odcisk danych wejściowych (SHA-256):</b> {hash}
            </div>
          </div>
          {(!post || solver.stale) && (
            <p className="court-warn">
              {solver.stale
                ? 'Uwaga: dane zmieniono po obliczeniach — wyniki poniżej nie odpowiadają bieżącym danym. Przelicz przed wydrukiem.'
                : 'Uwaga: brak rozkładu a posteriori — podano tylko najlepsze dopasowanie, bez przedziałów niepewności.'}
            </p>
          )}
        </header>

        <section>
          <h2>1. Dane wejściowe</h2>
          <h3>1.1 Pojazdy</h3>
          <table className="court-tbl">
            <thead>
              <tr>
                <th />
                {caseData.vehicles.map((_, i) => (
                  <th key={i}>P{i + 1}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <Row label="model" cells={caseData.vehicles.map((cv) => (cv.modelId ? modelLabel(findModel(cv.modelId)!) : '—'))} />
              <Row label="masa (własna + osoby i ładunek)" cells={sc.vehicles.map((p, i) => `${Math.round(p.mass)} kg (+${caseData.vehicles[i].extraMass} kg)`)} />
              <Row label="wymiary dł. × szer., rozstaw osi" cells={sc.vehicles.map((p) => `${p.length.toFixed(2)} × ${p.width.toFixed(2)} m, ${(p.lf + p.lr).toFixed(2)} m`)} />
              <Row
                label="uszkodzenia (strefa główna)"
                cells={caseData.vehicles.map((cv) => (cv.damage ? `${FACE_LABEL[cv.damage.face]}, ${measuredProfile(cv) ? 'profil zmierzony' : SEVERITY[cv.damage.severity].label}` : '—'))}
              />
              <Row
                label="profil zgniotu C1–C6 / L"
                cells={caseData.vehicles.map((cv) => {
                  const p = measuredProfile(cv);
                  return p ? `${p.c.map((x) => Math.round(x * 100)).join(' / ')} cm; L = ${p.L.toFixed(2)} m` : 'nie mierzono (ocena z zaznaczenia)';
                })}
              />
              <Row label="PDOF z oględzin" cells={caseData.vehicles.map((cv) => (cv.measured?.pdofClock ? `godz. ${cv.measured.pdofClock}` : '—'))} />
              <Row
                label="sztywność CRASH3 A / B"
                cells={caseData.vehicles.map((cv) => {
                  const s = caseStiffness(cv);
                  return s ? `${Math.round(s.A / 1000)} kN/m / ${Math.round(s.B / 1000)} kN/m² — ${s.source}` : '—';
                })}
              />
              <Row label="hamowanie przed zderzeniem" cells={caseData.vehicles.map((cv) => `${BRAKING[cv.braking]}${skidBeforeOf(cv) > 0 ? `, ślad ${skidBeforeOf(cv).toFixed(1)} m` : ''}`)} />
              <Row label="koła po zderzeniu" cells={caseData.vehicles.map((cv) => (cv.afterImpact ? AFTER_IMPACT[cv.afterImpact] : `jak przed zderzeniem (${BRAKING[cv.braking]})`))} />
              <Row
                label="położenie końcowe x, y, ψ"
                cells={caseData.vehicles.map((cv) => (cv.rest ? `${cv.rest.x.toFixed(2)} m, ${cv.rest.y.toFixed(2)} m, ${(cv.rest.psi * D).toFixed(0)}°` : '—'))}
              />
            </tbody>
          </table>
          <h3>1.2 Miejsce i warunki</h3>
          <ul>
            <li>
              Nawierzchnia: {SURFACES[caseData.surface].label}; przyczepność {mu.measured ? `zmierzona μ = ${mu.mu.toFixed(2)} ± ${mu.sigma.toFixed(2)}${caseData.muMeasured?.note ? ` (${caseData.muMeasured.note})` : ''}` : `przyjęta typowa μ = ${mu.mu.toFixed(2)} ± ${mu.sigma.toFixed(2)}`}
              ; stosunek μ szczytowego do poślizgowego {SURFACES[caseData.surface].peak.toFixed(2)}.
            </li>
            <li>Pochylenie drogi: {caseData.slope?.grade ? `${caseData.slope.grade} % (wznosi się w kierunku ${(caseData.slope.dir * D).toFixed(0)}° od wschodu)` : 'nie podano (płasko)'}.</li>
            <li>
              Położenia wraków: {ACCURACY[caseData.accuracy ?? 'plan'].label} — {ACCURACY[caseData.accuracy ?? 'plan'].hint}.
            </li>
            <li>
              {caseData.impact
                ? `Miejsce zderzenia (szacunek użytkownika): (${caseData.impact.x.toFixed(1)}, ${caseData.impact.y.toFixed(1)}) m, promień niepewności ${caseData.impactRadius} m.`
                : 'Miejsce zderzenia nie zostało podane: wynika z torów jazdy i prędkości.'}
            </li>
            <li>
              {sc.rails
                ? `Metoda: pojazdy poruszają się po torach narysowanych przez użytkownika aż do zetknięcia; dopuszczalne odsunięcie od toru P1 ${pathWidthOf(caseData.vehicles[0]).max} m, P2 ${pathWidthOf(caseData.vehicles[1]).max} m.`
                : 'Metoda: ustawienie pojazdów w chwili zderzenia przyjęte według wskazanego punktu, kierunków jazdy i uszkodzeń.'}
            </li>
            {(caseData.roads ?? []).some((r) => r.photo) && (
              <li>Położenie i szerokość części dróg odczytane ze zdjęcia lotniczego (Ortofotomapa: GUGiK), nie zmierzone na miejscu; wysokość krawężników przyjęta.</li>
            )}
            <li>
              Wartości przyjęte jako znane (nie obliczane): {solveKnown(caseData).join('; ') || 'brak'}.
            </li>
            {(caseData.obstacles?.length ?? 0) > 0 && <li>Obiekty przy drodze: {caseData.obstacles!.map((o, k) => `#${k + 1} ${OBSTACLE_PROPS[o.kind].label}`).join(', ')}.</li>}
          </ul>
          <h3>1.3 Ślady</h3>
          {caseData.vehicles.some((cv) => cv.skids?.length) ? (
            <ul>
              {caseData.vehicles.flatMap((cv, i) =>
                (cv.skids ?? []).map((m, k) => (
                  <li key={`${i}-${k}`}>
                    P{i + 1}: {SKID_KINDS[m.kind]}, {m.when === 'before' ? 'przed zderzeniem' : 'po zderzeniu'}, długość {polyLen(m.pts).toFixed(1)} m
                  </li>
                )),
              )}
            </ul>
          ) : (
            <p>Brak naniesionych śladów.</p>
          )}
        </section>

        <section>
          <h2>2. Model i metoda</h2>
          <ul>
            <li>
              Zderzenie:{' '}
              {sc.sim.impactModel === 'deformable'
                ? 'model odkształcalnych obrysów pojazdów w dziedzinie czasu (siły kontaktu z charakterystyk CRASH3 elementów obrysu, krok 0,4 ms).'
                : 'model impulsowy Kudlicha–Slibara (ciała sztywne, współczynnik restytucji e i tarcia w kontakcie μ_c).'}
            </li>
            <li>
              Ruch po zderzeniu: model płaski 3 st. swobody z przenoszeniem obciążeń, opony z przyczepnością szczytową i poślizgową (krzywa malejąca za kątem szczytowym), ABS ≈ 0,93
              przyczepności, uszkodzenia kół z głębokości zgniotu, krawężniki i obiekty przy drodze, dachowanie. Krok całkowania {sc.sim.dt * 1000} ms (RK4).
            </li>
            <li>
              Rozwiązanie odwrotne: metoda entropii krzyżowej (CEM) minimalizująca ważoną sumę kwadratów odchyłek od dowodów (funkcja Hubera), następnie ważenie istotności dla rozkładu a
              posteriori.
              {solver.settings
                ? ` Ustawienia: ${solver.settings.samples} próbek na iterację, maks. ${solver.settings.maxIter} iteracji, ziarno losowania ${solver.settings.seed}, ${solver.settings.workers} wątków.`
                : ''}
              {solver.result ? ` Przebieg: ${solver.result.iterations} iteracji, ${solver.result.evaluations} symulacji, zatrzymanie: ${solver.result.stopReason}.` : ''}
              {post ? ` Efektywna liczba próbek a posteriori ESS = ${Math.round(post.ess)}.` : ''}
            </li>
            <li>
              Liczba niezależnych pomiarów (reszt): {cost.nResiduals}; liczba niewiadomych: {sc.unknowns.length}; nadmiar ν = {cost.nResiduals - sc.unknowns.length}.
            </li>
          </ul>
          <h3>2.1 Niewiadome i założenia a priori</h3>
          <table className="court-tbl">
            <thead>
              <tr>
                <th>parametr</th>
                <th>zakres przeszukiwania</th>
                <th>rozkład a priori</th>
              </tr>
            </thead>
            <tbody>
              {sc.unknowns.map((u) => {
                const m = PARAM_META[u.key];
                const f = fmt(u.key);
                return (
                  <tr key={u.key}>
                    <td>{m.label}</td>
                    <td>
                      {f(u.lo)} – {f(u.hi)} {unitOf(u.key)}
                    </td>
                    <td>{u.prior ? `normalny: ${f(u.prior.mean)} ± ${f(u.prior.sigma)} ${unitOf(u.key)}` : 'jednostajny'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        <section>
          <h2>3. Wyniki</h2>
          <table className="court-tbl">
            <thead>
              <tr>
                <th>wielkość</th>
                <th>najlepsze dopasowanie</th>
                <th>mediana</th>
                <th>przedział 90 %</th>
              </tr>
            </thead>
            <tbody>
              {sc.unknowns.map((u) => {
                const m = marg(u.key);
                const f = fmt(u.key);
                return (
                  <tr key={u.key} className={u.key === 'v1' || u.key === 'v2' ? 'strong' : ''}>
                    <td>{PARAM_META[u.key].label}</td>
                    <td>
                      {f(sc.values[u.key])} {unitOf(u.key)}
                    </td>
                    <td>{m ? `${f(m.q50)} ${unitOf(u.key)}` : '—'}</td>
                    <td>{m ? `${f(m.q05)} – ${f(m.q95)} ${unitOf(u.key)}` : '—'}</td>
                  </tr>
                );
              })}
              {[0, 1].map((i) => {
                const m = post?.derived.find((d) => d.key === (i === 0 ? 'dv1' : 'dv2'));
                return (
                  <tr key={`dv${i}`}>
                    <td>Δv P{i + 1}</td>
                    <td>{kmh(Math.hypot(out.impact.dv[i].x, out.impact.dv[i].y))} km/h</td>
                    <td>{m ? `${kmh(m.q50)} km/h` : '—'}</td>
                    <td>{m ? `${kmh(m.q05)} – ${kmh(m.q95)} km/h` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <ul>
            {caseData.vehicles.map((cv, i) => {
              const vi = marg(i === 0 ? 'v1' : 'v2')?.q50 ?? sc.values[i === 0 ? 'v1' : 'v2'];
              const skid = skidBeforeOf(cv);
              if (skid <= 0 || cv.stationary) return null;
              const share = Math.max(0.05, (cv.braking === 'abs' ? 0.93 * SURFACES[caseData.surface].peak : 1) + gradeAlong(caseData, headingOf(caseData, caseData.vehicles.indexOf(cv)) ?? 0) / sc.values.muRoad);
              return (
                <li key={i}>
                  P{i + 1}: prędkość przed hamowaniem ok. {kmh(speedBeforeBraking(vi, skid, sc.values.muRoad, share, 9.81, BRAKE_BUILD_UP))} km/h (ślad {skid.toFixed(1)} m, opóźnienie{' '}
                  {(share * sc.values.muRoad * 9.81).toFixed(1)} m/s², narastanie {BRAKE_BUILD_UP} s).
                </li>
              );
            })}
            <li>
              EES z modelu / z uszkodzeń: P1 {kmh(out.ees[0])} / {kmh(built.ees[0])} km/h, P2 {kmh(out.ees[1])} / {kmh(built.ees[1])} km/h. Kierunek siły uderzenia (PDOF): P1 godz.{' '}
              {Math.round(pdofToClock(out.impact.pdof[0]))}, P2 godz. {Math.round(pdofToClock(out.impact.pdof[1]))}.
            </li>
          </ul>
          <h3>3.1 Zgodność z dowodami (najlepsze dopasowanie)</h3>
          <table className="court-tbl">
            <thead>
              <tr>
                <th>dowód</th>
                <th>odchyłka [σ]</th>
                <th>udział w J</th>
              </tr>
            </thead>
            <tbody>
              {cost.terms
                .filter((t) => !t.key.startsWith('prior:'))
                .map((t) => (
                  <tr key={t.key}>
                    <td>{t.label}</td>
                    <td>{Math.abs(t.sigma).toFixed(2)}</td>
                    <td>{t.contribution.toFixed(2)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
          {(sc.evidence.marks?.length ?? 0) > 0 && (
            <ul>
              {sc.evidence.marks!.map((m, k) => {
                const f = markFit(sc, out, m);
                return f.missing ? null : (
                  <li key={k}>
                    Ślad #{k + 1} (P{m.vehicle + 1}, {m.when === 'before' ? 'przed zderzeniem' : 'po zderzeniu'}): średnio {f.rms.toFixed(2)} m, najdalej {f.max.toFixed(2)} m od toru w symulacji.
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <TimeSpaceSummary c={caseData} sc={sc} marg={marg} />

        <section className="court-sketch-sec">
          <h2>5. Szkic sytuacyjny w skali</h2>
          <Sketch c={caseData} sc={sc} out={out} />
        </section>

        <section>
          <h2>6. Ograniczenia</h2>
          <ul>
            <li>Wynik jest rekonstrukcją modelową; przedziały obejmują niepewność tylko w zakresie niewiadomych i ich rozkładów a priori podanych w p. 2.1.</li>
            <li>
              Sztywności CRASH3 {caseData.vehicles.every((cv) => cv.measured?.A) ? 'podano ze źródłem' : 'częściowo są wartościami orientacyjnymi wg klasy pojazdu, a nie z testów konkretnych modeli'} —
              wpływa to bezpośrednio na energię deformacji i EES.
            </li>
            <li>Model ruchu jest płaski (z przybliżonym dachowaniem); pomija zawieszenie, nierówności i zmienną przyczepność w obrębie miejsca zdarzenia.</li>
            <li>Ocena obrażeń (jeśli prezentowana w programie) ma charakter orientacyjny i nie jest częścią rekonstrukcji.</li>
            <li>Raport jest narzędziem pomocniczym i nie zastępuje opinii biegłego.</li>
          </ul>
          <h3>Odtwarzalność</h3>
          <p className="small">
            Dane wejściowe (plik JSON z przycisku „Dane sprawy”) wraz z wersją programu {v.version} (rewizja {v.rev}) i ziarnem losowania {solver.settings?.seed ?? '—'} pozwalają powtórzyć
            obliczenia. Odcisk SHA-256 danych wejściowych: <span className="mono">{hash}</span>.
          </p>
        </section>
      </article>
    </div>
  );
}

function Row({ label, cells }: { label: string; cells: string[] }) {
  return (
    <tr>
      <td>{label}</td>
      {cells.map((c, i) => (
        <td key={i}>{c}</td>
      ))}
    </tr>
  );
}

const polyLen = (p: Vec2[]) => p.slice(1).reduce((a, q, k) => a + Math.hypot(q.x - p[k].x, q.y - p[k].y), 0);

/** Display units: speeds in km/h, angles in degrees, the rest as stored. */
function unitOf(key: string): string {
  if (key === 'v1' || key === 'v2') return 'km/h';
  const u = PARAM_META[key as keyof typeof PARAM_META]?.unit ?? '';
  return u === 'rad' ? '°' : u === 'rad/s' ? '°/s' : u === '-' ? '' : u;
}
function fmt(key: string): (x: number) => string {
  if (key === 'v1' || key === 'v2') return (x) => String(Math.round(x * 3.6));
  const u = PARAM_META[key as keyof typeof PARAM_META]?.unit ?? '';
  if (u === 'rad' || u === 'rad/s') return (x) => (x * D).toFixed(1);
  return (x) => (Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(2));
}

function TimeSpaceSummary({ c, sc, marg }: { c: SimpleCase; sc: Scenario; marg: (k: string) => Marginal | undefined }) {
  const an = c.analysis ?? DEFAULT_ANALYSIS;
  const peak = SURFACES[c.surface].peak;
  const items = c.vehicles.map((cv, i) => {
    const vImp = marg(i === 0 ? 'v1' : 'v2')?.q50 ?? sc.values[i === 0 ? 'v1' : 'v2'];
    if (cv.stationary && vImp < 0.6) return null;
    const skid = skidBeforeOf(cv);
    const share = cv.braking === 'abs' || (cv.braking === 'none' && skid <= 0) ? 0.93 * peak : 1;
    const decel = Math.max(0.5, share * sc.values.muRoad * 9.81 + 9.81 * gradeAlong(c, headingOf(c, c.vehicles.indexOf(cv)) ?? 0));
    const lim = an.limit[i];
    const r = timeSpace({ vImpact: vImp, skid, program: { tReact: an.tReact, tBuild: an.tBuild, decel }, tDanger: an.tDanger[i] ?? undefined, vLimit: lim ? lim / 3.6 : undefined });
    return { i, r, decel };
  });
  return (
    <section>
      <h2>4. Analiza czasowo-przestrzenna</h2>
      <p className="small">
        Założenia: czas reakcji {an.tReact} s, narastanie opóźnienia {an.tBuild} s. Założenia te przyjmuje użytkownik i nie wpływają one na rekonstrukcję.
      </p>
      <ul>
        {items.map((x) =>
          !x ? null : !x.r ? (
            <li key={x.i}>P{x.i + 1}: brak śladów hamowania i nie podano chwili powstania zagrożenia — analiza nieokreślona.</li>
          ) : (
            <li key={x.i}>
              P{x.i + 1}: prędkość przed reakcją {kmh(x.r.v0)} km/h, opóźnienie {x.decel.toFixed(1)} m/s²;{' '}
              {an.tDanger[x.i] === null ? 'początek reakcji wynikający ze śladów' : 'zagrożenie rozpoznawalne'} {x.r.tDanger.toFixed(2)} s / {x.r.sDanger.toFixed(1)} m przed miejscem
              zderzenia; droga zatrzymania {x.r.actualSpeed.stop.toFixed(1)} m.
              {x.r.atLimit &&
                (x.r.atLimit.stops
                  ? ` Przy prędkości dozwolonej ${kmh(x.r.atLimit.v)} km/h zatrzymałby się ${x.r.atLimit.margin.toFixed(1)} m przed miejscem zderzenia.`
                  : ` Przy prędkości dozwolonej ${kmh(x.r.atLimit.v)} km/h dojechałby z prędkością ok. ${kmh(x.r.atLimit.vAtCollision)} km/h, ${x.r.atLimit.delay.toFixed(2)} s później.`)}{' '}
              Największa prędkość pozwalająca zatrzymać się: {kmh(x.r.vAvoid)} km/h.
            </li>
          ),
        )}
      </ul>
    </section>
  );
}

const SKETCH_COLORS = ['#1f5fbf', '#c2410c'];

/** Vehicle outline (rectangle) at a pose, in world coordinates. */
function outline(p: Pose, v: Scenario['vehicles'][number]): Vec2[] {
  const xf = v.lf + v.frontOverhang;
  const xr = xf - v.length;
  const hw = v.width / 2;
  const c = Math.cos(p.psi);
  const s = Math.sin(p.psi);
  return [
    [xf, hw],
    [xf, -hw],
    [xr, -hw],
    [xr, hw],
  ].map(([x, y]) => ({ x: p.x + c * x - s * y, y: p.y + s * x + c * y }));
}

/** Plan of the scene to scale (black on white for print): kerbs, marks, vehicles at the impact and at rest, CoG paths. */
function Sketch({ c, sc, out }: { c: SimpleCase; sc: Scenario; out: SimOutcome }) {
  const tr = out.post?.trajectory ?? [];
  const pts: Vec2[] = [...out.poi, ...out.rest, ...tr.flatMap((q) => [0, 1].map((i) => ({ x: q.s[i][0], y: q.s[i][1] })))];
  c.vehicles.forEach((cv) => (cv.skids ?? []).forEach((m) => pts.push(...m.pts)));
  const pad = 6;
  const x0 = Math.min(...pts.map((p) => p.x)) - pad;
  const x1 = Math.max(...pts.map((p) => p.x)) + pad;
  const y0 = Math.min(...pts.map((p) => p.y)) - pad;
  const y1 = Math.max(...pts.map((p) => p.y)) + pad;
  // paper: 170 mm wide; pick a round scale 1:N that fits
  const need = ((x1 - x0) * 1000) / 170;
  const N = [100, 200, 250, 500, 1000, 2000, 5000].find((n) => n >= need) ?? Math.ceil(need / 1000) * 1000;
  const mmPerM = 1000 / N;
  const W = 170;
  const H = Math.min(230, (y1 - y0) * mmPerM);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const X = (x: number) => W / 2 + (x - cx) * mmPerM;
  const Y = (y: number) => H / 2 - (y - cy) * mmPerM;
  const path = (ps: Vec2[], close = false) => ps.map((p, k) => `${k ? 'L' : 'M'}${X(p.x).toFixed(2)},${Y(p.y).toFixed(2)}`).join(' ') + (close ? ' Z' : '');
  const geo = caseRoadGeometry(c);
  const bar = N <= 250 ? 5 : N <= 1000 ? 10 : 50;
  return (
    <figure className="court-sketch">
      <svg width={`${W}mm`} height={`${H}mm`} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Szkic sytuacyjny w skali">
        <rect x={0} y={0} width={W} height={H} fill="#fff" stroke="#000" strokeWidth={0.3} />
        {geo?.edges.map((e, k) => <path key={`e${k}`} d={path(e.pts, e.island)} fill="none" stroke="#555" strokeWidth={e.kerb ? 0.35 : 0.2} />)}
        {caseCurbs(c)
          .filter((k) => !geo)
          .map((k, j) => (
            <line key={`k${j}`} x1={X(k.a.x)} y1={Y(k.a.y)} x2={X(k.b.x)} y2={Y(k.b.y)} stroke="#555" strokeWidth={0.35} />
          ))}
        {(c.obstacles ?? []).map((o, k) =>
          o.b ? (
            <line key={`o${k}`} x1={X(o.a.x)} y1={Y(o.a.y)} x2={X(o.b.x)} y2={Y(o.b.y)} stroke="#000" strokeWidth={0.6} />
          ) : (
            <circle key={`o${k}`} cx={X(o.a.x)} cy={Y(o.a.y)} r={0.8} fill="#000" />
          ),
        )}
        {c.vehicles.map((cv, i) =>
          (cv.skids ?? []).map((m, k) => (
            <path key={`m${i}-${k}`} d={path(m.pts)} fill="none" stroke="#000" strokeWidth={0.5} strokeDasharray={m.kind === 'scrape' ? '0.6 0.6' : m.kind === 'yaw' ? '1.6 0.6' : undefined} />
          )),
        )}
        {[0, 1].map((i) =>
          tr.length > 1 ? (
            <path key={`t${i}`} d={path(tr.filter((_, k) => k % 3 === 0).map((q) => ({ x: q.s[i][0], y: q.s[i][1] })))} fill="none" stroke={SKETCH_COLORS[i]} strokeWidth={0.3} strokeDasharray="1 0.8" />
          ) : null,
        )}
        {[0, 1].map((i) => (
          <g key={`v${i}`}>
            <path d={path(outline(out.poi[i], sc.vehicles[i]), true)} fill="none" stroke={SKETCH_COLORS[i]} strokeWidth={0.45} />
            <path d={path(outline(out.rest[i], sc.vehicles[i]), true)} fill={SKETCH_COLORS[i]} fillOpacity={0.15} stroke={SKETCH_COLORS[i]} strokeWidth={0.45} />
            <text x={X(out.rest[i].x)} y={Y(out.rest[i].y) - 0.5 * sc.vehicles[i].width * mmPerM - 3.2} fontSize={2.8} fontWeight={700} textAnchor="middle" fill={SKETCH_COLORS[i]}>
              P{i + 1}
            </text>
            {c.vehicles[i].rest && <circle cx={X(c.vehicles[i].rest!.x)} cy={Y(c.vehicles[i].rest!.y)} r={0.6} fill="none" stroke="#000" strokeWidth={0.25} />}
          </g>
        ))}
        <circle cx={X(out.contactPoint.x)} cy={Y(out.contactPoint.y)} r={1} fill="none" stroke="#000" strokeWidth={0.4} />
        <line x1={X(out.contactPoint.x) - 1.6} x2={X(out.contactPoint.x) + 1.6} y1={Y(out.contactPoint.y)} y2={Y(out.contactPoint.y)} stroke="#000" strokeWidth={0.3} />
        <line x1={X(out.contactPoint.x)} x2={X(out.contactPoint.x)} y1={Y(out.contactPoint.y) - 1.6} y2={Y(out.contactPoint.y) + 1.6} stroke="#000" strokeWidth={0.3} />
        {/* north arrow and scale bar */}
        <g transform={`translate(${W - 8},10)`}>
          <path d="M0,-6 L2,0 L0,-1.4 L-2,0 Z" fill="#000" />
          <text y={3.5} fontSize={2.8} textAnchor="middle">
            N
          </text>
        </g>
        <g transform={`translate(6,${H - 6})`}>
          <rect x={0} y={-1} width={bar * mmPerM} height={1} fill="#000" />
          <text x={0} y={-2} fontSize={2.6}>
            0
          </text>
          <text x={bar * mmPerM} y={-2} fontSize={2.6} textAnchor="middle">
            {bar} m
          </text>
          <text x={bar * mmPerM + 8} y={0} fontSize={2.6}>
            skala 1:{N} (przy wydruku w 100 %)
          </text>
        </g>
      </svg>
      <figcaption className="small">
        Obrys konturem — położenie w chwili zderzenia; obrys wypełniony — położenie końcowe z symulacji; kółko — położenie końcowe podane w danych; linia przerywana — tor środka
        masy; linie czarne — ślady (ciągła: hamowania, kreskowana: znoszenia, kropkowana: rysy); krzyżyk w kółku — punkt zderzenia.
      </figcaption>
    </figure>
  );
}
