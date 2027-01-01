import { PRESETS, type Scenario } from '@crashit/physics-core';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { PED_COLOR, VEH_COLORS } from './colors';
import { pedsOf } from './pedestrian';
import { ForcesPanel, SLOW } from './components/Forces';
import { ConfirmButton, Tabs } from './components/fields';
import { EvidenceEditor } from './editor/EvidenceEditor';
import { GeometryEditor } from './editor/GeometryEditor';
import { ParamsEditor } from './editor/ParamsEditor';
import { VehiclesEditor } from './editor/VehiclesEditor';
import { MapPlan } from './map/MapPlan';
import { replayStart, speedAt } from './playback';
import { Icon } from './components/icons';
import { Popover } from './components/ui';
import { ToolDock } from './map/ToolDock';
import { type SimpleCase } from './simple/case';
import { demoCase } from './simple/demo';
import { CarsHere } from './simple/FreeBoard';
import { chooseMode, startNew } from './simple/mode';
import { useUi } from './store-extra';
import { PlacePanel, StoryPanel } from './simple/Story';
import { useAsk } from './simple/story';
import { useView3D } from './ui-3d/viewState';
import { SolverPanel } from './solver/SolverPanel';
import { getActive, hasSolution, PRE_IMPACT_T, replayEnd, useActive, useApp, useStill } from './store';
import { Telemetry } from './telemetry/Telemetry';
import { SceneGuard } from './ui-3d/SceneGuard';

const Scene3D = lazy(() => import('./ui-3d/Scene3D').then((m) => ({ default: m.Scene3D })));

type EditorTab = 'params' | 'evidence' | 'geometry' | 'vehicles';

