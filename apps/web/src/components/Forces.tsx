import type { Scenario, SimOutcome } from '@crashit/physics-core';
import { useMemo, useState } from 'react';
import { VEH_COLORS } from '../colors';
import { contactIndex, crushedParts, type PartLoad, partLoads, reachedInside, wheelLoads } from '../forces';
import { useActive, useApp } from '../store';
import { useUi } from '../store-extra';
import { WHEEL_NAME, wheelText } from './Safety';

/** Replay speed that makes the tenth of a second of the impact last a few seconds. */
export const SLOW = 0.02;
/** Three most loaded parts on the chart (validated categorical set, apart from the blue and orange of the cars). */
const LINES = ['#7a4fd0', '#a87400', '#c43d7a'];
const kN = (f: number) => `${(f / 1000).toFixed(f < 9950 ? 1 : 0).replace('.', ',')} kN`;

/** Live forces on the parts of a car, their course over the impact, and what was damaged. */
export function ForcesPanel() {
  const open = useUi((s) => s.forces);
  const active = useActive();
  const view = useApp((s) => s.view);
  if (!open || !active) return null;
  return <Body key={view} sc={active.scenario} out={active.outcome} view={view} />;
}

function Body({ sc, out, view }: { sc: Scenario; out: SimOutcome; view: string }) {
  const focus = useUi((s) => s.focus);
  const [own, setOwn] = useState<0 | 1>(0);
  const i = focus === 0 || focus === 1 ? focus : own;
  const time = useApp((s) => s.time);
  const loads = useMemo(() => partLoads(sc, out, i), [sc, out, i]);
  const hit = out.status !== 'NO_CONTACT';
  const k = contactIndex(out, time);
  const wheels = k === null ? wheelLoads(sc, out, time, i) : null;
  const total = k === null ? 0 : Math.hypot(out.detail!.samples[k].F.x, out.detail!.samples[k].F.y);
  const pick = (c: 0 | 1) => {
    setOwn(c);
    if (focus === 0 || focus === 1) useUi.setState({ focus: c });
  };
  const slow = () => {
    useUi.setState({ rate: SLOW });
    useApp.getState().setTime(-0.01);
    useApp.getState().setPlaying(true);
  };
  return (
    <section className={`forces-panel ${view === '3d' ? 'in3d' : ''}`} aria-label="siły działające na auto" data-testid="forces">
      <header>
        <div className="tabs">
          {([0, 1] as const).map((c) => (
            <button key={c} className={`tab ${i === c ? 'active' : ''}`} aria-pressed={i === c} onClick={() => pick(c)} data-testid={`forces-car${c}`}>
              <i className="sw" style={{ background: VEH_COLORS[c] }} /> P{c + 1}
            </button>
          ))}
        </div>
        <button className="quiet" onClick={() => useUi.setState({ forces: false })}>
          Zamknij
        </button>
      </header>
      <div className="forces-body">
        <div className="forces-now" data-testid="forces-now">
          <b>{k !== null ? `Zderzenie, ${(time * 1000).toFixed(0)} ms: razem ${kN(total)}` : time < 0 || !hit ? 'Jazda: siły na kołach' : 'Po zderzeniu: siły na kołach'}</b>
          {k !== null ? (
            loads.slice(0, 7).map((p) => <Bar key={p.name} name={p.name} value={p.series[k]} max={loads[0].peak} peak={p.peak} />)
          ) : wheels ? (
            wheels.map((w, j) => (
              <div key={j} className="force-row">
                <span>{WHEEL_NAME[j]}</span>
                <b>{kN(Math.hypot(w.fx, w.fy))}</b>
                <div className="force-bar" title={`nacisk ${kN(w.n)}, wykorzystane ${Math.round(w.used * 100)}% przyczepności`}>
                  <i style={{ width: `${w.used * 100}%` }} className={w.used > 0.97 ? 'limit' : ''} />
                </div>
              </div>
            ))
          ) : (
            <p className="muted small">W tym miejscu siły na kołach nie są liczone.</p>
          )}
          {k === null && wheels && <p className="muted small">Pasek pokazuje, ile przyczepności zużywa opona. Pełny, czerwony: opona się ślizga.</p>}
        </div>
        {hit && loads.length > 0 && (
          <>
            <button onClick={slow} data-testid="forces-slow">
              Pokaż zderzenie w zwolnieniu
            </button>
            <Chart out={out} loads={loads} now={k} />
          </>
        )}
        <Damaged sc={sc} out={out} i={i} loads={loads} />
      </div>
    </section>
  );
}

