import { create } from 'zustand';

/** Small UI-only state not worth persisting. */
export const useUi = create<{ mapCenter: { x: number; y: number }; setMapCenter: (c: { x: number; y: number }) => void }>((set) => ({
  mapCenter: { x: 0, y: 0 },
  setMapCenter: (mapCenter) => set({ mapCenter }),
}));
