import { useEffect, useRef, useState } from 'react';
import { useApp } from '../store';
import { type LiveRow, useUi } from '../store-extra';

const fmtKey: Record<string, (v: number) => string> = {
  v1: (v) => `v₁ ${(v * 3.6).toFixed(1).padStart(5)} km/h`,
  v2: (v) => `v₂ ${(v * 3.6).toFixed(1).padStart(5)} km/h`,
  impactDx: (v) => `Δx ${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}`,
  impactDy: (v) => `Δy ${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}`,
  psi1Off: (v) => `ψ₁ ${v >= 0 ? '+' : '−'}${Math.abs((v * 180) / Math.PI).toFixed(1)}°`,
  psi2Off: (v) => `ψ₂ ${v >= 0 ? '+' : '−'}${Math.abs((v * 180) / Math.PI).toFixed(1)}°`,
  contactAngle: (v) => `φc ${((v * 180) / Math.PI).toFixed(1)}°`,
  e: (v) => `e ${v.toFixed(2)}`,
  muC: (v) => `μc ${v.toFixed(2)}`,
  muRoad: (v) => `μ ${v.toFixed(2)}`,
};
const STATUS = ['OK', 'brak kontaktu', 'zakleszczenie', 'nie zatrzymał się'];

/**
 * Live view of the search: the simulations streaming past as they are computed — parameters tried, where the cars
 * ended up, the misfit J — with the running counters on top.
 */
export function LiveLog() {
  const rows = useUi((s) => s.live);
  const built = useApp((s) => s.built);
  const keys: string[] = built?.scenario.unknowns.map((u) => u.key as string) ?? [];
  const solver = useApp((s) => s.solver);
  const [shown, setShown] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  // reveal the rows one by one (a batch arrives at once), catching up when far behind
  useEffect(() => {
    if (shown >= rows.length) {
      if (shown > rows.length) setShown(rows.length);
      return;
    }
    const lag = rows.length - shown;
    const id = setTimeout(() => setShown((n) => Math.min(rows.length, n + (lag > 40 ? Math.ceil(lag / 8) : 1))), lag > 40 ? 16 : 45);
    return () => clearTimeout(id);
  }, [rows.length, shown]);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [shown]);
  const vis = rows.slice(Math.max(0, shown - 60), shown);
  const last = solver.history[solver.history.length - 1];
  const rate = solver.elapsed > 0 && last ? last.evaluations / solver.elapsed : 0;
  const mean = (k: string) => {
    const i = keys.indexOf(k);
    return last && i >= 0 ? last.eliteMean[i] : null;
  };
  const v1 = mean('v1');
  const v2 = mean('v2');
  const line = (r: LiveRow, k: number) => (
    <div key={`${r.iter}-${r.n}-${k}`} className={`live-row ${r.best ? 'best' : ''} ${r.status ? 'bad' : ''}`}>
      <span className="it">it{String(r.iter + 1).padStart(2, '0')}·{String(r.n).padStart(3, '0')}</span>
      {r.x.slice(0, 2).map((v, j) => (
        <span key={j} className={`k-${keys[j]}`}>
          {(fmtKey[keys[j]] ?? ((x: number) => x.toFixed(2)))(v)}
        </span>
      ))}
      <span className="j">{r.status ? STATUS[r.status] ?? 'błąd' : `J ${r.J > 999 ? '>999' : r.J.toFixed(1).padStart(5)}`}</span>
      {r.best && <span className="tag">★</span>}
      {r.x.slice(2).map((v, j) => (
        <span key={j + 2} className={`k-${keys[j + 2]}`}>
          {(fmtKey[keys[j + 2]] ?? ((x: number) => x.toFixed(2)))(v)}
        </span>
      ))}
      <span className="arrow">→</span>
      <span>
        P1 ({r.rest[0].x.toFixed(1)}, {r.rest[0].y.toFixed(1)}) P2 ({r.rest[1].x.toFixed(1)}, {r.rest[1].y.toFixed(1)})
      </span>
      <span>E {(r.edef / 1000).toFixed(0)} kJ</span>
    </div>
  );
  return (
    <div className="live" data-testid="live-log">
      <div className="live-head">
        <span>
          <b>{(last?.evaluations ?? 0).toLocaleString('pl')}</b> symulacji
        </span>
        <span>
          <b>{Math.round(rate).toLocaleString('pl')}</b> /s
        </span>
        <span>
          iteracja <b>{last ? last.iter + 1 : 0}</b>
        </span>
        <span>
          najlepsze J <b>{last ? last.bestJ.toFixed(2) : '—'}</b>
        </span>
        {v1 !== null && v2 !== null && (
          <span>
            bieżąca ocena: P1 <b>{(v1 * 3.6).toFixed(0)}</b> · P2 <b>{(v2 * 3.6).toFixed(0)}</b> km/h
          </span>
        )}
      </div>
      <div className="live-body" ref={box}>
        {vis.map(line)}
        {solver.running && <div className="live-row cursor">▍</div>}
      </div>
    </div>
  );
}
