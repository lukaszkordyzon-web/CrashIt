import { type Vec2 } from '@crashit/physics-core';
import { localToLonLat, type Site, type TileSource } from './geo';

/**
 * Open data of the Polish Head Office of Geodesy and Cartography (GUGiK, geoportal.gov.pl), read straight from the
 * browser: orthophoto (WMS), terrain heights (NMT service), and the overlays of the base map and the land register.
 */

const HALF = Math.PI * 6378137;
/** Web Mercator bounds of a slippy tile. */
const tileBox = (z: number, x: number, y: number) => {
  const w = (2 * HALF) / 2 ** z;
  return [x * w - HALF, HALF - (y + 1) * w, (x + 1) * w - HALF, HALF - y * w].map((v) => v.toFixed(3)).join(',');
};
const wmsMap = (url: string, layers: string, box: string, px: number, extra = '') =>
  `${url}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${encodeURIComponent(layers)}&STYLES=&CRS=EPSG:3857&BBOX=${box}&WIDTH=${px}&HEIGHT=${px}${extra}`;

/* ------------------------------ orthophoto ------------------------------ */

export type OrthoKind = 'HighResolution' | 'StandardResolution';
const orthoUrl = (k: OrthoKind) => `https://mapy.geoportal.gov.pl/wss/service/PZGIK/ORTO/WMS/${k}`;

export const orthoSource = (k: OrthoKind): TileSource => ({
  id: `ortho-${k}`,
  label: 'Ortofotomapa (Geoportal)',
  url: (z, x, y) => wmsMap(orthoUrl(k), 'Raster', tileBox(z, x, y), 512, '&FORMAT=image/jpeg'),
  tilePx: 512,
  maxZoom: 20,
  attribution: 'Ortofotomapa: GUGiK, geoportal.gov.pl',
});

