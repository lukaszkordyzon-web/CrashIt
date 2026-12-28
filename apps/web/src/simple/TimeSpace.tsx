import { type Marginal } from '@crashit/cem-solver';
import { approachCurve, type BrakeProgram, clearDistance, timeSpace, type TimeSpaceResult } from '@crashit/physics-core';
import { useState } from 'react';
import { VEH_COLORS } from '../colors';
import { NumberInput } from '../components/fields';
import { useStill } from '../store';
import { DEFAULT_ANALYSIS, gradeAlong, headingOf, skidBeforeOf, SURFACES, vehicleName } from './case';

const kmh = (v: number) => Math.round(v * 3.6);

/** Time–space analysis: where the danger arose, stopping distances, and whether the collision was avoidable. */
export function TimeSpacePanel({ marg }: { marg: (key: string) => Marginal | undefined }) {
  const { built, caseData, updateCaseMeta } = useStill();
  if (!built) return null;
  const { scenario: sc, outcome: out } = built;
  const an = caseData.analysis ?? DEFAULT_ANALYSIS;
  const setAn = (fn: (a: typeof an) => void) =>
    updateCaseMeta((c) => {
      const a = structuredClone(c.analysis ?? DEFAULT_ANALYSIS);
      fn(a);
      c.analysis = a;
    });
  const mu = sc.values.muRoad;
  const peak = SURFACES[caseData.surface].peak;
  const speedOf = (i: number) => marg(i === 0 ? 'v1' : 'v2')?.q50 ?? sc.values[i === 0 ? 'v1' : 'v2'];

  const rows = caseData.vehicles.map((cv, i) => {
    const vImp = speedOf(i);
    if (cv.stationary && vImp < 0.6) return null;
    const skid = skidBeforeOf(cv);
    // marks mean the wheels were braking; without braking assume an ABS emergency stop for the what-if variants
    const share = cv.braking === 'abs' || (cv.braking === 'none' && skid <= 0) ? 0.93 * peak : 1;
    const program: BrakeProgram = { tReact: an.tReact, tBuild: an.tBuild, decel: Math.max(0.5, share * mu * 9.81 + 9.81 * gradeAlong(caseData, headingOf(caseData, caseData.vehicles.indexOf(cv)) ?? 0)) };
    const lim = an.limit[i];
    const res = timeSpace({ vImpact: vImp, skid, program, tDanger: an.tDanger[i] ?? undefined, vLimit: lim ? lim / 3.6 : undefined });
    const j = 1 - i;
    const clear = clearDistance(out.poi[i], sc.vehicles[i].width, out.poi[j], sc.vehicles[j].length, sc.vehicles[j].width);
    return { i, cv, res, skid, program, otherSpeed: speedOf(j), clear };
  });

  return (
    <section className="timespace" data-testid="timespace">
      <h3>Analiza czasowo-przestrzenna</h3>
      <p className="muted small">
        Czy kierowca miał gdzie się zatrzymać od chwili, gdy zagrożenie stało się rozpoznawalne? Reakcja przy stałej prędkości, potem narastanie opóźnienia i hamowanie pełne. Założenia
        nie zmieniają rekonstrukcji — przyjmij je zgodnie z okolicznościami (np. czas reakcji wg opinii biegłego).
      </p>
      <div className="row wrap ts-inputs">
        <NumberInput label="czas reakcji" unit="s" value={an.tReact} step={0.1} min={0.3} max={3} onChange={(v) => setAn((a) => void (a.tReact = v))} />
        <NumberInput label="narastanie opóźnienia" unit="s" value={an.tBuild} step={0.05} min={0} max={0.6} onChange={(v) => setAn((a) => void (a.tBuild = v))} />
      </div>
      <div className="ts-cards">
        {rows.map((r) =>
          r ? (
            <div key={r.i} className="ts-card" style={{ borderColor: VEH_COLORS[r.i] }} data-testid={`ts${r.i}`}>
              <div className="hero-name">
                <i className="sw" style={{ background: VEH_COLORS[r.i] }} /> P{r.i + 1} · {vehicleName(r.cv, r.i)}
              </div>
              <div className="row wrap ts-inputs">
                <NumberInput
                  label="prędkość dozwolona"
                  unit="km/h"
                  value={an.limit[r.i] ?? 0}
                  step={10}
                  min={0}
                  max={200}
                  title="0 = bez porównania"
                  onChange={(v) => setAn((a) => void (a.limit[r.i] = v > 0 ? v : null))}
                />
                <NumberInput
                  label="zagrożenie przed zderzeniem"
                  unit="s"
                  value={an.tDanger[r.i] ?? 0}
                  step={0.1}
                  min={0}
                  max={10}
                  title="0 = początek reakcji wynikający ze śladów hamowania"
                  onChange={(v) => setAn((a) => void (a.tDanger[r.i] = v > 0 ? v : null))}
                />
              </div>
              {r.res ? (
                <TimeSpaceResultView r={r.res} i={r.i} otherSpeed={r.otherSpeed} clear={r.clear} fromMarks={an.tDanger[r.i] === null} />
              ) : (
                <p className="muted small">
                  Brak śladów hamowania — kierowca nie zareagował albo nie wiadomo kiedy. Podaj, ile sekund przed zderzeniem zagrożenie było rozpoznawalne (np. z czasu wjazdu drugiego pojazdu
                  na skrzyżowanie lub z nagrania).
                </p>
              )}
            </div>
          ) : null,
        )}
      </div>
    </section>
  );
}

