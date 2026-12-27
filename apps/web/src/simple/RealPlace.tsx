import type { Obstacle } from '@crashit/physics-core';
import { useState } from 'react';
import { localToLonLat } from '../map/geo';
import { fetchTerrain, orthoKindAt, OVERLAYS, type OverlayKind } from '../map/geoportal';
import { useBaseSource, useOverlay } from '../map/useTiles';
import { useApp } from '../store';
import { useUi } from '../store-extra';
import type { SimpleCase } from './case';
import { fitAll, fittable } from '../map/photo';
import { fetchOsm, osmToRoads } from './osm';
import { fetchSurround, type Surround, surroundOffset, terrainSlope } from './surround';

const WORDS = ['wschód', 'północny wschód', 'północ', 'północny zachód', 'zachód', 'południowy zachód', 'południe', 'południowy wschód'];
const word = (dir: number) => WORDS[((Math.round(dir / (Math.PI / 4)) % 8) + 8) % 8];
/** Trees and posts this close to the scene can matter for the run-out [m]. */
const NEAR = 45;

const sceneCentre = (c: SimpleCase) => {
  const p = c.impact ?? c.vehicles.find((v) => v.rest)?.rest;
  return p ? { x: p.x, y: p.y } : useUi.getState().mapCenter;
};

