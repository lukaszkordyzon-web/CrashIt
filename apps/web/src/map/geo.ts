/** Local ENU metres ↔ Web Mercator ↔ slippy-map tiles (small-area approximation around the site). */
const R = 6378137;
const MAX_LAT = 85.05112878;

export interface Site {
  lat: number;
  lon: number;
}

export const mercX = (lon: number) => (R * lon * Math.PI) / 180;
export const mercY = (lat: number) => R * Math.log(Math.tan(Math.PI / 4 + (Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 360));
const invMercY = (y: number) => (360 / Math.PI) * Math.atan(Math.exp(y / R)) - 90;

/** Scale: local metre = mercator metre · cos(lat0). */
const k0 = (site: Site) => Math.cos((site.lat * Math.PI) / 180);

export function localToLonLat(site: Site, x: number, y: number): { lon: number; lat: number } {
  const s = k0(site);
  const mx = mercX(site.lon) + x / s;
  const my = mercY(site.lat) + y / s;
  return { lon: (mx / R) * (180 / Math.PI), lat: invMercY(my) };
}

export function lonLatToLocal(site: Site, lon: number, lat: number): { x: number; y: number } {
  const s = k0(site);
  return { x: (mercX(lon) - mercX(site.lon)) * s, y: (mercY(lat) - mercY(site.lat)) * s };
}

export interface TileSource {
  id: string;
  label: string;
  url: (z: number, x: number, y: number) => string;
  maxZoom: number;
  /** Pixels per tile side (default 256). */
  tilePx?: number;
  attribution: string;
}

export const TILE_SOURCES: Record<'osm' | 'satellite', TileSource> = {
  osm: {
    id: 'osm',
    label: 'Mapa (OpenStreetMap)',
    url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    maxZoom: 19,
    attribution: '© współtwórcy OpenStreetMap',
  },
  satellite: {
    id: 'satellite',
    label: 'Zdjęcie satelitarne (Esri)',
    url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
    maxZoom: 19,
    attribution: 'Zdjęcia: Esri, Maxar, Earthstar Geographics',
  },
};

export interface TileRect {
  key: string;
  url: string;
  /** Local-metre bounds (x0 < x1, y0 < y1). */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/**
 * Tiles covering a local-metre rectangle at a resolution of about `pxPerM` screen pixels per metre.
 */
export function tilesFor(site: Site, src: TileSource, bounds: { x0: number; x1: number; y0: number; y1: number }, pxPerM: number, maxTiles = 120): TileRect[] {
  const s = k0(site);
  const world = 2 * Math.PI * R;
  // ground metres per tile pixel at zoom z: world·s / (256·2^z)  → choose z so that ≈ 1/pxPerM
  let z = Math.round(Math.log2((world * s * pxPerM) / (src.tilePx ?? 256)));
  z = Math.max(1, Math.min(src.maxZoom, z));
  const mx0 = mercX(site.lon) + bounds.x0 / s;
  const mx1 = mercX(site.lon) + bounds.x1 / s;
  const my0 = mercY(site.lat) + bounds.y0 / s;
  const my1 = mercY(site.lat) + bounds.y1 / s;
  const n = 2 ** z;
  const tw = world / n;
  const tx0 = Math.floor((mx0 + world / 2) / tw);
  const tx1 = Math.floor((mx1 + world / 2) / tw);
  const ty0 = Math.floor((world / 2 - my1) / tw);
  const ty1 = Math.floor((world / 2 - my0) / tw);
  const out: TileRect[] = [];
  for (let ty = Math.max(0, ty0); ty <= Math.min(n - 1, ty1); ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      if (out.length >= maxTiles) return out;
      const wx = ((tx % n) + n) % n;
      const left = tx * tw - world / 2;
      const top = world / 2 - ty * tw;
      out.push({
        key: `${src.id}/${z}/${wx}/${ty}`,
        url: src.url(z, wx, ty),
        x0: (left - mercX(site.lon)) * s,
        x1: (left + tw - mercX(site.lon)) * s,
        y0: (top - tw - mercY(site.lat)) * s,
        y1: (top - mercY(site.lat)) * s,
      });
    }
  }
  return out;
}

/** Address search (Nominatim, OpenStreetMap). Used sparingly: on explicit user action only. */
export async function geocode(q: string): Promise<Array<{ label: string; lat: number; lon: number }>> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=pl&q=${encodeURIComponent(q)}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`wyszukiwarka adresów: HTTP ${res.status}`);
  const data = (await res.json()) as Array<{ display_name: string; lat: string; lon: string }>;
  return data.map((d) => ({ label: d.display_name, lat: Number(d.lat), lon: Number(d.lon) }));
}

/** Name of a point (Nominatim); null when the service does not answer. On explicit user action only. */
export async function placeName(p: Site): Promise<string | null> {
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&accept-language=pl&lat=${p.lat.toFixed(6)}&lon=${p.lon.toFixed(6)}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    const d = (await res.json()) as { display_name?: string };
    return d.display_name ? d.display_name.split(',').slice(0, 3).join(',') : null;
  } catch {
    return null;
  }
}
