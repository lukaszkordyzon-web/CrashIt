import { PRESETS, type Scenario } from '@crashit/physics-core';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Tabs } from './components/fields';
import { EvidenceEditor } from './editor/EvidenceEditor';
import { GeometryEditor } from './editor/GeometryEditor';
import { ParamsEditor } from './editor/ParamsEditor';
import { VehiclesEditor } from './editor/VehiclesEditor';
import { speedAt } from './playback';
import { SolverPanel } from './solver/SolverPanel';
import { PRE_IMPACT_T, replayEnd, useApp } from './store';
import { Telemetry } from './telemetry/Telemetry';
import { PlanView } from './ui-2d/PlanView';
import { VEH_COLORS } from './colors';

const Scene3D = lazy(() => import('./ui-3d/Scene3D').then((m) => ({ default: m.Scene3D })));

type EditorTab = 'params' | 'evidence' | 'geometry' | 'vehicles';

export function App() {
  const { scenario, setScenario, view, setView } = useApp();
  const [tab, setTab] = useState<EditorTab>('params');
  const fileRef = useRef<HTMLInputElement>(null);

  const save = () => {
    const blob = new Blob([JSON.stringify(scenario, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${scenario.name.replace(/[^\p{L}\d]+/gu, '_')}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const load = async (f: File) => {
    try {
      setScenario(JSON.parse(await f.text()) as Scenario);
    } catch (e) {
      alert(`Nie można wczytać scenariusza: ${e}`);
    }
  };

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          Crash<b>It</b> <span className="muted">· rekonstrukcja wypadków · Kudlich–Slibar + RK4 + CEM</span>
        </div>
        <div className="row">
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
          <button onClick={save}>Zapisz JSON</button>
          <button onClick={() => fileRef.current?.click()}>Wczytaj JSON</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
        </div>
      </header>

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

      <main className="center">
        <div className="view-head">
          <Tabs
            value={view}
            onChange={setView}
            tabs={[
              ['2d', 'Plan 2D'],
              ['3d', 'Widok 3D'],
            ]}
          />
        </div>
        <div className="view">
          {view === '2d' ? (
            <PlanView />
          ) : (
            <Suspense fallback={<div className="loading">Ładowanie sceny 3D…</div>}>
              <Scene3D key={scenario.name} />
            </Suspense>
          )}
        </div>
        <Timeline />
      </main>

      <aside className="right">
        <div className="scroll">
          <SolverPanel />
          <Telemetry />
        </div>
      </aside>
    </div>
  );
}

function Timeline() {
  const { scenario, outcome, time, setTime, playing, setPlaying } = useApp();
  const end = replayEnd(outcome);
  const raf = useRef(0);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const tick = (now: number) => {
      const st = useApp.getState();
      const t = st.time + (now - last) / 1000;
      last = now;
      if (t >= replayEnd(st.outcome)) {
        st.setTime(replayEnd(st.outcome));
        st.setPlaying(false);
        return;
      }
      st.setTime(t);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [playing]);

  return (
    <div className="timeline">
      <button
        onClick={() => {
          if (!playing && time >= end) setTime(-PRE_IMPACT_T);
          setPlaying(!playing);
        }}
        data-testid="play"
      >
        {playing ? '❚❚' : '▶'}
      </button>
      <input type="range" min={-PRE_IMPACT_T} max={end} step={0.01} value={time} onChange={(e) => setTime(Number(e.target.value))} aria-label="czas" />
      <span className="time">t = {time.toFixed(2)} s</span>
      {[0, 1].map((i) => (
        <span key={i} className="speed">
          <i className="sw" style={{ background: VEH_COLORS[i] }} /> {(speedAt(scenario, outcome, time, i) * 3.6).toFixed(0)} km/h
        </span>
      ))}
    </div>
  );
}
