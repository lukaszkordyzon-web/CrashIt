import { bendSpeeds, pathCurve } from '@crashit/physics-core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PED_COLOR, VEH_COLORS } from '../colors';
import { Icon } from '../components/icons';
import { Chips, Fold } from '../components/ui';
import { newPed, PED_KINDS, pedsOf, type PedSpec } from '../pedestrian';
import { replayStart } from '../playback';
import { useApp, useStill } from '../store';
import { useUi } from '../store-extra';
import { caseVehicleParams, SURFACES } from './case';
import { driveOf, espCompare, freeMissing, freeSummary, lagOf, laterText, meetingDelay, meetingLag, pathCheck, pedText, removeCar, setLag, skidWord, type VehicleDrive } from './freerun';
import { refreshFreeRun, startFreeRun } from './mode';
import { pathsTo } from './place';
import { Conditions, Num } from './Questions';
import { polyLen } from './roads';
import { go, useAsk } from './story';
import { VehiclePicker } from './VehiclePicker';

/**
 * "What would happen if": no steps. Both cars, their speeds and paths are in reach all the time and the result follows
 * every change by itself.
 */
export function FreeBoard() {
  const { caseData, freeRun, playing, updateCase } = useStill();
  const { pathDraw } = useUi();
  const ask = useAsk();
  const missing = freeMissing(caseData);
  const alone = !!caseData.alone;

  // computed anew shortly after the last change (not while a path is being drawn)
  const failed = useRef<unknown>(null);
  useEffect(() => {
    if (freeRun || pathDraw !== null || missing.length || failed.current === caseData) return;
    const id = setTimeout(() => {
      if (!refreshFreeRun()) failed.current = caseData;
    }, 80);
    return () => clearTimeout(id);
  }, [caseData, freeRun, pathDraw, missing.length]);

  // a person whose path was not drawn after all is not there
  const blank = pathDraw === null && caseData.pedestrians?.some((p) => !p.path.length);
  useEffect(() => {
    if (blank) updateCase((c) => void (c.pedestrians = c.pedestrians!.filter((p) => p.path.length)));
  }, [blank, updateCase]);

  const letGo = () => {
    if (ask !== 'result') go('result');
    if (playing) return useApp.getState().setPlaying(false);
    startFreeRun();
    // on a phone the map may be scrolled away
    document.querySelector('.center')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const lost = (freeRun?.result.logs ?? []).flatMap((l, i) => (l && (l.lost || l.skids.length) ? [`P${i + 1}: ${skidWord(l) ?? 'nie utrzymał toru'}.`] : []));
  for (const b of freeRun?.result.outcome.wheelBreaks ?? []) if (b.damage.state === 'broken') lost.push(`P${b.vehicle + 1}: koło wyłamane na krawężniku.`);
  for (const i of [0, 1]) {
    const n = new Set((freeRun?.result.outcome.wheelBreaks ?? []).filter((b) => b.vehicle === i && b.damage.flat && b.damage.state !== 'broken').map((b) => b.wheel)).size;
    if (n) lost.push(`P${i + 1}: ${n > 1 ? `przebite opony (${n})` : 'przebita opona'} na krawężniku.`);
  }
  const later = freeRun ? laterText(freeRun.result.outcome, freeRun.scenario) : [];
  const peds = freeRun ? pedsOf(freeRun.outcome) : [];
  const people = freeRun ? pedText(peds, replayStart(freeRun.scenario, freeRun.outcome)) : [];
  const struck = peds.some((p) => p.hit);
  const lines = freeRun ? freeSummary(freeRun.result, freeRun.scenario).filter((l) => !later.includes(l)) : [];
  return (
    <>
      <div className="scroll free-board" data-testid="free-board">
        <CarCard i={0} />
        {alone ? (
          <button className="add-ped" disabled={pathDraw !== null} onClick={addCar} data-testid="car-add">
            <Icon name="car" /> Dodaj drugie auto
          </button>
        ) : (
          <>
            <CarCard i={1} />
            <WhoFirst />
          </>
        )}
        {(caseData.pedestrians ?? []).map((p, k) => (
          <PedCard key={k} p={p} k={k} />
        ))}
        {(caseData.pedestrians?.length ?? 0) < 4 && (
          <button className="add-ped" disabled={pathDraw !== null} onClick={() => addPed()} data-testid="ped-add">
            <Icon name="person" /> Dodaj pieszego
          </button>
        )}
        <Section ask="weather" title="Jezdnia i pogoda" note={SURFACES[caseData.surface].label}>
          <Conditions />
        </Section>
        {lines.length > 1 && (
          <Fold title={alone ? 'Jak auto trzymało się toru' : 'Jak auta trzymały się toru'} note={lines.slice(1).some((l) => /nie utrzymał|z trudem/.test(l)) ? 'zobacz uwagi' : 'bez uwag'} testId="fold-track">
            {lines.slice(1).map((l) => (
              <p key={l}>{l}</p>
            ))}
          </Fold>
        )}
      </div>
      <div className="free-foot">
        <div className={`free-result ${freeRun?.result.contact || struck ? 'hit' : ''}`} aria-live="polite" data-testid={freeRun ? 'free-summary' : undefined}>
          {missing.length ? `Jeszcze: ${missing.map((m) => m.text).join(', ')}.` : pathDraw !== null ? 'Rysujesz tor. Wynik pojawi się, gdy skończysz.' : lines[0] ? [...(freeRun?.result.contact ? [lines[0], ...later, ...people] : [...people, lines[0], ...later]), ...lost].join(' ') : 'Liczę…'}
        </div>
        <button className="primary big-btn" disabled={!!missing.length || pathDraw !== null} onClick={letGo} data-testid="free-run">
          {playing ? 'Zatrzymaj' : alone ? 'Puść auto' : 'Puść auta'}
          <Icon name={playing ? 'pause' : 'play'} size={18} />
        </button>
      </div>
    </>
  );
}

/** The second car comes back: its path is drawn at once. */
function addCar() {
  const app = useApp.getState();
  app.updateCase((c) => void delete c.alone);
  app.setView('2d');
  useUi.getState().setPathDraw(1);
  document.querySelector('.center')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/** Another person on foot; the way is drawn on the map at once. */
function addPed() {
  const app = useApp.getState();
  const n = app.caseData.pedestrians?.length ?? 0;
  app.updateCase((c) => void (c.pedestrians = [...(c.pedestrians ?? []), newPed()]));
  app.setView('2d');
  useUi.getState().setPathDraw(n + 2);
  document.querySelector('.center')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function PedCard({ p, k }: { p: PedSpec; k: number }) {
  const { caseData, updateCase, freeRun } = useStill();
  const { pathDraw, setPathDraw } = useUi();
  /** The case for which no car was found to meet the person. */
  const [never, setNever] = useState<unknown>(null);
  const set = (x: Partial<PedSpec>) => updateCase((c) => void Object.assign(c.pedestrians![k], x));
  const drawing = pathDraw === k + 2;
  const L = polyLen(p.path);
  const walks = p.path.length > 1 && p.speed > 0;
  const hit = !!freeRun && !!pedsOf(freeRun.outcome)[k]?.hit;
  return (
    <section className="free-car" style={{ borderColor: PED_COLOR }} data-testid={`ped${k}`}>
      <div className="lag-head">
        <b>Pieszy {k + 1}</b>
        <button className="link" onClick={() => (setPathDraw(null), updateCase((c) => void c.pedestrians!.splice(k, 1)))} data-testid={`ped-del${k}`}>
          Usuń
        </button>
      </div>
      <div className="speed-row">
        <span className="brief-label">Kto</span>
        <Chips<PedSpec['kind']> testId={`ped-kind${k}`} value={p.kind} onChange={(kind) => set({ kind })} options={(Object.keys(PED_KINDS) as Array<PedSpec['kind']>).map((q) => [q, PED_KINDS[q].label, `${PED_KINDS[q].height.toLocaleString('pl-PL')} m, ${PED_KINDS[q].mass} kg`])} />
      </div>
      <div className="speed-row path">
        <span className="brief-label">Droga</span>
        <span className="grow">{drawing ? '' : p.path.length > 1 ? `${L.toFixed(0)} m` : 'stoi w miejscu'}</span>
        {drawing ? (
          <>
            <button disabled={!p.path.length} onClick={() => updateCase((c) => void c.pedestrians![k].path.pop())} data-testid="path-undo">
              Cofnij punkt
            </button>
            <button className="primary" onClick={() => setPathDraw(null)} data-testid="path-done">
              Gotowe
            </button>
          </>
        ) : (
          <button onClick={() => (set({ path: [] }), setPathDraw(k + 2))} data-testid={`path-start${k + 2}`}>
            Rysuj od nowa
          </button>
        )}
      </div>
      {p.path.length > 1 && (
        <div className="speed-row">
          <span className="brief-label">{p.speed > 8 ? 'Biegnie' : 'Idzie'}</span>
          <input type="range" min={0} max={20} step={1} value={p.speed} onChange={(e) => set({ speed: Number(e.target.value) })} aria-label={`prędkość pieszego ${k + 1}`} style={{ accentColor: PED_COLOR }} />
          <Num value={p.speed} step={1} min={0} max={30} unit="km/h" testId={`ped-speed${k}`} onChange={(speed) => set({ speed })} />
        </div>
      )}
      {walks && (
        <div className="speed-row">
          <span className="brief-label">{p.delay < 0 ? 'Idzie już od' : 'Rusza po'}</span>
          <input type="range" min={Math.min(-10, Math.floor(p.delay))} max={Math.max(10, Math.ceil(p.delay))} step={0.1} value={p.delay} onChange={(e) => set({ delay: Number(e.target.value) })} aria-label={`pieszy ${k + 1} rusza po sekundach`} style={{ accentColor: PED_COLOR }} />
          <Num value={Math.abs(p.delay)} step={0.1} min={0} max={120} unit="s" testId={`ped-delay${k}`} onChange={(x) => set({ delay: p.delay < 0 ? -x : x })} />
        </div>
      )}
      {walks && !drawing && freeRun && (
        <button
          disabled={hit || never === caseData}
          onClick={() => {
            const d = meetingDelay(caseData, k);
            if (d === null) setNever(caseData);
            else set({ delay: d });
          }}
          data-testid={`ped-meet${k}`}
        >
          {hit ? 'Przy tym czasie auto go potrąca' : never === caseData ? 'Na tej drodze i przy tej prędkości żadne auto go nie potrąci' : 'Dobierz czas tak, żeby auto go potrąciło'}
        </button>
      )}
    </section>
  );
}

/** Settings of the place: open while in use, the drawing tools over the map come and go with them. */
function Section({ ask, title, note, children }: { ask: 'weather'; title: string; note: string; children: React.ReactNode }) {
  const open = useAsk() === ask;
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open && window.matchMedia('(min-width: 901px)').matches) ref.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [open]);
  return (
    <section className="fold-like" ref={ref}>
      <button className="fold-head" aria-expanded={open} onClick={() => go(open ? 'result' : ask)} data-testid={`ask-${ask}`}>
        <span className="fold-title">{title}</span>
        <span className="fold-note">{note}</span>
        <i className={`chev ${open ? 'up' : ''}`} />
      </button>
      {open && <div className="stack">{children}</div>}
    </section>
  );
}

/** Which car is first: the cars need not reach the starts of their paths at the same moment. */
function WhoFirst() {
  const { caseData, updateCase, freeRun } = useStill();
  const hit = freeRun?.result.contact;
  // looked for only when the cars miss each other
  const meet = useMemo(() => (hit === false ? meetingLag(caseData) : null), [caseData, hit]);
  if (freeMissing(caseData).length) return null;
  const lag = lagOf(caseData);
  const max = Math.max(5, Math.ceil(Math.abs(lag)));
  const late = lag > 0 ? 1 : 0;
  // a car that stands at its start cannot come later
  const still = driveOf(caseData.vehicles[late], late).speed < 1 && lag !== 0;
  const s = Math.abs(lag).toFixed(1).replace('.', ',');
  return (
    <section className="free-lag" data-testid="who-first">
      <div className="lag-head">
        <b>Kto pierwszy?</b>
        <span data-testid="lag-text">{!lag ? 'oba auta jednocześnie' : still ? `P${late + 1} stoi, więc to nic nie zmienia` : `P${late + 1} nadjeżdża ${s} s później`}</span>
      </div>
      <div className="speed-row">
        <span>P2</span>
        <input type="range" min={-max} max={max} step={0.1} value={lag} onChange={(e) => updateCase((c) => setLag(c, Math.round(Number(e.target.value) * 10) / 10))} aria-label="które auto jest wcześniej, w sekundach" data-testid="lag" />
        <span>P1</span>
      </div>
      <button disabled={meet === null} onClick={() => updateCase((c) => setLag(c, meet!))} data-testid="meet">
        {hit ? 'Przy tym czasie auta się zderzają' : hit === false && meet === null ? 'Przy tych torach i prędkościach auta się nie spotkają' : 'Dobierz czas tak, żeby się zderzyły'}
      </button>
    </section>
  );
}

function CarCard({ i }: { i: 0 | 1 }) {
  const { caseData, updateCase, freeRun } = useStill();
  const { pathDraw, setPathDraw } = useUi();
  const v = caseData.vehicles[i];
  const pts = v.path ?? [];
  const d = driveOf(v, i);
  const L = polyLen(pts);
  const s = SURFACES[caseData.surface];
  const setDrive = (x: Partial<VehicleDrive>) => updateCase((c) => void (c.vehicles[i].drive = { ...driveOf(c.vehicles[i], i), ...x }));
  const chk = pts.length > 1 ? pathCheck(pts, d.ease ? 0 : d.speed / 3.6, s.mu, caseVehicleParams(v), s.peak) : null;
  // the slowest bend, as the driver takes it
  const ease = pts.length > 2 ? Math.round(Math.min(...bendSpeeds(pathCurve(pts), d.speed / 3.6, s.mu)) * 3.6) : d.speed;
  const slow = ease < d.speed - 1 ? ease : 0;
  const drawing = pathDraw === i;
  return (
    <section className="free-car" style={{ borderColor: VEH_COLORS[i] }} data-testid={`drive${i}`}>
      <div data-testid={`vehicle${i}`}>
        <VehiclePicker value={v.modelId} color={VEH_COLORS[i]} onPick={(id) => updateCase((c) => void (c.vehicles[i].modelId = id))} />
      </div>
      <div className="speed-row">
        <span className="brief-label">
          <i className="tag-car" style={{ background: VEH_COLORS[i] }}>
            P{i + 1}
          </i>
        </span>
        <input type="range" min={0} max={160} step={5} value={Math.min(160, d.speed)} onChange={(e) => setDrive({ speed: Number(e.target.value) })} aria-label={`prędkość auta P${i + 1}`} style={{ accentColor: VEH_COLORS[i] }} />
        <Num value={d.speed} step={5} min={0} max={250} unit="km/h" testId={`drive-speed${i}`} onChange={(x) => setDrive({ speed: x })} />
      </div>
      <div className="speed-row">
        <span className="brief-label">Hamuje</span>
        <Chips<'no' | 'abs' | 'locked'>
          testId={`drive-brake${i}`}
          value={d.brakeAt === null ? 'no' : d.brake}
          onChange={(b) => setDrive(b === 'no' ? { brakeAt: null } : { brake: b, brakeAt: d.brakeAt ?? Math.round(Math.max(0, L / 3)) })}
          options={[
            ['no', 'nie'],
            ['abs', 'tak'],
            ['locked', 'z blokadą kół'],
          ]}
        />
      </div>
      {d.brakeAt !== null && (
        <div className="speed-row">
          <span className="brief-label">od</span>
          <input type="range" min={0} max={Math.max(1, Math.ceil(L))} step={1} value={d.brakeAt} onChange={(e) => setDrive({ brakeAt: Number(e.target.value) })} aria-label={`auto P${i + 1} hamuje od metra`} style={{ accentColor: VEH_COLORS[i] }} />
          <Num value={d.brakeAt} step={1} min={0} max={Math.ceil(L)} unit="m toru" testId={`drive-brakeat${i}`} onChange={(x) => setDrive({ brakeAt: x })} />
        </div>
      )}
      <div className="speed-row path">
        <span className="brief-label">Tor</span>
        {drawing ? (
          <>
            <span className="grow" />
            <button disabled={!pts.length} onClick={() => updateCase((c) => void c.vehicles[i].path!.pop())} data-testid="path-undo">
              Cofnij punkt
            </button>
            <button className="primary" onClick={() => setPathDraw(null)} data-testid="path-done">
              Gotowe
            </button>
          </>
        ) : (
          <>
            <span className="grow">{pts.length > 1 ? `${L.toFixed(0)} m` : 'brak'}</span>
            <button
              onClick={() => {
                if (pts.length) updateCase((c) => void delete c.vehicles[i].path);
                setPathDraw(i);
              }}
              data-testid={`path-start${i}`}
            >
              {pts.length ? 'Rysuj od nowa' : 'Narysuj'}
            </button>
          </>
        )}
      </div>
      {slow > 0 && (
        <div className="free-field" data-testid={`bends${i}`}>
          <span>Zakręty</span>
          <Chips<'ease' | 'flat'>
            value={d.ease ? 'ease' : 'flat'}
            onChange={(m) => setDrive({ ease: m === 'ease' })}
            options={[
              ['flat', `jedzie ${d.speed} km/h`],
              ['ease', `zwalnia do ok. ${slow} km/h`],
            ]}
          />
        </div>
      )}
      <div className="speed-row">
        <span className="brief-label">ESP</span>
        <Chips<'off' | 'on'>
          testId={`esp${i}`}
          value={d.esp ? 'on' : 'off'}
          onChange={(m) => setDrive({ esp: m === 'on' })}
          options={[
            ['off', 'nie ma'],
            ['on', 'działa'],
          ]}
        />
        {!caseData.alone && (
          <button
            className="link car-del"
            onClick={() => {
              useUi.setState({ pathDraw: null, focus: null });
              updateCase((c) => removeCar(c, i));
            }}
            title="Scena z jednym autem"
            data-testid={`car-del${i}`}
          >
            Usuń auto
          </button>
        )}
      </div>
      {!!freeRun && !!(freeRun.result.logs[i]?.skids.length || d.esp) && <EspCompare i={i} />}
      {!!freeRun?.result.contact && (
        <div className="free-field" data-testid={`after${i}`}>
          <span>Po zderzeniu kierowca</span>
          <Chips<'none' | 'brake' | 'recover'>
            value={d.after ?? 'none'}
            onChange={(m) => setDrive({ after: m })}
            options={[
              ['none', 'nie reaguje'],
              ['brake', 'hamuje'],
              ['recover', 'próbuje opanować auto'],
            ]}
          />
        </div>
      )}
      {!!freeRun && pedsOf(freeRun.outcome).some((p) => p.hit?.car === i) && d.speed > 0 && (
        <div className="free-field" data-testid={`on-ped${i}`}>
          <span>Po potrąceniu pieszego kierowca</span>
          <Chips<'brake' | 'none'>
            value={d.onPed ?? 'brake'}
            onChange={(m) => setDrive({ onPed: m })}
            options={[
              ['brake', 'hamuje'],
              ['none', 'jedzie dalej'],
            ]}
          />
        </div>
      )}
      {!!freeRun?.result.logs[i]?.skids.length && (
        <div className="free-field" data-testid={`skid-do${i}`}>
          <span>W poślizgu</span>
          <Chips<'lift' | 'brake' | 'gas'>
            value={d.inSkid ?? 'lift'}
            onChange={(m) => setDrive({ inSkid: m })}
            options={[
              ['lift', 'puszcza gaz'],
              ['brake', 'hamuje'],
              ['gas', 'trzyma gaz'],
            ]}
          />
        </div>
      )}
      {chk && (chk.tooTight || chk.runs.length > 0) && (
        <div className="status status-warning" data-testid={`drive-warn${i}`}>
          {chk.tooTight ? 'Jeden z łuków jest ciaśniejszy, niż pozwala skręt kół. Auto go nie pokona.' : `Przy ${d.speed} km/h auto nie utrzyma się na łuku (najwyżej ok. ${(chk.vmax * 3.6).toFixed(0)} km/h). To miejsce jest na mapie czerwone.`}
        </div>
      )}
    </section>
  );
}

/** The same run with and without ESP, side by side in words. */
function EspCompare({ i }: { i: 0 | 1 }) {
  const { caseData } = useStill();
  const [of, setOf] = useState<{ c: unknown; text: string | null } | null>(null);
  if (of?.c === caseData && of.text)
    return (
      <p className="small" data-testid={`esp-text${i}`}>
        {of.text}
      </p>
    );
  return (
    <button onClick={() => setOf({ c: caseData, text: espCompare(caseData, i) })} data-testid={`esp-compare${i}`}>
      Porównaj jazdę z ESP i bez
    </button>
  );
}

/** Cars left somewhere else: one click brings them to the part of the map on the screen. */
export function CarsHere() {
  const { caseData, updateCase } = useStill();
  const { simMode, mapView: b, mapCenter } = useUi();
  const pts = [...caseData.vehicles, ...(caseData.pedestrians ?? [])].flatMap((v) => v.path ?? []);
  if (simMode !== 'free' || !pts.length || pts.some((p) => p.x > b.x0 && p.x < b.x1 && p.y > b.y0 && p.y < b.y1)) return null;
  return (
    <button className="primary cars-here" onClick={() => updateCase((c) => pathsTo(c, mapCenter))} data-testid="cars-here">
      {caseData.alone ? 'Postaw auto tutaj' : 'Postaw auta tutaj'}
    </button>
  );
}