/** Loads the real place: orthophoto and terrain from Geoportal, buildings / trees / lamps from OpenStreetMap. */
export function RealPlace() {
  const { caseData, updateCase } = useApp();
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<Array<{ ok: boolean; text: string }>>([]);
  const base = useBaseSource(caseData.basemap, caseData.site);
  const s = caseData.surround;
  const off = s ? surroundOffset(s, caseData.site) : null;

  const load = async () => {
    setBusy(true);
    setLog([]);
    const note = (ok: boolean, text: string) => setLog((l) => [...l, { ok, text }]);
    const site = { ...caseData.site };
    const c = sceneCentre(caseData);
    const at = localToLonLat(site, c.x, c.y);
    // roads drawn by hand stay as they are
    const wantRoads = !(caseData.roads ?? []).some((r) => r.src !== 'osm');
    const jobs = await Promise.allSettled([
      orthoKindAt(site).then((k) => {
        updateCase((q) => void (q.basemap = 'ortho'));
        note(true, `Ortofotomapa ${k === 'HighResolution' ? 'wysokiej rozdzielczości' : 'standardowa'}`);
      }),
      fetchTerrain(site, c).then((t) => {
        note(true, 'Ukształtowanie terenu');
        return t;
      }),
      fetchSurround(site, at).then((r) => {
        note(true, `Budynki: ${r.buildings.length}, drzewa: ${r.trees.length}, latarnie: ${r.lamps.length}`);
        return r;
      }),
      wantRoads
        ? fetchOsm(at.lat, at.lon, 200).then((ways) => {
            const roads = osmToRoads(ways, site, c, 200, 'auto');
            const now = useApp.getState().caseData.site;
            if (roads.length && now.lat === site.lat && now.lon === site.lon) updateCase((q) => void (q.roads = roads));
            note(true, `Drogi: ${roads.length}`);
          })
        : Promise.resolve(),
    ]);
    const [o, t, b, r] = jobs;
    if (o.status === 'rejected') note(false, 'Ortofotomapa: brak odpowiedzi Geoportalu');
    if (t.status === 'rejected') note(false, 'Teren: brak odpowiedzi usługi wysokości');
    if (b.status === 'rejected') note(false, 'Budynki i drzewa: brak odpowiedzi OpenStreetMap');
    if (r.status === 'rejected') note(false, 'Drogi: brak odpowiedzi OpenStreetMap');
    if (t.status === 'fulfilled' || b.status === 'fulfilled')
      updateCase((q) => {
        // the user moved to another place in the meantime
        if (q.site.lat !== site.lat || q.site.lon !== site.lon) return;
        const old = q.surround && surroundOffset(q.surround, site) && q.surround.site.lat === site.lat && q.surround.site.lon === site.lon ? q.surround : null;
        const next: Surround = b.status === 'fulfilled' ? { ...b.value } : { site: { lat: site.lat, lon: site.lon }, buildings: [], trees: [], lamps: [], ...(old ?? {}) };
        const terrain = t.status === 'fulfilled' ? t.value : old?.terrain;
        if (terrain) next.terrain = terrain;
        q.surround = next;
      });
    setBusy(false);
  };

  const [fit, setFit] = useState({ busy: false, text: '' });
  const slope = s?.terrain && off ? terrainSlope(s.terrain) : null;
  const sameSlope = slope && caseData.slope && Math.abs(caseData.slope.grade - slope.grade) < 0.05 && Math.abs(caseData.slope.dir - slope.dir) < 0.01;
  const cand: Obstacle[] = [];
  if (s && off) {
    const c = sceneCentre(caseData);
    for (const [list, kind] of [
      [s.trees, 'tree'],
      [s.lamps, 'lamp'],
    ] as const)
      for (const p of list) {
        const a = { x: p.x + off.x, y: p.y + off.y };
        if (Math.hypot(a.x - c.x, a.y - c.y) < NEAR && !(caseData.obstacles ?? []).some((q) => Math.hypot(q.a.x - a.x, q.a.y - a.y) < 1)) cand.push({ kind, a });
      }
  }
  return (
    <section className="card" data-testid="real-place">
      <b className="card-title">Prawdziwe otoczenie</b>
      <p className="muted small">Jednym kliknięciem: zdjęcie lotnicze, drogi, spadek terenu, budynki i drzewa (Geoportal, OpenStreetMap; Polska).</p>
      <button className="primary" onClick={load} disabled={busy} data-testid="real-load">
        {busy ? 'Pobieram…' : s && off ? 'Pobierz ponownie' : 'Wczytaj otoczenie'}
      </button>
      {log.length > 0 && (
        <ul className="small real-log" data-testid="real-log">
          {log.map((l) => (
            <li key={l.text} className={l.ok ? '' : 'warn'}>
              {l.text}
            </li>
          ))}
        </ul>
      )}
      {(base.error || log.some((l) => !l.ok)) && (
        <p className="small warn">Część danych nie dotarła. Wersja na claude.ai nie może łączyć się z serwerami map; użyj wersji Streamlit albo uruchomionej lokalnie, najlepiej z polskiego adresu.</p>
      )}
      {s && !off && <p className="small warn">Wczytane otoczenie dotyczy innego miejsca. Pobierz je ponownie.</p>}
      {slope && (
        <div className="row wrap">
          <span className="small">
            Spadek z modelu terenu: <b>{slope.grade.toFixed(1).replace('.', ',')}%</b>
            {slope.grade >= 0.3 ? `, wznosi się na ${word(slope.dir)}` : ' (teren płaski)'}
            {slope.rms > 0.25 ? '. Teren jest nierówny (skarpa lub nasyp), więc sprawdź tę wartość.' : ''}
          </span>
          {slope.grade >= 0.3 && !sameSlope && (
            <button onClick={() => updateCase((c) => void (c.slope = { grade: slope.grade, dir: slope.dir }))} data-testid="real-slope">
              Przyjmij do obliczeń
            </button>
          )}
          {sameSlope && <span className="small muted">przyjęty do obliczeń</span>}
        </div>
      )}
      {fittable(caseData.roads) > 0 && s && off && (
        <div className="row wrap">
          <span className="small">Drogi z mapy mają typową szerokość i bywają przesunięte.</span>
          <button
            disabled={fit.busy}
            onClick={async () => {
              setFit({ busy: true, text: '' });
              setFit({ busy: false, text: (await fitAll()).text });
            }}
            data-testid="real-fit"
          >
            {fit.busy ? 'Czytam zdjęcie…' : 'Dopasuj drogi do zdjęcia'}
          </button>
        </div>
      )}
      {fit.text && <p className="small">{fit.text}</p>}
      {cand.length > 0 && (
        <div className="row wrap">
          <span className="small">Drzewa i latarnie do {NEAR} m od zdarzenia: {cand.length}. Na razie są tylko widoczne.</span>
          <button onClick={() => updateCase((c) => void (c.obstacles = [...(c.obstacles ?? []), ...cand]))} data-testid="real-obstacles">
            Dodaj jako przeszkody
          </button>
        </div>
      )}
      {(s || log.length > 0) && <p className="muted small">
        Ortofotomapa może być starsza lub nowsza niż zdarzenie. Położenie drzew i latarni w OpenStreetMap bywa przesunięte o 1–2 m, a wysokość części budynków jest szacowana. Wymiary ważne dla opinii potwierdź pomiarem. Dane dróg i budynków: © współtwórcy OpenStreetMap (ODbL).
      </p>}
    </section>
  );
}

/** Survey overlays for tracing road edges on the photo. */
export function OverlayPicker() {
  const { overlay, setOverlay } = useUi();
  const { error } = useOverlay(overlay);
  return (
    <div className="field" data-testid="overlay-picker">
      <span>Nakładka z Geoportalu</span>
      <div className="chips">
        {([null, 'bdot500', 'egib'] as Array<OverlayKind | null>).map((k) => (
          <button key={k ?? 'none'} className={`chip ${overlay === k ? 'on' : ''}`} title={k ? OVERLAYS[k].hint : undefined} onClick={() => setOverlay(k)} data-testid={`overlay-${k ?? 'none'}`}>
            {k ? OVERLAYS[k].label : 'Brak'}
          </button>
        ))}
      </div>
      {overlay && <span className="muted small">{error ? `Nakładka niedostępna (${error}).` : `${OVERLAYS[overlay].hint}. Przybliż mapę, żeby zobaczyć szczegóły.`}</span>}
    </div>
  );
}
