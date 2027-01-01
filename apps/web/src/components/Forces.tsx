import { memberDamage, type Scenario, type SimOutcome } from '@crashit/physics-core';
import { useMemo, useState } from 'react';
import { type CarStress, carStress, stressStep } from '../stress';
import { VEH_COLORS } from '../colors';
import { STRESS_RAMP } from '../ui-3d/stressLook';
import { contactIndex, crushedParts, memberText, type PartLoad, partLoads, wheelLoads } from '../forces';
import { useActive, useApp } from '../store';
import { hangingPart, looseParts } from '../loose';
import { OBJECT_ACC } from '../simple/freerun';
import { useUi } from '../store-extra';
import { useView3D } from '../ui-3d/viewState';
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
  const i = sc.alone ? 0 : focus === 0 || focus === 1 ? focus : own;
  const time = useApp((s) => s.time);
  const loads = useMemo(() => partLoads(sc, out, i), [sc, out, i]);
  const hit = out.status !== 'NO_CONTACT';
  const tab = useUi((s) => s.stress) && hit;
  const stress = useMemo(() => (tab ? carStress(sc, out, i) : null), [tab, sc, out, i]);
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
          {([0, 1] as const).slice(0, sc.alone ? 1 : 2).map((c) => (
            <button key={c} className={`tab ${i === c ? 'active' : ''}`} aria-pressed={i === c} onClick={() => pick(c)} data-testid={`forces-car${c}`}>
              <i className="sw" style={{ background: VEH_COLORS[c] }} /> P{c + 1}
            </button>
          ))}
        </div>
        <button className="quiet" onClick={() => useUi.setState({ forces: false })}>
          Zamknij
        </button>
      </header>
      {hit && (
        <div className="seg" role="group" aria-label="co pokazać">
          <button className={tab ? 'on' : ''} aria-pressed={tab} onClick={() => (useUi.setState({ stress: true }), view === '3d' && useView3D.getState().setXray(true))} data-testid="tab-stress">
            Naprężenia
          </button>
          <button className={tab ? '' : 'on'} aria-pressed={!tab} onClick={() => useUi.setState({ stress: false })} data-testid="tab-forces">
            Siły
          </button>
        </div>
      )}
      <div className="forces-body">
        {tab && (
          <>
            <button onClick={slow} data-testid="stress-slow">
              Pokaż zderzenie w zwolnieniu
            </button>
            {stress ? <StressView key={i} s={stress} now={stressStep(stress, time)} /> : <p className="muted small">Naprężenia można policzyć tylko dla zderzenia obliczonego modelem szczegółowym.</p>}
          </>
        )}
        {!tab && <><div className="forces-now" data-testid="forces-now">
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
        </>}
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
  const d = out.detail!;
  const lines = useMemo(
    () => [{ name: 'razem', color: '#17181a', y: Float32Array.from(d.samples, (s) => Math.hypot(s.F.x, s.F.y)) }, ...loads.slice(0, 3).map((p, j) => ({ name: p.name, color: LINES[j], y: p.series }))],
    [d, loads],
  );
  const last = Math.max(1, Math.min(d.samples.length - 1, Math.round(d.duration / d.sampleDt)));
  return <Lines title="Siła w czasie zderzenia" label="wykres sił w czasie zderzenia" testId="forces-chart" lines={lines} last={last} dt={d.sampleDt} now={now} scale={1000} show={kN} />;
}

interface Line {
  name: string;
  color: string;
  y: ArrayLike<number>;
}
/** Courses over the impact with a legend; pointing reads the values, a click takes the replay there. */
function Lines({ title, label, testId, lines, last: n, dt, now, scale, show }: { title: string; label: string; testId: string; lines: Line[]; last: number; dt: number; now: number | null; scale: number; show: (v: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const [w, h] = [300, 160];
  const m = { l: 34, r: 8, t: 8, b: 20 };
  const [W, H] = [w - m.l - m.r, h - m.t - m.b];
  const { paths, top, peaks } = useMemo(() => {
    const peaks = lines.map((l) => Array.from({ length: n + 1 }, (_, k) => l.y[k]).reduce((a, b) => Math.max(a, b), 0));
    const peak = Math.max(1, ...peaks) / scale;
    const step = [50, 100, 200, 250, 500, 1000].find((s) => peak / s <= 4) ?? 2000;
    const up = Math.ceil(peak / step) * step;
    return { peaks, top: up, paths: lines.map((l) => Array.from({ length: n + 1 }, (_, k) => `${k ? 'L' : 'M'}${(m.l + (k / n) * W).toFixed(1)},${(m.t + H - (l.y[k] / scale / up) * H).toFixed(1)}`).join('')) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, n, scale]);
  const X = (k: number) => m.l + (k / n) * W;
  const at = hover ?? now;
  return (
    <figure className="forces-chart" data-testid={testId}>
      <figcaption>
        {title}
        {at !== null ? `, ${(at * dt * 1000).toFixed(0)} ms` : ''}
      </figcaption>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={label}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const k = Math.round((((e.clientX - r.left) / r.width) * w - m.l) / (W / n));
          setHover(k >= 0 && k <= n ? k : null);
        }}
        onPointerLeave={() => setHover(null)}
        onClick={() => {
          if (hover === null) return;
          useApp.getState().setPlaying(false);
          useApp.getState().setTime(hover * dt);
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
          <path key={j} d={p} fill="none" stroke={lines[j].color} strokeWidth={2} strokeLinejoin="round" />
        ))}
        {at !== null && at <= n && (
          <g pointerEvents="none">
            <line x1={X(at)} x2={X(at)} y1={m.t} y2={m.t + H} stroke="#17181a" strokeOpacity={0.45} />
            {lines.map((l, j) => (
              <circle key={j} cx={X(at)} cy={m.t + H - (l.y[at] / scale / top) * H} r={3.5} fill={l.color} stroke="#fff" strokeWidth={1.5} />
            ))}
          </g>
        )}
        {[0, 0.5, 1].map((f) => (
          <text key={f} x={m.l + f * W} y={h - 5} textAnchor={f === 1 ? 'end' : f ? 'middle' : 'start'} fontSize={10.5} fill="#63656a">
            {`${(f * n * dt * 1000).toFixed(0)}${f === 1 ? ' ms' : ''}`}
          </text>
        ))}
      </svg>
      <ul>
        {lines.map((l, j) => (
          <li key={l.name}>
            <i className="sw" style={{ background: l.color }} /> {l.name}
            <b>{at !== null && at <= n ? show(l.y[at]) : `do ${show(peaks[j])}`}</b>
          </li>
        ))}
      </ul>
    </figure>
  );
}