const probes = new Map<string, Promise<OrthoKind>>();
/** The high-resolution photo does not cover the whole country: use it only where it shows something. */
export function orthoKindAt(site: Site): Promise<OrthoKind> {
  const key = `${site.lat.toFixed(3)},${site.lon.toFixed(3)}`;
  let p = probes.get(key);
  if (!p) {
    p = probe(site).catch((e) => {
      probes.delete(key);
      throw e;
    });
    probes.set(key, p);
  }
  return p;
}
async function probe(site: Site): Promise<OrthoKind> {
  const z = 18;
  const n = 2 ** z;
  const x = Math.floor(((site.lon + 180) / 360) * n);
  const y = Math.floor(((1 - Math.asinh(Math.tan((site.lat * Math.PI) / 180)) / Math.PI) / 2) * n);
  const res = await fetch(wmsMap(orthoUrl('HighResolution'), 'Raster', tileBox(z, x, y), 64, '&FORMAT=image/jpeg'), { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) return 'StandardResolution';
  const blob = await res.blob();
  if (!blob.type.startsWith('image')) return 'StandardResolution';
  const bmp = await createImageBitmap(blob);
  const cv = document.createElement('canvas');
  cv.width = cv.height = 32;
  const g = cv.getContext('2d')!;
  g.drawImage(bmp, 0, 0, 32, 32);
  return blank(g.getImageData(0, 0, 32, 32).data) ? 'StandardResolution' : 'HighResolution';
}
/** Nearly one colour = no photo here. */
export function blank(rgba: ArrayLike<number>): boolean {
  let s = 0;
  let s2 = 0;
  const n = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) {
    const v = (rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3;
    s += v;
    s2 += v * v;
  }
  return s2 / n - (s / n) ** 2 < 4;
}

/* ------------------------------- overlays ------------------------------- */

export type OverlayKind = 'bdot500' | 'egib';
export const OVERLAYS: Record<OverlayKind, { label: string; hint: string; url: string; pick: RegExp }> = {
  bdot500: {
    label: 'Mapa zasadnicza',
    hint: 'krawędzie jezdni, krawężniki i chodniki z pomiarów geodezyjnych (BDOT500, tam gdzie powiat je udostępnia)',
    url: 'https://integracja.gugik.gov.pl/cgi-bin/KrajowaIntegracjaBazDanychObiektowTopograficznych',
    pick: /./,
  },
  egib: {
    label: 'Działki i budynki',
    hint: 'ewidencja gruntów i budynków',
    url: 'https://integracja.gugik.gov.pl/cgi-bin/KrajowaIntegracjaEwidencjiGruntow',
    pick: /dzial|budyn/i,
  },
};

/** Names of the drawable layers in a WMS capabilities document. */
export function wmsLayers(xml: string, pick: RegExp): string[] {
  const out: string[] = [];
  // a layer without sub-layers: <Layer …><Name>…</Name> … </Layer> with no other <Layer> inside
  for (const m of xml.matchAll(/<Layer\b[^>]*>((?:(?!<Layer\b|<\/Layer>)[\s\S])*)<\/Layer>/g)) {
    const name = m[1].replace(/<Style>[\s\S]*?<\/Style>/g, '').match(/<Name>\s*([^<]+?)\s*<\/Name>/);
    if (name && !out.includes(name[1])) out.push(name[1]);
  }
  const some = out.filter((n) => pick.test(n));
  return some.length ? some : out;
}

const overlayCache = new Map<OverlayKind, Promise<TileSource>>();
export function overlaySource(kind: OverlayKind): Promise<TileSource> {
  let p = overlayCache.get(kind);
  if (!p) {
    p = (async () => {
      const o = OVERLAYS[kind];
      const res = await fetch(`${o.url}?SERVICE=WMS&REQUEST=GetCapabilities`, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const layers = wmsLayers(await res.text(), o.pick);
      if (!layers.length) throw new Error('usługa nie podała warstw');
      return {
        id: kind,
        label: o.label,
        url: (z: number, x: number, y: number) => wmsMap(o.url, layers.join(','), tileBox(z, x, y), 512, '&FORMAT=image/png&TRANSPARENT=TRUE'),
        tilePx: 512,
        maxZoom: 21,
        attribution: 'GUGiK / powiatowe zasoby geodezyjne',
      };
    })().catch((e) => {
      overlayCache.delete(kind);
      throw e;
    });
    overlayCache.set(kind, p);
  }
  return p;
}

/* -------------------------------- terrain -------------------------------- */

/** Geographic → PL-1992 (EPSG:2180): easting and northing [m]. */
export function toPL1992(lat: number, lon: number): { e: number; n: number } {
  const a = 6378137;
  const f = 1 / 298.257222101;
  const e2 = f * (2 - f);
  const k0 = 0.9993;
  const p = (lat * Math.PI) / 180;
  const l = ((lon - 19) * Math.PI) / 180;
  const ep = e2 / (1 - e2);
  const N = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
  const T = Math.tan(p) ** 2;
  const C = ep * Math.cos(p) ** 2;
  const A = Math.cos(p) * l;
  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * p -
      ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * p) +
      ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * p) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * p));
  return {
    e: 500000 + k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep) * A ** 5) / 120),
    n: -5300000 + k0 * (M + N * Math.tan(p) * ((A * A) / 2 + ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * ep) * A ** 6) / 720)),
  };
}

const NMT = 'https://services.gugik.gov.pl/nmt/';
/** Heights from the answer to a list query: one record per point, the height is the last number of each. */
export function parseHeights(text: string, n: number): number[] | null {
  const rec = text
    .trim()
    .split(/[,;\n]+/)
    .map((r) => r.trim())
    .filter(Boolean);
  if (rec.length !== n) return null;
  const h = rec.map((r) => Number(r.split(/\s+/).pop()));
  // the service answers 0 for points outside the country
  if (h.every((v) => v === 0)) return null;
  return h.every((v) => Number.isFinite(v) && v > -20 && v < 2600) ? h : null;
}

const get = async (q: string) => {
  const res = await fetch(`${NMT}?${q}`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
};

/** Terrain heights [m] at local points; null = the list query is not usable. */
async function heights(site: Site, pts: Vec2[]): Promise<number[] | null> {
  const xy = pts.map((p) => {
    const g = localToLonLat(site, p.x, p.y);
    const q = toPL1992(g.lat, g.lon);
    return `${q.n.toFixed(2)} ${q.e.toFixed(2)}`; // the service takes x = north, y = east
  });
  const out: number[] = [];
  for (let i = 0; i < xy.length; i += 80) {
    const part = xy.slice(i, i + 80);
    const h = parseHeights(await get(`request=GetHByPointList&list=${part.map(encodeURIComponent).join(',')}`), part.length);
    if (!h) return null;
    out.push(...h);
  }
  return out;
}
/** The same one by one (few points only). */
async function heightsSingle(site: Site, pts: Vec2[]): Promise<number[]> {
  const out = new Array<number>(pts.length);
  let k = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (k < pts.length) {
        const i = k++;
        const g = localToLonLat(site, pts[i].x, pts[i].y);
        const q = toPL1992(g.lat, g.lon);
        const h = parseHeights(await get(`request=GetHByXY&x=${q.n.toFixed(2)}&y=${q.e.toFixed(2)}`), 1);
        if (!h) throw new Error('brak wysokości w tym miejscu');
        out[i] = h[0];
      }
    }),
  );
  return out;
}

