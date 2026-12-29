import type { Obstacle } from '@crashit/physics-core';
import { useState } from 'react';
import { placeName } from '../map/geo';
import { fetchTerrain, orthoKindAt, OVERLAYS, type OverlayKind } from '../map/geoportal';
import { useBaseSource, useOverlay } from '../map/useTiles';
import { useApp, useStill } from '../store';
import { useUi } from '../store-extra';
import type { SimpleCase } from './case';
import { fitAll, fittable } from '../map/photo';
import { clipToBox, fetchOsmBox, osmToRoadsBox, selectWays, skippedText } from './osm';
import { anchorAt, AREA_MAX, areaOf, type Box, centreOf, coordLabel, FAR, inBox, moveBox } from './place';
import { fetchSurround, type Surround, surroundOffset, terrainSlope, tidySurround } from './surround';

const km = (v: number) => (v / 1000).toFixed(1).replace('.', ',');
const size = (w: number, h: number) => (Math.max(w, h) > 2000 ? `${km(w)} × ${km(h)} km` : `${Math.round(w)} × ${Math.round(h)} m`);
const WORDS = ['wschód', 'północny wschód', 'północ', 'północny zachód', 'zachód', 'południowy zachód', 'południe', 'południowy wschód'];
const word = (dir: number) => WORDS[((Math.round(dir / (Math.PI / 4)) % 8) + 8) % 8];
/** Trees and posts this close to the scene can matter for the run-out [m]. */
const NEAR = 45;

/** The scene, if it lies within the area; otherwise the middle of the area. */
const sceneIn = (c: SimpleCase, b: Box) => {
  const p = c.impact ?? c.vehicles.find((v) => v.rest)?.rest;
  return p && inBox(b, p) ? { x: p.x, y: p.y } : centreOf(b);
};
/** Farther from the place of the case than this, loading moves the place to the middle of the map [m]. */
const MOVED = 100;

/** The middle of the visible map becomes the place of the case. The map does not move on the screen. */
export async function placeAtView() {
  const { mapView: v, mapCenter: m } = useUi.getState();
  const st = useApp.getState();
  // the view keeps its position over the ground in the new coordinates
  const q = structuredClone(st.caseData);
  const d = anchorAt(q, m, '');
  const c0 = { x: m.x + d.x, y: m.y + d.y };
  if (d.x || d.y) useUi.setState({ nextView: { cx: c0.x, cy: c0.y, k: v.k }, mapView: { ...moveBox(v, d), k: v.k }, mapCenter: c0 });
  st.updateCase((c) => void anchorAt(c, m, coordLabel(q.site)));
  const { site } = useApp.getState().caseData;
  const name = await placeName(site);
  const now = useApp.getState();
  if (name && now.caseData.site.lat === site.lat && now.caseData.site.lon === site.lon) now.updateCaseMeta((c) => void (c.site.label = name));
}

