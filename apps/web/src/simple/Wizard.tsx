import { OBSTACLE_PROPS, type ObstacleKind, type Pose } from '@crashit/physics-core';
import { findModel } from '@crashit/vehicle-db';
import { useEffect, useState } from 'react';
import { PAINTS, paintOf, VEH_COLORS } from '../colors';
import { modelParts, saveModel } from '../ui-3d/customModel';
import { ConfirmButton } from '../components/fields';
import { Icon } from '../components/icons';
import { CarTabs, Chips, Fold } from '../components/ui';
import { KERBS } from '../map/ToolDock';
import { LiveLog } from './LiveLog';
import { fetchOsm, type KerbMode, osmToRoads, overpassQuery, overpassUrl, parseOsm, shiftRoads, selectWays, skippedText } from './osm';
import { type Arm, CORNER_R, rebuildRoad, type Road, ROAD_KINDS, type RoadKind, type RoadOpts, roadLabel, roundaboutDefaults, ROUNDABOUTS, polyLen } from './roads';
import { geocode, localToLonLat } from '../map/geo';
import { defaultWorkers, useSolver } from '../solver/useSolver';
import { useApp, useStill } from '../store';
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
  type Missing,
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
import { drivePath, driveOf, freeMissing, freeSummary, pathCheck, type VehicleDrive } from './freerun';
import { chooseMode, missingIn, startFreeRun } from './mode';
import { SolveChoice } from './SolveChoice';
import { bringFar, contents, coordLabel, defaultRest, dropFar, farThings, moveTo } from './place';
import { placeAtView, RealPlace } from './RealPlace';
import { Report } from './Report';
import { VehiclePicker } from './VehiclePicker';

export const STEPS: Array<{ id: StepId; label: string; title: string; lead: string }> = [
  { id: 'place', label: 'Miejsce', title: 'Gdzie to było?', lead: 'Znajdź miejsce i wczytaj otoczenie. Brakujące drogi dorysujesz narzędziami pod mapą.' },
  { id: 'cars', label: 'Auta', title: 'Co się zderzyło?', lead: 'Wybierz model i kliknij wgniecione strefy.' },
  { id: 'crash', label: 'Zderzenie', title: 'Jak to wyglądało?', lead: 'Ustaw to na mapie. Resztę podaj, jeśli ją znasz.' },
  { id: 'result', label: 'Wynik', title: 'Jak do tego doszło?', lead: '' },
];

/** The same stages without a solver: nothing about the impact is asked, it comes out of the run. */
const FREE_TEXT: Partial<Record<StepId, { title: string; lead: string }>> = {
  cars: { title: 'Które auta?', lead: 'Wybierz modele. Uszkodzeń nie trzeba zaznaczać, wyjdą z obliczeń.' },
  crash: { title: 'Którędy jechały?', lead: 'Narysuj tor każdego auta. Nie trzeba wskazywać miejsca zderzenia: program sam sprawdzi, czy i gdzie się spotkają.' },
  result: { title: 'Co się stanie?', lead: 'Ustaw prędkości i puść auta.' },
};

/** Reconstruction (solver) or free run: decides what the stages ask for. */
function ModeSwitch() {
  const mode = useUi((s) => s.simMode);
  return (
    <Chips<'solve' | 'free'>
      testId="sim-mode"
      value={mode}
      onChange={chooseMode}
      options={[
        ['solve', 'Rekonstrukcja (solwer)', 'program szuka prędkości i przebiegu pasujących do śladów'],
        ['free', 'Jazda swobodna', 'bez solwera: pojazdy ruszają z ustawionymi prędkościami po swoich torach'],
      ]}
    />
  );
}

