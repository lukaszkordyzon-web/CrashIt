/** Categorical slots 1–2 (dark mode) of the validated reference palette: identity of vehicle 1 / 2. */
export const VEH_COLORS = ['#338ced', '#e76624'] as const;
/** People on foot. */
export const PED_COLOR = '#b06be0';
export const EVIDENCE_COLOR = '#d8d8d8';

/** Car paints (body colour is the owner's choice; the P1/P2 identity stays on tags, outlines and charts). */
export interface Paint {
  id: string;
  label: string;
  hex: string;
  metallic: boolean;
}
export const PAINTS: Paint[] = [
  { id: 'white', label: 'biały', hex: '#e9ebec', metallic: false },
  { id: 'silver', label: 'srebrny', hex: '#a9adb2', metallic: true },
  { id: 'graphite', label: 'grafitowy', hex: '#4a4e54', metallic: true },
  { id: 'black', label: 'czarny', hex: '#141518', metallic: true },
  { id: 'navy', label: 'granatowy', hex: '#1d2f52', metallic: true },
  { id: 'blue', label: 'niebieski', hex: '#2a5d9c', metallic: true },
  { id: 'red', label: 'czerwony', hex: '#9b1b1e', metallic: false },
  { id: 'orange', label: 'pomarańczowy', hex: '#c0561f', metallic: true },
  { id: 'green', label: 'zielony', hex: '#2f4f3a', metallic: true },
  { id: 'beige', label: 'beżowy', hex: '#b8a689', metallic: true },
];
/** Default paint per vehicle slot — close to the identity hue so the 3D view still reads P1 blue / P2 orange. */
export const DEFAULT_PAINT = ['blue', 'orange'] as const;
export const paintOf = (id: string | undefined, i: number): Paint => PAINTS.find((p) => p.id === id) ?? PAINTS.find((p) => p.id === DEFAULT_PAINT[i])!;