function Bar({ name, value, max, peak }: { name: string; value: number; max: number; peak: number }) {
  return (
    <div className="force-row">
      <span>{name}</span>
      <b>{kN(value)}</b>
      <div className="force-bar" title={`najwięcej ${kN(peak)}`}>
        <i style={{ width: `${(100 * value) / max}%` }} />
        <s style={{ left: `${(100 * peak) / max}%` }} />
      </div>
    </div>
  );
}

/** Force between the cars and on the three most loaded parts over the impact. */
function Chart({ out, loads, now }: { out: SimOutcome; loads: PartLoad[]; now: number | null }) {
  const [hover, setHover] = useState<number | null>(null);
  const d = out.detail!;
  const [w, h] = [300, 160];
  const m = { l: 34, r: 8, t: 8, b: 20 };
  const [W, H] = [w - m.l - m.r, h - m.t - m.b];
  const { paths, top, n } = useMemo(() => {
    const total = d.samples.map((s) => Math.hypot(s.F.x, s.F.y));
    const last = Math.max(1, Math.min(d.samples.length - 1, Math.round(d.duration / d.sampleDt)));
    const peak = Math.max(...total) / 1000;
    const step = [50, 100, 200, 250, 500, 1000].find((s) => peak / s <= 4) ?? 2000;
    const up = Math.ceil(peak / step) * step;
    const line = (ys: ArrayLike<number>) => Array.from({ length: last + 1 }, (_, k) => `${k ? 'L' : 'M'}${(m.l + (k / last) * W).toFixed(1)},${(m.t + H - (ys[k] / 1000 / up) * H).toFixed(1)}`).join('');
    return { paths: [line(total), ...loads.slice(0, 3).map((p) => line(p.series))], top: up, n: last, step };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, loads]);
  const X = (k: number) => m.l + (k / n) * W;
  const at = hover ?? now;
  const names = ['razem', ...loads.slice(0, 3).map((p) => p.name)];
  const colors = ['#17181a', ...LINES];
  const value = (j: number, k: number) => (j ? loads[j - 1].series[k] : Math.hypot(d.samples[k].F.x, d.samples[k].F.y));
  return (
    <figure className="forces-chart" data-testid="forces-chart">
      <figcaption>Siła w czasie zderzenia{at !== null ? `, ${(at * d.sampleDt * 1000).toFixed(0)} ms` : ''}</figcaption>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label="wykres sił w czasie zderzenia"
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const k = Math.round((((e.clientX - r.left) / r.width) * w - m.l) / (W / n));
          setHover(k >= 0 && k <= n ? k : null);
        }}
        onPointerLeave={() => setHover(null)}
        onClick={() => {
          if (hover === null) return;
          useApp.getState().setPlaying(false);
          useApp.getState().setTime(hover * d.sampleDt);
        }}
      >
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={m.l} x2={m.l + W} y1={m.t + H * (1 - f)} y2={m.t + H * (1 - f)} stroke="#e4e2dc" />
            <text x={m.l - 5} y={m.t + H * (1 - f) + 4} textAnchor="end" fontSize={10.5} fill="#63656a">
              {top * f}
            </text>
          </g>
        ))}
        {paths.map((p, j) => (
          <path key={j} d={p} fill="none" stroke={colors[j]} strokeWidth={2} strokeLinejoin="round" />
        ))}
        {at !== null && at <= n && (
          <g pointerEvents="none">
            <line x1={X(at)} x2={X(at)} y1={m.t} y2={m.t + H} stroke="#17181a" strokeOpacity={0.45} />
            {names.map((_, j) => (
              <circle key={j} cx={X(at)} cy={m.t + H - (value(j, at) / 1000 / top) * H} r={3.5} fill={colors[j]} stroke="#fff" strokeWidth={1.5} />
            ))}
          </g>
        )}
        {[0, 0.5, 1].map((f) => (
          <text key={f} x={m.l + f * W} y={h - 5} textAnchor={f === 1 ? 'end' : f ? 'middle' : 'start'} fontSize={10.5} fill="#63656a">
            {`${(f * n * d.sampleDt * 1000).toFixed(0)}${f === 1 ? ' ms' : ''}`}
          </text>
        ))}
      </svg>
      <ul>
        {names.map((nm, j) => (
          <li key={nm}>
            <i className="sw" style={{ background: colors[j] }} /> {nm}
            <b>{at !== null && at <= n ? kN(value(j, at)) : `do ${kN(j ? loads[j - 1].peak : Math.max(...d.samples.map((s) => Math.hypot(s.F.x, s.F.y))))}`}</b>
          </li>
        ))}
      </ul>
    </figure>
  );
}

