import { OBSTACLE_PROPS, type ObstacleKind } from '@crashit/physics-core';
import { findModel } from '@crashit/vehicle-db';
import { useEffect, useState } from 'react';
import { PAINTS, paintOf, VEH_COLORS } from '../colors';
import { modelParts, saveModel } from '../ui-3d/customModel';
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
  caseVehicleParams,
  CURB_HEIGHTS,
  damageEes,
  schemaCurbs,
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
            {m && <Looks i={i} cv={cv} />}
          </section>
        );
      })}
    </div>
  );
}

/** Paint colour and an optional own 3D model of the vehicle — visual only, physics uses the database data. */
function Looks({ i, cv }: { i: number; cv: CaseVehicle }) {
  const { updateCase } = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const cur = paintOf(cv.paint, i);
  // objects in the file (a downloaded pack holds many vehicles): picker
  const [parts, setParts] = useState<{ parts: Array<{ label: string; size: [number, number, number] }>; auto: number } | null>(null);
  const key = cv.model3d?.key;
  useEffect(() => {
    let live = true;
    setParts(null);
    const v = caseVehicleParams(cv);
    if (key && v) modelParts(key, v).then((p) => live && setParts(p)).catch(() => live && setParts(null));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, cv.modelId]);
  const upload = async (f: File | undefined) => {
    if (!f) return;
    setErr(null);
    setBusy(true);
    try {
      const key = await saveModel(await f.arrayBuffer());
      updateCase((c) => void (c.vehicles[i].model3d = { key, name: f.name, flip: false }));
    } catch {
      setErr('Nie udało się wczytać pliku. Obsługiwane: .glb, .fbx, .obj albo pobrane archiwum .zip z modelem (z materiałami i teksturami).');
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="looks">
      <summary>Wygląd w 3D: {cv.model3d ? `własny model (${cv.model3d.name})` : `lakier ${cur.label}`}</summary>
      <div className="field">
        <span>Kolor lakieru</span>
        <div className="paints" data-testid={`paints${i}`}>
          {PAINTS.map((p) => (
            <button
              key={p.id}
              className={`paint ${p.id === cur.id ? 'on' : ''}`}
              style={{ background: p.metallic ? `radial-gradient(circle at 35% 30%, #ffffff66, transparent 55%), ${p.hex}` : p.hex }}
              title={p.label}
              aria-label={`lakier ${p.label}`}
              onClick={() => updateCase((c) => void (c.vehicles[i].paint = p.id))}
            />
          ))}
        </div>
      </div>
      <div className="field">
        <span>Własny model 3D (.glb, .fbx, .obj, .zip)</span>
        <p className="muted small">
          Wskaż plik pobrany z serwisu z modelami (np. CGTrader, Sketchfab, free3d) — może to być całe archiwum .zip. Plik zostaje w tej przeglądarce. Model zostanie dopasowany do wymiarów pojazdu
          z bazy i odkształcony w strefie uszkodzeń. Sprawdź licencję modelu, jeśli raport ma trafić do innych osób.
        </p>
        <div className="row wrap">
          <label className="button">
            {busy ? 'Wczytywanie…' : cv.model3d ? 'Zmień plik' : 'Wybierz plik modelu'}
            <input type="file" accept=".glb,.gltf,.fbx,.obj,.zip,model/gltf-binary,application/zip" hidden onChange={(e) => void upload(e.target.files?.[0])} data-testid={`glb${i}`} />
          </label>
          {cv.model3d && (
            <>
              <button onClick={() => updateCase((c) => void (c.vehicles[i].model3d = { ...c.vehicles[i].model3d!, flip: !c.vehicles[i].model3d!.flip }))} title="Jeśli model jedzie tyłem do przodu">
                ↻ Obróć 180°
              </button>
              <button onClick={() => updateCase((c) => void delete c.vehicles[i].model3d)}>Wróć do modelu z bazy</button>
            </>
          )}
        </div>
        {cv.model3d && parts && parts.parts.length > 1 && (
          <label className="field">
            <span>Który obiekt z pliku ({parts.parts.length})</span>
            <select
              aria-label="obiekt z pliku"
              value={cv.model3d.part ?? parts.auto}
              onChange={(e) => updateCase((c) => void (c.vehicles[i].model3d = { ...c.vehicles[i].model3d!, part: Number(e.target.value) }))}
            >
              {parts.parts.map((p, k) => {
                // model units are often metres; the ratios matter, the model is fitted to the database dimensions anyway
                const d = (x: number) => x.toLocaleString('pl-PL', { maximumSignificantDigits: 3 });
                // sizes relative to the object picked as best matching the vehicle (unknown model units)
                const ref = parts.parts[parts.auto].size[0];
                const kind = p.size[0] < 0.4 * ref ? 'koło / drobny element' : p.size[0] > 1.6 * ref ? 'ciężarówka / autobus' : p.size[0] / p.size[2] > 2.9 ? 'osobowy' : 'SUV / dostawczy';
                return (
                  <option key={k} value={k} title={p.label}>
                    {k + 1}. {kind} — {d(p.size[0])} × {d(p.size[1])} × {d(p.size[2])}
                    {k === parts.auto ? ' (pasuje najlepiej)' : ''}
                  </option>
                );
              })}
            </select>
          </label>
        )}
        {err && <p className="error small">{err}</p>}
      </div>
    </details>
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
  const { pathDraw, setPathDraw } = useUi();
  useEffect(() => () => setPathDraw(null), [setPathDraw]);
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
          {!cv.stationary && (
            <div className="row wrap">
              <button
                className={pathDraw === i ? 'primary' : ''}
                data-testid={`path-draw${i}`}
                onClick={() => {
                  if (pathDraw === i) return setPathDraw(null);
                  if (!cv.path?.length) updateCase((c) => void (c.vehicles[i].path = []));
                  setPathDraw(i);
                }}
              >
                {pathDraw === i ? 'Gotowe (zakończ tor)' : cv.path?.length ? '✎ Dorysuj tor jazdy' : '✎ Narysuj tor jazdy'}
              </button>
              {!!cv.path?.length && (
                <button onClick={() => updateCase((c) => void delete c.vehicles[i].path)} data-testid={`path-clear${i}`}>
                  Usuń tor
                </button>
              )}
            </div>
          )}
          {pathDraw === i && (
            <p className="muted small">
              Klikaj na mapie punkty drogi, którą jechał {vehicleName(cv, i)} — od miejsca, skąd nadjeżdżał, w stronę zderzenia (na łukach kilka punktów). Zakończ kliknięciem w miejsce zderzenia,
              drugim kliknięciem w ostatni punkt albo Esc. Kierunek jazdy w chwili zderzenia ustawi się z ostatniego odcinka.
            </p>
          )}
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
      <Curbs />
      <RoadObjects />
    </div>
  );
}

const OBJ_KINDS: Array<[ObstacleKind, string, string]> = [
  ['lamp', 'Latarnia', '💡'],
  ['utility', 'Słup energetyczny', '⚡'],
  ['signal', 'Słup sygnalizacji', '🚦'],
  ['tree', 'Drzewo', '🌳'],
  ['shelter', 'Wiata przystanku', '🚏'],
  ['guardrail', 'Bariera stalowa', '〰'],
  ['concrete', 'Bariera betonowa', '▬'],
  ['ditch', 'Rów', '⌄'],
];
const DITCHES: Array<[number, string, string]> = [
  [0.5, 'płytki 0,5 m', 'szerokość 2 m'],
  [1.0, 'głęboki 1 m', 'szerokość 3 m'],
];

/** Roadside objects: posts, trees, shelters, barriers and ditches — the car can hit them, break them or roll over. */
function RoadObjects() {
  const { caseData, updateCase } = useApp();
  const { objDraw, setObjDraw } = useUi();
  const objs = caseData.obstacles ?? [];
  const [ditch, setDitch] = useState(0.5);
  useEffect(() => () => setObjDraw(null), [setObjDraw]);
  const line = objDraw && OBSTACLE_PROPS[objDraw.kind].line;
  const pick = (k: ObstacleKind) =>
    setObjDraw(objDraw?.kind === k ? null : { kind: k, a: null, ...(k === 'ditch' ? { depth: ditch, width: ditch >= 1 ? 3 : 2 } : {}) });
  return (
    <section className="card" data-testid="objects">
      <div className="veh-head">
        <b>Obiekty przy drodze</b> <span className="muted">{objs.length ? `${objs.length} na mapie` : 'brak'}</span>
      </div>
      <p className="muted small">
        Słupy, drzewa, wiaty i bariery zatrzymują albo przekierowują pojazd po zderzeniu (lekki słup może zostać ścięty), a krawężnik, rów czy bariera uderzone bokiem mogą go
        przewrócić — model liczy wtedy dachowanie.
      </p>
      <div className="row wrap obj-kinds">
        {OBJ_KINDS.map(([k, label, icon]) => (
          <button key={k} className={objDraw?.kind === k ? 'primary' : ''} onClick={() => pick(k)} data-testid={`obj-${k}`} title={OBSTACLE_PROPS[k].label}>
            <span aria-hidden>{icon}</span> {label}
          </button>
        ))}
      </div>
      {objDraw?.kind === 'ditch' && (
        <div className="field">
          <span>Rów</span>
          <Chips<number>
            value={ditch}
            onChange={(d) => {
              setDitch(d);
              setObjDraw({ ...objDraw, depth: d, width: d >= 1 ? 3 : 2 });
            }}
            options={DITCHES}
          />
        </div>
      )}
      {objDraw && (
        <p className="muted small">
          {line
            ? 'Klikaj na mapie kolejne punkty — linia rysuje się jako jeden ciąg. Koniec: drugie kliknięcie w ostatni punkt albo Esc.'
            : objDraw.kind === 'shelter'
              ? 'Kliknij środek wiaty, potem punkt wyznaczający kierunek jej dłuższego boku (wzdłuż jezdni).'
              : 'Klikaj na mapie, gdzie stoją — każde kliknięcie stawia jeden obiekt. Esc kończy.'}
        </p>
      )}
      {objDraw && line && objDraw.a && (
        <button onClick={() => setObjDraw({ ...objDraw, a: null })} data-testid="obj-end">
          Zakończ ten ciąg
        </button>
      )}
      {objs.length > 0 && (
        <ul className="curb-list">
          {objs.map((o, k) => (
            <li key={k}>
              <span>
                #{k + 1} · {OBSTACLE_PROPS[o.kind].label}
                {o.b && o.kind !== 'shelter' ? ` · ${Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y).toFixed(1)} m` : ''}
                {o.kind === 'ditch' ? ` · głęb. ${(o.depth ?? 0.8).toFixed(1)} m` : ''}
              </span>
              <button className="link" onClick={() => updateCase((c) => void c.obstacles!.splice(k, 1))}>
                usuń
              </button>
            </li>
          ))}
        </ul>
      )}
      {objs.length > 0 && (
        <div className="row">
          <ConfirmButton onConfirm={() => updateCase((c) => void (c.obstacles = []))} label="Usuń wszystkie obiekty" confirmLabel="Na pewno usunąć?" />
        </div>
      )}
    </section>
  );
}

/** Kerbs: drawn on the map; a slow wheel is stopped by a kerb, a fast one climbs it and loses energy. */
function Curbs() {
  const { caseData, updateCase } = useApp();
  const { curbDraw, setCurbDraw } = useUi();
  const curbs = caseData.curbs ?? [];
  const [h, setH] = useState(0.12);
  useEffect(() => () => setCurbDraw(null), [setCurbDraw]);
  return (
    <section className="card" data-testid="curbs">
      <div className="veh-head">
        <b>Krawężniki</b> <span className="muted">{curbs.length ? `${curbs.length} na mapie` : 'brak'}</span>
      </div>
      <p className="muted small">
        Wolno jadące koło zatrzymuje się na krawężniku, szybkie go pokonuje, tracąc część energii — to zmienia miejsce, w którym zatrzymują się wraki.
      </p>
      <div className="field">
        <span>Wysokość</span>
        <Chips<number> value={h} onChange={(v) => { setH(v); if (curbDraw) setCurbDraw({ ...curbDraw, height: v }); }} options={CURB_HEIGHTS} />
      </div>
      <div className="row wrap">
        <button className={curbDraw ? 'primary' : ''} onClick={() => setCurbDraw(curbDraw ? null : { height: h, a: null })} data-testid="curb-draw">
          {curbDraw ? (curbDraw.a ? 'Gotowe (zakończ rysowanie)' : 'Kliknij początek krawężnika…') : '✎ Narysuj krawężnik'}
        </button>
        {curbDraw?.a && (
          <button onClick={() => setCurbDraw({ ...curbDraw, a: null })} data-testid="curb-end">
            Zakończ ten ciąg
          </button>
        )}
        {caseData.basemap === 'schema' && (
          <button onClick={() => updateCase((c) => void (c.curbs = schemaCurbs(h)))} data-testid="curb-schema">
            Krawężniki skrzyżowania
          </button>
        )}
        {curbs.length > 0 && <button onClick={() => updateCase((c) => void (c.curbs = []))}>Usuń wszystkie</button>}
      </div>
      {curbDraw && (
        <p className="muted small">
          Klikaj kolejne punkty — krawężnik rysuje się jako jeden ciąg (łuki wyklikaj kilkoma krótkimi odcinkami). Koniec ciągu: kliknij ostatni punkt drugi raz, Esc albo „Zakończ ten ciąg”. Nowy ciąg zaczęty
          przy końcu istniejącego dołącza się do niego.
        </p>
      )}
      {curbDraw && <p className="muted small">Chodnik (strona podniesiona) jest po lewej stronie, idąc od początku do końca linii — zobaczysz to po zakreskowaniu.</p>}
      {curbs.length > 0 && (
        <ul className="curb-list">
          {curbs.map((cb, k) => (
            <li key={k}>
              <span>
                #{k + 1} · {Math.hypot(cb.b.x - cb.a.x, cb.b.y - cb.a.y) > 100 ? 'krawędź jezdni' : `${Math.hypot(cb.b.x - cb.a.x, cb.b.y - cb.a.y).toFixed(1)} m`} · {Math.round(cb.height * 100)} cm
              </span>
              <span className="row">
                <button className="link" title="Zamień stronę chodnika" onClick={() => updateCase((c) => void (c.curbs![k] = { ...cb, a: cb.b, b: cb.a }))}>
                  ⇄ strona
                </button>
                <button className="link" onClick={() => updateCase((c) => void c.curbs!.splice(k, 1))}>
                  usuń
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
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
