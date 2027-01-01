import { bodyCorners, layoutGeometry, NEUTRAL_VALUES, type Obstacle, OBSTACLE_PROPS, type Pose } from '@crashit/physics-core';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EVIDENCE_COLOR, PED_COLOR, VEH_COLORS } from '../colors';
import { pedsOf, placeOf } from '../pedestrian';
import { Person } from './Person';
import { crushProgress, objectHits, posesAt, skidMarks, steerAt, smoothPath, toWorld } from '../playback';
import { groundMarks } from '../marks';
import { driveOf, leadIn, pathCheck } from '../simple/freerun';
import { caseRoadGeometry, caseVehicleParams, CONTACT_EFFECT, SURFACES, damageSpec, layoutPreview, REST_ATTITUDE, SKID_KINDS, vehicleName, onRails } from '../simple/case';
import { type Corner, makeRoad, onStrip, polyLen, rebuildRoad, ROAD_KINDS } from '../simple/roads';
import { FAR } from '../simple/place';
import { answered, carOfAsk, go, nextOnMap, useAsk } from '../simple/story';
import { RoadLayer } from './RoadLayer';
import { hasSolution, useActive, useApp } from '../store';
import { useUi } from '../store-extra';
import { CarTop } from '../ui-2d/CarTop';
import { crushFieldFor, fieldFromDamage, fieldFromProfile } from '../ui-3d/deformation';
import { degStr, kmhStr } from '../units';
import { BaseLayer, CurbLayer, ObstacleLayer, TileLayer, type ViewTx } from './BaseLayer';
import { Icon } from '../components/icons';
import { Layers } from './Layers';
import { traceAt } from './photo';
import { useBaseSource, useOverlay } from './useTiles';

interface ViewBox {
  cx: number;
  cy: number;
  k: number;
}

type Drag =
  | { kind: 'pan'; x0: number; y0: number; vb: ViewBox; moved: boolean }
  | { kind: 'wreck'; i: number; dx: number; dy: number; x0: number; y0: number; moved: boolean }
  | { kind: 'rotate'; i: number }
  | { kind: 'impact' }
  /** A point of a path of travel; `insert`: a new one between k − 1 and k, made when the drag starts. */
  | { kind: 'pathPt'; i: number; k: number; insert: boolean; x0: number; y0: number; moved: boolean }
  | { kind: 'radius' }
  | { kind: 'heading'; i: number }
  | { kind: 'evidence'; i: number }
  | { kind: 'corner'; c: Corner }
  | { kind: 'arm'; road: number; arm: number }
  | { kind: 'ctrl'; road: number; k: number }
  | { kind: 'roadMove'; road: number; x0: number; y0: number; ctrl: Array<{ x: number; y: number }> };

const HANDLE_DIST = 11;

