import { findModel } from '@crashit/vehicle-db';
import { useEffect, useState } from 'react';
import { VEH_COLORS } from '../colors';
import { ConfirmButton } from '../components/fields';
import { geocode, localToLonLat } from '../map/geo';
import { defaultWorkers, useSolver } from '../solver/useSolver';
import { useApp } from '../store';
import { useUi } from '../store-extra';
import {
  type Basemap,
  BRAKING,
  type Braking,
  type CaseVehicle,
  damageEes,
  emptyCase,
  FACE_LABEL,
  HEADING_CERTAINTY,
  type HeadingCertainty,
  missingFor,
  SEVERITY,
  type Severity,
  type StepId,
  type Surface,
  SURFACES,
  vehicleName,
  ZONE_LABELS,
} from './case';
import { DamageDiagram } from './DamageDiagram';
import { demoCase } from './demo';
import { Report } from './Report';
import { VehiclePicker } from './VehiclePicker';

export const STEPS: Array<{ id: StepId; label: string; title: string }> = [
  { id: 'place', label: 'Miejsce', title: 'Gdzie doszło do wypadku?' },
  { id: 'vehicles', label: 'Pojazdy', title: 'Jakie pojazdy brały udział?' },
  { id: 'wrecks', label: 'Wraki', title: 'Gdzie zatrzymały się pojazdy?' },
  { id: 'damage', label: 'Uszkodzenia', title: 'Co zostało uszkodzone?' },
  { id: 'impact', label: 'Zderzenie', title: 'Gdzie i jak się zderzyły?' },
  { id: 'conditions', label: 'Warunki', title: 'Nawierzchnia i hamowanie' },
  { id: 'result', label: 'Wynik', title: 'Jak mogło do tego dojść?' },
];

function Chips<T extends string | number>({ value, options, onChange, testId }: { value: T; options: Array<[T, string, string?]>; onChange: (v: T) => void; testId?: string }) {
  return (
    <div className="chips" data-testid={testId}>
      {options.map(([v, label, title]) => (
        <button key={String(v)} className={`chip ${v === value ? 'on' : ''}`} onClick={() => onChange(v)} title={title}>
          {label}
        </button>
      ))}
    </div>
  );
}

const VehHead = ({ i, cv }: { i: number; cv: CaseVehicle }) => (
  <div className="veh-head">
    <i className="sw" style={{ background: VEH_COLORS[i] }} />
    <b>P{i + 1}</b> <span className="muted">{vehicleName(cv, i)}</span>
  </div>
);