const MPa = (v: number) => `${Math.round(v)} MPa`;
const plain = (n: string) => n.replace(/ (lew[aye]|praw[aye])$/, '');

/** Stress in the load-bearing parts of the body: now, over the impact, and which of them yielded. */
function StressView({ s, now }: { s: CarStress; now: number | null }) {
  const time = useApp((q) => q.time);
  const [picked, setPicked] = useState<string[] | null>(null);
  // to begin with: the most strained parts of three different kinds
  const start = useMemo(() => {
    const kinds = new Set<string>();
    return s.members.filter((m) => !kinds.has(plain(m.name)) && kinds.add(plain(m.name))).slice(0, 3).map((m) => m.name);
  }, [s]);
  const chosen = picked ?? start;
  const lines = useMemo(() => chosen.map((c, j) => ({ name: c, color: LINES[j], y: s.members.find((m) => m.name === c)?.series ?? new Float32Array(s.steps) })), [chosen, s]);
  const toggle = (n: string) => setPicked(chosen.includes(n) ? chosen.filter((c) => c !== n) : [...chosen.slice(chosen.length > 2 ? 1 : 0), n]);
  const yielded = s.members.filter((m) => m.yields);
  const after = time > 0 && now === null;
  return (
    <>
      <div className="stress-scale" data-testid="stress-scale">
        <div style={{ background: `linear-gradient(90deg, ${STRESS_RAMP.join(', ')})` }} />
        <span>bez obciążenia</span>
        <span>granica plastyczności</span>
      </div>
      <div className="forces-now" data-testid="stress-now">
        <b>{now !== null ? `Zderzenie, ${(time * 1000).toFixed(0)} ms` : after ? 'Po zderzeniu: największe naprężenia' : 'Przed zderzeniem. Pokazane wartości największe.'}</b>
        {s.members.slice(0, 12).map((m) => {
          const v = now === null ? m.peak : m.series[now];
          const j = chosen.indexOf(m.name);
          return (
            <button key={m.name} className="force-row stress-row" aria-pressed={j >= 0} title={`granica plastyczności ${MPa(m.limit)}; kliknij, aby pokazać lub ukryć na wykresie`} onClick={() => toggle(m.name)}>
              <span>
                <i className="sw" style={{ background: j >= 0 ? LINES[j] : 'transparent' }} /> {m.name}
              </span>
              <b>{v >= m.limit ? `płynie, ${MPa(m.limit)}` : MPa(v)}</b>
              <div className="force-bar">
                <i style={{ width: `${(100 * v) / m.limit}%`, background: '#5a2a8f' }} />
              </div>
            </button>
          );
        })}
      </div>
      {lines.length > 0 && <Lines title="Naprężenie w czasie zderzenia (MPa)" label="wykres naprężeń w czasie zderzenia" testId="stress-chart" lines={lines} last={s.steps - 1} dt={s.dt} now={now} scale={1} show={MPa} />}
      <p>{yielded.length ? `Trwale odkształcone: ${yielded.map((m) => m.name).join(', ')}.` : 'Żaden element nośny nie przekroczył granicy plastyczności.'}</p>
      <p className="muted small">Obliczone na szkielecie z belek o typowych przekrojach i gatunkach stali, obciążonym siłami z symulacji. To ocena dla auta tej wielkości, nie dane tego modelu.</p>
    </>
  );
}