function TimeSpaceResultView({ r, i, otherSpeed, clear, fromMarks }: { r: TimeSpaceResult; i: number; otherSpeed: number; clear: number | null; fromMarks: boolean }) {
  const a = r.actualSpeed;
  const L = r.atLimit;
  const other = `P${2 - i}`;
  let temporal: string | null = null;
  if (L && !L.stops && Number.isFinite(L.delay) && clear !== null && otherSpeed > 0.5) {
    const d = otherSpeed * L.delay;
    temporal =
      d >= clear
        ? `dojechałby ${L.delay.toFixed(2)} s później — ${other} przejechałby w tym czasie ${d.toFixed(1)} m i opuściłby jego pas (potrzeba ok. ${clear.toFixed(1)} m): zderzenie czasowo do uniknięcia`
        : `dojechałby ${L.delay.toFixed(2)} s później — ${other} przejechałby tylko ${d.toFixed(1)} m z ok. ${clear.toFixed(1)} m potrzebnych do opuszczenia pasa: zderzenie nie do uniknięcia czasowo`;
  }
  return (
    <>
      <table className="tbl ts-tbl">
        <tbody>
          <tr>
            <td>prędkość przed reakcją</td>
            <td>{kmh(r.v0)} km/h</td>
          </tr>
          <tr>
            <td>{fromMarks ? 'początek reakcji (ze śladów)' : 'zagrożenie rozpoznawalne'}</td>
            <td>
              {r.tDanger.toFixed(2)} s i {r.sDanger.toFixed(1)} m przed miejscem zderzenia
            </td>
          </tr>
          <tr>
            <td>droga zatrzymania przy {kmh(r.v0)} km/h</td>
            <td>{a.stop.toFixed(1)} m</td>
          </tr>
          {!fromMarks && (
            <tr data-testid={`ts-actual${i}`}>
              <td>reakcja od tej chwili, prędkość rzeczywista</td>
              <td>{a.stops ? `zatrzymałby się ${a.margin.toFixed(1)} m przed miejscem zderzenia` : `uderzyłby z prędkością ok. ${kmh(a.vAtCollision)} km/h`}</td>
            </tr>
          )}
          {L && (
            <tr className="strong" data-testid={`ts-limit${i}`}>
              <td>przy prędkości dozwolonej {kmh(L.v)} km/h</td>
              <td>
                {L.stops
                  ? `zatrzymałby się ${L.margin.toFixed(1)} m przed miejscem zderzenia — zderzenie przestrzennie do uniknięcia`
                  : `nie zatrzymałby się (droga zatrzymania ${L.stop.toFixed(1)} m), uderzyłby z ok. ${kmh(L.vAtCollision)} km/h`}
                {temporal && (
                  <>
                    <br />
                    {temporal}
                  </>
                )}
              </td>
            </tr>
          )}
          <tr>
            <td>największa prędkość pozwalająca zatrzymać się przed miejscem zderzenia</td>
            <td>{kmh(r.vAvoid)} km/h</td>
          </tr>
        </tbody>
      </table>
      <DistanceTimeChart r={r} i={i} />
    </>
  );
}