function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${name.replace(/[^\p{L}\d]+/gu, '_')}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function App() {
  const app = useStill();
  const { mode, setMode, scenario, setScenario, caseData, setCase } = app;
  const fileRef = useRef<HTMLInputElement>(null);
  const simple = mode === 'simple';

  const save = () => (simple ? download(caseData.title, { kind: 'crashit-case', version: 1, case: caseData, values: app.caseValues }) : download(scenario.name, scenario));
  const load = async (f: File) => {
    try {
      const data = JSON.parse(await f.text());
      if (data.kind === 'crashit-case') {
        setCase(data.case as SimpleCase, data.values ?? null);
        setMode('simple');
      } else {
        setScenario(data as Scenario);
        setMode('expert');
      }
    } catch (e) {
      app.setSolver({ error: `Nie można wczytać pliku: ${e}` });
    }
  };

  // the first visit starts on the board, with two cars to try
  useEffect(() => {
    if (useApp.getState().firstVisit) startNew();
  }, []);

  // Ctrl+Z / Ctrl+Shift+Z outside text fields (there the browser undoes the typing)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || (e.target as HTMLElement).closest?.('input, textarea, select')) return;
      const st = useApp.getState();
      if (st.mode !== 'simple') return;
      e.preventDefault();
      if (e.shiftKey) st.redo();
      else st.undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className={`app ${simple ? 'simple' : 'expert'}`}>
      <header className="top">
        <div className="brand">
          <span className="logo">
            Crash<b>It</b>
          </span>
          {simple ? (
            <input className="case-title" aria-label="nazwa sprawy" value={caseData.title} size={Math.max(12, Math.min(34, caseData.title.length))} onChange={(e) => app.updateCase((c) => void (c.title = e.target.value))} />
          ) : (
            <select
              aria-label="scenariusz"
              value={PRESETS.find((p) => p.make().name === scenario.name)?.id ?? ''}
              onChange={(e) => {
                const p = PRESETS.find((q) => q.id === e.target.value);
                if (p) setScenario(p.make());
              }}
            >
              <option value="" disabled>
                {scenario.name}
              </option>
              {PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.make().name}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="top-actions">
          {simple && (
            <>
              <button className="icon-btn" title="Cofnij (Ctrl+Z)" aria-label="Cofnij" disabled={!app.past.length} onClick={app.undo} data-testid="undo">
                <Icon name="undo" />
              </button>
              <button className="icon-btn" title="Ponów (Ctrl+Shift+Z)" aria-label="Ponów" disabled={!app.future.length} onClick={app.redo} data-testid="redo">
                <Icon name="redo" />
              </button>
            </>
          )}
          <Popover button={<Icon name="more" />} label="Menu" className="menu" testId="menu">
            {(close) => {
              const item = (f: () => void) => () => {
                f();
                close();
              };
              return (
                <>
                  <button onClick={item(save)}>Zapisz do pliku</button>
                  <button onClick={item(() => fileRef.current?.click())}>Wczytaj z pliku</button>
                  {simple && (
                    <>
                      <button onClick={item(openDemo)} data-testid="menu-demo">
                        Otwórz przykład
                      </button>
                      <ConfirmButton
                        label="Nowa sprawa"
                        confirmLabel="Usunąć obecną? Kliknij ponownie"
                        onConfirm={item(() => {
                          startNew();
                        })}
                      />
                      <hr />
                      <button onClick={item(() => setMode('expert'))} data-testid="mode-expert">
                        Tryb ekspercki
                      </button>
                      <p className="muted small menu-note">Obliczenia odbywają się w Twojej przeglądarce. Na zewnątrz trafiają tylko zapytania o mapę i dane miejsca.</p>
                    </>
                  )}
                </>
              );
            }}
          </Popover>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
          {!simple && (
            <button className="primary" onClick={() => setMode('simple')} data-testid="mode-simple">
              Wróć do opisu
            </button>
          )}
        </div>
      </header>

      {simple ? (
        <aside className="left">
          <StoryPanel />
        </aside>
      ) : (
        <ExpertLeft />
      )}

      <main className="center">
        <Views />
      </main>

      {!simple && (
        <aside className="right">
          <div className="scroll">
            <SolverPanel />
            <Telemetry />
          </div>
        </aside>
      )}
    </div>
  );
}

/** The example case: opens on the result and computes it. */
export function openDemo() {
  const st = useApp.getState();
  chooseMode('solve');
  st.setCase(demoCase());
  st.setStep('result');
  st.setAutoSolve(true);
  st.setFirstVisit(false);
}

function ExpertLeft() {
  const { scenario } = useStill();
  const [tab, setTab] = useState<EditorTab>('params');
  return (
    <aside className="left">
      <Tabs<EditorTab>
        value={tab}
        onChange={setTab}
        tabs={[
          ['params', 'Parametry'],
          ['evidence', 'Dowody'],
          ['geometry', 'Geometria'],
          ['vehicles', 'Pojazdy'],
        ]}
      />
      <div className="scroll">
        {scenario.description && <p className="desc">{scenario.description}</p>}
        {tab === 'params' && <ParamsEditor />}
        {tab === 'evidence' && <EvidenceEditor />}
        {tab === 'geometry' && <GeometryEditor />}
        {tab === 'vehicles' && <VehiclesEditor />}
      </div>
    </aside>
  );
}

function Views() {
  const app = useStill();
  const { view, setView, mode } = app;
  const solved = hasSolution(app);
  const free = useUi((s) => s.simMode === 'free');
  const showTimeline = mode === 'expert' || (solved && app.step === 'result') || free;
  return (
    <>
      <div className="view-head">
        <Tabs
          value={view}
          onChange={setView}
          tabs={[
            ['2d', mode === 'simple' ? 'Mapa' : 'Plan 2D'],
            ['3d', mode === 'simple' ? '3D' : 'Widok 3D'],
          ]}
        />
      </div>
      <div className="view">
        {view === '2d' ? (
          <MapPlan />
        ) : (
          <SceneGuard>
            <Suspense fallback={<div className="loading">Ładowanie sceny 3D…</div>}>
              <Scene3D key={mode === 'simple' ? `${app.caseNo}|${solved}` : app.scenario.name} />
            </Suspense>
          </SceneGuard>
        )}
        {mode === 'simple' && view === '2d' && <PlacePanel />}
        {showTimeline && <FocusBar />}
        {showTimeline && <ForcesPanel />}
        {mode === 'simple' && view === '2d' && <ToolDock />}
        {mode === 'simple' && view === '2d' && <CarsHere />}
      </div>
      {showTimeline && <Timeline />}
    </>
  );
}

/** What to look at: a car (the view goes along with it) or the place of the impact. */
function FocusBar() {
  const focus = useUi((s) => s.focus);
  const forces = useUi((s) => s.forces);
  const ask = useAsk();
  const { view, setView } = useStill();
  const active = useActive();
  const camera = useView3D((s) => s.camera);
  if (!active || (view === '2d' && (ask === 'roads' || ask === 'more'))) return null;
  const hit = active.outcome.status !== 'NO_CONTACT';
  const seen = view === '3d' && camera !== 'orbit' && camera !== 'top' ? null : focus;
  const look = (f: number | 'impact') => {
    if (view === '3d' && camera !== 'orbit' && camera !== 'top') useView3D.getState().setCamera('orbit');
    useUi.setState({ focus: seen === f ? null : f });
    if (view !== '3d') setView('2d');
  };
  return (
    <div className="focus-bar" role="group" aria-label="na co patrzeć" data-testid="focus-bar">
      {([0, 1] as const).slice(0, active.scenario.alone ? 1 : 2).map((i) => (
        <button key={i} className={seen === i ? 'on' : ''} aria-pressed={seen === i} onClick={() => look(i)} title="Widok podąża za tym autem" data-testid={`focus-${i}`}>
          <i className="sw" style={{ background: VEH_COLORS[i] }} /> Pojazd P{i + 1}
        </button>
      ))}
      {pedsOf(active.outcome).map((_, k) => (
        <button key={`ped${k}`} className={seen === k + 2 ? 'on' : ''} aria-pressed={seen === k + 2} onClick={() => look(k + 2)} title="Widok podąża za pieszym" data-testid={`focus-${k + 2}`}>
          <i className="sw round" style={{ background: PED_COLOR }} /> Pieszy {k + 1}
        </button>
      ))}
      {hit && (
        <button className={seen === 'impact' ? 'on' : ''} aria-pressed={seen === 'impact'} onClick={() => look('impact')} data-testid="focus-impact">
          Miejsce zderzenia
        </button>
      )}
      <button className={`apart ${forces ? 'on' : ''}`} aria-pressed={forces} onClick={() => useUi.setState({ forces: !forces, stress: false })} title="Siły na częściach auta i kołach, wykres i lista uszkodzeń" data-testid="forces-open">
        Siły
      </button>
    </div>
  );
}

const RATES: Record<number, string> = { 1: '1×', 0.5: '½×', 0.25: '¼×', [SLOW]: '1/50×' };

function Timeline() {
  // without a known impact the clock runs from the start
  const simple = useStill().mode === 'simple';
  const free = useUi((s) => s.simMode === 'free') && simple;
  const { time, setTime, playing, setPlaying } = useApp();
  const active = useActive();
  const raf = useRef(0);
  const rate = useUi((s) => s.rate);
  const setRate = (r: number) => useUi.setState({ rate: r });
  // a new result (or a newly drawn path): start the replay where the approach begins
  const startAt = active ? replayStart(active.scenario, active.outcome) : -PRE_IMPACT_T;
  useEffect(() => {
    const st = useApp.getState();
    if (!st.playing && st.time <= -PRE_IMPACT_T + 1e-9) st.setTime(startAt);
  }, [startAt]);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const tick = (now: number) => {
      const st = useApp.getState();
      const act = getActive();
      if (!act) return;
      const end = replayEnd(act.outcome);
      // the slow motion of the impact ends with it
      const len = act.outcome.detail?.duration ?? 0;
      if (rate === SLOW && st.time > len + 0.01) useUi.setState({ rate: 1 });
      const t = st.time + (rate * Math.min(500, now - last)) / 1000;
      last = now;
      if (t >= end) {
        st.setTime(end);
        st.setPlaying(false);
        return;
      }
      st.setTime(t);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [playing, rate]);

  // a free run being computed anew keeps its place
  if (!active) return <div className="timeline" aria-busy="true"><button className="play" disabled aria-label="Odtwórz"><Icon name="play" /></button><span className="muted">…</span></div>;
  const { scenario, outcome } = active;
  const end = replayEnd(outcome);
  const start = replayStart(scenario, outcome);

  return (
    <div className="timeline">
      <button
        onClick={() => {
          if (!playing && (time >= end || time < start)) setTime(start);
          setPlaying(!playing);
        }}
        className="play"
        aria-label={playing ? 'Zatrzymaj' : 'Odtwórz'}
        data-testid="play"
      >
        <Icon name={playing ? 'pause' : 'play'} />
      </button>
      <button
        className="rate"
        title="Tempo odtwarzania: normalne, połowa, ćwierć"
        aria-label={`Tempo odtwarzania ${RATES[rate]}`}
        onClick={() => setRate(rate === 1 ? 0.5 : rate === 0.5 ? 0.25 : 1)}
        data-testid="rate"
      >
        {RATES[rate]}
      </button>
      <input type="range" min={start} max={end} step={0.01} value={time} onChange={(e) => setTime(Number(e.target.value))} aria-label="czas" />
      <span className="time">{free ? `${Math.max(0, time - start).toFixed(1).replace('.', ',')} s` : `t = ${time.toFixed(2)} s`}</span>
      {[0, 1].slice(0, scenario.alone ? 1 : 2).map((i) => (
        <span key={i} className="speed">
          <i className="sw" style={{ background: VEH_COLORS[i] }} /> {(speedAt(scenario, outcome, time, i) * 3.6).toFixed(0)} km/h
        </span>
      ))}
    </div>
  );
}