/** Square grid of heights centred at (cx, cy): (2n+1)² values, rows from south to north. */
export interface HeightGrid {
  cx: number;
  cy: number;
  step: number;
  n: number;
  h: number[];
}
const gridPoints = (cx: number, cy: number, step: number, n: number): Vec2[] => {
  const out: Vec2[] = [];
  for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) out.push({ x: cx + i * step, y: cy + j * step });
  return out;
};

/** Heights around the scene: dense near the centre, sparse to `reach` (at least 160 m). */
export async function fetchTerrain(site: Site, c: Vec2, reach = 160): Promise<HeightGrid[]> {
  const near = { cx: c.x, cy: c.y, step: 5, n: 6 };
  const far = { cx: c.x, cy: c.y, step: Math.max(20, Math.ceil(reach / 8)), n: 8 };
  let h: number[] | null = null;
  try {
    h = await heights(site, [...gridPoints(c.x, c.y, near.step, near.n), ...gridPoints(c.x, c.y, far.step, far.n)]);
  } catch {
    /* try the single-point query below */
  }
  if (h) {
    const m = (2 * near.n + 1) ** 2;
    return [
      { ...near, h: h.slice(0, m) },
      { ...far, h: h.slice(m) },
    ];
  }
  const g = { cx: c.x, cy: c.y, step: 10, n: 3 };
  return [{ ...g, h: await heightsSingle(site, gridPoints(c.x, c.y, g.step, g.n)) }];
}

/** Bilinear height; outside the grid the nearest edge value. */
export function gridHeight(g: HeightGrid, x: number, y: number): number {
  const w = 2 * g.n + 1;
  const u = Math.max(0, Math.min(w - 1, (x - g.cx) / g.step + g.n));
  const v = Math.max(0, Math.min(w - 1, (y - g.cy) / g.step + g.n));
  const i = Math.min(w - 2, Math.floor(u));
  const j = Math.min(w - 2, Math.floor(v));
  const [a, b] = [u - i, v - j];
  const at = (p: number, q: number) => g.h[q * w + p];
  return (1 - b) * ((1 - a) * at(i, j) + a * at(i + 1, j)) + b * ((1 - a) * at(i, j + 1) + a * at(i + 1, j + 1));
}

/** Plane h ≈ h0 + sx·(x − cx) + sy·(y − cy) through the grid points within r of its centre, with the rms misfit. */
export function fitPlane(g: HeightGrid, r: number): { h0: number; sx: number; sy: number; rms: number } {
  const w = 2 * g.n + 1;
  let [m, sh, sxx, syy, sxh, syh] = [0, 0, 0, 0, 0, 0];
  const pts: Array<[number, number, number]> = [];
  for (let j = 0; j < w; j++)
    for (let i = 0; i < w; i++) {
      const [x, y] = [(i - g.n) * g.step, (j - g.n) * g.step];
      if (Math.hypot(x, y) > r) continue;
      pts.push([x, y, g.h[j * w + i]]);
    }
  // the point set is symmetric about the centre: the sums of x, y and xy vanish
  for (const [x, y, h] of pts) [m, sh, sxx, syy, sxh, syh] = [m + 1, sh + h, sxx + x * x, syy + y * y, sxh + x * h, syh + y * h];
  const h0 = sh / m;
  const sx = sxx ? sxh / sxx : 0;
  const sy = syy ? syh / syy : 0;
  return { h0, sx, sy, rms: Math.sqrt(pts.reduce((s, [x, y, h]) => s + (h - h0 - sx * x - sy * y) ** 2, 0) / m) };
}