/** Distance still to go to the collision point over time from the danger: actual run and the permitted-speed variant. */
function DistanceTimeChart({ r, i }: { r: TimeSpaceResult; i: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const series = [
    { key: 'act', label: `rzeczywisty przebieg (${kmh(r.v0)} km/h)`, pts: approachCurve(r.v0, r.sDanger, r.program), dash: undefined as string | undefined },
    ...(r.atLimit ? [{ key: 'lim', label: `przy ${kmh(r.atLimit.v)} km/h`, pts: approachCurve(r.atLimit.v, r.sDanger, r.program), dash: '5 4' }] : []),
  ];
  const W = 340;
  const H = 170;
  const m = { l: 36, r: 10, t: 10, b: 28 };
  const tMax = Math.max(...series.map((s) => s.pts[s.pts.length - 1].t), 0.1);
  const dMax = r.sDanger;
  const X = (t: number) => m.l + ((W - m.l - m.r) * t) / tMax;
  const Y = (d: number) => m.t + (H - m.t - m.b) * (1 - d / dMax);
  const tickT = niceTicks(tMax);
  const tickD = niceTicks(dMax);
  const at = (pts: Array<{ t: number; d: number }>, t: number) => {
    if (t > pts[pts.length - 1].t) return null;
    const k = pts.findIndex((p) => p.t >= t);
    return k <= 0 ? pts[0].d : pts[k - 1].d + ((pts[k].d - pts[k - 1].d) * (t - pts[k - 1].t)) / (pts[k].t - pts[k - 1].t || 1);
  };
  return (
    <figure className="ts-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label="Wykres drogi do miejsca zderzenia w funkcji czasu"
        onMouseMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          const t = (((e.clientX - b.left) / b.width) * W - m.l) / (W - m.l - m.r);
          setHover(t >= 0 && t <= 1 ? t * tMax : null);
        }}
        onMouseLeave={() => setHover(null)}
      >
        {tickD.map((d) => (
          <g key={`d${d}`}>
            <line x1={m.l} x2={W - m.r} y1={Y(d)} y2={Y(d)} className="grid" />
            <text x={m.l - 4} y={Y(d) + 3} textAnchor="end" className="axis">
              {d}
            </text>
          </g>
        ))}
        {tickT.map((t) => (
          <text key={`t${t}`} x={X(t)} y={H - m.b + 12} textAnchor="middle" className="axis">
            {t}
          </text>
        ))}
        <text x={W - m.r} y={H - 4} textAnchor="end" className="axis">
          czas od zagrożenia [s]
        </text>
        <text x={m.l} y={m.t - 2} className="axis">
          do miejsca zderzenia [m]
        </text>
        {/* end of the reaction: the brakes begin to act */}
        <line x1={X(r.program.tReact)} x2={X(r.program.tReact)} y1={m.t} y2={H - m.b} className="marker" />
        {series.map((s) => (
          <polyline
            key={s.key}
            points={s.pts.map((p) => `${X(p.t)},${Y(p.d)}`).join(' ')}
            fill="none"
            stroke={VEH_COLORS[i]}
            strokeWidth={2}
            strokeDasharray={s.dash}
            strokeLinejoin="round"
          />
        ))}
        {hover !== null && (
          <g>
            <line x1={X(hover)} x2={X(hover)} y1={m.t} y2={H - m.b} className="crosshair" />
            {series.map((s) => {
              const d = at(s.pts, hover);
              return d === null ? null : <circle key={s.key} cx={X(hover)} cy={Y(d)} r={4} fill={VEH_COLORS[i]} stroke="var(--surface-1)" strokeWidth={2} />;
            })}
          </g>
        )}
      </svg>
      <figcaption className="small">
        {series.map((s) => (
          <span key={s.key} className="legend-item">
            <svg width="22" height="8" aria-hidden="true">
              <line x1="1" x2="21" y1="4" y2="4" stroke={VEH_COLORS[i]} strokeWidth={2} strokeDasharray={s.dash} />
            </svg>{' '}
            {s.label}
            {hover !== null && (() => {
              const d = at(s.pts, hover);
              return d === null ? ' — zatrzymany' : `: ${d.toFixed(1)} m`;
            })()}
          </span>
        ))}
        <span className="legend-item muted">| pionowa kreska: koniec reakcji ({r.program.tReact.toFixed(1)} s)</span>
      </figcaption>
    </figure>
  );
}

function niceTicks(max: number): number[] {
  const raw = max / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw) ?? raw;
  const res: number[] = [];
  for (let v = 0; v <= max + 1e-9; v += step) res.push(+v.toFixed(6));
  return res;
}
