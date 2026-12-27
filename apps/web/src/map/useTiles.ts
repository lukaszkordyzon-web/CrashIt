import { useEffect, useState } from 'react';
import type { Basemap } from '../simple/case';
import { type Site, TILE_SOURCES, type TileSource } from './geo';
import { type OrthoKind, orthoKindAt, orthoSource, type OverlayKind, overlaySource } from './geoportal';

const ORTHO: Record<OrthoKind, TileSource> = { HighResolution: orthoSource('HighResolution'), StandardResolution: orthoSource('StandardResolution') };

/** Tile source of the case's background map (null = none, or the photo service is still being checked). */
export function useBaseSource(basemap: Basemap, site: Site): { src: TileSource | null; error: boolean } {
  const [ortho, setOrtho] = useState<{ src: TileSource | null; error: boolean }>({ src: null, error: false });
  const { lat, lon } = site;
  useEffect(() => {
    if (basemap !== 'ortho') return;
    let live = true;
    orthoKindAt({ lat, lon }).then(
      (k) => live && setOrtho({ src: ORTHO[k], error: false }),
      () => live && setOrtho({ src: null, error: true }),
    );
    return () => {
      live = false;
    };
  }, [basemap, lat, lon]);
  if (basemap === 'osm' || basemap === 'satellite') return { src: TILE_SOURCES[basemap], error: false };
  return basemap === 'ortho' ? ortho : { src: null, error: false };
}

export function useOverlay(kind: OverlayKind | null): { src: TileSource | null; error: string | null } {
  const [r, setR] = useState<{ kind: OverlayKind | null; src: TileSource | null; error: string | null }>({ kind: null, src: null, error: null });
  useEffect(() => {
    if (!kind) return;
    let live = true;
    overlaySource(kind).then(
      (src) => live && setR({ kind, src, error: null }),
      (e: Error) => live && setR({ kind, src: null, error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [kind]);
  return kind && r.kind === kind ? r : { src: null, error: null };
}