export function MapPlan() {
  const app = useApp();
  const active = useActive();
  const { mode, caseData, step, caseValues } = app;
  const ask = useAsk();
  const simple = mode === 'simple';
  const solved = hasSolution(app);
  const replay = !simple || (step === 'result' && solved);
  const setMapView = useUi((s) => s.setMapView);
  const curbDraw = useUi((s) => s.curbDraw);
  const setCurbDraw = useUi((s) => s.setCurbDraw);
  const pathDraw = useUi((s) => s.pathDraw);
  const objDraw = useUi((s) => s.objDraw);
  const setObjDraw = useUi((s) => s.setObjDraw);
  const setPathDraw = useUi((s) => s.setPathDraw);
  const trace = useUi((s) => s.trace);
  const roadDraw = useUi((s) => s.roadDraw);
  const setRoadDraw = useUi((s) => s.setRoadDraw);
  const skidDraw = useUi((s) => s.skidDraw);
  const setSkidDraw = useUi((s) => s.setSkidDraw);
  const selRoad = useUi((s) => s.selRoad);
  const setSelRoad = useUi((s) => s.setSelRoad);
  const simMode = useUi((s) => s.simMode);
  const sketchOn = useUi((s) => s.sketch);
  const rollDraw = useUi((s) => s.rollDraw);
  const setRollDraw = useUi((s) => s.setRollDraw);
  const base = useBaseSource(simple ? caseData.basemap : 'none', caseData.site);
  const overlay = useOverlay(useUi((s) => (simple ? s.overlay : null)));
  /** Plan sytuacyjny as a line drawing on paper (the map is only a faint reference). */
  const sketch = simple && !replay && sketchOn && step !== 'place';
  /** No solver: the paths alone say where the cars go, there is no impact point and there are no wrecks to place. */
  const free = simple && simMode === 'free';
  const drawing = !!(trace || curbDraw || pathDraw !== null || objDraw || roadDraw || skidDraw || rollDraw !== null);
  /** Everything that has a path: the cars, then the people on foot. */
  const movers = [
    ...caseData.vehicles.map((v, i) => ({ i, path: v.path ?? [], name: `P${i + 1}`, color: VEH_COLORS[i] as string, idle: v.stationary && !free })),
    ...(free ? (caseData.pedestrians ?? []) : []).map((p, k) => ({ i: k + 2, path: p.path, name: `pieszego ${k + 1}`, color: PED_COLOR, idle: false })),
  ];
  /** The question is answered by a click on the map. */
  const askCar = carOfAsk(ask);
  const tap = simple && !free && !drawing && (ask === 'impact' ? 'impact' : ask.startsWith('from') && caseData.impact ? 'from' : ask.startsWith('rest') && caseData.vehicles[askCar!].modelId ? 'rest' : null);
  const pathEdit = simple && !drawing && !app.playing && (step === 'crash' || free);
  /** Path point picked for removal. */
  const [pick, setPick] = useState<{ i: number; k: number } | null>(null);
  const [fitNo, setFitNo] = useState(0);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);

  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 900, h: 600 });
  const [vb, setVb] = useState<ViewBox | null>(null);
  const drag = useRef<Drag | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fit when the case/scenario identity changes.
  const fitKey = simple ? `${app.caseNo}|${caseData.site.lat}|${caseData.site.lon}` : app.scenario.name;
  const fit = useMemo((): ViewBox => {
    const pts: Array<{ x: number; y: number }> = [];
    if (simple) {
      if (free) movers.forEach((m) => pts.push(...m.path));
      else caseData.vehicles.forEach((v) => v.rest && pts.push(v.rest));
      const P = free ? null : caseData.impact;
      if (P) {
        pts.push(P);
        // the handles that show where the vehicles came from
        caseData.vehicles.forEach((v) => v.heading !== null && pts.push({ x: P.x - HANDLE_DIST * Math.cos(v.heading), y: P.y - HANDLE_DIST * Math.sin(v.heading) }));
      }
    } else if (active) {
      pts.push(...active.outcome.poi, ...active.outcome.rest);
    }
    // things left at another place do not pull the map away from this one
    if (simple) pts.splice(0, pts.length, ...pts.filter((p) => Math.hypot(p.x, p.y) <= FAR));
    const empty = pts.length === 0;
    if (empty) pts.push({ x: -25, y: -18 }, { x: 25, y: 18 });
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const pad = simple ? 5 : 9;
    // room for the tools over the lower edge of the map
    const dock = simple && !empty ? Math.min(90, size.h / 5) : 0;
    const x0 = Math.min(...xs) - pad;
    const x1 = Math.max(...xs) + pad;
    const y0 = Math.min(...ys) - pad;
    const y1 = Math.max(...ys) + pad;
    const k = Math.min(size.w / (x1 - x0), (size.h - dock) / (y1 - y0), 40);
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 - dock / 2 / k, k };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, fitNo, size.w, size.h]);
  const nextView = useUi((s) => s.nextView);
  const fitted = useRef(fitKey);
  useLayoutEffect(() => {
    if (nextView) {
      setVb(nextView);
      useUi.setState({ nextView: null });
    } else if (fitted.current !== fitKey) setVb(null);
    fitted.current = fitKey;
  }, [fitKey, nextView]);
  // Esc ends placing objects (a line run first, then the mode)
  useEffect(() => {
    if (!objDraw) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        setObjDraw(objDraw.a ? { ...objDraw, a: null } : null);
        setHover(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [objDraw, setObjDraw]);
  // Esc / Enter ends the path of travel being drawn
  useEffect(() => {
    if (pathDraw === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        setPathDraw(null);
        setHover(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pathDraw, setPathDraw]);
  // Esc ends the kerb run being drawn (Enter too); the drawing mode stays on
  useEffect(() => {
    if (!curbDraw?.a) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        setCurbDraw({ ...curbDraw, a: null });
        setHover(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [curbDraw, setCurbDraw]);
  // Esc / Enter: a freehand road or a mark being drawn is finished, a template being placed is dropped
  useEffect(() => {
    if (!roadDraw && !skidDraw && rollDraw === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Enter') return;
      if (roadDraw) {
        if (roadDraw.kind === 'free') finishRoad(roadDraw.pts);
        setRoadDraw(roadDraw.pts.length ? { ...roadDraw, pts: [] } : null);
      }
      if (skidDraw) finishSkid();
      if (rollDraw !== null) setRollDraw(null);
      setHover(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roadDraw, skidDraw, rollDraw]);
  const finishRoad = (pts: Array<{ x: number; y: number }>) => {
    if (!roadDraw) return;
    const r = makeRoad(roadDraw.kind, pts, { width: roadDraw.width, kerb: roadDraw.kerb, radius: roadDraw.radius });
    if (r) {
      const n = caseData.roads?.length ?? 0;
      app.updateCase((c) => void (c.roads = [...(c.roads ?? []), r]));
      if (roadDraw.kind !== 'free') setSelRoad(n);
    }
  };
  const finishSkid = () => {
    if (!skidDraw) return;
    const sd = skidDraw;
    if (sd.pts.length >= 2) app.updateCase((c) => void (c.vehicles[sd.vehicle].skids = [...(c.vehicles[sd.vehicle].skids ?? []), { pts: sd.pts, when: sd.when, kind: sd.kind }]));
    setSkidDraw({ ...sd, pts: [] });
  };
  const focus = useUi((s) => s.focus);
  const following = replay && active && typeof focus === 'number' ? placeOf(active.scenario, active.outcome, app.time, focus) : null;
  const view = following ? { cx: following.x, cy: following.y, k: (vb ?? fit).k } : (vb ?? fit);
  // a click on "P1", "P2" or the place of the impact brings the map there, near enough to see the cars
  useEffect(() => {
    if (focus === null || !active) return;
    const p = focus === 'impact' ? active.outcome.contactPoint : placeOf(active.scenario, active.outcome, app.time, focus);
    setVb({ cx: p.x, cy: p.y, k: Math.max((vb ?? fit).k, focus === 'impact' ? 12 : 26) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  const sx = (x: number) => size.w / 2 + (x - view.cx) * view.k;
  const sy = (y: number) => size.h / 2 - (y - view.cy) * view.k;
  const toM = (px: number, py: number) => ({ x: view.cx + (px - size.w / 2) / view.k, y: view.cy - (py - size.h / 2) / view.k });
  const bounds = useMemo(() => {
    const a = { x: view.cx - size.w / 2 / view.k, y: view.cy + size.h / 2 / view.k };
    const b = { x: view.cx + size.w / 2 / view.k, y: view.cy - size.h / 2 / view.k };
    return { x0: a.x, x1: b.x, y0: b.y, y1: a.y };
  }, [view, size]);
  useEffect(() => setMapView({ ...bounds, k: view.k }), [bounds, view.k, setMapView]);
  const tx: ViewTx = { sx, sy, k: view.k, bounds };
  const roadGeo = simple ? caseRoadGeometry(caseData) : null;
  /** Handles of the road network: corner radii (drag along the bisector, double click = automatic), and for the selected road its arms / points. */
  const roadHandles = () => {
    const roads = caseData.roads ?? [];
    const sel = selRoad !== null ? roads[selRoad] : undefined;
    return (
      <g data-testid="road-handles">
        {roadGeo?.corners.map((c) => {
          const mid = c.arc[Math.floor(c.arc.length / 2)];
          const manual = caseData.corners?.[c.key] !== undefined;
          return (
            <g
              key={c.key}
              className="handle"
              data-testid={`corner-${c.key}`}
              onPointerDown={(e) => start(e, { kind: 'corner', c })}
              onDoubleClick={() =>
                app.updateCase((cs) => {
                  const o = { ...(cs.corners ?? {}) };
                  delete o[c.key];
                  cs.corners = o;
                })
              }
            >
              <title>{`Promień narożnika R ${c.R.toFixed(1)} m (auto ${c.Rauto} m, max ${c.Rmax.toFixed(0)} m). Przeciągnij, by zmienić; dwuklik = automatyczny.`}</title>
              <circle cx={sx(mid.x)} cy={sy(mid.y)} r={9} fill="transparent" />
              <circle cx={sx(mid.x)} cy={sy(mid.y)} r={4.5} fill={manual ? '#f59e0b' : '#fff'} stroke="#2563eb" strokeWidth={1.6} />
              {view.k > 4 && (
                <text x={sx(mid.x) + 7} y={sy(mid.y) - 6} className="corner-label">
                  R{(Math.round(c.R * 10) / 10).toLocaleString('pl-PL')}
                </text>
              )}
            </g>
          );
        })}
        {sel && selRoad !== null && (sel.kind === 'cross' || sel.kind === 'tee' || sel.kind === 'roundabout')
          ? [
              <g key="mv" className="handle" data-testid="road-move" onPointerDown={(e) => start(e, { kind: 'roadMove', road: selRoad, x0: mouse(e).x, y0: mouse(e).y, ctrl: sel.ctrl })}>
                <title>Przesuń</title>
                <rect x={sx(sel.ctrl[0].x) - 6} y={sy(sel.ctrl[0].y) - 6} width={12} height={12} fill="#2563eb" stroke="#fff" strokeWidth={1.5} />
              </g>,
              ...sel.strips
                .filter((s) => s.arm !== undefined)
                .map((s) => {
                  const e = s.pts[s.pts.length - 1];
                  return (
                    <g key={`arm${s.arm}`} className="handle" data-testid={`arm-${s.arm}`} onPointerDown={(ev) => start(ev, { kind: 'arm', road: selRoad, arm: s.arm! })}>
                      <title>{`Wlot ${s.arm! + 1}: przeciągnij, by zmienić kierunek i długość`}</title>
                      <circle cx={sx(e.x)} cy={sy(e.y)} r={7} fill="#2563eb" stroke="#fff" strokeWidth={1.5} />
                      <text x={sx(e.x)} y={sy(e.y) + 3.5} textAnchor="middle" className="arm-label">
                        {s.arm! + 1}
                      </text>
                    </g>
                  );
                }),
            ]
          : sel &&
            selRoad !== null &&
            sel.ctrl.map((p, k) => (
              <g key={`ct${k}`} className="handle" data-testid={`ctrl-${k}`} onPointerDown={(e) => start(e, { kind: 'ctrl', road: selRoad, k })}>
                <circle cx={sx(p.x)} cy={sy(p.y)} r={6} fill="#2563eb" stroke="#fff" strokeWidth={1.5} />
              </g>
            ))}
      </g>
    );
  };
  const path = (pts: Array<{ x: number; y: number }>) => pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('');
  const mouse = (e: React.PointerEvent | React.WheelEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return toM(e.clientX - r.left, e.clientY - r.top);
  };

  // ---------- interactions ----------
  /** Change the drawn path of vehicle i; in a reconstruction the direction at the impact follows its last stretch. */
  const editPath = (i: number, f: (pts: Array<{ x: number; y: number }>) => void) =>
    app.updateCase((c) => {
      if (i > 1) return f(c.pedestrians![i - 2].path);
      const v = c.vehicles[i];
      const pts = v.path ?? [];
      const end = JSON.stringify(pts[pts.length - 1]);
      f(pts);
      if (pts.length) v.path = pts;
      else delete v.path;
      const l = pts[pts.length - 1];
      if (!free && !onRails(c) && l && c.impact && JSON.stringify(l) !== end && Math.hypot(c.impact.x - l.x, c.impact.y - l.y) > 1) v.heading = Math.round(Math.atan2(c.impact.y - l.y, c.impact.x - l.x) / (Math.PI / 180)) * (Math.PI / 180);
    });
  const dropPoint = (p: { i: number; k: number }) => {
    editPath(p.i, (pts) => pts.splice(p.k, 1));
    setPick(null);
  };
  const picked = pathEdit && pick && movers[pick.i]?.path[pick.k] ? pick : null;
  useEffect(() => {
    if (!picked) return;
    const onKey = (e: KeyboardEvent) => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as Element | null)?.tagName ?? '')) return;
      if (e.key === 'Delete' || e.key === 'Backspace') dropPoint(picked);
      else if (e.key === 'Escape') setPick(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const start = (e: React.PointerEvent, d: Drag) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    drag.current = d;
  };
  const onMove = (e: React.PointerEvent) => {
    if (curbDraw?.a || pathDraw !== null || objDraw?.a || roadDraw?.pts.length || skidDraw?.pts.length) setHover(mouse(e));
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'pan') {
      const dx = (e.clientX - d.x0) / d.vb.k;
      const dy = (e.clientY - d.y0) / d.vb.k;
      if (Math.abs(e.clientX - d.x0) + Math.abs(e.clientY - d.y0) > 4) d.moved = true;
      if (focus !== null) useUi.setState({ focus: null });
      setVb({ ...d.vb, cx: d.vb.cx - dx, cy: d.vb.cy + dy });
      return;
    }
    if (d.kind === 'wreck' && !d.moved) {
      if (Math.abs(e.clientX - d.x0) + Math.abs(e.clientY - d.y0) <= 4) return;
      d.moved = true;
    }
    if (d.kind === 'pathPt' && !d.moved) {
      if (Math.abs(e.clientX - d.x0) + Math.abs(e.clientY - d.y0) <= 4) return;
      d.moved = true;
      setPick(null);
    }
    const m = mouse(e);
    const r1 = (v: number) => Math.round(v * 20) / 20;
    if (d.kind === 'pathPt') {
      const { insert } = d;
      d.insert = false;
      editPath(d.i, (pts) => pts.splice(d.k, insert ? 0 : 1, { x: r1(m.x), y: r1(m.y) }));
      return;
    }
    if (d.kind === 'wreck') app.updateCase((c) => void (c.vehicles[d.i].rest = { ...c.vehicles[d.i].rest!, x: r1(m.x - d.dx), y: r1(m.y - d.dy) }));
    else if (d.kind === 'rotate')
      app.updateCase((c) => {
        const r = c.vehicles[d.i].rest!;
        c.vehicles[d.i].rest = { ...r, psi: Math.round(Math.atan2(m.y - r.y, m.x - r.x) / (Math.PI / 180)) * (Math.PI / 180) };
      });
    else if (d.kind === 'impact') app.updateCase((c) => void (c.impact = { x: r1(m.x), y: r1(m.y) }));
    else if (d.kind === 'radius') app.updateCase((c) => void (c.impactRadius = Math.max(0.3, Math.min(15, Math.round(Math.hypot(m.x - c.impact!.x, m.y - c.impact!.y) * 10) / 10))));
    else if (d.kind === 'heading')
      app.updateCase((c) => {
        const P = c.impact!;
        c.vehicles[d.i].heading = Math.round(Math.atan2(P.y - m.y, P.x - m.x) / (Math.PI / 180)) * (Math.PI / 180);
      });
    else if (d.kind === 'corner') {
      const { c } = d;
      // distance from the sharp corner to the middle of the arc = R (1 / sin(α/2) − 1)
      const dd = Math.max(0, (m.x - c.C.x) * c.bis.x + (m.y - c.C.y) * c.bis.y);
      const R = Math.max(0, Math.min(c.Rmax, Math.round((dd / (1 / Math.sin(c.alpha / 2) - 1)) * 2) / 2));
      app.updateCase((cs) => void (cs.corners = { ...(cs.corners ?? {}), [c.key]: R }));
    } else if (d.kind === 'arm')
      app.updateCase((cs) => {
        const r = cs.roads?.[d.road];
        const arms = r?.opts?.arms;
        if (!r || !arms) return;
        const [a, b] = r.ctrl;
        const a0 = Math.atan2(b.y - a.y, b.x - a.x);
        const ang = Math.round((((Math.atan2(m.y - a.y, m.x - a.x) - a0) * 180) / Math.PI + 720) % 360);
        const R0 = r.kind === 'roundabout' ? (r.opts?.radius ?? 18) : 0;
        const length = Math.max(8, Math.round(Math.hypot(m.x - a.x, m.y - a.y) - R0));
        cs.roads![d.road] = rebuildRoad(r, { arms: arms.map((x, k) => (k === d.arm ? { ...x, angle: ang, length } : x)) });
      });
    else if (d.kind === 'ctrl')
      app.updateCase((cs) => {
        const r = cs.roads?.[d.road];
        if (!r) return;
        cs.roads![d.road] = rebuildRoad({ ...r, ctrl: r.ctrl.map((p, k) => (k === d.k ? { x: r1(m.x), y: r1(m.y) } : p)) }, {});
      });
    else if (d.kind === 'roadMove')
      app.updateCase((cs) => {
        const r = cs.roads?.[d.road];
        if (!r) return;
        const dx = r1(m.x - d.x0);
        const dy = r1(m.y - d.y0);
        cs.roads![d.road] = rebuildRoad({ ...r, ctrl: d.ctrl.map((p) => ({ x: p.x + dx, y: p.y + dy })) }, {});
      });
    else if (d.kind === 'evidence')
      app.update((sc) => {
        const ev = sc.evidence.rest[d.i];
        if (ev) Object.assign(ev, { x: r1(m.x), y: r1(m.y) });
      });
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'pathPt') {
      // a click: a point is picked (it can then be removed), a plus adds a point where it is
      if (!d.moved && d.insert) editPath(d.i, (pts) => pts.splice(d.k, 0, mouse(e)));
      if (!d.moved) setPick({ i: d.i, k: d.k });
      return;
    }
    if (pick) setPick(null);
    if (d?.kind === 'pan' && !d.moved && simple && trace) {
      void traceAt(mouse(e));
      return;
    }
    if (d?.kind === 'pan' && !d.moved && simple && roadDraw) {
      const m = mouse(e);
      const q = { x: Math.round(m.x * 10) / 10, y: Math.round(m.y * 10) / 10 };
      const pts = roadDraw.pts;
      const last = pts[pts.length - 1];
      if (roadDraw.kind === 'free' && last && Math.hypot(q.x - last.x, q.y - last.y) < Math.max(0.5, 10 / view.k)) {
        finishRoad(pts);
        setRoadDraw({ ...roadDraw, pts: [] });
        setHover(null);
        return;
      }
      const next = [...pts, q];
      if (roadDraw.kind !== 'free' && next.length >= ROAD_KINDS[roadDraw.kind].clicks) {
        finishRoad(next);
        setRoadDraw({ ...roadDraw, pts: [] });
        setHover(null);
      } else setRoadDraw({ ...roadDraw, pts: next });
      return;
    }
    if (d?.kind === 'pan' && !d.moved && simple && ask === 'roads' && !drawing) {
      // pick a road to edit (the topmost one under the click)
      const m = mouse(e);
      const roads = caseData.roads ?? [];
      let hit: number | null = null;
      roads.forEach((r, k) => {
        if (r.strips.some((s) => onStrip(s, m))) hit = k;
      });
      setSelRoad(hit);
      return;
    }
    if (d?.kind === 'pan' && !d.moved && simple && skidDraw) {
      const m = mouse(e);
      const q = { x: Math.round(m.x * 10) / 10, y: Math.round(m.y * 10) / 10 };
      const last = skidDraw.pts[skidDraw.pts.length - 1];
      if (last && Math.hypot(q.x - last.x, q.y - last.y) < Math.max(0.4, 10 / view.k)) {
        finishSkid();
        setHover(null);
      } else setSkidDraw({ ...skidDraw, pts: [...skidDraw.pts, q] });
      return;
    }
    if (d?.kind === 'pan' && !d.moved && simple && rollDraw !== null) {
      const m = mouse(e);
      const i = rollDraw;
      app.updateCase((c) => void (c.vehicles[i].rollStart = { x: Math.round(m.x * 10) / 10, y: Math.round(m.y * 10) / 10 }));
      setRollDraw(null);
      return;
    }
    if (d?.kind === 'pan' && !d.moved && simple && curbDraw) {
      const m = mouse(e);
      let q = { x: Math.round(m.x * 10) / 10, y: Math.round(m.y * 10) / 10 };
      // snap to an existing kerb end so a new run joins the old one without a gap
      const snapR = Math.max(0.3, 12 / view.k);
      let best = snapR;
      for (const cb of caseData.curbs ?? [])
        for (const p of [cb.a, cb.b]) {
          const d = Math.hypot(p.x - m.x, p.y - m.y);
          if (d < best) (best = d), (q = { x: p.x, y: p.y });
        }
      if (!curbDraw.a) setCurbDraw({ ...curbDraw, a: q });
      else {
        const a = curbDraw.a;
        // clicking the last point again (or a double click) ends the run
        if (Math.hypot(q.x - a.x, q.y - a.y) <= 0.3) {
          setCurbDraw({ ...curbDraw, a: null });
          setHover(null);
          return;
        }
        app.updateCase((c) => void (c.curbs = [...(c.curbs ?? []), { a, b: q, height: curbDraw.height }]));
        // keep drawing: the end of this segment starts the next one
        setCurbDraw({ ...curbDraw, a: q });
      }
      return;
    }
    if (d?.kind === 'pan' && !d.moved && simple && objDraw) {
      const m = mouse(e);
      let q = { x: Math.round(m.x * 10) / 10, y: Math.round(m.y * 10) / 10 };
      const P = OBSTACLE_PROPS[objDraw.kind];
      const add = (o: Obstacle) => app.updateCase((c) => void (c.obstacles = [...(c.obstacles ?? []), o]));
      if (!P.line && objDraw.kind !== 'shelter') {
        add({ kind: objDraw.kind, a: q });
        return;
      }
      // snap to the end of an existing line of the same kind (continuing a barrier)
      const snapR = Math.max(0.3, 12 / view.k);
      let best = snapR;
      for (const o of caseData.obstacles ?? [])
        if (o.kind === objDraw.kind && o.b)
          for (const p of [o.a, o.b]) {
            const dd = Math.hypot(p.x - m.x, p.y - m.y);
            if (dd < best) (best = dd), (q = { x: p.x, y: p.y });
          }
      if (!objDraw.a) {
        setObjDraw({ ...objDraw, a: q });
        return;
      }
      const a = objDraw.a;
      if (Math.hypot(q.x - a.x, q.y - a.y) <= 0.3) {
        setObjDraw({ ...objDraw, a: null });
        setHover(null);
        return;
      }
      if (objDraw.kind === 'shelter') {
        add({ kind: 'shelter', a, b: q });
        setObjDraw({ ...objDraw, a: null });
        setHover(null);
        return;
      }
      add({ kind: objDraw.kind, a, b: q, ...(objDraw.kind === 'ditch' ? { width: objDraw.width ?? 2, depth: objDraw.depth ?? 0.5 } : {}) });
      setObjDraw({ ...objDraw, a: q });
      return;
    }
    if (d?.kind === 'pan' && !d.moved && simple && pathDraw !== null) {
      const m = mouse(e);
      const q = { x: Math.round(m.x * 10) / 10, y: Math.round(m.y * 10) / 10 };
      const i = pathDraw;
      const pts = movers[i]?.path ?? [];
      const last = pts[pts.length - 1];
      const P = free ? null : caseData.impact;
      const near = Math.max(0.5, 10 / view.k);
      // clicking the last point again, or the impact point, ends the path
      if ((last && Math.hypot(q.x - last.x, q.y - last.y) < near) || (P && pts.length && Math.hypot(q.x - P.x, q.y - P.y) < Math.max(near, 1.5))) {
        setPathDraw(null);
        setHover(null);
        return;
      }
      app.updateCase((c) => {
        if (i > 1) return void c.pedestrians?.[i - 2]?.path.push(q);
        const v = c.vehicles[i];
        v.path = [...(v.path ?? []), q];
        // direction of travel at the impact follows the last stretch of the path
        if (!free && !onRails(c) && c.impact && Math.hypot(c.impact.x - q.x, c.impact.y - q.y) > 1) v.heading = Math.round(Math.atan2(c.impact.y - q.y, c.impact.x - q.x) / (Math.PI / 180)) * (Math.PI / 180);
      });
      return;
    }
    // a press on a wreck without a drag counts as a click on the map under it
    if ((d?.kind === 'pan' || d?.kind === 'wreck') && !d.moved && tap) {
      // a click is the answer, also a second one: it moves the thing there
      const m = mouse(e);
      const q = { x: Math.round(m.x * 20) / 20, y: Math.round(m.y * 20) / 20 };
      const P = caseData.impact;
      const blank = !answered(ask, caseData, []);
      if (tap === 'impact') app.updateCase((c) => void (c.impact = q));
      else if (tap === 'from') {
        if (Math.hypot(P!.x - q.x, P!.y - q.y) < 1) return;
        app.updateCase((c) => {
          const v = c.vehicles[askCar!];
          v.heading = Math.round(Math.atan2(P!.y - q.y, P!.x - q.x) / (Math.PI / 180)) * (Math.PI / 180);
          // the drawn path led from somewhere else
          delete v.path;
        });
      } else if (d.kind === 'pan')
        app.updateCase((c) => {
          const v = c.vehicles[askCar!];
          v.rest = { ...q, psi: v.rest?.psi ?? v.heading ?? 0 };
        });
      // the first click fills in, and the map goes on to the next thing to mark
      const on = blank && nextOnMap(ask, useApp.getState().caseData);
      if (on) go(on);
    }
  };
  const onWheel = (e: React.WheelEvent) => {
    const m = mouse(e);
    const f = Math.exp(-e.deltaY * 0.0015);
    const k = Math.max(0.5, Math.min(200, view.k * f));
    const ff = k / view.k;
    setVb({ k, cx: m.x - (m.x - view.cx) / ff, cy: m.y - (m.y - view.cy) / ff });
  };

  // ---------- derived drawing data ----------
  const vparams = useMemo(() => caseData.vehicles.map(caseVehicleParams), [caseData.vehicles]);
  const damageFields = useMemo(
    () =>
      caseData.vehicles.map((v, i) => {
        const d = damageSpec(v);
        const p = vparams[i];
        return d && p ? fieldFromDamage(p, d) : null;
      }),
    [caseData.vehicles, vparams],
  );
  const preview = useMemo(() => {
    const lp = simple ? layoutPreview(caseData) : null;
    return lp ? { ...lp, geom: layoutGeometry(lp.vehicles, lp.layout, NEUTRAL_VALUES) } : null;
  }, [simple, caseData]);

  const t = app.time;
  const sc = active?.scenario;
  const out = active?.outcome;
  const poses = replay && sc && out ? posesAt(sc, out, t) : null;
  const tracks = useMemo(() => (replay && sc && out ? [0, 1].map((i) => groundMarks(sc, out, i)) : null), [replay, sc, out]);
  const slid = useMemo(() => (replay && sc && out ? [0, 1].map((i) => skidMarks(sc.vehicles[i], out, i)) : null), [replay, sc, out]);
  const replayFields = useMemo(() => {
    if (!sc || !out) return [null, null];
    if (out.damage?.[0].profile) return out.damage.map((d, i) => fieldFromProfile(sc.vehicles[i], d));
    if (simple && (sc.layout?.damage ?? sc.evidence.struck?.map((q) => q!.main))) return (sc.layout?.damage ?? sc.evidence.struck?.map((q) => q!.main))!.map((d, i) => fieldFromDamage(sc.vehicles[i], d!));
    const S = out.impact.S;
    return [0, 1].map((i) => crushFieldFor(sc.vehicles[i], out.poi[i], out.contactPoint, i === 0 ? { x: -S.x, y: -S.y } : S, out.energy[i]));
  }, [simple, sc, out]);
  const cloud = app.solver.posterior && !app.solver.stale ? app.solver.posterior.restCloud : [];
  const P = askCar === null ? '' : `P${askCar + 1}`;
  const hint = !simple
    ? null
    : pathDraw !== null
      ? pathDraw > 1
        ? 'Klikaj, którędy idzie pieszy. Jeden punkt: stoi w miejscu'
        : `Klikaj kolejne punkty toru P${pathDraw + 1}${free ? '' : onRails(caseData) ? ', dalej przez miejsce zderzenia' : ', a na końcu miejsce zderzenia'}`
      : tap === 'impact' && !caseData.impact
        ? 'Kliknij miejsce zderzenia'
        : tap === 'from' && caseData.vehicles[askCar!].heading === null
          ? `Kliknij tam, skąd nadjechało auto ${P}`
          : tap === 'rest' && !caseData.vehicles[askCar!].rest
            ? `Kliknij tam, gdzie stanęło auto ${P}`
            : null;

  // Scale bar
  const target = 110 / view.k;
  const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((n) => n >= target * 0.6) ?? 500;

  return (
    <div className="plan">
      <svg
        ref={ref}
        className={`plan-svg ${simple && (tap || drawing) ? 'crosshair' : ''} ${sketch ? 'sketch' : ''}`}
        onWheel={onWheel}
        onPointerDown={(e) => start(e, { kind: 'pan', x0: e.clientX, y0: e.clientY, vb: view, moved: false })}
        onPointerMove={onMove}
        onPointerUp={onUp}
        data-testid="plan2d"
        data-view={JSON.stringify([view.cx, view.cy])}
        data-scale={view.k}
      >
        <defs>
          {VEH_COLORS.map((c, i) => (
            <marker key={i} id={`arr${i}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill={c} />
            </marker>
          ))}
        </defs>
        <BaseLayer basemap={simple ? caseData.basemap : 'none'} src={base.src} site={caseData.site} tx={tx} size={size} sketch={sketch} roads={simple && !!caseData.roads?.length} />
        {simple && (!!caseData.roads?.length || roadDraw) && (
          <RoadLayer
            roads={caseData.roads ?? []}
            radii={caseData.corners}
            selected={ask === 'roads' ? selRoad : null}
            tx={tx}
            sketch={sketch}
            photo={caseData.basemap === 'ortho' || caseData.basemap === 'satellite'}
            draft={roadDraw && roadDraw.pts.length && hover ? makeRoad(roadDraw.kind, [...roadDraw.pts, hover], { width: roadDraw.width, kerb: roadDraw.kerb, radius: roadDraw.radius }) : null}
          />
        )}
        {simple && ask === 'roads' && !drawing && roadHandles()}
        {simple && roadDraw?.pts.map((p, k) => <circle key={`rp${k}`} cx={sx(p.x)} cy={sy(p.y)} r={4} fill="#7aa7ff" stroke="#fff" strokeWidth={1.5} />)}
        {overlay.src && (
          <g opacity={0.9} pointerEvents="none" data-testid="overlay-layer">
            <TileLayer src={overlay.src} site={caseData.site} tx={tx} />
          </g>
        )}
        {simple && <CurbLayer curbs={caseData.curbs ?? []} tx={tx} sketch={sketch} draft={curbDraw?.a ? { a: curbDraw.a, b: hover ?? curbDraw.a, height: curbDraw.height } : null} />}

        {/* uncertainty cloud of rest positions */}
        {replay &&
          cloud.map((c, k) => (
            <g key={k} opacity={0.35}>
              <circle cx={sx(c.x1)} cy={sy(c.y1)} r={2} fill={VEH_COLORS[0]} />
              <circle cx={sx(c.x2)} cy={sy(c.y2)} r={2} fill={VEH_COLORS[1]} />
            </g>
          ))}

        {/* skids of the driven cars, with what they were */}
        {replay &&
          free &&
          slid?.map((ms, i) => ms.map((m, j) => <path key={`sl${i}-${j}`} d={path(m.path)} fill="none" stroke="#0c0d0f" strokeOpacity={0.6} strokeWidth={Math.max(1.5, 0.18 * view.k)} strokeLinecap="round" data-testid={`slid${i}`} />))}
        {/* tyre marks + CoG paths */}
        {replay &&
          tracks &&
          sc &&
          out &&
          tracks.map((ms, i) =>
            ms.map((m, j) => (
              <path
                key={`${i}-${j}`}
                d={path(m.path)}
                fill="none"
                stroke={m.kind === 'tyre' ? '#0c0d0f' : '#8d8a83'}
                strokeWidth={m.kind === 'tyre' ? Math.max(1.5, 0.18 * view.k) : Math.max(1, 0.06 * view.k)}
                opacity={0.8}
                data-testid={`mark-${m.kind}${i}`}
              />
            )),
          )}
        {replay &&
          out &&
          [0, 1].map((i) => (
            <path key={`cog${i}`} d={path((out.post?.trajectory ?? []).map((q) => ({ x: q.s[i][0], y: q.s[i][1] })))} fill="none" stroke={VEH_COLORS[i]} strokeWidth={2} strokeDasharray="6 4" />
          ))}

        {simple && (
          <ObstacleLayer
            obstacles={caseData.obstacles ?? []}
            tx={tx}
            draft={objDraw?.a && hover ? { kind: objDraw.kind, a: objDraw.a, b: hover, width: objDraw.width, depth: objDraw.depth } : null}
            broken={replay && out ? objectHits(out).filter((ev) => ev.broken && ev.t <= t).map((ev) => ev.obstacle) : []}
          />
        )}

        {/* tyre / scrape marks found at the scene */}
        {simple &&
          caseData.vehicles.map((v, i) =>
            [...(v.skids ?? []), ...(skidDraw?.vehicle === i && skidDraw.pts.length ? [{ pts: [...skidDraw.pts, ...(hover ? [hover] : [])], when: skidDraw.when, kind: skidDraw.kind, draft: true }] : [])].map((m, k) => {
              const ink = sketch ? '#1d1f23' : '#0c0d0f';
              const mid = m.pts[Math.floor((m.pts.length - 1) / 2)];
              return (
                <g key={`sk${i}-${k}`} opacity={'draft' in m ? 0.7 : replay ? 0.5 : 1} data-testid={`skid${i}-${k}`}>
                  {!sketch && <path d={path(m.pts)} fill="none" stroke="#fff" strokeWidth={Math.max(3, 0.35 * view.k)} opacity={0.25} />}
                  <path
                    d={path(m.pts)}
                    fill="none"
                    stroke={m.kind === 'scrape' ? '#8a5a2b' : ink}
                    strokeWidth={m.kind === 'scrape' ? 1.5 : Math.max(2, 0.22 * view.k)}
                    strokeDasharray={m.kind === 'yaw' ? '10 4' : m.kind === 'scrape' ? '2 3' : undefined}
                    strokeLinecap="round"
                  >
                    <title>{`${SKID_KINDS[m.kind]} P${i + 1} (${m.when === 'before' ? 'przed zderzeniem' : 'po zderzeniu'}) — ${polyLen(m.pts).toFixed(1)} m`}</title>
                  </path>
                  {mid && (
                    <text x={sx(mid.x) + 6} y={sy(mid.y) - 6} className="sk-label" fill={VEH_COLORS[i]}>
                      {`P${i + 1} ${polyLen(m.pts).toFixed(1)} m`}
                    </text>
                  )}
                </g>
              );
            }),
          )}

        {/* where a roll-over began */}
        {simple &&
          caseData.vehicles.map((v, i) =>
            v.rollStart ? (
              <g key={`roll${i}`} data-testid={`rollstart${i}`} opacity={replay ? 0.6 : 1}>
                <circle cx={sx(v.rollStart.x)} cy={sy(v.rollStart.y)} r={11} fill={sketch ? '#fff' : '#1d1f23'} stroke={VEH_COLORS[i]} strokeWidth={2.5} />
                <text x={sx(v.rollStart.x)} y={sy(v.rollStart.y) + 5} textAnchor="middle" fontSize={14} fontWeight={700} fill={VEH_COLORS[i]} pointerEvents="none">
                  ⟲
                </text>
                <text x={sx(v.rollStart.x) + 14} y={sy(v.rollStart.y) - 10} className="sk-label" fill={VEH_COLORS[i]}>
                  {`początek dachowania P${i + 1}`}
                </text>
              </g>
            ) : null,
          )}

        {/* contacts with the infrastructure found at the scene */}
        {simple &&
          (caseData.contacts ?? []).map((c, k) => {
            const o = caseData.obstacles?.[c.obstacle];
            if (!o) return null;
            const p = o.b && o.kind !== 'shelter' ? { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 } : o.a;
            return (
              <g key={`ct${k}`} data-testid={`contact${k}`}>
                <circle cx={sx(p.x)} cy={sy(p.y)} r={14} fill="none" stroke={VEH_COLORS[c.vehicle]} strokeWidth={2.5} strokeDasharray="4 3" />
                <text x={sx(p.x) + 16} y={sy(p.y) + 4} className="sk-label" fill={VEH_COLORS[c.vehicle]}>
                  {`P${c.vehicle + 1}: ${CONTACT_EFFECT[c.effect]}`}
                </text>
              </g>
            );
          })}

        {/* drawn paths of travel before the impact */}
        {simple &&
          caseData.vehicles.map((v, i) => {
            const pts = v.path ?? [];
            if ((!pts.length && pathDraw !== i) || (v.stationary && !free)) return null;
            const all = [...pts, ...(pathDraw === i && hover ? [hover] : []), ...(caseData.impact && !free && !onRails(caseData) && pathDraw !== i ? [caseData.impact] : [])];
            const curve = smoothPath(all, 0.5).p;
            const editing = pathDraw === i;
            // a car that comes later is still on its way to the start of the path
            const from = free && !editing ? leadIn(v, i) : null;
            // stretches the car cannot drive at the speed in play (free run: the set speed; solved: the found one)
            const cv = caseValues;
            const speed = free ? (driveOf(v, i).ease ? 0 : driveOf(v, i).speed / 3.6) : cv ? (i === 0 ? cv.v1 : cv.v2) : 0;
            const chk = pathDraw === i ? null : pathCheck(all, speed, cv?.muRoad ?? SURFACES[caseData.surface].mu, vparams[i], SURFACES[caseData.surface].peak);
            return (
              <g key={`path${i}`} opacity={replay ? 0.45 : 0.9} data-testid={`path${i}`}>
                {from && <path d={path([from, pts[0]])} fill="none" stroke={VEH_COLORS[i]} strokeWidth={2} strokeDasharray="2 7" data-testid={`lead${i}`} />}
                <path d={path(curve)} fill="none" stroke="#fff" strokeWidth={5} opacity={0.5} />
                <path d={path(curve)} fill="none" stroke={VEH_COLORS[i]} strokeWidth={2.5} strokeDasharray="8 5" />
                {chk?.runs.map((r, k) => (
                  <path key={`bad${k}`} d={path(r)} fill="none" stroke="#e5484d" strokeWidth={6} opacity={0.75} strokeLinecap="round" data-testid={`path-bad${i}`}>
                    <title>{chk.tooTight ? 'łuk ciaśniejszy niż skręt kół pojazdu' : `za ciasno na ${(speed * 3.6).toFixed(0)} km/h (maks. ok. ${(chk.vmax * 3.6).toFixed(0)} km/h)`}</title>
                  </path>
                ))}
                {editing && pts.map((p, k) => <circle key={k} cx={sx(p.x)} cy={sy(p.y)} r={4} fill="#fff" stroke={VEH_COLORS[i]} strokeWidth={2} />)}
              </g>
            );
          })}

        {/* ways of the people on foot */}
        {movers.slice(2).map(({ i, path: pts }) => {
          const all = [...pts, ...(pathDraw === i && hover ? [hover] : [])];
          return (
            <g key={`ped${i}`} opacity={replay && app.playing ? 0.45 : 0.9} data-testid={`path${i}`}>
              {all.length > 1 && <path d={path(smoothPath(all, 0.5).p)} fill="none" stroke="#fff" strokeWidth={5} opacity={0.5} />}
              {all.length > 1 && <path d={path(smoothPath(all, 0.5).p)} fill="none" stroke={PED_COLOR} strokeWidth={2.5} strokeDasharray="2 5" strokeLinecap="round" />}
              {pathDraw === i && pts.map((p, k) => <circle key={k} cx={sx(p.x)} cy={sy(p.y)} r={4} fill="#fff" stroke={PED_COLOR} strokeWidth={2} />)}
            </g>
          );
        })}

        {/* ------------ simple-mode editing layers ------------ */}
        {simple && !free && !replay && preview && (
          <g opacity={step === 'crash' ? 1 : 0.55}>
            {[0, 1].map((i) => (
              <CarTop key={`poi${i}`} v={preview.vehicles[i]} pose={preview.geom.poi[i]} color={VEH_COLORS[i]} variant="ghost" crush={damageFields[i]} sx={sx} sy={sy} k={view.k} title={`Ustawienie w chwili zderzenia: ${vehicleName(caseData.vehicles[i], i)}`} />
            ))}
          </g>
        )}

        {/* wrecks (rest positions) */}
        {simple &&
          !free &&
          caseData.vehicles.map((v, i) => {
            const p = vparams[i];
            if (!v.rest || !p) return null;
            // while something is being drawn, clicks go to the map
            const editable = (step === 'crash' || step === 'cars') && !drawing;
            const f = p.lf + p.frontOverhang;
            const handle = toWorld(v.rest, f + 1.4, 0);
            return (
              <g key={`wreck${i}`}>
                <CarTop
                  v={p}
                  pose={v.rest}
                  color={VEH_COLORS[i]}
                  variant={replay ? 'outline' : sketch ? 'sketch' : 'wreck'}
                  crush={damageFields[i]}
                  sx={sx}
                  sy={sy}
                  k={view.k}
                  onPointerDown={editable ? (e) => start(e, { kind: 'wreck', i, dx: mouse(e).x - v.rest!.x, dy: mouse(e).y - v.rest!.y, x0: e.clientX, y0: e.clientY, moved: false }) : undefined}
                  title={`Wrak ${vehicleName(v, i)} — miejsce zatrzymania${editable ? ' (przeciągnij)' : ''}`}
                  testId={`wreck${i}`}
                />
                {editable && (
                  <g onPointerDown={(e) => start(e, { kind: 'rotate', i })} className="handle" data-testid={`rotate${i}`}>
                    <line x1={sx(toWorld(v.rest, f, 0).x)} y1={sy(toWorld(v.rest, f, 0).y)} x2={sx(handle.x)} y2={sy(handle.y)} stroke="#fff" strokeWidth={1.5} />
                    <circle cx={sx(handle.x)} cy={sy(handle.y)} r={9} fill="#fff" stroke={VEH_COLORS[i]} strokeWidth={3} />
                    <text x={sx(handle.x)} y={sy(handle.y) + 4} textAnchor="middle" className="handle-icon">
                      ↻
                    </text>
                    <title>Obróć wrak (przeciągnij) — {degStr(v.rest.psi)}</title>
                  </g>
                )}
                {v.restAttitude && v.restAttitude !== 'wheels' && (
                  <g pointerEvents="none" data-testid={`attitude${i}`}>
                    {(() => {
                      const cs = bodyCorners(p).map((q) => toWorld(v.rest!, q.x, q.y));
                      const [a, b, c2, dd] = cs;
                      return v.restAttitude === 'roof' ? (
                        <path d={`M${sx(a.x)},${sy(a.y)}L${sx(c2.x)},${sy(c2.y)}M${sx(b.x)},${sy(b.y)}L${sx(dd.x)},${sy(dd.y)}`} stroke={VEH_COLORS[i]} strokeWidth={2} />
                      ) : null;
                    })()}
                    <text x={sx(v.rest.x)} y={sy(v.rest.y) + 20} textAnchor="middle" className="sk-label" fill={VEH_COLORS[i]}>
                      {REST_ATTITUDE[v.restAttitude]}
                    </text>
                  </g>
                )}
                <text x={sx(v.rest.x)} y={sy(v.rest.y) + 4} className="veh-badge" textAnchor="middle">
                  P{i + 1}
                </text>
              </g>
            );
          })}

        {/* path points: drag to move, the pluses between them add points, a click picks one for removal */}
        {pathEdit &&
          movers.map(({ i, path: pts, name, color, idle }) => {
            if (!pts.length || idle) return null;
            const v = caseData.vehicles[i];
            const curve = pts.length > 1 ? smoothPath(pts, 0.5).p : pts;
            const at = (p: { x: number; y: number }) => curve.reduce((b, q) => (Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(b.x - p.x, b.y - p.y) ? q : b), curve[0]);
            const grab = (e: React.PointerEvent, k: number, insert: boolean) => start(e, { kind: 'pathPt', i, k, insert, x0: e.clientX, y0: e.clientY, moved: false });
            const p0 = vparams[i];
            const nx = curve[Math.min(4, curve.length - 1)];
            return (
              <g key={`pp${i}`} data-testid={`path-points${i}`}>
                {free && !replay && p0 && pts.length > 1 && (
                  <CarTop v={p0} pose={{ ...(leadIn(v, i) ?? pts[0]), psi: Math.atan2(nx.y - pts[0].y, nx.x - pts[0].x) }} color={color} variant="ghost" sx={sx} sy={sy} k={view.k} title={`${vehicleName(v, i)}: stąd rusza`} />
                )}
                {pts.slice(1).map((p, k) => {
                  const a = pts[k];
                  if (Math.hypot(sx(a.x) - sx(p.x), sy(a.y) - sy(p.y)) < 46) return null;
                  const m = at({ x: (a.x + p.x) / 2, y: (a.y + p.y) / 2 });
                  return (
                    <g key={`m${k}`} className="handle" opacity={0.85} onPointerDown={(e) => grab(e, k + 1, true)} data-testid={`path-add${i}-${k}`}>
                      <title>Dodaj punkt (kliknij albo przeciągnij)</title>
                      <circle cx={sx(m.x)} cy={sy(m.y)} r={13} fill="transparent" />
                      <circle cx={sx(m.x)} cy={sy(m.y)} r={6.5} fill="#fff" stroke={color} strokeWidth={1.5} />
                      <path d={`M${sx(m.x) - 3},${sy(m.y)}h6M${sx(m.x)},${sy(m.y) - 3}v6`} stroke={color} strokeWidth={1.6} />
                    </g>
                  );
                })}
                {pts.map((p, k) => (
                  <g key={k} className="handle" onPointerDown={(e) => grab(e, k, false)} data-testid={`path-pt${i}-${k}`}>
                    <title>{`${k ? `Punkt ${k + 1}` : 'Początek'} toru ${name}: przeciągnij, żeby przesunąć; kliknij, żeby usunąć`}</title>
                    <circle cx={sx(p.x)} cy={sy(p.y)} r={15} fill="transparent" />
                    <circle cx={sx(p.x)} cy={sy(p.y)} r={picked?.i === i && picked.k === k ? 10 : 8} fill={color} stroke="#fff" strokeWidth={2.5} />
                  </g>
                ))}
              </g>
            );
          })}
        {picked &&
          (() => {
            const p = movers[picked.i].path[picked.k];
            const [x, y] = [sx(p.x) + 14, sy(p.y) - 40];
            return (
              <g className="path-del" data-testid="path-del" onPointerDown={(e) => (e.stopPropagation(), dropPoint(picked))}>
                <rect x={x} y={y} width={92} height={28} rx={8} fill="#17181a" />
                <text x={x + 46} y={y + 18.5} textAnchor="middle" fill="#fff" fontSize={13} fontWeight={600}>
                  Usuń punkt
                </text>
              </g>
            );
          })()}

        {/* impact region + heading arrows */}
        {simple && !free && caseData.impact && (
          <g>
            <circle cx={sx(caseData.impact.x)} cy={sy(caseData.impact.y)} r={caseData.impactRadius * view.k} className="impact-region" />
            {step === 'crash' &&
              caseData.vehicles.map((v, i) => {
                const P = caseData.impact!;
                if (v.heading === null || onRails(caseData)) return null;
                const h = v.heading;
                const hx = P.x - HANDLE_DIST * Math.cos(h);
                const hy = P.y - HANDLE_DIST * Math.sin(h);
                return (
                  <g key={`hd${i}`} data-testid={`heading${i}`}>
                    <line x1={sx(hx)} y1={sy(hy)} x2={sx(P.x - 1.2 * Math.cos(h))} y2={sy(P.y - 1.2 * Math.sin(h))} stroke={VEH_COLORS[i]} strokeWidth={4} markerEnd={`url(#arr${i})`} />
                    <g
                      className="handle"
                      onPointerDown={(e) => {
                        if (drawing) return;
                        start(e, { kind: 'heading', i });
                      }}
                    >
                      <circle cx={sx(hx)} cy={sy(hy)} r={13} fill={VEH_COLORS[i]} stroke="#fff" strokeWidth={2} />
                      <text x={sx(hx)} y={sy(hy) + 4} textAnchor="middle" className="handle-label">
                        P{i + 1}
                      </text>
                      <title>{`Skąd jechał ${vehicleName(v, i)} — przeciągnij`}</title>
                    </g>
                  </g>
                );
              })}
            <g className="handle" onPointerDown={(e) => step === 'crash' && !drawing && start(e, { kind: 'impact' })} data-testid="impact">
              <circle cx={sx(caseData.impact.x)} cy={sy(caseData.impact.y)} r={9} fill="#ffd54a" stroke="#000" strokeWidth={1.5} />
              <text x={sx(caseData.impact.x)} y={sy(caseData.impact.y) + 4} textAnchor="middle" className="handle-icon dark">
                ✸
              </text>
              <title>Miejsce zderzenia</title>
            </g>
            {step === 'crash' && (
              <circle
                className="handle"
                cx={sx(caseData.impact.x + caseData.impactRadius)}
                cy={sy(caseData.impact.y)}
                r={6}
                fill="#ffd54a"
                onPointerDown={(e) => !drawing && start(e, { kind: 'radius' })}
              >
                <title>Promień niepewności miejsca zderzenia: {caseData.impactRadius.toFixed(1)} m (przeciągnij)</title>
              </circle>
            )}
          </g>
        )}

        {/* ------------ replay layers ------------ */}
        {replay && sc && out && (
          <>
            {!simple &&
              sc.evidence.rest.map((r, i) =>
                r ? (
                  <g key={`ev${i}`} className="ev" onPointerDown={(e) => start(e, { kind: 'evidence', i })}>
                    <circle cx={sx(r.x)} cy={sy(r.y)} r={Math.max(4, r.sigmaPos * view.k)} className="sigma" />
                    <CarTop v={sc.vehicles[i]} pose={r} color={EVIDENCE_COLOR} variant="outline" sx={sx} sy={sy} k={view.k} title={`Dowód: pozycja końcowa P${i + 1} (przeciągnij)`} />
                  </g>
                ) : null,
              )}
            {!simple &&
              out.poi.map((p, i) => (
                <polygon key={`poi${i}`} points={bodyCorners(sc.vehicles[i]).map((c) => toWorld(p, c.x, c.y)).map((q) => `${sx(q.x)},${sy(q.y)}`).join(' ')} fill="none" stroke={VEH_COLORS[i]} strokeWidth={1.2} strokeDasharray="2 3" />
              ))}
            {poses &&
              poses.slice(0, sc.alone ? 1 : 2).map((p, i) => (
                <CarTop key={`cur${i}`} v={sc.vehicles[i]} pose={p} color={VEH_COLORS[i]} crush={replayFields[i]} progress={crushProgress(t, out, i)} steer={steerAt(sc, out, t, i)} sx={sx} sy={sy} k={view.k} testId={`car${i}`} />
              ))}
            {pedsOf(out).map((p, k) => (
              <Person key={`person${k}`} run={p} t={t} label={k + 1} sx={sx} sy={sy} k={view.k} />
            ))}
            {out.status !== 'NO_CONTACT' && !simple && (
              <g>
                {out.impact.dv.map((dv, i) => (
                  <line key={i} x1={sx(out.poi[i].x)} y1={sy(out.poi[i].y)} x2={sx(out.poi[i].x + dv.x * 0.43)} y2={sy(out.poi[i].y + dv.y * 0.43)} stroke={VEH_COLORS[i]} strokeWidth={3} markerEnd={`url(#arr${i})`}>
                    <title>{`Δv${i + 1} = ${kmhStr(Math.hypot(dv.x, dv.y))}`}</title>
                  </line>
                ))}
                <line
                  x1={sx(out.contactPoint.x - 1.2 * out.impact.t.x)}
                  y1={sy(out.contactPoint.y - 1.2 * out.impact.t.y)}
                  x2={sx(out.contactPoint.x + 1.2 * out.impact.t.x)}
                  y2={sy(out.contactPoint.y + 1.2 * out.impact.t.y)}
                  stroke="#ffd54a"
                  strokeWidth={1.5}
                  strokeDasharray="3 2"
                />
              </g>
            )}
            {free &&
              app.freeRun?.result.logs.flatMap((l, i) =>
                (l?.skids ?? []).map((k) => {
                  const text = k.kind === 'under' ? 'podsterowność' : 'nadsterowność';
                  return (
                    <g key={`skw${i}${k.kind}`} transform={`translate(${sx(k.x)},${sy(k.y)})`} pointerEvents="none" data-testid={`skid-word${i}`}>
                      <circle r={4} fill={VEH_COLORS[i]} stroke="#fff" strokeWidth={1.5} />
                      <rect x={9} y={-11} width={text.length * 6.9 + 14} height={22} rx={7} fill="#fff" stroke={VEH_COLORS[i]} strokeWidth={1.5} />
                      <text x={16} y={4} fontSize={12.5} fontWeight={600} fill="#17181a">
                        {text}
                      </text>
                    </g>
                  );
                }),
              )}
            {simple &&
              (out.wheelBreaks ?? [])
                .filter((b) => b.damage.state === 'broken' && b.t <= t)
                .map((b) => (
                  <g key={`wb${b.vehicle}${b.wheel}`} transform={`translate(${sx(b.point.x)},${sy(b.point.y)})`} pointerEvents="none" data-testid="wheel-broken">
                    <circle r={4} fill="#17181a" stroke={VEH_COLORS[b.vehicle]} strokeWidth={2} />
                    <rect x={9} y={-11} width={108} height={22} rx={7} fill="#fff" stroke={VEH_COLORS[b.vehicle]} strokeWidth={1.5} />
                    <text x={16} y={4} fontSize={12.5} fontWeight={600} fill="#17181a">
                      koło wyłamane
                    </text>
                  </g>
                ))}
            {app.freeRun?.result.contact !== false && (
              <circle cx={sx(out.contactPoint.x)} cy={sy(out.contactPoint.y)} r={5} fill="#ffd54a" stroke="#000">
                <title>Obliczony punkt zderzenia</title>
              </circle>
            )}
          </>
        )}
      </svg>

      {/* overlays */}
      <div className="map-overlay top-right">
        {simple && <Layers />}
        <button className="icon-btn" title="Dopasuj widok" onClick={() => (useUi.setState({ focus: null }), setFitNo(fitNo + 1), setVb(null))}>
          <Icon name="fit" />
        </button>
        <button className="icon-btn" title="Przybliż" onClick={() => setVb({ ...view, k: view.k * 1.4 })}>
          <Icon name="plus" />
        </button>
        <button className="icon-btn" title="Oddal" onClick={() => setVb({ ...view, k: view.k / 1.4 })}>
          <Icon name="minus" />
        </button>
        <div className="north" title="Północ">
          N<br />▲
        </div>
      </div>
      <div className="map-overlay bottom-left scalebar">
        <div style={{ width: nice * view.k }} />
        <span>{nice} m</span>
      </div>
      {(base.src || overlay.src) && <div className="map-overlay bottom-right attribution">{[base.src, overlay.src].flatMap((s) => s?.attribution ?? []).join(' · ')}</div>}
      {base.error && <div className="map-overlay bottom-right attribution">Geoportal nie odpowiada, ortofotomapa niedostępna</div>}
      {hint && !replay && <div className="map-overlay map-hint">{hint}</div>}
    </div>
  );
}

export type { Pose };