function Damaged({ sc, out, i, loads }: { sc: Scenario; out: SimOutcome; i: 0 | 1; loads: PartLoad[] }) {
  const dmg = out.damage?.[i];
  const kerbed = (out.wheelBreaks ?? []).filter((b) => b.vehicle === i && !out.wheelBreaks!.some((c) => c.vehicle === i && c.wheel === b.wheel && c.t > b.t));
  const fromKerb = kerbed.map((b) => (
    <p key={`k${b.wheel}`} data-testid="wheel-kerb">
      Koło {WHEEL_NAME[b.wheel]}: {wheelText(b.damage)}. Uderzyło bokiem o krawężnik przy {Math.round(b.speed * 3.6)} km/h.
    </p>
  ));
  if (!dmg || out.status === 'NO_CONTACT')
    return kerbed.length ? (
      <div className="forces-damage" data-testid="forces-damage">
        <b>Uszkodzone elementy P{i + 1}</b>
        {fromKerb}
      </div>
    ) : (
      <p className="muted small">Auta się nie zderzyły, więc nic nie jest uszkodzone.</p>
    );
  const parts = dmg.profile ? crushedParts(sc.vehicles[i], dmg.profile) : [];
  const inside = dmg.profile ? reachedInside(sc.vehicles[i], dmg.profile) : [];
  const wheels = dmg.wheels.map((w, j) => ({ w, j })).filter(({ w }) => w.state !== 'ok');
  return (
    <div className="forces-damage" data-testid="forces-damage">
      <b>Uszkodzone elementy P{i + 1}</b>
      {!parts.length && <p className="muted small">Tylko lekkie otarcia, bez trwałego zgniotu powyżej 3 cm.</p>}
      {parts.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>element</th>
              <th>zgniot</th>
              <th>siła do</th>
            </tr>
          </thead>
          <tbody>
            {parts.map((p) => {
              const l = loads.find((q) => q.name === p.name);
              return (
                <tr key={p.name}>
                  <td>{p.name}</td>
                  <td>{Math.round(p.depth * 100)} cm</td>
                  <td>{l ? kN(l.peak) : '–'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {wheels.map(({ w, j }) => (
        <p key={j}>
          Koło {WHEEL_NAME[j]}: {wheelText(w)}.
        </p>
      ))}
      {fromKerb}
      {inside.length > 0 && <p>Zgniot sięgnął: {inside.join(', ')}. To ocena dla typowego układu auta, nie dla tego modelu.</p>}
    </div>
  );
}