/** Free run: only the paths; they are corrected directly on the map. */
function StepPaths() {
  const { caseData, updateCase } = useStill();
  const { car: i, pathDraw, setPathDraw } = useUi();
  const cv = caseData.vehicles[i];
  const n = cv.path?.length ?? 0;
  return (
    <div className="stack">
      <CarTabs testId="car" names={[vehicleName(caseData.vehicles[0], 0), vehicleName(caseData.vehicles[1], 1)]} done={[0, 1].map((k) => (caseData.vehicles[k].path?.length ?? 0) >= 2) as [boolean, boolean]} />
      <section key={i} className="stack" data-testid={`paths${i}`}>
        {n < 2 && pathDraw === null && (
          <button className="primary big-btn" onClick={() => setPathDraw(i)} data-testid={`path-start${i}`}>
            Narysuj tor P{i + 1}
          </button>
        )}
        {pathDraw === i && <p className="muted">Klikaj na mapie kolejne punkty, zaczynając od miejsca, z którego auto rusza.</p>}
        {n >= 2 && pathDraw === null && (
          <>
            <div className="hint-box">
              Tor {polyLen(cv.path!).toFixed(0)} m. <b>Przeciągnij punkt</b>, żeby go przesunąć, albo <b>mały plus</b> na linii, żeby dodać nowy. Kliknij punkt, żeby go usunąć. Za końcem toru auto jedzie dalej prosto.
            </div>
            <div className="row wrap">
              <button onClick={() => setPathDraw(i)} data-testid={`path-more${i}`}>
                Przedłuż tor
              </button>
              <button onClick={() => updateCase((c) => void delete c.vehicles[i].path)} data-testid={`path-clear${i}`}>
                Usuń tor
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

const VehHead = ({ i, cv }: { i: number; cv: CaseVehicle }) => (
  <div className="veh-head">
    <i className="sw" style={{ background: VEH_COLORS[i] }} />
    <b>P{i + 1}</b> <span className="muted">{vehicleName(cv, i)}</span>
  </div>
);


const goTo = (m: Missing) => {
  if (m.car !== undefined) useUi.getState().setCar(m.car);
  useApp.getState().setStep(m.step);
};

/** Panel of the current stage: the essentials on top, everything optional folded below. */
export function Wizard() {
  const { step, setStep, caseData, setAutoSolve } = useStill();
  const { car, setCar, pathDraw, setPathDraw } = useUi();
  const mode = useUi((s) => s.simMode);
  const idx = STEPS.findIndex((s) => s.id === step);
  const cur = { ...STEPS[idx], ...(mode === 'free' ? FREE_TEXT[step] : {}) };
  const missing = missingIn(caseData, mode);
  const here = missing.filter((m) => m.step === step);

  // the one next thing to do
  let next: { label: string; go: () => void } | null = null;
  if (step === 'place') next = { label: 'Dalej: auta', go: () => (setCar(0), setStep('cars')) };
  else if (step === 'cars')
    next =
      car === 0 && here.some((m) => m.car === 1)
        ? { label: 'Dalej: drugie auto', go: () => setCar(1) }
        : { label: mode === 'free' ? 'Dalej: tory jazdy' : 'Dalej: zderzenie', go: () => setStep('crash') };
  else if (step === 'crash' && pathDraw !== null) next = { label: 'Gotowe', go: () => setPathDraw(null) };
  else if (step === 'crash' && mode === 'free') next = missing.length ? { label: missing[0].text[0].toUpperCase() + missing[0].text.slice(1), go: () => (goTo(missing[0]), missing[0].step === 'crash' && setPathDraw(missing[0].car!)) } : { label: 'Dalej: prędkości i start', go: () => setStep('result') };
  else if (step === 'crash')
    next = missing.length
      ? { label: here.length ? 'Zobacz, czego brakuje' : 'Uzupełnij auta', go: () => (here.length ? setStep('result') : goTo(missing[0])) }
      : {
          label: 'Oblicz przebieg',
          go: () => {
            setStep('result');
            setAutoSolve(true);
          },
        };

  return (
    <div className="wizard">
      <div className="scroll wizard-body" key={step}>
        <h2>{cur.title}</h2>
        {step !== 'place' && <ModeSwitch />}
        {cur.lead && <p className="lead">{cur.lead}</p>}
        {step === 'place' && <StepPlace />}
        {step === 'cars' && <StepCars />}
        {step === 'crash' && (mode === 'free' ? <StepPaths /> : <StepCrash />)}
        {step === 'result' && <StepResult />}
      </div>
      {next && (
        <div className="wizard-nav">
          {idx > 0 && (
            <button className="quiet" onClick={() => setStep(STEPS[idx - 1].id)}>
              Wstecz
            </button>
          )}
          <button className="primary grow" onClick={next.go} data-testid="next">
            {next.label}
            <Icon name="arrow" size={18} />
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------- stages ------------------------------- */

function StepPlace() {
  const { caseData, updateCase, clearCase, caseNo } = useStill();
  const { selRoad } = useUi();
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
  const goTo = (lat: number, lon: number, label: string) => {
    const { mapView: v } = useUi.getState();
    // the map opens on the address, about 200 m across
    const k = (v.k * Math.min(v.x1 - v.x0, v.y1 - v.y0)) / 200;
    useUi.setState({ nextView: { cx: 0, cy: 0, k } });
    updateCase((c) => void moveTo(c, { lat, lon }, label));
  };
  /** Everything goes except the place on the screen. */
  const clear = () => {
    const { mapView: v, mapCenter: m } = useUi.getState();
    const moved = Math.hypot(m.x, m.y) > 100;
    const at = moved ? localToLonLat(caseData.site, m.x, m.y) : caseData.site;
    useUi.setState({ nextView: moved ? { cx: 0, cy: 0, k: v.k } : { cx: m.x, cy: m.y, k: v.k } });
    clearCase({ ...emptyCase(), basemap: caseData.basemap, site: { lat: at.lat, lon: at.lon, label: moved ? coordLabel(at) : caseData.site.label } });
  };
  const has = contents(caseData);
  const far = farThings(caseData);

  const n = { roads: caseData.roads?.length ?? 0, curbs: caseData.curbs?.length ?? 0, objs: caseData.obstacles?.length ?? 0 };
  const drawn = [n.roads && `drogi: ${n.roads}`, n.curbs && `krawężniki: ${n.curbs}`, n.objs && `obiekty: ${n.objs}`].filter(Boolean).join(' · ');
  const w = caseData.weather;
  return (
    <div className="stack">
      <div className="search">
        <Icon name="search" />
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} placeholder="Adres lub skrzyżowanie" aria-label="adres lub skrzyżowanie" />
        {q.trim() ? (
          <button className="primary" onClick={search} disabled={busy}>
            {busy ? 'Szukam…' : 'Szukaj'}
          </button>
        ) : (
          <button
            className="quiet"
            title="Moja lokalizacja"
            aria-label="Moja lokalizacja"
            onClick={() =>
              navigator.geolocation?.getCurrentPosition(
                (p) => goTo(p.coords.latitude, p.coords.longitude, 'Moja lokalizacja'),
                () => setErr('Nie udało się ustalić położenia.'),
              )
            }
          >
            <Icon name="locate" />
          </button>
        )}
      </div>
      {err && <div className="status status-warning">{err}</div>}
      {res && (
        <div className="results">
          {res.length === 0 && <div className="muted">Nic nie znaleziono.</div>}
          {res.map((r) => (
            <button key={`${r.lat},${r.lon}`} className="result" onClick={() => (goTo(r.lat, r.lon, r.label.split(',').slice(0, 3).join(',')), setRes(null))}>
              {r.label}
            </button>
          ))}
        </div>
      )}
      <div className="site-line">
        <span>{caseData.site.label}</span>
        <button className="link" onClick={() => void placeAtView()} title={`Środek widocznej mapy staje się miejscem zdarzenia (teraz ${caseData.site.lat.toFixed(5)}, ${caseData.site.lon.toFixed(5)})`}>
          Użyj środka mapy
        </button>
      </div>
      {has && (
        <div className="site-line" data-testid="case-contents">
          <span title={has}>W sprawie: {has}</span>
          <ConfirmButton className="link" label="Wyczyść wszystko" confirmLabel="Na pewno? Kliknij ponownie" onConfirm={clear} testId="clear-all" />
        </div>
      )}
      {far && (
        <div className="status status-warning stack" data-testid="far-things">
          <span>
            W sprawie są elementy z innego miejsca ({far.km.toFixed(1).replace('.', ',')} km stąd): {far.text}.
          </span>
          <div className="row wrap">
            <button onClick={() => updateCase(dropFar)} data-testid="far-drop">
              Usuń je
            </button>
            <button onClick={() => updateCase(bringFar)} data-testid="far-move">
              Przenieś tutaj
            </button>
          </div>
        </div>
      )}
      <RealPlace key={caseNo} />
      <Fold title="Pogoda i nawierzchnia" note={`${SURFACES[caseData.surface].label}${w ? `, ${SKY[w.sky].label}, ${LIGHT[w.light]}` : ''}`} testId="fold-conditions">
        <Conditions />
      </Fold>
      <Fold title="Drogi i obiekty" note={drawn || 'brak'} reveal={selRoad !== null} testId="fold-roads">
        <RoadList />
        <CurbList />
        <ObjectList />
        <OsmImport />
      </Fold>
    </div>
  );
}

/** One vehicle at a time: model, damage, and the optional details. */
function StepCars() {
  const { caseData, updateCase } = useStill();
  const i = useUi((s) => s.car);
  const cv = caseData.vehicles[i];
  const m = cv.modelId ? findModel(cv.modelId) : undefined;
  const ees = damageEes(cv);
  const free = useUi((s) => s.simMode === 'free');
  const missing = missingIn(caseData, free ? 'free' : 'solve').filter((x) => x.step === 'cars');
  const pick = (i: number, id: string) => {
    const m = useUi.getState().mapCenter;
    updateCase((c) => {
      const v = c.vehicles[i];
      v.modelId = id;
      if (!v.rest) v.rest = defaultRest(i, m);
    });
  };
  return (
    <div className="stack">
      <CarTabs testId="car" names={[vehicleName(caseData.vehicles[0], 0), vehicleName(caseData.vehicles[1], 1)]} done={[!missing.some((x) => x.car === 0), !missing.some((x) => x.car === 1)]} />
      <section key={i} className="stack" data-testid={`vehicle${i}`}>
        <VehiclePicker value={cv.modelId} color={VEH_COLORS[i]} onPick={(id) => pick(i, id)} />
        {m && (
          <div className="stack" data-testid={`damage${i}`}>
            {!free && <DamageDiagram cv={cv} color={VEH_COLORS[i]} onChange={(d) => updateCase((c) => void (c.vehicles[i].damage = d))} />}
            {!free && cv.damage && cv.damage.zones.length > 0 && (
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
              </>
            )}
            {!free && !cv.damage?.zones.length && <p className="muted small center-text">Kliknij strefy, które są wgniecione. Pierwsza strona to główne uderzenie.</p>}
            <Fold title="Obciążenie i postój" note={`${m.mass + cv.extraMass} kg${cv.stationary ? ', stał' : ''}`}>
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
            <label className="check">
              <input type="checkbox" checked={cv.stationary} onChange={(e) => updateCase((c) => void (c.vehicles[i].stationary = e.target.checked))} /> pojazd stał (np. czekał na skręt)
            </label>
            </Fold>
            {!free && !!cv.damage?.zones.length && <MeasuredForm i={i} cv={cv} />}
            <Looks i={i} cv={cv} />
          </div>
        )}
      </section>
    </div>
  );
}

/** Where, from where, and where to: three things set on the map; then what is known about each vehicle. */
function StepCrash() {
  const { caseData, updateCase } = useStill();
  const i = useUi((s) => s.car);
  const cv = caseData.vehicles[i];
  const todo: Array<{ key: string; ok: boolean; title: string; text: string }> = [
    { key: 'impact', ok: !!caseData.impact, title: 'Miejsce zderzenia', text: caseData.impact ? `dokładność ±${caseData.impactRadius} m, przeciągnij punkt` : 'kliknij na mapie' },
    ...caseData.vehicles.map((v, k) => ({
      key: `h${k}`,
      ok: v.heading !== null,
      title: `Skąd jechał P${k + 1}`,
      text: v.heading !== null ? `jechał ${headingWord(v.heading)}` : caseData.impact ? 'przeciągnij kółko „?”' : 'najpierw miejsce zderzenia',
    })),
    ...caseData.vehicles.map((v, k) => ({ key: `r${k}`, ok: !!v.rest, title: `Gdzie stanął P${k + 1}`, text: v.rest ? 'przeciągnij auto, ↻ obraca' : 'najpierw wybierz model' })),
  ];
  return (
    <div className="stack">
      {todo.every((t) => t.ok) ? (
        <div className="status status-good" data-testid="crash-todo">
          Komplet na mapie. Przeciągnij punkt, strzałkę lub auto, żeby poprawić; ↻ obraca auto.
        </div>
      ) : (
      <ul className="todo" data-testid="crash-todo">
        {todo.map((t) => (
          <li key={t.key} className={t.ok ? 'ok' : ''}>
            <span className="todo-mark">{t.ok && <Icon name="check" size={14} />}</span>
            <b>{t.title}</b>
            <span>{t.text}</span>
          </li>
        ))}
      </ul>
      )}
      <CarTabs testId="car" names={[vehicleName(caseData.vehicles[0], 0), vehicleName(caseData.vehicles[1], 1)]} />
      <section key={i} className="stack" data-testid={`crash${i}`}>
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
          <div className="field">
            <span>Jak leżał po zatrzymaniu?</span>
            <Chips<RestAttitude | 'unknown'>
              testId={`attitude-chips${i}`}
              value={cv.restAttitude ?? 'unknown'}
              onChange={(a) => updateCase((c) => void (a === 'unknown' ? delete c.vehicles[i].restAttitude : (c.vehicles[i].restAttitude = a)))}
              options={[['unknown', 'nie wiadomo'], ...(Object.keys(REST_ATTITUDE) as RestAttitude[]).map((a): [RestAttitude, string] => [a, REST_ATTITUDE[a]])]}
            />
          </div>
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
          {!!cv.path?.length && (
            <div className="row">
              <span className="small grow">Narysowany tor jazdy</span>
              <button className="link" onClick={() => updateCase((c) => void delete c.vehicles[i].path)} data-testid={`path-clear${i}`}>
                Usuń tor
              </button>
            </div>
          )}
          {!cv.stationary && <PathHint i={i} />}
          {cv.rollStart && (
            <div className="row">
              <span className="small grow">Zaznaczony początek dachowania</span>
              <button className="link" onClick={() => updateCase((c) => void delete c.vehicles[i].rollStart)}>
                Usuń
              </button>
            </div>
          )}
          {(cv.rollStart || (cv.restAttitude && cv.restAttitude !== 'wheels')) && (
            <p className="muted small">
              Symulacja będzie szukać przebiegu, w którym pojazd przewraca się{cv.rollStart ? ' w zaznaczonym miejscu (rysy na jezdni, ślad na krawężniku, wybity rów)' : ''}
              {cv.restAttitude && cv.restAttitude !== 'wheels' ? ` i zatrzymuje ${REST_ATTITUDE[cv.restAttitude]}` : ''}.
            </p>
          )}
      </section>
      <Fold title="Uderzone obiekty" note={caseData.contacts?.length ? `${caseData.contacts.length}` : 'brak'} testId="fold-contacts">
        <Contacts />
      </Fold>
      <SolveChoice />
      <SurveyForm />
    </div>
  );
}

function RoadList() {
  const { caseData, updateCase } = useStill();
  const { selRoad, setSelRoad } = useUi();
  const roads = caseData.roads ?? [];
  const sel = selRoad !== null ? roads[selRoad] : undefined;
  if (!roads.length) return <p className="muted small">Nie ma jeszcze dróg. Wstaw je narzędziami pod mapą albo pobierz z OpenStreetMap.</p>;
  return (
    <div data-testid="roads">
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
    </div>
  );
}

function CurbList() {
  const { caseData, updateCase } = useStill();
  const curbs = caseData.curbs ?? [];
  if (!curbs.length) return null;
  return (
    <div data-testid="curbs">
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
      <ConfirmButton onConfirm={() => updateCase((c) => void (c.curbs = []))} label="Usuń narysowane krawężniki" confirmLabel="Na pewno usunąć?" />
    </div>
  );
}

function ObjectList() {
  const { caseData, updateCase } = useStill();
  const objs = caseData.obstacles ?? [];
  if (!objs.length) return null;
  return (
    <div data-testid="objects">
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
    </div>
  );
}

/** Weather, light, road surface; measured friction and gradient. */
function Conditions() {
  const { caseData, updateCase } = useStill();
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
      {w.temp !== undefined && w.temp <= 3 && caseData.surface !== 'ice' && caseData.surface !== 'snow' && <p className="muted small">Przy temperaturze bliskiej zera rozważ gołoledź (lód).</p>}
      <Fold title="Pomiar przyczepności i spadek" note={[caseData.muMeasured && `μ ${caseData.muMeasured.mu}`, caseData.slope && `${caseData.slope.grade}%`].filter(Boolean).join(' · ') || 'opcjonalnie'} testId="fold-mu">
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
      </Fold>
    </div>
  );
}




/** Paint colour and an optional own 3D model of the vehicle — visual only, physics uses the database data. */
function Looks({ i, cv }: { i: number; cv: CaseVehicle }) {
  const { updateCase } = useStill();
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


/** Typing the wreck positions from a survey: rectangular coordinates from a reference point along a baseline. */
function SurveyForm() {
  const { caseData, updateCase } = useStill();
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
  const { updateCase } = useStill();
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


export function headingWord(h: number): string {
  const names = ['na wschód', 'na północny wschód', 'na północ', 'na północny zachód', 'na zachód', 'na południowy zachód', 'na południe', 'na południowy wschód'];
  const k = Math.round(((h / (2 * Math.PI)) * 8 + 16) % 8) % 8;
  return names[k];
}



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
  const { caseData, updateCase } = useStill();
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
    setMsg({ ok: true, text: `Wczytano ${roads.length} dróg${rb ? ` (w tym ${rb} rond${rb > 1 ? 'a' : 'o'})` : ''}. Sprawdź szerokości, krawężniki i promienie — to szkic z mapy.${skippedText(selectWays(ways, caseData.site, m).skipped)}` });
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
  const { updateCase } = useStill();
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


/** Which objects of the infrastructure the vehicles struck and with what effect. */
function Contacts() {
  const { caseData, updateCase } = useStill();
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
        <p className="muted small">Na planie nie ma obiektów — dodasz je narzędziem „Obiekt” na etapie „Miejsce”.</p>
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




function StepResult() {
  return useUi((s) => s.simMode) === 'free' ? <FreeRunPanel /> : <SolvePanel />;
}


/** What the drawn path allows: the tightest curve and the highest speed on it (dry grip of the chosen surface). */
function PathHint({ i }: { i: number }) {
  const { caseData, caseValues } = useStill();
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
  const { caseData, updateCase, freeRun, setFreeRun } = useStill();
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
              <button className="link" onClick={() => goTo(m)}>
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
        startFreeRun();
      } finally {
        setBusy(false);
      }
    }, 30);
  };
  const setDrive = (i: number, d: Partial<VehicleDrive>) => updateCase((c) => void (c.vehicles[i].drive = { ...driveOf(c.vehicles[i], i), ...d }));
  return (
    <div className="stack">
      <p className="muted small">
        Każdy kierowca trzyma się swojego toru, w granicach skrętu kół i przyczepności opon. Zderzenie, jeśli do niego dojdzie, liczy pełny model. Prędkość 0 oznacza, że auto stoi na początku toru. Punkty toru możesz przeciągać na mapie także tutaj.
      </p>
      {caseData.vehicles.map((v, i) => {
        const pts = v.path!;
        const d = driveOf(v, i);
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
          {freeSummary(freeRun.result).map((l, k) => (
            <div key={k}>{l}</div>
          ))}
        </div>
      )}
    </div>
  );
}

function SolvePanel() {
  const { caseData, setStep, solver, caseValues, autoSolve } = useStill();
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
  }, [autoSolve]);

  if (missing.length)
    return (
      <div className="stack">
        <p className="lead">Brakuje jeszcze kilku informacji:</p>
        <ul className="missing">
          {missing.map((m, k) => (
            <li key={k}>
              <button className="link" onClick={() => (m.car !== undefined && useUi.getState().setCar(m.car), setStep(m.step))}>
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
          <p className="lead">{solver.stale ? 'Opis zmienił się od ostatniego obliczenia.' : 'Wszystko gotowe. Program sprawdzi tysiące przebiegów i wybierze te, które pasują do śladów (ok. 10 s).'}</p>
          <button className="primary big-btn" onClick={solve} data-testid="solve">
            Oblicz przebieg wypadku
          </button>
        </div>
      )}
      {!solver.running && <SolveChoice />}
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
      {solver.error && <div className="status status-critical">{solver.error}</div>}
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