/** The bumpers and rails of the two cars did not meet in height. */
function HeightNote({ out, i }: { out: SimOutcome; i: 0 | 1 }) {
  const h = out.detail?.height;
  if (!h || h.share > 0.5) return null;
  const above = (i === 0) === h.over > 0;
  return (
    <p data-testid="forces-height">
      {above ? 'Konstrukcja tego auta trafiła nad podłużnice (próg) drugiego' : 'Drugie auto trafiło nad podłużnice (próg) tego'}: różnica wysokości ok. {Math.round(Math.abs(h.over) * 100)} cm. {above ? 'Dlatego wgniotło drugie głębiej.' : 'Dlatego zgniot jest głębszy i sięga wyżej.'}
    </p>
  );
}

function Damaged({ sc, out, i, loads }: { sc: Scenario; out: SimOutcome; i: 0 | 1; loads: PartLoad[] }) {
  const dmg = out.damage?.[i];
  const kerbed = (out.wheelBreaks ?? []).filter((b) => b.vehicle === i && !out.wheelBreaks!.some((c) => c.vehicle === i && c.wheel === b.wheel && c.t > b.t));
  const fromKerb = kerbed.map((b) => (
    <p key={`k${b.wheel}`} data-testid="wheel-kerb">
      Koło {WHEEL_NAME[b.wheel]}: {wheelText(b.damage)}. {b.damage.state === 'flat' ? 'Najechało na krawężnik' : 'Uderzyło bokiem o krawężnik'} przy {Math.round(b.speed * 3.6)} km/h.
    </p>
  ));
  const dents = (out.dents ?? []).filter((d) => d.vehicle === i && d.depth >= 0.02);
  if (!dmg || (out.status === 'NO_CONTACT' && !dents.length))
    return kerbed.length ? (
      <div className="forces-damage" data-testid="forces-damage">
        <b>Uszkodzone elementy P{i + 1}</b>
        {fromKerb}
      </div>
    ) : (
      <p className="muted small">Auta się nie zderzyły, więc nic nie jest uszkodzone.</p>
    );
  const off = looseParts(sc, out, i);
  const hanging = hangingPart(sc, out, i);
  const parts = dmg.profile ? crushedParts(sc.vehicles[i], dmg.profile) : [];
  const members = dmg.profile ? memberDamage(sc.vehicles[i], dmg.profile, out.detail?.samples.map((s) => ({ t: s.t, crush: s.crush?.[i] })), out.post?.roofHits.filter((h) => h.vehicle === i)) : [];
  const late = (out.stages ?? []).slice(1).filter((s) => s.energy[0] + s.energy[1] >= 1000);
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
      {off.length > 0 && (
        <div data-testid="forces-loose">
          <b>Odpadło</b>
          <ul className="loose-list">
            {off.map((p) => (
              <li key={p.key}>
                {p.name}: po {Math.round(p.t * 1000)} ms, {p.by === 'press' ? 'nacisk' : 'szarpnięcie'} {kN(p.force)}
              </li>
            ))}
          </ul>
          <p className="muted small">Mocowania o typowej wytrzymałości, nie dane tego modelu. Odpadłe części nie zmieniają ruchu aut w obliczeniach.</p>
        </div>
      )}
      {hanging && (
        <p data-testid="forces-hanging">Tłumik: po {Math.round(hanging.t * 1000)} ms puściły gumowe wieszaki, wisi na rurze i trze o jezdnię.</p>
      )}
      {members.length > 0 && (
        <div data-testid="forces-members">
          <b>Co ustąpiło pod blachą, po kolei</b>
          <ol className="loose-list">
            {members.map((m) => (
              <li key={m.key}>
                {m.name}: {memberText(m)}
                {m.t !== null ? (m.t < 1 ? `, od ${Math.round(m.t * 1000)} ms` : `, po ${m.t.toFixed(1).replace('.', ',')} s`) : late.length ? ', w kolejnym uderzeniu' : ''}
              </li>
            ))}
          </ol>
          <p className="muted small">Ocena dla typowego układu auta, nie dane tego modelu.</p>
        </div>
      )}
      {dents.map((d) => (
        <p key={`d${d.t}`} data-testid="forces-dent">
          Uderzenie w {sc.obstacles?.[d.obstacle] ? OBJECT_ACC[sc.obstacles[d.obstacle].kind] : 'obiekt przy drodze'}: wgniecenie do {Math.round(d.depth * 100)} cm, prędkość zmieniła się o {Math.round(d.dv * 3.6)} km/h, zgniot auta pochłonął {(d.energy / 1000).toFixed(d.energy < 9500 ? 1 : 0).replace('.', ',')} kJ.
        </p>
      ))}
      {late.map((s) => (
        <p key={s.t}>
          Kolejne uderzenie po {s.t.toFixed(1).replace('.', ',')} s: prędkość tego auta zmieniła się o {Math.round(s.dv[i] * 3.6)} km/h, zgniot pochłonął {(s.energy[i] / 1000).toFixed(s.energy[i] < 9500 ? 1 : 0).replace('.', ',')} kJ.
        </p>
      ))}
      <HeightNote out={out} i={i} />
    </div>
  );
}
