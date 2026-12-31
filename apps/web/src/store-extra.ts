import { useApp } from './store';
import type { ObstacleKind } from '@crashit/physics-core';
import { create } from 'zustand';
import type { OverlayKind } from './map/geoportal';
import type { MapView } from './simple/place';
import type { RoadKind } from './simple/roads';
import type { Ask, SkidMark } from './simple/case';

type P = { x: number; y: number };
/** One simulated variant shown in the live computation log. */
export interface TraceTool {
  /** Kerb height given to the new roads [m]: a photo does not show it. */
  kerb: number;
  busy: boolean;
  msg: { ok: boolean; text: string } | null;
}
export interface LiveRow {
  iter: number;
  n: number;
  /** Parameter values in the order of the scenario unknowns. */
  x: number[];
  J: number;
  edef: number;
  dv: [number, number];
  rest: [P, P];
  status: number;
  best: boolean;
}
export type RoadDraw = { kind: RoadKind; pts: P[]; width: number; kerb: number; radius: number };
export type SkidDraw = { vehicle: number; when: SkidMark['when']; kind: SkidMark['kind']; pts: P[] };

const MODE_KEY = 'crashit-sim-mode';
const savedMode = (): 'solve' | 'free' => {
  try {
    return localStorage.getItem(MODE_KEY) === 'free' ? 'free' : 'solve';
  } catch {
    return 'solve';
  }
};

/** Small UI-only state (only the way of working is kept between visits). */
export const useUi = create<{
  /** Question chosen on the panel (null: the first open one of the stage) and those already seen. */
  ask: Ask | null;
  seen: Ask[];
  /** Loading of the real surroundings. */
  real: { busy: boolean; log: Array<{ ok: boolean; text: string }> };
  mapCenter: { x: number; y: number };
  /** What the map shows now. */
  mapView: MapView;
  setMapView: (v: MapView) => void;
  /** View to keep when the place or the case changes next (otherwise the map fits the contents). */
  nextView: { cx: number; cy: number; k: number } | null;
  /** Kerb drawing on the map: null = off, otherwise the first point once clicked. */
  curbDraw: { height: number; a: { x: number; y: number } | null } | null;
  setCurbDraw: (d: { height: number; a: { x: number; y: number } | null } | null) => void;
  /** Placing a roadside object: point objects take one click, line objects (barriers, ditches) chain clicks. */
  objDraw: { kind: ObstacleKind; a: { x: number; y: number } | null; width?: number; depth?: number } | null;
  setObjDraw: (d: { kind: ObstacleKind; a: { x: number; y: number } | null; width?: number; depth?: number } | null) => void;
  /** Drawing the path of vehicle i (2 and on: of a person on foot) on the map (null = off). */
  pathDraw: number | null;
  setPathDraw: (i: number | null) => void;
  /** Placing a road template / drawing a road (clicked points so far). */
  roadDraw: RoadDraw | null;
  /** Outlining roads on the aerial photo by a click. */
  trace: TraceTool | null;
  setTrace: (t: TraceTool | null) => void;
  setRoadDraw: (d: RoadDraw | null) => void;
  /** Road selected for editing (index in the case's roads). */
  selRoad: number | null;
  setSelRoad: (i: number | null) => void;
  /** Drawing tyre / scrape marks of a vehicle. */
  skidDraw: SkidDraw | null;
  setSkidDraw: (d: SkidDraw | null) => void;
  /** Marking where vehicle i began to roll over (one click). */
  rollDraw: number | null;
  setRollDraw: (i: number | null) => void;
  /** Vehicle shown in the panel (and used by the drawing tools). */
  car: 0 | 1;
  setCar: (c: 0 | 1) => void;
  /** Show the plan as a line drawing on white paper. */
  sketch: boolean;
  setSketch: (s: boolean) => void;
  /** Geoportal overlay on the map. */
  overlay: OverlayKind | null;
  setOverlay: (o: OverlayKind | null) => void;
  /** Way of working: reconstruction by the solver or a free run of the vehicles (no solver, no impact point). */
  simMode: 'solve' | 'free';
  /** What the map and the 3D view keep in the middle: a car (0, 1), a person on foot (2 and on), the place of the impact, or nothing in particular. */
  focus: number | 'impact' | null;
  /** Panel with the forces on the parts of a car. */
  forces: boolean;
  /** That panel and the view of the structure show the stress in the body instead of the forces. */
  stress: boolean;
  /** Speed of the replay (1 = real time). */
  rate: number;
  setSimMode: (m: 'solve' | 'free') => void;
  /** Live view of the search: a sample of the simulations being run (newest last). */
  live: LiveRow[];
  pushLive: (rows: LiveRow[]) => void;
  clearLive: () => void;
}>((set) => ({
  focus: null,
  forces: false,
  stress: true,
  rate: 1,
  ask: null,
  seen: [],
  real: { busy: false, log: [] },
  car: 0,
  setCar: (car) => set({ car }),
  sketch: false,
  setSketch: (sketch) => set({ sketch }),
  overlay: null,
  setOverlay: (overlay) => set({ overlay }),
  simMode: savedMode(),
  setSimMode: (simMode) => {
    try {
      localStorage.setItem(MODE_KEY, simMode);
    } catch {
      // storage blocked: the mode lasts until the page is closed
    }
    set({ simMode });
  },
  live: [],
  pushLive: (rows) => set((st) => ({ live: [...st.live, ...rows].slice(-400) })),
  clearLive: () => set({ live: [] }),
  roadDraw: null,
  trace: null,
  setTrace: (trace) => set({ trace }),
  setRoadDraw: (roadDraw) => set({ roadDraw }),
  selRoad: null,
  setSelRoad: (selRoad) => set({ selRoad }),
  skidDraw: null,
  setSkidDraw: (skidDraw) => set({ skidDraw }),
  rollDraw: null,
  setRollDraw: (rollDraw) => set({ rollDraw }),
  objDraw: null,
  setObjDraw: (objDraw) => set({ objDraw }),
  pathDraw: null,
  setPathDraw: (pathDraw) => set({ pathDraw }),
  mapCenter: { x: 0, y: 0 },
  mapView: { x0: -45, x1: 45, y0: -30, y1: 30, k: 10 },
  setMapView: (v) => set({ mapView: v, mapCenter: { x: (v.x0 + v.x1) / 2, y: (v.y0 + v.y1) / 2 } }),
  nextView: null,
  curbDraw: null,
  setCurbDraw: (curbDraw) => set({ curbDraw }),
}));

// another case: nothing selected or half-drawn from the previous one
useApp.subscribe((s, p) => {
  if (s.caseNo !== p.caseNo) useUi.setState({ ask: null, seen: [], real: { busy: false, log: [] }, car: 0, selRoad: null, trace: null, roadDraw: null, curbDraw: null, objDraw: null, pathDraw: null, skidDraw: null, rollDraw: null });
});