/** Loads what is on the screen: orthophoto and terrain from Geoportal, roads / buildings / trees / lamps from OpenStreetMap. */
export async function loadPlace() {
  useUi.setState({ real: { busy: true, log: [] } });
  const no = useApp.getState().caseNo;
  const note = (ok: boolean, text: string) => useApp.getState().caseNo === no && useUi.setState((u) => ({ real: { ...u.real, log: [...u.real.log, { ok, text }] } }));
  const { updateCase } = useApp.getState();
  // what is on the screen is what gets loaded, wherever the case was before
  const m = useUi.getState().mapCenter;
  if (Math.hypot(m.x, m.y) > MOVED || /\(przykład\)/.test(useApp.getState().caseData.site.label ?? '')) void placeAtView();
  const { caseData: cd, caseNo } = useApp.getState();
  const { box, w, h } = areaOf(useUi.getState().mapView);
  const site = { lat: cd.site.lat, lon: cd.site.lon };
  // roads go on past the edge of the screen: cut off at it, they would end in the middle of the map after the first move
  const grow = Math.max(60, 0.3 * Math.max(w, h));
  const wide: Box = { x0: box.x0 - grow, y0: box.y0 - grow, x1: box.x1 + grow, y1: box.y1 + grow };
  const same = () => {
    const now = useApp.getState();
    return now.caseNo === caseNo && now.caseData.site.lat === site.lat && now.caseData.site.lon === site.lon;
  };
  // roads drawn by hand in this area stay as they are
  const own = (cd.roads ?? []).filter((r) => r.src !== 'osm' && r.strips.some((s) => clipToBox(s.pts, box).length > 0)).length;
  const jobs = await Promise.allSettled([
    orthoKindAt(site).then((k) => {
      if (same()) updateCase((q) => void (q.basemap = 'ortho'));
      note(true, `Ortofotomapa ${k === 'HighResolution' ? 'wysokiej rozdzielczości' : 'standardowa'}`);
    }),
    fetchTerrain(site, sceneIn(cd, box), Math.max(w, h) / 2).then((t) => {
      note(true, 'Ukształtowanie terenu');
      return t;
    }),
    fetchSurround(site, box).then((r) => {
      note(true, `Budynki: ${r.buildings.length}, drzewa: ${r.trees.length}, latarnie: ${r.lamps.length}`);
      return r;
    }),
    own
      ? Promise.resolve(void note(true, `Drogi: bez zmian (narysowane ręcznie: ${own})`))
      : fetchOsmBox(site, wide).then((ways) => {
          const roads = osmToRoadsBox(ways, site, wide);
          if (same()) updateCase((q) => void (q.roads = [...(q.roads ?? []).filter((r) => r.src !== 'osm'), ...roads]));
          note(true, `Drogi: ${roads.length}.${skippedText(selectWays(ways, site, centreOf(wide)).skipped)}`);
        }),
  ]);
  const [o, t, b, r] = jobs;
  if (o.status === 'rejected') note(false, 'Ortofotomapa: brak odpowiedzi Geoportalu');
  if (t.status === 'rejected') note(false, 'Teren: brak odpowiedzi usługi wysokości');
  if (b.status === 'rejected') note(false, 'Budynki i drzewa: brak odpowiedzi OpenStreetMap');
  if (r.status === 'rejected') note(false, 'Drogi: brak odpowiedzi OpenStreetMap');
  if ((t.status === 'fulfilled' || b.status === 'fulfilled') && same())
    updateCase((q) => {
      const old = q.surround && surroundOffset(q.surround, site) && q.surround.site.lat === site.lat && q.surround.site.lon === site.lon ? q.surround : null;
      const next: Surround = b.status === 'fulfilled' ? { ...b.value } : { site: { lat: site.lat, lon: site.lon }, buildings: [], trees: [], lamps: [], ...(old ?? {}) };
      const terrain = t.status === 'fulfilled' ? t.value : old?.terrain;
      if (terrain) next.terrain = terrain;
      q.surround = tidySurround(next, q.roads);
    });
  if (useApp.getState().caseNo === no) useUi.setState((u) => ({ real: { ...u.real, busy: false } }));
}

/** What was loaded from the map, and what follows from it. */
export function RealPlace() {
  const { caseData, updateCase } = useStill();
  const area = areaOf(useUi((u) => u.mapView));
  const { busy, log } = useUi((u) => u.real);
  const base = useBaseSource(caseData.basemap, caseData.site);
  const s = caseData.surround;
  const off = s ? surroundOffset(s, caseData.site) : null;

  const [fit, setFit] = useState({ busy: false, text: '' });
  const slope = s?.terrain && off ? terrainSlope(s.terrain) : null;
  const sameSlope = slope && caseData.slope && Math.abs(caseData.slope.grade - slope.grade) < 0.05 && Math.abs(caseData.slope.dir - slope.dir) < 0.01;
  const cand: Obstacle[] = [];
  if (s && off) {
    const c = sceneIn(caseData, { x0: -FAR, x1: FAR, y0: -FAR, y1: FAR });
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
      <b className="card-title">Wczytywanie z mapy</b>
      <p className="muted small">Zdjęcie lotnicze, drogi, spadek terenu, budynki i drzewa z obszaru widocznego na mapie (Geoportal, OpenStreetMap; Polska).</p>
      <p className={`small ${area.tooBig ? 'warn' : ''}`} data-testid="real-area">
        {area.tooBig
          ? `Widać ${size(area.w, area.h)}. Przybliż mapę: naraz wczytuję najwyżej ${AREA_MAX} m.`
          : `Wczytam ${size(area.w, area.h)}${area.widened ? ' wokół środka mapy' : ', czyli to, co widać'}.`}
      </p>
      <button onClick={() => void loadPlace()} disabled={busy || area.tooBig} data-testid="real-load">
        {busy ? 'Pobieram…' : s ? 'Wczytaj ponownie widoczny obszar' : 'Wczytaj widoczny obszar'}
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
