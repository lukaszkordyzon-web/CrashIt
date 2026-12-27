import type { Vec2 } from '@crashit/physics-core';
import { makeRoad, onStrip, polyLen, type Road } from '../simple/roads';
import { useApp } from '../store';
import { useUi } from '../store-extra';
import { type Site, tilesFor } from './geo';
import { orthoKindAt, orthoSource } from './geoportal';
import { controlPoints, fitRoad, type Raster, type Trace, traceRoad } from './trace';

const RES = 0.2;
let last: { key: string; img: Promise<Raster> } | null = null;

/** Orthophoto (Geoportal) of the square around c, resampled to local metres. */
export function loadPhoto(site: Site, c: Vec2, half: number): Promise<Raster> {
  const key = [site.lat, site.lon, Math.round(c.x), Math.round(c.y), half].join();
  if (last?.key === key) return last.img;
  const img = read(site, c, half);
  last = { key, img };
  img.catch(() => last?.img === img && (last = null));
  return img;
}
async function read(site: Site, c: Vec2, half: number): Promise<Raster> {
  const src = orthoSource(await orthoKindAt(site));
  const b = { x0: c.x - half, x1: c.x + half, y0: c.y - half, y1: c.y + half };
  const n = Math.round((2 * half) / RES);
  const cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  let got = 0;
  await Promise.all(
    tilesFor(site, src, b, 1 / RES).map(async (t) => {
      const res = await fetch(t.url, { signal: AbortSignal.timeout(25_000) }).catch(() => null);
      if (!res?.ok) return;
      const bmp = await createImageBitmap(await res.blob()).catch(() => null);
      if (!bmp) return;
      g.drawImage(bmp, (t.x0 - b.x0) / RES, (b.y1 - t.y1) / RES, (t.x1 - t.x0) / RES, (t.y1 - t.y0) / RES);
      got++;
    }),
  );
  if (!got) throw new Error('no photo');
  return { x0: b.x0, y1: b.y1, res: RES, w: n, h: n, rgba: g.getImageData(0, 0, n, n).data };
}

const isLine = (r: Road) => r.kind === 'free' || r.kind === 'straight' || r.kind === 'curve';
const num = (v: number) => v.toLocaleString('pl-PL', { maximumFractionDigits: 1 });
const describe = (t: Trace) =>
  `jezdnia ${num(t.width)} m, ${Math.round(polyLen(t.pts))} m długości, krawędzie widać na ${Math.round(100 * t.seen)}% odcinka.${t.seen < 0.7 || t.spread > 0.5 || t.width < 4 ? ' Sprawdź ją dokładnie.' : ''}`;
const toRoad = (t: Trace, kerb: number, from?: Road): Road | null => {
  const ctrl = controlPoints(t.pts);
  const r = makeRoad(ctrl.length === 2 ? 'straight' : 'free', ctrl, { ...(from?.opts ?? { kerb }), width: t.width });
  return r && { ...r, src: from?.src ?? 'photo', ...(from?.name ? { name: from.name } : {}), ...(from?.osmClass ? { osmClass: from.osmClass } : {}), photo: true };
};

const say = (ok: boolean, text: string) => {
  const u = useUi.getState();
  if (u.trace) u.setTrace({ ...u.trace, busy: false, msg: { ok, text } });
};
const NO_PHOTO = 'Zdjęcie lotnicze nie odpowiada. Działa tylko dla Polski i wymaga połączenia z Geoportalem.';

/** Outline the road under the click: a new road, or the one already drawn there corrected to the photo. */
export async function traceAt(p: Vec2): Promise<void> {
  const u = useUi.getState();
  const tool = u.trace;
  if (!tool || tool.busy) return;
  u.setTrace({ ...tool, busy: true, msg: null });
  const { caseData, caseNo } = useApp.getState();
  let img: Raster;
  try {
    img = await loadPhoto(caseData.site, { x: Math.round(p.x / 25) * 25, y: Math.round(p.y / 25) * 25 }, 90);
  } catch {
    return say(false, NO_PHOTO);
  }
  const st = useApp.getState();
  if (st.caseNo !== caseNo || st.caseData.site !== caseData.site) return;
  const roads = st.caseData.roads ?? [];
  const k = roads.findIndex((r) => isLine(r) && r.strips.some((s) => onStrip(s, p, 1.5)));
  if (k >= 0) {
    const t = fitRoad(img, roads[k].strips[0].pts, roads[k].strips[0].width);
    const r = t && toRoad(t, tool.kerb, roads[k]);
    if (!r) return say(false, 'Tej drogi nie da się dopasować: krawędzie zasłaniają drzewa, cień albo auta. Popraw ją ręcznie.');
    st.updateCase((c) => void (c.roads![k] = r));
    return say(true, `Poprawiona droga: ${describe(t)}`);
  }
  const t = traceRoad(img, p);
  if (t === 'colour') return say(false, 'To nie wygląda na asfalt. Kliknij jezdnię w miejscu bez auta, cienia i białej linii.');
  if (t === 'edges') return say(false, 'Nie widzę tu obu krawędzi jezdni. Kliknij kawałek dalej, poza skrzyżowaniem i cieniem.');
  const r = toRoad(t, tool.kerb);
  if (!r) return say(false, 'Nie udało się obrysować tej drogi.');
  st.updateCase((c) => void (c.roads = [...(c.roads ?? []), r]));
  say(true, `Nowa droga: ${describe(t)}`);
}

/** Roads from the map (OpenStreetMap) that can be corrected to the photo. */
export const fittable = (roads: readonly Road[] | undefined): number => (roads ?? []).filter((r) => r.src === 'osm' && isLine(r) && !r.photo).length;

/** Correct every OSM road near the map centre to the photo: sideways position and width. */
export async function fitAll(): Promise<{ ok: boolean; text: string }> {
  const { caseData, caseNo } = useApp.getState();
  const m = useUi.getState().mapCenter;
  let img: Raster;
  try {
    img = await loadPhoto(caseData.site, { x: Math.round(m.x), y: Math.round(m.y) }, 160);
  } catch {
    return { ok: false, text: NO_PHOTO };
  }
  const st = useApp.getState();
  if (st.caseNo !== caseNo || st.caseData.site !== caseData.site) return { ok: false, text: '' };
  let [done, all] = [0, 0];
  const roads = (st.caseData.roads ?? []).map((r) => {
    if (r.src !== 'osm' || !isLine(r) || r.photo) return r;
    all++;
    const t = fitRoad(img, r.strips[0].pts, r.strips[0].width);
    const q = t && toRoad(t, r.kerb, r);
    if (q) done++;
    return q || r;
  });
  if (done) st.updateCase((c) => void (c.roads = roads));
  return {
    ok: done > 0,
    text: `Dopasowane do zdjęcia: ${done} z ${all} dróg.${done < all ? ' Pozostałych nie widać dość dobrze albo leżą za daleko: zostały bez zmian.' : ''}`,
  };
}