export function Wizard() {
  const { step, setStep, caseData } = useApp();
  const idx = STEPS.findIndex((s) => s.id === step);
  const missing = missingFor(caseData);
  const done = (id: StepId) => !missing.some((m) => m.step === id);
  const cur = STEPS[idx];

  return (
    <div className="wizard">
      <ol className="stepper">
        {STEPS.map((s, i) => (
          <li key={s.id} className={`${s.id === step ? 'cur' : ''} ${i < STEPS.length - 1 && done(s.id) && i !== 0 ? 'done' : ''}`}>
            <button onClick={() => setStep(s.id)} data-testid={`step-${s.id}`}>
              <span className="num">{i < STEPS.length - 1 && i > 0 && done(s.id) ? '✓' : i + 1}</span>
              <span className="lbl">{s.label}</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="scroll wizard-body">
        <h2>{cur.title}</h2>
        {step === 'place' && <StepPlace />}
        {step === 'vehicles' && <StepVehicles />}
        {step === 'wrecks' && <StepWrecks />}
        {step === 'damage' && <StepDamage />}
        {step === 'impact' && <StepImpact />}
        {step === 'conditions' && <StepConditions />}
        {step === 'result' && <StepResult />}
      </div>
      <div className="wizard-nav">
        <button disabled={idx === 0} onClick={() => setStep(STEPS[idx - 1].id)}>
          ← Wstecz
        </button>
        {idx < STEPS.length - 1 && (
          <button className="primary" onClick={() => setStep(STEPS[idx + 1].id)} data-testid="next">
            Dalej →
          </button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------- steps ------------------------------- */

function StepPlace() {
  const { caseData, updateCase, setCase, setStep, setAutoSolve } = useApp();
  const [q, setQ] = useState('');
  const [res, setRes] = useState<Array<{ label: string; lat: number; lon: number }> | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const search = async () => {
    if (!q.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      setRes(await geocode(q));
    } catch {
      setErr('Wyszukiwarka adresów jest niedostępna (brak połączenia?). Możesz przesunąć mapę ręcznie.');
    } finally {
      setBusy(false);
    }
  };
  const goTo = (lat: number, lon: number, label: string) =>
    updateCase((c) => {
      c.site = { lat, lon, label };
    });
  const centerHere = () => {
    const m = useUi.getState().mapCenter;
    const ll = localToLonLat(caseData.site, m.x, m.y);
    updateCase((c) => {
      c.site = { ...c.site, lat: ll.lat, lon: ll.lon };
      // keep everything in place on the ground: shift local coordinates
      c.vehicles.forEach((v) => v.rest && (v.rest = { ...v.rest, x: v.rest.x - m.x, y: v.rest.y - m.y }));
      if (c.impact) c.impact = { x: c.impact.x - m.x, y: c.impact.y - m.y };
    });
  };

  return (
    <div className="stack">
      <p className="lead">Opisz zdarzenie krok po kroku — resztę policzy fizyka. Wszystko zostaje w Twojej przeglądarce.</p>
      <label className="field">
        <span>Nazwa sprawy</span>
        <input value={caseData.title} onChange={(e) => updateCase((c) => void (c.title = e.target.value))} />
      </label>
      <div className="field">
        <span>Wyszukaj adres lub skrzyżowanie</span>
        <div className="row">
          <input className="grow" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} placeholder="np. Marszałkowska / Świętokrzyska, Warszawa" />
          <button onClick={search} disabled={busy}>
            {busy ? '…' : 'Szukaj'}
          </button>
        </div>
      </div>
      {err && <div className="status status-warning">{err}</div>}
      {res && (
        <div className="results">
          {res.length === 0 && <div className="muted">Nic nie znaleziono.</div>}
          {res.map((r) => (
            <button key={`${r.lat},${r.lon}`} className="result" onClick={() => (goTo(r.lat, r.lon, r.label.split(',').slice(0, 3).join(',')), setRes(null))}>
              📍 {r.label}
            </button>
          ))}
        </div>
      )}
      <div className="row">
        <button
          onClick={() =>
            navigator.geolocation?.getCurrentPosition(
              (p) => goTo(p.coords.latitude, p.coords.longitude, 'Moja lokalizacja'),
              () => setErr('Nie udało się ustalić położenia.'),
            )
          }
        >
          ◎ Moja lokalizacja
        </button>
        <button onClick={centerHere} title="Środek widocznej mapy staje się punktem odniesienia sprawy">
          ⌖ Środek mapy = miejsce zdarzenia
        </button>
      </div>
      <div className="field">
        <span>Podkład</span>
        <Chips<Basemap>
          value={caseData.basemap}
          onChange={(b) => updateCase((c) => void (c.basemap = b))}
          options={[
            ['osm', 'Mapa'],
            ['satellite', 'Satelita'],
            ['schema', 'Schemat skrzyżowania', 'Bez internetu: typowe skrzyżowanie dwóch jezdni 7 m'],
            ['none', 'Siatka'],
          ]}
        />
      </div>
      <div className="muted small">Miejsce: {caseData.site.label} ({caseData.site.lat.toFixed(5)}, {caseData.site.lon.toFixed(5)})</div>
      <hr />
      <div className="row">
        <button
          onClick={() => {
            setCase(demoCase());
            setStep('result');
            setAutoSolve(true);
          }}
        >
          ★ Wczytaj przykład
        </button>
        <ConfirmButton label="Nowa sprawa" confirmLabel="Na pewno? Kliknij ponownie" onConfirm={() => setCase(emptyCase())} />
      </div>
    </div>
  );
}

function StepVehicles() {
  const { caseData, updateCase } = useApp();
  const pick = (i: number, id: string) => {
    const m = useUi.getState().mapCenter;
    updateCase((c) => {
      const v = c.vehicles[i];
      v.modelId = id;
      if (!v.rest) v.rest = { x: m.x + (i === 0 ? -4 : 4), y: m.y + (i === 0 ? -2 : 2), psi: i === 0 ? 0 : Math.PI / 2 };
    });
  };
  return (
    <div className="stack">
      <p className="lead">Wybierz modele z bazy — kształt, wymiary i masa zostaną dobrane automatycznie.</p>
      {caseData.vehicles.map((cv, i) => {
        const m = cv.modelId ? findModel(cv.modelId) : undefined;
        return (
          <section key={i} className="card" data-testid={`vehicle${i}`}>
            <VehHead i={i} cv={cv} />
            <VehiclePicker value={cv.modelId} color={VEH_COLORS[i]} onPick={(id) => pick(i, id)} />
            {m && (
              <div className="grid2">
                <label className="field">
                  <span>Osoby i bagaż [kg]</span>
                  <input type="number" min={0} step={25} value={cv.extraMass} onChange={(e) => updateCase((c) => void (c.vehicles[i].extraMass = Math.max(0, Number(e.target.value))))} />
                </label>
                <div className="field">
                  <span>Masa całkowita</span>
                  <b className="big">{m.mass + cv.extraMass} kg</b>
                </div>
              </div>
            )}
            <label className="check">
              <input type="checkbox" checked={cv.stationary} onChange={(e) => updateCase((c) => void (c.vehicles[i].stationary = e.target.checked))} /> pojazd stał (np. czekał na skręt)
            </label>
          </section>
        );
      })}
    </div>
  );
}

function StepWrecks() {
  const { caseData } = useApp();
  return (
    <div className="stack">
      <p className="lead">
        Przeciągnij sylwetki na mapie tam, gdzie pojazdy <b>zatrzymały się po wypadku</b> (np. ze zdjęć lub szkicu policji). Uchwyt ↻ przy przodzie obraca pojazd.
      </p>
      {caseData.vehicles.map((cv, i) => (
        <div key={i} className="card row">
          <VehHead i={i} cv={cv} />
          <span className="grow" />
          {cv.rest ? (
            <span className="muted small">
              ({cv.rest.x.toFixed(1)}, {cv.rest.y.toFixed(1)}) m · {((cv.rest.psi * 180) / Math.PI).toFixed(0)}°
            </span>
          ) : (
            <span className="status status-warning">najpierw wybierz model</span>
          )}
        </div>
      ))}
      <p className="muted small">Dokładność rzędu pół metra w zupełności wystarczy — program uwzględnia niepewność.</p>
    </div>
  );
}

function StepDamage() {
  const { caseData, updateCase } = useApp();
  return (
    <div className="stack">
      <p className="lead">Kliknij strefy, które są wgniecione, i oceń, jak głęboko. Z tego program oszacuje energię zderzenia.</p>
      {caseData.vehicles.map((cv, i) => {
        const ees = damageEes(cv);
        return (
          <section key={i} className="card" data-testid={`damage${i}`}>
            <VehHead i={i} cv={cv} />
            <DamageDiagram cv={cv} color={VEH_COLORS[i]} onChange={(d) => updateCase((c) => void (c.vehicles[i].damage = d))} />
            {cv.damage && cv.damage.zones.length > 0 && (
              <>
                <div className="muted small">
                  Uszkodzony {FACE_LABEL[cv.damage.face]}: {cv.damage.zones.map((z) => ZONE_LABELS[cv.damage!.face][z]).join(', ')}
                </div>
                <Chips<Severity>
                  value={cv.damage.severity}
                  onChange={(s) => updateCase((c) => void (c.vehicles[i].damage!.severity = s))}
                  options={(Object.keys(SEVERITY) as Severity[]).map((s) => [s, SEVERITY[s].label, SEVERITY[s].hint])}
                />
                <div className="muted small">{SEVERITY[cv.damage.severity].hint}</div>
                {ees !== null && (
                  <div className="hint-box">
                    Takie uszkodzenia odpowiadają mniej więcej uderzeniu w sztywną ścianę z prędkością <b>{Math.round(ees * 3.6)} km/h</b> (EES).
                  </div>
                )}
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}

function StepImpact() {
  const { caseData, updateCase } = useApp();
  return (
    <div className="stack">
      <p className="lead">
        <b>Kliknij na mapie</b> miejsce zderzenia (np. ślady szkła, odłamki, początek śladów). Potem przeciągnij kolorowe uchwyty strzałek tam, <b>skąd nadjeżdżały</b> pojazdy.
      </p>
      <div className="field">
        <span>Jak pewne jest miejsce zderzenia?</span>
        <Chips<number>
          value={caseData.impactRadius}
          onChange={(r) => updateCase((c) => void (c.impactRadius = r))}
          options={[
            [1, 'dokładnie (±1 m)'],
            [3, 'mniej więcej (±3 m)'],
            [6, 'tylko rejon (±6 m)'],
          ]}
        />
      </div>
      {caseData.vehicles.map((cv, i) => (
        <section key={i} className="card">
          <VehHead i={i} cv={cv} />
          {cv.heading === null ? (
            <div className="status status-warning">przeciągnij uchwyt „?” na mapie</div>
          ) : (
            <div className="muted small">kierunek jazdy: {headingWord(cv.heading)}</div>
          )}
          <Chips<HeadingCertainty>
            value={cv.headingCertainty}
            onChange={(h) => updateCase((c) => void (c.vehicles[i].headingCertainty = h))}
            options={(Object.keys(HEADING_CERTAINTY) as HeadingCertainty[]).map((h) => [h, HEADING_CERTAINTY[h].label])}
          />
        </section>
      ))}
      {!caseData.impact && <div className="status status-warning">Kliknij na mapie miejsce zderzenia.</div>}
    </div>
  );
}

export function headingWord(h: number): string {
  const names = ['na wschód', 'na północny wschód', 'na północ', 'na północny zachód', 'na zachód', 'na południowy zachód', 'na południe', 'na południowy wschód'];
  const k = Math.round(((h / (2 * Math.PI)) * 8 + 16) % 8) % 8;
  return names[k];
}

function StepConditions() {
  const { caseData, updateCase } = useApp();
  return (
    <div className="stack">
      <div className="field">
        <span>Nawierzchnia</span>
        <Chips<Surface>
          value={caseData.surface}
          onChange={(s) => updateCase((c) => void (c.surface = s))}
          options={(Object.keys(SURFACES) as Surface[]).map((s) => [s, SURFACES[s].label, `przyczepność ≈ ${SURFACES[s].mu}`])}
        />
      </div>
      {caseData.vehicles.map((cv, i) => (
        <section key={i} className="card">
          <VehHead i={i} cv={cv} />
          {cv.stationary ? (
            <div className="muted">pojazd stał w chwili zderzenia</div>
          ) : (
            <>
              <div className="field">
                <span>Czy kierowca hamował po zderzeniu / przed nim?</span>
                <Chips<Braking> value={cv.braking} onChange={(b) => updateCase((c) => void (c.vehicles[i].braking = b))} options={(Object.keys(BRAKING) as Braking[]).map((b) => [b, BRAKING[b]])} />
              </div>
              <label className="field">
                <span>Ślady hamowania przed miejscem zderzenia [m] (0 = brak)</span>
                <input type="number" min={0} step={1} value={cv.skidBefore} onChange={(e) => updateCase((c) => void (c.vehicles[i].skidBefore = Math.max(0, Number(e.target.value))))} />
              </label>
            </>
          )}
        </section>
      ))}
      <p className="muted small">Mocno uszkodzone koła program traktuje jako zablokowane — tak zwykle bywa po silnym uderzeniu.</p>
    </div>
  );
}

function StepResult() {
  const { caseData, setStep, solver, caseValues } = useApp();
  const { start, stop } = useSolver();
  const missing = missingFor(caseData);
  const maxIter = 30;
  const last = solver.history[solver.history.length - 1];
  const solve = () => start({ samples: 400, maxIter, seed: 1, workers: defaultWorkers() });
  useEffect(() => {
    const st = useApp.getState();
    if (st.autoSolve && !st.solver.running && missingFor(st.caseData).length === 0) {
      st.setAutoSolve(false);
      solve();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (missing.length)
    return (
      <div className="stack">
        <p className="lead">Brakuje jeszcze kilku informacji:</p>
        <ul className="missing">
          {missing.map((m, k) => (
            <li key={k}>
              <button className="link" onClick={() => setStep(m.step)}>
                {m.text} →
              </button>
            </li>
          ))}
        </ul>
      </div>
    );

  return (
    <div className="stack">
      {!solver.running && (!caseValues || solver.stale || !solver.result) && (
        <div className="cta">
          <p className="lead">{solver.stale ? 'Opis zmienił się od ostatniego obliczenia.' : 'Wszystko gotowe. Program sprawdzi tysiące możliwych przebiegów i wybierze te, które pasują do śladów. Animacja przebiegu pojawi się na mapie po obliczeniu (ok. 10 s).'}</p>
          <button className="primary big-btn" onClick={solve} data-testid="solve">
            ▶ Oblicz przebieg wypadku
          </button>
        </div>
      )}
      {solver.running && (
        <div className="cta">
          <div className="progress">
            <div style={{ width: `${Math.min(100, (100 * (last ? last.iter + 1 : 0)) / maxIter)}%` }} />
          </div>
          <p className="muted">
            Szukam przebiegu zgodnego ze śladami… {last ? `${last.evaluations.toLocaleString('pl')} symulacji` : ''}
          </p>
          <button onClick={stop}>Przerwij</button>
        </div>
      )}
      {solver.error && <div className="status status-critical">⛔ {solver.error}</div>}
      {caseValues && !solver.running && <Report />}
    </div>
  );
}
