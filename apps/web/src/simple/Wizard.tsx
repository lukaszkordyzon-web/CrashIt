import { OBSTACLE_PROPS, type ObstacleKind, type Pose } from '@crashit/physics-core';
import { findModel } from '@crashit/vehicle-db';
import { useEffect, useState } from 'react';
import { PAINTS, paintOf, VEH_COLORS } from '../colors';
import { modelParts, saveModel } from '../ui-3d/customModel';
import { ConfirmButton } from '../components/fields';
import { LiveLog } from './LiveLog';
import { fetchOsm, type KerbMode, osmToRoads, overpassQuery, overpassUrl, parseOsm, shiftRoads } from './osm';
import { type Arm, CORNER_R, rebuildRoad, type Road, ROAD_KINDS, type RoadKind, type RoadOpts, roadLabel, roundaboutDefaults, ROUNDABOUTS, polyLen } from './roads';
import { geocode, localToLonLat } from '../map/geo';
import { defaultWorkers, useSolver } from '../solver/useSolver';
import { useApp } from '../store';
import { useUi } from '../store-extra';
import {
  AFTER_IMPACT,
  type AfterImpact,
  type Basemap,
  BRAKING,
  CONTACT_EFFECT,
  type ContactEffect,
  LIGHT,
  type Light,
  REST_ATTITUDE,
  type RestAttitude,
  SKID_KINDS,
  type SkidMark,
  skidBeforeOf,
  SKY,
  type Sky,
  type Braking,
  type CaseVehicle,
  caseVehicleParams,
  type DamageFace,
  ROOF_ZONES,
  CURB_HEIGHTS,
  damageEes,
  ACCURACY,
  type Accuracy,
  caseStiffness,
  type Measured,
  measuredProfile,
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
import { DamageDiagram, setMainFace } from './DamageDiagram';
import { demoCase } from './demo';
import { drivePath, driveOf, freeMissing, freeSummary, pathCheck, runFree, type VehicleDrive } from './freerun';
import { OverlayPicker, RealPlace } from './RealPlace';
import { Report } from './Report';
import { VehiclePicker } from './VehiclePicker';

export const STEPS: Array<{ id: StepId; label: string; title: string; phase: 0 | 1 | 2 }> = [
  { id: 'place', label: 'Miejsce', title: 'Gdzie doszło do wypadku?', phase: 0 },
  { id: 'roads', label: 'Drogi', title: 'Odwzoruj miejsce zdarzenia', phase: 0 },
  { id: 'conditions', label: 'Warunki', title: 'Pogoda, oświetlenie, nawierzchnia', phase: 0 },
  { id: 'vehicles', label: 'Pojazdy', title: 'Jakie pojazdy brały udział?', phase: 1 },
  { id: 'impact', label: 'Tor', title: 'Tor jazdy i miejsce zderzenia', phase: 1 },
  { id: 'wrecks', label: 'Wraki', title: 'Położenie końcowe pojazdów', phase: 1 },
  { id: 'traces', label: 'Ślady', title: 'Ślady na jezdni i uderzone obiekty', phase: 1 },
  { id: 'damage', label: 'Uszkodzenia', title: 'Co zostało uszkodzone?', phase: 1 },
  { id: 'result', label: 'Symulacja', title: 'Symulacja: jak do tego doszło?', phase: 2 },
];
/** Steps with required data (a tick once complete). */
const REQUIRED = new Set<StepId>(['vehicles', 'impact', 'wrecks', 'damage']);
const PHASES = ['1 · Świat: miejsce i drogi', '2 · Plan sytuacyjny zdarzenia', '3 · Symulacja'];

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
      <div className="phases" data-testid="phases">
        {PHASES.map((p, k) => (
          <button key={k} className={cur.phase === k ? 'on' : ''} onClick={() => setStep(STEPS.find((s) => s.phase === k)!.id)}>
            {p}
          </button>
        ))}
      </div>
      <ol className="stepper">
        {STEPS.map((s, i) => (
          <li key={s.id} className={`${s.id === step ? 'cur' : ''} ${REQUIRED.has(s.id) && done(s.id) ? 'done' : ''}`}>
            <button onClick={() => setStep(s.id)} data-testid={`step-${s.id}`}>
              <span className="num">{REQUIRED.has(s.id) && done(s.id) ? '✓' : i + 1}</span>
              <span className="lbl">{s.label}</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="scroll wizard-body">
        <h2>{cur.title}</h2>
        {step === 'place' && <StepPlace />}
        {step === 'roads' && <StepRoads />}
        {step === 'vehicles' && <StepVehicles />}
        {step === 'wrecks' && <StepWrecks />}
        {step === 'traces' && <StepTraces />}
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
      const sh = (p: { x: number; y: number }) => ({ x: p.x - m.x, y: p.y - m.y });
      c.vehicles.forEach((v) => {
        if (v.path) v.path = v.path.map(sh);
        if (v.rollStart) v.rollStart = sh(v.rollStart);
        if (v.skids) v.skids = v.skids.map((k) => ({ ...k, pts: k.pts.map(sh) }));
      });
      if (c.curbs) c.curbs = c.curbs.map((k) => ({ ...k, a: sh(k.a), b: sh(k.b) }));
      if (c.obstacles) c.obstacles = c.obstacles.map((o) => ({ ...o, a: sh(o.a), ...(o.b ? { b: sh(o.b) } : {}) }));
      if (c.roads) c.roads = c.roads.map((r) => ({ ...r, ctrl: r.ctrl.map(sh), strips: r.strips.map((st) => ({ ...st, pts: st.pts.map(sh) })) }));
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
            ['ortho', 'Ortofotomapa', 'Geoportal: zdjęcie lotnicze Polski, najdokładniejsze do obrysowania jezdni'],
            ['satellite', 'Satelita'],
            ['schema', 'Schemat skrzyżowania', 'Bez internetu: typowe skrzyżowanie dwóch jezdni 7 m'],
            ['none', 'Siatka'],
          ]}
        />
      </div>
      <RealPlace />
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
  const { caseData, updateCase } = useApp();
  const { rollDraw, setRollDraw } = useUi();
  useEffect(() => () => setRollDraw(null), [setRollDraw]);
  return (
    <div className="stack">
      <p className="lead">
        Przeciągnij sylwetki na mapie tam, gdzie pojazdy <b>zatrzymały się po wypadku</b> (np. ze zdjęć lub szkicu policji). Uchwyt ↻ przy przodzie obraca pojazd.
      </p>
      {caseData.vehicles.map((cv, i) => (
        <section key={i} className="card" data-testid={`wreckcard${i}`}>
          <div className="row">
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
          <div className="field">
            <span>Jak leżał po zatrzymaniu?</span>
            <Chips<RestAttitude | 'unknown'>
              testId={`attitude-chips${i}`}
              value={cv.restAttitude ?? 'unknown'}
              onChange={(a) => updateCase((c) => void (a === 'unknown' ? delete c.vehicles[i].restAttitude : (c.vehicles[i].restAttitude = a)))}
              options={[['unknown', 'nie wiadomo'], ...(Object.keys(REST_ATTITUDE) as RestAttitude[]).map((a): [RestAttitude, string] => [a, REST_ATTITUDE[a]])]}
            />
          </div>
          <div className="row wrap">
            <button className={rollDraw === i ? 'primary' : ''} onClick={() => setRollDraw(rollDraw === i ? null : i)} data-testid={`roll-start${i}`}>
              {rollDraw === i ? 'Kliknij na mapie…' : cv.rollStart ? '⟲ Przestaw początek dachowania' : '⟲ Zaznacz początek dachowania'}
            </button>
            {cv.rollStart && <button onClick={() => updateCase((c) => void delete c.vehicles[i].rollStart)}>Usuń</button>}
          </div>
          {(cv.rollStart || (cv.restAttitude && cv.restAttitude !== 'wheels')) && (
            <p className="muted small">
              Symulacja będzie szukać przebiegu, w którym pojazd przewraca się{cv.rollStart ? ' w zaznaczonym miejscu (rysy na jezdni, ślad na krawężniku, wybity rów)' : ''}
              {cv.restAttitude && cv.restAttitude !== 'wheels' ? ` i zatrzymuje ${REST_ATTITUDE[cv.restAttitude]}` : ''}.
            </p>
          )}
        </section>
      ))}
      <div className="field">
        <span>Skąd są położenia wraków?</span>
        <Chips<Accuracy>
          testId="accuracy"
          value={caseData.accuracy ?? 'plan'}
          onChange={(a) => updateCase((c) => void (c.accuracy = a))}
          options={(Object.keys(ACCURACY) as Accuracy[]).map((a) => [a, ACCURACY[a].label, ACCURACY[a].hint])}
        />
        <div className="muted small">{ACCURACY[caseData.accuracy ?? 'plan'].hint} — tyle program przyjmuje jako niepewność dopasowania.</div>
      </div>
      <SurveyForm />
    </div>
  );
}

/** Typing the wreck positions from a survey: rectangular coordinates from a reference point along a baseline. */
function SurveyForm() {
  const { caseData, updateCase } = useApp();
  const sv = caseData.survey ?? { x0: caseData.impact?.x ?? 0, y0: caseData.impact?.y ?? 0, angle: 0 };
  const setSv = (f: (s: typeof sv) => void) =>
    updateCase((c) => {
      const n = { ...(c.survey ?? sv) };
      f(n);
      c.survey = n;
    });
  const [cs, sn] = [Math.cos(sv.angle), Math.sin(sv.angle)];
  // pose → (along, across, angle to the baseline) and back
  const toSurvey = (p: Pose) => {
    const dx = p.x - sv.x0;
    const dy = p.y - sv.y0;
    return { a: dx * cs + dy * sn, b: -dx * sn + dy * cs, phi: ((((p.psi - sv.angle) * 180) / Math.PI + 540) % 360) - 180 };
  };
  const setPose = (i: number, a: number, b: number, phi: number) =>
    updateCase((c) => {
      c.vehicles[i].rest = { x: sv.x0 + a * cs - b * sn, y: sv.y0 + a * sn + b * cs, psi: sv.angle + (phi * Math.PI) / 180 };
      c.survey = { ...sv };
    });
  return (
    <details className="measured" data-testid="survey">
      <summary>Wpisz położenia z pomiaru (współrzędne prostokątne od punktu odniesienia)</summary>
      <p className="muted small">
        Punkt odniesienia (np. słup, narożnik budynku, studzienka) i linia bazowa (np. krawędź jezdni). Odległości mierzone wzdłuż linii bazowej i prostopadle do niej (+ w lewo), kąt
        osi pojazdu względem linii bazowej. Mierz środek pojazdu (połowa rozstawu osi i szerokości).
      </p>
      <div className="row wrap measured-row">
        <OptNum label="punkt odniesienia x (wschód)" unit="m" width={70} value={Math.round(sv.x0 * 100) / 100} onChange={(v) => setSv((s) => void (s.x0 = v ?? 0))} />
        <OptNum label="y (północ)" unit="m" width={70} value={Math.round(sv.y0 * 100) / 100} onChange={(v) => setSv((s) => void (s.y0 = v ?? 0))} />
        <OptNum label="kierunek linii bazowej (0° = wschód, 90° = północ)" unit="°" width={60} value={Math.round((sv.angle * 180) / Math.PI)} onChange={(v) => setSv((s) => void (s.angle = ((v ?? 0) * Math.PI) / 180))} />
      </div>
      {caseData.vehicles.map((cv, i) => {
        if (!cv.rest) return null;
        const q = toSurvey(cv.rest);
        return (
          <div key={i} className="row wrap measured-row" data-testid={`survey${i}`}>
            <span className="small" style={{ minWidth: 28 }}>
              <i className="sw" style={{ background: VEH_COLORS[i] }} /> P{i + 1}
            </span>
            <OptNum label="wzdłuż" unit="m" width={60} value={Math.round(q.a * 100) / 100} onChange={(v) => setPose(i, v ?? 0, q.b, q.phi)} testId={`survey-a${i}`} />
            <OptNum label="w poprzek (+ w lewo)" unit="m" width={60} value={Math.round(q.b * 100) / 100} onChange={(v) => setPose(i, q.a, v ?? 0, q.phi)} testId={`survey-b${i}`} />
            <OptNum label="kąt do bazy" unit="°" width={50} value={Math.round(q.phi)} onChange={(v) => setPose(i, q.a, q.b, v ?? 0)} testId={`survey-phi${i}`} />
          </div>
        );
      })}
    </details>
  );
}

function StepDamage() {
  const { caseData, updateCase } = useApp();
  return (
    <div className="stack">
      <p className="lead">
        Kliknij strefy, które są wgniecione, i oceń, jak głęboko. Uszkodzenia mogą być z kilku stron (np. przód i narożnik boku, dach po dachowaniu): pierwsza zaznaczona strona to{' '}
        <b>główne uderzenie</b> (czerwone) — z niego program liczy energię zderzenia pojazdów; pozostałe (pomarańczowe) to uszkodzenia dodatkowe.
      </p>
      {caseData.vehicles.map((cv, i) => {
        const ees = damageEes(cv);
        return (
          <section key={i} className="card" data-testid={`damage${i}`}>
            <VehHead i={i} cv={cv} />
            <DamageDiagram cv={cv} color={VEH_COLORS[i]} onChange={(d) => updateCase((c) => void (c.vehicles[i].damage = d))} />
            {cv.damage && cv.damage.zones.length > 0 && (
              <>
                <div className="muted small" data-testid={`damage-text${i}`}>
                  Główne uderzenie — {FACE_LABEL[cv.damage.face]}: {cv.damage.zones.map((z) => ZONE_LABELS[cv.damage!.face][z]).join(', ')}
                  {(Object.entries(cv.damage.other ?? {}) as Array<[DamageFace, number[]]>).map(([f, zs]) => (
                    <span key={f}>
                      {' · '}
                      {f === 'roof' ? `dach: ${zs.map((z) => ROOF_ZONES[z]).join(', ')}` : `${FACE_LABEL[f]}: ${zs.map((z) => ZONE_LABELS[f][z]).join(', ')}`}
                    </span>
                  ))}
                </div>
                {Object.keys(cv.damage.other ?? {}).some((f) => f !== 'roof') && (
                  <div className="field">
                    <span>Która strona przyjęła uderzenie drugiego pojazdu?</span>
                    <Chips<string>
                      value={cv.damage.face}
                      onChange={(f) => updateCase((c) => void (c.vehicles[i].damage = setMainFace(c.vehicles[i].damage!, f as Exclude<DamageFace, 'roof'>)))}
                      options={[cv.damage.face, ...Object.keys(cv.damage.other ?? {}).filter((f) => f !== 'roof')].map((f) => [f, FACE_LABEL[f as keyof typeof FACE_LABEL]])}
                    />
                  </div>
                )}
                <Chips<Severity>
                  value={cv.damage.severity}
                  onChange={(s) => updateCase((c) => void (c.vehicles[i].damage!.severity = s))}
                  options={(Object.keys(SEVERITY) as Severity[]).map((s) => [s, SEVERITY[s].label, SEVERITY[s].hint])}
                />
                <div className="muted small">{SEVERITY[cv.damage.severity].hint}</div>
                {ees !== null && (
                  <div className="hint-box">
                    {measuredProfile(cv) ? 'Zmierzony profil zgniotu odpowiada' : 'Takie uszkodzenia odpowiadają mniej więcej'} uderzeniu w sztywną ścianę z prędkością{' '}
                    <b>{Math.round(ees * 3.6)} km/h</b> (EES).
                  </div>
                )}
                <MeasuredForm i={i} cv={cv} />
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}

/** Optional number field: empty = not measured. */
function OptNum({ label, value, unit, onChange, testId, width = 64 }: { label: string; value: number | undefined; unit?: string; onChange: (v: number | undefined) => void; testId?: string; width?: number }) {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  useEffect(() => setText(value === undefined ? '' : String(value)), [value]);
  const commit = () => {
    const t = text.trim().replace(',', '.');
    const v = t === '' ? undefined : Number(t);
    if (v === undefined || Number.isFinite(v)) onChange(v);
    else setText(value === undefined ? '' : String(value));
  };
  return (
    <label className="field opt-num">
      <span>{label}</span>
      <span className="row">
        <input value={text} style={{ width }} inputMode="decimal" data-testid={testId} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
        {unit && <span className="unit">{unit}</span>}
      </span>
    </label>
  );
}

/** Measurements from the vehicle inspection: crush profile C1..C6, PDOF, stiffness with its source. */
function MeasuredForm({ i, cv }: { i: number; cv: CaseVehicle }) {
  const { updateCase } = useApp();
  const m = cv.measured ?? {};
  const set = (fn: (m: Measured) => void) =>
    updateCase((c) => {
      const mm: Measured = { ...(c.vehicles[i].measured ?? {}) };
      fn(mm);
      c.vehicles[i].measured = mm;
    });
  const st = caseStiffness(cv);
  const side = cv.damage?.face === 'left' || cv.damage?.face === 'right';
  const c = m.c ?? [];
  const partial = (m.L !== undefined || c.some((x) => x !== undefined)) && !measuredProfile(cv);
  return (
    <details className="measured" data-testid={`measured${i}`} open={!!cv.measured}>
      <summary>Pomiary z oględzin (opcjonalnie) — profil zgniotu C1–C6, kierunek uderzenia, sztywność</summary>
      <p className="muted small">
        Profil zgniotu wg CRASH3: szerokość strefy L i sześć głębokości w równych odstępach, {side ? 'od przodu do tyłu' : 'od lewej do prawej strony pojazdu'}. Zastępuje ocenę „lekko /
        średnio / mocno” i jest porównywany z odkształceniem w symulacji.
      </p>
      <div className="row wrap measured-row">
        <OptNum label="L" unit="m" value={m.L} onChange={(v) => set((mm) => void (mm.L = v))} testId={`crushL${i}`} />
        {[0, 1, 2, 3, 4, 5].map((k) => (
          <OptNum
            key={k}
            label={`C${k + 1}`}
            unit="cm"
            width={48}
            value={c[k] !== undefined && c[k] !== null ? Math.round(c[k] * 1000) / 10 : undefined}
            testId={`crushC${k + 1}-${i}`}
            onChange={(v) =>
              set((mm) => {
                const arr = [...(mm.c ?? [])];
                arr[k] = v === undefined ? (undefined as unknown as number) : v / 100;
                mm.c = arr;
              })
            }
          />
        ))}
        <OptNum label={side ? 'przesunięcie (+ do przodu)' : 'przesunięcie (+ w lewo)'} unit="m" value={m.offset} onChange={(v) => set((mm) => void (mm.offset = v))} />
      </div>
      {partial && <div className="status status-warning small">Profil niepełny — podaj L i wszystkie C1–C6 (0 tam, gdzie brak zgniotu). Do tego czasu liczona jest ocena z zaznaczenia.</div>}
      <div className="field">
        <span>Kierunek siły uderzenia (PDOF) z oględzin</span>
        <Chips<number>
          value={m.pdofClock ?? 0}
          onChange={(h) => set((mm) => void (mm.pdofClock = h || undefined))}
          options={[[0, 'nie określono'], ...[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((h) => [h, `godz. ${h}`] as [number, string])]}
          testId={`pdof${i}`}
        />
      </div>
      <div className="row wrap measured-row">
        <OptNum label="sztywność A" unit="N/m" width={80} value={m.A} onChange={(v) => set((mm) => void (mm.A = v))} />
        <OptNum label="sztywność B" unit="N/m²" width={90} value={m.B} onChange={(v) => set((mm) => void (mm.B = v))} />
        <label className="field" style={{ flex: 1, minWidth: 160 }}>
          <span>źródło sztywności</span>
          <input value={m.source ?? ''} placeholder="np. test NHTSA nr …" onChange={(e) => set((mm) => void (mm.source = e.target.value))} />
        </label>
      </div>
      {st && (
        <div className="muted small" data-testid={`stiffness-src${i}`}>
          Przyjęto A = {Math.round(st.A / 1000)} kN/m, B = {Math.round(st.B / 1000)} kN/m² — {st.source}.
        </div>
      )}
    </details>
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
          {pathDraw !== i && !cv.stationary && <PathHint i={i} />}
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
  const w = caseData.weather ?? { sky: 'clear' as Sky, light: 'day' as Light };
  const setW = (f: (w: NonNullable<typeof caseData.weather>) => void) =>
    updateCase((c) => {
      c.weather = { ...(c.weather ?? { sky: 'clear', light: 'day' }) };
      f(c.weather);
    });
  return (
    <div className="stack">
      <div className="field">
        <span>Pogoda</span>
        <Chips<Sky>
          testId="sky"
          value={w.sky}
          onChange={(s) =>
            updateCase((c) => {
              c.weather = { ...(c.weather ?? { sky: 'clear', light: 'day' }), sky: s };
              // rain / snow make a dry road unlikely: suggest the matching surface
              const sf = SKY[s].surface;
              if (sf && c.surface === 'dry') c.surface = sf;
            })
          }
          options={(Object.keys(SKY) as Sky[]).map((k) => [k, SKY[k].label])}
        />
      </div>
      <div className="field">
        <span>Oświetlenie</span>
        <Chips<Light> testId="light" value={w.light} onChange={(l) => setW((x) => void (x.light = l))} options={(Object.keys(LIGHT) as Light[]).map((k) => [k, LIGHT[k]])} />
      </div>
      <div className="grid2">
        <label className="field">
          <span>Temperatura [°C]</span>
          <input type="number" step={1} value={w.temp ?? ''} placeholder="—" onChange={(e) => setW((x) => void (e.target.value === '' ? delete x.temp : (x.temp = Number(e.target.value))))} />
        </label>
        {w.sky === 'fog' && (
          <label className="field">
            <span>Widoczność [m]</span>
            <input type="number" min={10} step={10} value={w.visibility ?? 100} onChange={(e) => setW((x) => void (x.visibility = Math.max(10, Number(e.target.value))))} />
          </label>
        )}
      </div>
      <div className="field">
        <span>Nawierzchnia</span>
        <Chips<Surface>
          value={caseData.surface}
          onChange={(s) => updateCase((c) => void (c.surface = s))}
          options={(Object.keys(SURFACES) as Surface[]).map((s) => [s, SURFACES[s].label, `przyczepność ≈ ${SURFACES[s].mu}`])}
        />
      </div>
      <div className="row wrap measured-row" data-testid="mu-measured">
        <OptNum
          label="przyczepność zmierzona μ (opcjonalnie)"
          value={caseData.muMeasured?.mu}
          testId="mu-value"
          onChange={(v) => updateCase((c) => void (v ? (c.muMeasured = { mu: v, sigma: c.muMeasured?.sigma ?? 0.05, note: c.muMeasured?.note }) : delete c.muMeasured))}
        />
        {caseData.muMeasured && (
          <>
            <OptNum label="± niepewność" value={caseData.muMeasured.sigma} onChange={(v) => updateCase((c) => void (c.muMeasured!.sigma = v ?? 0.05))} />
            <label className="field" style={{ flex: 1, minWidth: 160 }}>
              <span>jak zmierzono</span>
              <input
                value={caseData.muMeasured.note ?? ''}
                placeholder="np. hamowanie próbne, opóźnieniomierz"
                onChange={(e) => updateCase((c) => void (c.muMeasured!.note = e.target.value))}
              />
            </label>
          </>
        )}
      </div>
      <p className="muted small">
        Opóźnienie z próby hamowania z blokadą kół a [m/s²] → μ = a / 9,81. Z ABS-em opóźnienie jest bliższe przyczepności szczytowej — wtedy μ ≈ a / (9,81 · 1,1).
      </p>
      <div className="row wrap measured-row" data-testid="slope">
        <OptNum
          label="pochylenie drogi"
          unit="%"
          value={caseData.slope?.grade}
          testId="slope-grade"
          onChange={(v) => updateCase((c) => void (v ? (c.slope = { grade: v, dir: c.slope?.dir ?? 0 }) : delete c.slope))}
        />
        {caseData.slope && (
          <div className="field">
            <span>droga wznosi się</span>
            <Chips<number>
              value={Math.round(((caseData.slope.dir / (2 * Math.PI)) * 8 + 16) % 8) % 8}
              onChange={(k) => updateCase((c) => void (c.slope!.dir = (k * Math.PI) / 4))}
              options={[0, 1, 2, 3, 4, 5, 6, 7].map((k) => [k, headingWord((k * Math.PI) / 4)])}
            />
          </div>
        )}
      </div>
      <p className="muted small">
        Nawierzchnia ustala przyczepność opon (program bada też wartości wokół niej). Pogoda i oświetlenie trafiają do opisu sprawy i do widoku 3D
        {w.temp !== undefined && w.temp <= 3 && caseData.surface !== 'ice' && caseData.surface !== 'snow' ? ' — przy temperaturze bliskiej zera rozważ gołoledź (lód)' : ''}.
      </p>
    </div>
  );
}

function StepRoads() {
  return (
    <div className="stack">
      <p className="lead">
        Zbuduj miejsce zdarzenia na podkładzie mapy: <b>drogi z krawężnikami</b> wstawisz z szablonów, potem dorysuj pojedyncze krawężniki i <b>infrastrukturę</b> — latarnie, słupy, bariery,
        wiaty, rowy. To jest świat, w którym potem policzymy wypadek.
      </p>
      <OsmImport />
      <Roads />
      <Curbs />
      <RoadObjects />
    </div>
  );
}

const ROAD_WIDTHS: Array<[number, string, string]> = [
  [5.5, '5,5 m', 'droga lokalna, osiedlowa'],
  [7, '7 m', 'typowa jezdnia dwupasowa'],
  [10.5, '10,5 m', 'trzy pasy / szeroka ulica'],
  [14, '14 m', 'cztery pasy (bez pasa dzielącego)'],
];
const KERBS: Array<[number, string, string]> = [[0, 'brak (pobocze)', 'droga zamiejska'], ...CURB_HEIGHTS];

const OSM_RADII: Array<[number, string, string]> = [
  [100, '100 m', 'skrzyżowanie i najbliższe wloty'],
  [200, '200 m', 'okolica miejsca zdarzenia'],
  [350, '350 m', 'większy obszar (wolniej)'],
];
const KERB_MODES: Array<[KerbMode, string, string]> = [
  ['auto', 'wg klasy drogi', 'w terenie zabudowanym krawężniki, poza nim pobocze'],
  ['all', 'wszędzie krawężnik', '12 cm na wszystkich drogach'],
  ['none', 'bez krawężników', 'same jezdnie z poboczem'],
];

/** Roads from OpenStreetMap around the map centre: a draft of the road network to check and correct. */
function OsmImport() {
  const { caseData, updateCase } = useApp();
  const [radius, setRadius] = useState(200);
  const [kerb, setKerb] = useState<KerbMode>('auto');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [blocked, setBlocked] = useState(false);
  const osmCount = (caseData.roads ?? []).filter((r) => r.src === 'osm').length;
  const where = () => {
    const m = useUi.getState().mapCenter;
    return { m, ll: localToLonLat(caseData.site, m.x, m.y) };
  };
  const apply = (text: string) => put(parseOsm(text));
  const put = (ways: ReturnType<typeof parseOsm>) => {
    const { m } = where();
    const roads = osmToRoads(ways, caseData.site, m, radius, kerb);
    if (!roads.length) {
      setMsg({ ok: false, text: 'W tym obszarze nie ma dróg w danych OSM (przesuń mapę albo zwiększ promień).' });
      return;
    }
    updateCase((c) => {
      c.roads = [...(c.roads ?? []).filter((r) => r.src !== 'osm'), ...roads];
    });
    useUi.getState().setSelRoad(null);
    const rb = roads.filter((r) => r.kind === 'roundabout').length;
    setMsg({ ok: true, text: `Wczytano ${roads.length} dróg${rb ? ` (w tym ${rb} rond${rb > 1 ? 'a' : 'o'})` : ''}. Sprawdź szerokości, krawężniki i promienie — to szkic z mapy.` });
  };
  const load = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const { ll } = where();
      const ways = await fetchOsm(ll.lat, ll.lon, radius);
      put(ways);
    } catch {
      setBlocked(true);
      setMsg({ ok: false, text: 'Nie udało się pobrać danych z OpenStreetMap stąd (brak internetu albo ta wersja aplikacji nie może łączyć się z innymi serwerami). Skorzystaj z pliku poniżej.' });
    } finally {
      setBusy(false);
    }
  };
  const shift = (dx: number, dy: number) =>
    updateCase((c) => {
      c.roads = shiftRoads(c.roads ?? [], dx, dy, (r) => r.src === 'osm');
    });
  const { ll } = where();
  const url = overpassUrl(overpassQuery(ll.lat, ll.lon, radius));
  return (
    <section className="card" data-testid="osm-import">
      <div className="veh-head">
        <b>Drogi z mapy</b> <span className="muted">OpenStreetMap{osmCount ? ` · ${osmCount} wczytanych` : ''}</span>
      </div>
      <p className="muted small">Pobiera osie dróg wokół środka mapy (ustaw mapę na miejscu zdarzenia) i zamienia je na jezdnie z krawężnikami, skrzyżowania z łukami i ronda z wlotami.</p>
      <div className="field">
        <span>Promień</span>
        <Chips<number> value={radius} onChange={setRadius} options={OSM_RADII} testId="osm-radius" />
      </div>
      <div className="field">
        <span>Krawężniki</span>
        <Chips<KerbMode> value={kerb} onChange={setKerb} options={KERB_MODES} testId="osm-kerb" />
      </div>
      <div className="row wrap">
        <button className="primary" onClick={load} disabled={busy} data-testid="osm-load">
          {busy ? 'Pobieram…' : osmCount ? 'Pobierz ponownie' : 'Pobierz drogi z mapy'}
        </button>
        {osmCount > 0 && (
          <button className="link" onClick={() => updateCase((c) => void (c.roads = (c.roads ?? []).filter((r) => r.src !== 'osm')))} data-testid="osm-clear">
            usuń drogi z OSM
          </button>
        )}
      </div>
      {msg && (
        <p className={`small ${msg.ok ? '' : 'warn'}`} data-testid="osm-msg">
          {msg.text}
        </p>
      )}
      <details open={blocked} className="small">
        <summary>Z pliku (gdy pobieranie nie działa)</summary>
        <ol className="small">
          <li>
            Otwórz{' '}
            <a href={url} target="_blank" rel="noreferrer" data-testid="osm-link">
              zapytanie OSM dla tego miejsca
            </a>{' '}
            i zapisz stronę jako plik (Ctrl+S). Może też być plik <i>.osm</i> wyeksportowany z openstreetmap.org.
          </li>
          <li>
            Wczytaj go:{' '}
            <input
              type="file"
              accept=".json,.osm,.xml,application/json,text/xml"
              data-testid="osm-file"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  apply(await f.text());
                } catch (err) {
                  setMsg({ ok: false, text: `Nie udało się odczytać pliku: ${(err as Error).message}` });
                }
                e.target.value = '';
              }}
            />
          </li>
        </ol>
      </details>
      {osmCount > 0 && (
        <div className="field">
          <span>Dopasuj do zdjęcia</span>
          <span className="row" data-testid="osm-shift">
            <button onClick={() => shift(-0.5, 0)} title="0,5 m na zachód">←</button>
            <button onClick={() => shift(0, 0.5)} title="0,5 m na północ">↑</button>
            <button onClick={() => shift(0, -0.5)} title="0,5 m na południe">↓</button>
            <button onClick={() => shift(0.5, 0)} title="0,5 m na wschód">→</button>
            <span className="muted small">przesuwa wszystkie drogi z OSM o 0,5 m</span>
          </span>
        </div>
      )}
      <p className="muted small">
        Dane: ©{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          współtwórcy OpenStreetMap
        </a>{' '}
        (ODbL). Szerokości bez opisu w OSM są typowe dla klasy drogi — sprawdź je z pomiarem lub szkicem.
      </p>
    </section>
  );
}

/** Roads from templates: straight, curve, crossroads, T-junction, roundabout, freehand — kerbs come with them. */
function Roads() {
  const { caseData, updateCase } = useApp();
  const { roadDraw, setRoadDraw, selRoad, setSelRoad } = useUi();
  const roads = caseData.roads ?? [];
  const sel = selRoad !== null ? roads[selRoad] : undefined;
  const [opts, setOpts] = useState({ width: 7, kerb: 0.12, radius: 18 });
  useEffect(() => () => setRoadDraw(null), [setRoadDraw]);
  const set = (o: Partial<typeof opts>) => {
    const n = { ...opts, ...o };
    setOpts(n);
    if (roadDraw) setRoadDraw({ ...roadDraw, ...n });
  };
  const pick = (k: RoadKind) => {
    if (roadDraw?.kind === k) return setRoadDraw(null);
    setSelRoad(null);
    setRoadDraw({ kind: k, pts: [], ...opts });
  };
  return (
    <section className="card" data-testid="roads">
      <div className="veh-head">
        <b>Drogi</b> <span className="muted">{roads.length ? `${roads.length} na mapie` : 'brak'}</span>
      </div>
      <div className="row wrap">
        {(Object.keys(ROAD_KINDS) as RoadKind[]).map((k) => (
          <button key={k} className={roadDraw?.kind === k ? 'primary' : ''} onClick={() => pick(k)} data-testid={`road-${k}`}>
            {ROAD_KINDS[k].label}
          </button>
        ))}
      </div>
      <OverlayPicker />
      <div className="field">
        <span>Szerokość jezdni</span>
        <Chips<number> value={opts.width} onChange={(w) => set({ width: w })} options={ROAD_WIDTHS} />
      </div>
      <div className="field">
        <span>Krawężnik</span>
        <Chips<number> value={opts.kerb} onChange={(k) => set({ kerb: k })} options={KERBS} />
      </div>
      {roadDraw?.kind === 'roundabout' && (
        <div className="field">
          <span>Wielkość ronda</span>
          <Chips<number> value={opts.radius} onChange={(r) => set({ radius: r })} options={ROUNDABOUTS} />
        </div>
      )}
      {roadDraw && <p className="muted small">{ROAD_KINDS[roadDraw.kind].hint} Esc przerywa.</p>}
      {roads.length > 0 && (
        <ul className="curb-list">
          {roads.map((r, k) => (
            <li key={k} className={selRoad === k ? 'sel' : ''}>
              <span>
                #{k + 1} · {roadLabel(r)}
              </span>
              <button className="link" onClick={() => setSelRoad(selRoad === k ? null : k)} data-testid={`road-edit${k}`}>
                {selRoad === k ? 'zamknij' : 'edytuj'}
              </button>
              <button
                className="link"
                onClick={() => {
                  setSelRoad(null);
                  updateCase((c) => void c.roads!.splice(k, 1));
                }}
              >
                usuń
              </button>
            </li>
          ))}
        </ul>
      )}
      {sel && selRoad !== null && <RoadEditor key={selRoad} i={selRoad} road={sel} />}
      {roads.length > 0 && (
        <p className="muted small">
          Kliknij drogę na mapie, by ją edytować. Niebieskie kółka w narożnikach to promienie łuków — przeciągnij, by zmienić (pomarańczowe = ustawione ręcznie, dwuklik przywraca automatyczny).
          {Object.keys(caseData.corners ?? {}).length > 0 && (
            <>
              {' '}
              <button className="link" onClick={() => updateCase((c) => void (c.corners = {}))} data-testid="corners-reset">
                Przywróć automatyczne promienie
              </button>
            </>
          )}
        </p>
      )}
      {roads.length > 0 && (
        <div className="row">
          <ConfirmButton onConfirm={() => updateCase((c) => void (c.roads = []))} label="Usuń wszystkie drogi" confirmLabel="Na pewno usunąć?" />
        </div>
      )}
      <p className="muted small">Krawężniki dróg powstają same i są przerywane tam, gdzie drogi się łączą (wloty skrzyżowań, rondo). Pojedyncze krawężniki (zatoki, wysepki) dorysujesz niżej.</p>
    </section>
  );
}

/** Number field committing every valid value (min / max clamp). */
function Num({ value, onChange, step = 0.5, min = 0, max = 999, testId, unit }: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; testId?: string; unit?: string }) {
  const [txt, setTxt] = useState(String(value));
  useEffect(() => setTxt(String(value)), [value]);
  return (
    <span className="num">
      <input
        type="number"
        value={txt}
        step={step}
        min={min}
        max={max}
        data-testid={testId}
        onChange={(e) => {
          setTxt(e.target.value);
          const v = parseFloat(e.target.value.replace(',', '.'));
          if (Number.isFinite(v)) onChange(Math.max(min, Math.min(max, v)));
        }}
      />
      {unit && <span className="muted"> {unit}</span>}
    </span>
  );
}

/** Editor of one road after it was placed: widths, kerbs, corner radii, rotation, the arms, roundabout geometry. */
function RoadEditor({ i, road }: { i: number; road: Road }) {
  const { updateCase } = useApp();
  const o: RoadOpts = road.opts ?? { width: road.strips[0]?.width ?? 7, kerb: road.kerb };
  const set = (p: Partial<RoadOpts>) => updateCase((c) => void (c.roads![i] = rebuildRoad(c.roads![i], p)));
  const arms = o.arms ?? [];
  const setArm = (k: number, p: Partial<Arm>) => set({ arms: arms.map((a, j) => (j === k ? { ...a, ...p } : a)) });
  const rb = road.kind === 'roundabout';
  const junction = road.kind === 'cross' || road.kind === 'tee' || rb;
  const [a, b] = road.ctrl;
  const rot = Math.round((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
  const rotate = (deg: number) =>
    updateCase((c) => {
      const r = c.roads![i];
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      const t = (deg * Math.PI) / 180;
      c.roads![i] = rebuildRoad({ ...r, ctrl: [a, { x: a.x + L * Math.cos(t), y: a.y + L * Math.sin(t) }, ...r.ctrl.slice(2)] }, {});
    });
  const R = o.radius ?? 18;
  return (
    <div className="road-editor" data-testid="road-editor">
      <h3>
        Edycja: #{i + 1} {ROAD_KINDS[road.kind].label}
      </h3>
      <div className="grid2">
        {!rb && (
          <>
            <span>Szerokość jezdni</span>
            <Num value={o.width} min={3} max={30} unit="m" testId="re-width" onChange={(w) => set(junction ? { width: w, arms: arms.map((x) => ({ ...x, width: w })) } : { width: w })} />
          </>
        )}
        <span>Krawężnik</span>
        <Chips<number> value={o.kerb} onChange={(k) => set({ kerb: k })} options={KERBS} />
        <span>Promień narożników</span>
        <span>
          <Num value={o.cornerR ?? CORNER_R} min={0} max={60} unit="m" testId="re-cornerR" onChange={(v) => set({ cornerR: v })} />{' '}
          <span className="muted small">(styk z innymi drogami{junction && !rb ? ' i między wlotami' : ''}; 0 = ostry)</span>
        </span>
        {junction && (
          <>
            <span>Obrót</span>
            <Num value={rot} step={1} min={-360} max={360} unit="°" testId="re-rot" onChange={rotate} />
          </>
        )}
        {rb && (
          <>
            <span>Średnica zewnętrzna</span>
            <span>
              <Num
                value={2 * R}
                step={1}
                min={14}
                max={120}
                unit="m"
                testId="re-diam"
                onChange={(d) => set({ radius: d / 2 })}
              />{' '}
              {ROUNDABOUTS.map(([r, l]) => (
                <button key={r} className="link" onClick={() => set({ ...roundaboutDefaults(r, o.kerb), arms: arms.length ? arms : roundaboutDefaults(r, o.kerb).arms, radius: r })}>
                  {l.split(' ')[0]}
                </button>
              ))}
            </span>
            <span>Jezdnia ronda</span>
            <Num value={o.ring ?? 7} min={4} max={16} unit="m" testId="re-ring" onChange={(v) => set({ ring: v })} />
            <span>Opaska (przejezdna)</span>
            <Num value={o.apron ?? 0} min={0} max={6} unit="m" testId="re-apron" onChange={(v) => set({ apron: v })} />
            <span>Krawężnik opaski</span>
            <Num value={Math.round((o.apronKerb ?? 0.05) * 100)} step={1} min={0} max={20} unit="cm" onChange={(v) => set({ apronKerb: v / 100 })} />
            <span>Krawężnik wyspy środkowej</span>
            <Num value={Math.round((o.islandKerb ?? 0.15) * 100)} step={1} min={0} max={40} unit="cm" onChange={(v) => set({ islandKerb: v / 100 })} />
            <span>Wyspy dzielące</span>
            <span>
              dł. <Num value={o.splitLen ?? 12} min={3} max={40} unit="m" onChange={(v) => set({ splitLen: v })} /> szer. <Num value={o.splitWidth ?? 2.5} min={0.8} max={6} unit="m" onChange={(v) => set({ splitWidth: v })} />
            </span>
            <span className="muted small" style={{ gridColumn: '1 / -1' }}>
              Wyspa środkowa Ø {(2 * (R - (o.ring ?? 7) - (o.apron ?? 0))).toFixed(1)} m
            </span>
          </>
        )}
      </div>
      {junction && (
        <>
          <table data-testid="arms">
            <thead>
              <tr>
                <th>wlot</th>
                <th>kąt °</th>
                <th>szer. m</th>
                <th>dł. m</th>
                {rb && (
                  <>
                    <th title="wyspa dzieląca">wyspa</th>
                    <th title="promień wjazdu">R wjazdu</th>
                    <th title="promień wyjazdu">R wyjazdu</th>
                  </>
                )}
                <th />
              </tr>
            </thead>
            <tbody>
              {arms.map((arm, k) => (
                <tr key={k}>
                  <td>{k + 1}</td>
                  <td>
                    <Num value={arm.angle} step={5} min={-360} max={360} testId={`arm-angle${k}`} onChange={(v) => setArm(k, { angle: v })} />
                  </td>
                  <td>
                    <Num value={arm.width} min={3} max={30} testId={`arm-width${k}`} onChange={(v) => setArm(k, { width: v })} />
                  </td>
                  <td>
                    <Num value={arm.length} step={5} min={5} max={300} onChange={(v) => setArm(k, { length: v })} />
                  </td>
                  {rb && (
                    <>
                      <td>
                        <input type="checkbox" checked={!!arm.splitter} onChange={(e) => setArm(k, { splitter: e.target.checked })} data-testid={`arm-split${k}`} />
                      </td>
                      <td>
                        <Num value={arm.entryR ?? 12} min={0} max={60} testId={`arm-entry${k}`} onChange={(v) => setArm(k, { entryR: v })} />
                      </td>
                      <td>
                        <Num value={arm.exitR ?? 15} min={0} max={60} testId={`arm-exit${k}`} onChange={(v) => setArm(k, { exitR: v })} />
                      </td>
                    </>
                  )}
                  <td>
                    {arms.length > 1 && (
                      <button className="link" onClick={() => set({ arms: arms.filter((_, j) => j !== k) })} title="usuń wlot">
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row">
            <button
              data-testid="arm-add"
              onClick={() => {
                // new arm in the middle of the widest gap
                const angs = arms.map((x) => ((x.angle % 360) + 360) % 360).sort((p, q) => p - q);
                let best = 0;
                let at = 45;
                angs.forEach((x, k) => {
                  const nx = k + 1 < angs.length ? angs[k + 1] : angs[0] + 360;
                  if (nx - x > best) (best = nx - x), (at = (x + (nx - x) / 2) % 360);
                });
                const base = arms[0] ?? { width: o.width, length: 45 };
                set({ arms: [...arms, { ...base, angle: Math.round(at) }] });
              }}
            >
              + wlot
            </button>
          </div>
          <p className="muted small">Kąt liczony od kierunku wskazanego przy wstawianiu (przeciwnie do zegara). Końce wlotów można też przeciągać na mapie.</p>
        </>
      )}
    </div>
  );
}

/** Tyre marks, braking and the objects the vehicles struck — what was found on the road. */
function StepTraces() {
  const { caseData, updateCase } = useApp();
  const { skidDraw, setSkidDraw } = useUi();
  useEffect(() => () => setSkidDraw(null), [setSkidDraw]);
  const [kind, setKind] = useState<SkidMark['kind']>('skid');
  return (
    <div className="stack">
      <p className="lead">
        Narysuj na planie <b>ślady opon</b> (hamowania, znoszenia) i rysy, wskaż, czy kierowcy hamowali, oraz które <b>obiekty</b> pojazdy uderzyły.
      </p>
      <div className="field">
        <span>Rodzaj śladu do narysowania</span>
        <Chips<SkidMark['kind']> value={kind} onChange={(k) => (setKind(k), skidDraw && setSkidDraw({ ...skidDraw, kind: k }))} options={(Object.keys(SKID_KINDS) as Array<SkidMark['kind']>).map((k) => [k, SKID_KINDS[k]])} />
      </div>
      {caseData.vehicles.map((cv, i) => (
        <section key={i} className="card" data-testid={`traces${i}`}>
          <VehHead i={i} cv={cv} />
          {!cv.stationary && (
            <div className="field">
              <span>Czy kierowca hamował?</span>
              <Chips<Braking> value={cv.braking} onChange={(b) => updateCase((c) => void (c.vehicles[i].braking = b))} options={(Object.keys(BRAKING) as Braking[]).map((b) => [b, BRAKING[b]])} />
            </div>
          )}
          <div className="field">
            <span title="Wpływa na drogę po zderzeniu tak samo jak prędkość. Jeśli nie wiadomo, program wyznaczy hamowanie razem z prędkościami (szerszy, ale uczciwy przedział).">
              Koła po zderzeniu
            </span>
            <Chips<AfterImpact>
              testId={`after${i}`}
              value={cv.afterImpact ?? cv.braking}
              onChange={(b) => updateCase((c) => void (c.vehicles[i].afterImpact = b))}
              options={(Object.keys(AFTER_IMPACT) as AfterImpact[]).map((b) => [b, AFTER_IMPACT[b]])}
            />
            <span className="muted small">koła uszkodzone przez zgniot (zablokowane, wygięte) program uwzględnia sam</span>
          </div>
          <div className="row wrap">
            {(['before', 'after'] as const).map((when) => {
              const on = skidDraw?.vehicle === i && skidDraw.when === when;
              return (
                <button key={when} className={on ? 'primary' : ''} data-testid={`skid-draw${i}-${when}`} onClick={() => setSkidDraw(on ? null : { vehicle: i, when, kind, pts: [] })}>
                  {on ? 'Gotowe' : when === 'before' ? '✎ Ślad przed zderzeniem' : '✎ Ślad po zderzeniu'}
                </button>
              );
            })}
          </div>
          {skidDraw?.vehicle === i && <p className="muted small">Klikaj punkty wzdłuż śladu (na łuku kilka). Koniec: drugie kliknięcie w ostatni punkt albo Esc. Każde koło osobno albo jeden ślad dla pojazdu.</p>}
          {(cv.skids ?? []).length > 0 && (
            <ul className="curb-list">
              {cv.skids!.map((m, k) => (
                <li key={k}>
                  <span>
                    {SKID_KINDS[m.kind]} · {m.when === 'before' ? 'przed zderzeniem' : 'po zderzeniu'} · {polyLen(m.pts).toFixed(1)} m
                  </span>
                  <button className="link" onClick={() => updateCase((c) => void c.vehicles[i].skids!.splice(k, 1))}>
                    usuń
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!cv.stationary && !(cv.skids ?? []).some((m) => m.when === 'before') && (
            <label className="field">
              <span>albo wpisz długość śladów hamowania przed zderzeniem [m] (0 = brak)</span>
              <input type="number" min={0} step={1} value={cv.skidBefore} onChange={(e) => updateCase((c) => void (c.vehicles[i].skidBefore = Math.max(0, Number(e.target.value))))} />
            </label>
          )}
          {skidBeforeOf(cv) > 0 && !cv.stationary && <div className="muted small">Hamowanie przed zderzeniem na odcinku {skidBeforeOf(cv).toFixed(1)} m — raport poda prędkość przed hamowaniem.</div>}
        </section>
      ))}
      <Contacts />
      <p className="muted small">Mocno uszkodzone koła program traktuje jako zablokowane — tak zwykle bywa po silnym uderzeniu.</p>
    </div>
  );
}

/** Which objects of the infrastructure the vehicles struck and with what effect. */
function Contacts() {
  const { caseData, updateCase } = useApp();
  const objs = caseData.obstacles ?? [];
  const contacts = caseData.contacts ?? [];
  const [draft, setDraft] = useState<{ vehicle: 0 | 1; obstacle: number; effect: ContactEffect }>({ vehicle: 0, obstacle: 0, effect: 'damaged' });
  const name = (k: number) => (objs[k] ? `#${k + 1} ${OBSTACLE_PROPS[objs[k].kind].label}` : `#${k + 1} (usunięty)`);
  return (
    <section className="card" data-testid="contacts">
      <div className="veh-head">
        <b>Uderzone obiekty</b> <span className="muted">{contacts.length ? `${contacts.length}` : 'brak'}</span>
      </div>
      {objs.length === 0 ? (
        <p className="muted small">Na planie nie ma obiektów — dodasz je w kroku „Drogi” (latarnie, bariery, słupy…).</p>
      ) : (
        <>
          <div className="row wrap">
            <select aria-label="pojazd" value={draft.vehicle} onChange={(e) => setDraft({ ...draft, vehicle: Number(e.target.value) as 0 | 1 })}>
              <option value={0}>P1</option>
              <option value={1}>P2</option>
            </select>
            <select aria-label="obiekt" value={draft.obstacle} onChange={(e) => setDraft({ ...draft, obstacle: Number(e.target.value) })}>
              {objs.map((_, k) => (
                <option key={k} value={k}>
                  {name(k)}
                </option>
              ))}
            </select>
            <select aria-label="skutek" value={draft.effect} onChange={(e) => setDraft({ ...draft, effect: e.target.value as ContactEffect })}>
              {(Object.keys(CONTACT_EFFECT) as ContactEffect[]).map((k) => (
                <option key={k} value={k}>
                  {CONTACT_EFFECT[k]}
                </option>
              ))}
            </select>
            <button onClick={() => updateCase((c) => void (c.contacts = [...(c.contacts ?? []), { ...draft, obstacle: Math.min(draft.obstacle, objs.length - 1) }]))} data-testid="contact-add">
              Dodaj
            </button>
          </div>
          {contacts.length > 0 && (
            <ul className="curb-list">
              {contacts.map((c, k) => (
                <li key={k}>
                  <span>
                    P{c.vehicle + 1} {CONTACT_EFFECT[c.effect]}: {name(c.obstacle)}
                  </span>
                  <button className="link" onClick={() => updateCase((cc) => void cc.contacts!.splice(k, 1))}>
                    usuń
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="muted small">Symulacja będzie szukać przebiegu, w którym pojazd trafia w ten obiekt (i np. ścina słup albo odbija się od bariery).</p>
        </>
      )}
    </section>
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
  const { simMode, setSimMode } = useUi();
  const setFreeRun = useApp((s) => s.setFreeRun);
  return (
    <div className="stack">
      <Chips<'solve' | 'free'>
        testId="sim-mode"
        value={simMode}
        onChange={(m) => {
          setSimMode(m);
          if (m === 'solve') setFreeRun(null);
        }}
        options={[
          ['solve', 'Rekonstrukcja (solwer)', 'program szuka prędkości i przebiegu pasujących do śladów'],
          ['free', 'Jazda swobodna', 'bez solwera: pojazdy ruszają z ustawionymi prędkościami po swoich torach'],
        ]}
      />
      {simMode === 'free' ? <FreeRunPanel /> : <SolvePanel />}
    </div>
  );
}

function SolvePanel() {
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
      {solver.running && <LiveLog />}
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
      {!solver.running && solver.history.length > 0 && (
        <details className="looks">
          <summary>Zapis obliczeń ({solver.history[solver.history.length - 1].evaluations.toLocaleString('pl')} symulacji)</summary>
          <LiveLog />
        </details>
      )}
    </div>
  );
}

/** What the drawn path allows: the tightest curve and the highest speed on it (dry grip of the chosen surface). */
function PathHint({ i }: { i: number }) {
  const { caseData, caseValues } = useApp();
  const v = caseData.vehicles[i];
  const mu = caseValues?.muRoad ?? SURFACES[caseData.surface].mu;
  const chk = pathCheck(drivePath(v, caseData.impact), 0, mu, caseVehicleParams(v), SURFACES[caseData.surface].peak);
  if (!chk || !Number.isFinite(chk.Rmin)) return null;
  if (chk.tooTight)
    return (
      <div className="status status-warning small" data-testid={`path-hint${i}`}>
        Łuk R {chk.Rmin.toFixed(1)} m jest ciaśniejszy, niż pozwala skręt kół tego pojazdu — popraw tor.
      </div>
    );
  const vs = caseValues ? (i === 0 ? caseValues.v1 : caseValues.v2) : null;
  return (
    <div className={`small ${vs !== null && vs > chk.vmax ? 'status status-warning' : 'muted'}`} data-testid={`path-hint${i}`}>
      najciaśniejszy łuk toru R {chk.Rmin.toFixed(0)} m — da się go przejechać najwyżej ok. {(chk.vmax * 3.6).toFixed(0)} km/h
      {vs !== null && vs > chk.vmax ? ` (obliczona prędkość ${(vs * 3.6).toFixed(0)} km/h jest za duża)` : ''}
    </div>
  );
}

function FreeRunPanel() {
  const { caseData, setStep, updateCase, freeRun, setFreeRun, setPlaying } = useApp();
  const [busy, setBusy] = useState(false);
  const missing = freeMissing(caseData);
  const mu = SURFACES[caseData.surface].mu;
  if (missing.length)
    return (
      <div className="stack">
        <p className="lead">Do jazdy swobodnej potrzeba:</p>
        <ul className="missing">
          {missing.map((m, k) => (
            <li key={k}>
              <button className="link" onClick={() => setStep(m.step === 'vehicles' ? 'impact' : m.step)}>
                {m.text} →
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  const go = () => {
    setBusy(true);
    // let the button show the busy state before the (blocking) computation
    setTimeout(() => {
      try {
        const r = runFree(useApp.getState().caseData);
        setFreeRun(r);
        if (r) setPlaying(true);
      } finally {
        setBusy(false);
      }
    }, 30);
  };
  const setDrive = (i: number, d: Partial<VehicleDrive>) => updateCase((c) => void (c.vehicles[i].drive = { ...driveOf(c.vehicles[i], i), ...d }));
  return (
    <div className="stack">
      <p className="muted small">
        Bez solwera: każdy pojazd rusza z początku swojego toru z ustawioną prędkością, kierowca trzyma się toru (w granicach skrętu kół i przyczepności opon) i ewentualnie hamuje. Zderzenie — jeśli do niego dojdzie — liczy pełny model
        zderzenia, potem auta toczą się same.
      </p>
      {caseData.vehicles.map((v, i) => {
        const pts = drivePath(v, caseData.impact);
        const d = driveOf(v, i);
        if (pts.length < 2)
          return (
            <section key={i} className="card">
              <h3>
                <i className="sw" style={{ background: VEH_COLORS[i] }} /> {vehicleName(v, i)}
              </h3>
              <p className="muted small">bez toru — stoi w miejscu zderzenia</p>
            </section>
          );
        const L = polyLen(pts);
        const chk = pathCheck(pts, d.speed / 3.6, mu, caseVehicleParams(v), SURFACES[caseData.surface].peak);
        return (
          <section key={i} className="card" data-testid={`drive${i}`}>
            <h3>
              <i className="sw" style={{ background: VEH_COLORS[i] }} /> {vehicleName(v, i)} <span className="muted small">tor {L.toFixed(0)} m</span>
            </h3>
            <div className="row wrap">
              <label className="small">prędkość na starcie</label>
              <Num value={d.speed} step={5} min={0} max={250} unit="km/h" testId={`drive-speed${i}`} onChange={(x) => setDrive(i, { speed: x })} />
            </div>
            <div className="row wrap">
              <label className="small">
                <input type="checkbox" checked={d.brakeAt !== null} data-testid={`drive-brake${i}`} onChange={(e) => setDrive(i, { brakeAt: e.target.checked ? Math.round(Math.max(0, L - 15)) : null })} /> hamuje od
              </label>
              {d.brakeAt !== null && (
                <>
                  <Num value={d.brakeAt} step={1} min={0} max={Math.ceil(L)} unit="m od startu" testId={`drive-brakeat${i}`} onChange={(x) => setDrive(i, { brakeAt: x })} />
                  <Chips<'abs' | 'locked'> value={d.brake} onChange={(b) => setDrive(i, { brake: b })} options={[['abs', 'ABS'], ['locked', 'zablokowane koła']]} />
                </>
              )}
            </div>
            {chk && (chk.tooTight || chk.runs.length) ? (
              <div className="status status-warning small" data-testid={`drive-warn${i}`}>
                {chk.tooTight
                  ? `Najciaśniejszy łuk (R ${chk.Rmin.toFixed(1)} m) jest ciaśniejszy, niż pozwala skręt kół — pojazd go nie pokona.`
                  : `Przy ${d.speed} km/h łuk R ${chk.Rmin.toFixed(0)} m wymaga więcej przyczepności, niż daje nawierzchnia (maks. ok. ${(chk.vmax * 3.6).toFixed(0)} km/h) — kierowca nie utrzyma toru (zaznaczone na mapie na czerwono).`}
              </div>
            ) : chk && Number.isFinite(chk.Rmin) ? (
              <div className="muted small">najciaśniejszy łuk R {chk.Rmin.toFixed(0)} m — maks. ok. {(chk.vmax * 3.6).toFixed(0)} km/h</div>
            ) : null}
          </section>
        );
      })}
      <div className="row wrap">
        <button className="primary big-btn" onClick={go} disabled={busy} data-testid="free-run">
          {busy ? 'Liczę…' : freeRun ? '▶ Puść ponownie' : '▶ Puść pojazdy'}
        </button>
        {freeRun && (
          <button onClick={() => setFreeRun(null)} data-testid="free-clear">
            Wyczyść
          </button>
        )}
      </div>
      {freeRun && (
        <div className={`status ${freeRun.result.contact ? 'status-serious' : 'status-good'}`} data-testid="free-summary">
          {freeSummary(caseData, freeRun.result).map((l, k) => (
            <div key={k}>{l}</div>
          ))}
        </div>
      )}
    </div>
  );
}
