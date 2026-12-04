import { create } from 'zustand';

/** Small UI-only state not worth persisting. */
export const useUi = create<{
  mapCenter: { x: number; y: number };
  setMapCenter: (c: { x: number; y: number }) => void;
  /** Kerb drawing on the map: null = off, otherwise the first point once clicked. */
  curbDraw: { height: number; a: { x: number; y: number } | null } | null;
  setCurbDraw: (d: { height: number; a: { x: number; y: number } | null } | null) => void;
  /** Drawing the path of travel of vehicle i on the map (null = off). */
  pathDraw: number | null;
  setPathDraw: (i: number | null) => void;
}>((set) => ({
  pathDraw: null,
  setPathDraw: (pathDraw) => set({ pathDraw }),
  mapCenter: { x: 0, y: 0 },
  setMapCenter: (mapCenter) => set({ mapCenter }),
  curbDraw: null,
  setCurbDraw: (curbDraw) => set({ curbDraw }),
}));
