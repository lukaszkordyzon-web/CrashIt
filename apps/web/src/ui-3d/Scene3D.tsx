import { Line, OrbitControls, PerformanceMonitor } from '@react-three/drei';
import { Bloom, EffectComposer, N8AO, ToneMapping, Vignette } from '@react-three/postprocessing';
import { Canvas, useFrame } from '@react-three/fiber';
import { bodyCorners, type Curb, groundHeight, type Obstacle, type Pose, type Scenario, type SimOutcome, type VehicleParams, wheelPositions } from '@crashit/physics-core';
import { ToneMappingMode } from 'postprocessing';
import { type default as React, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { EVIDENCE_COLOR, paintOf } from '../colors';
import { TILE_SOURCES, tilesFor } from '../map/geo';
import { useBaseSource } from '../map/useTiles';
import { relief, surroundOffset } from '../simple/surround';
import { type GroundMark, groundMarks } from '../marks';
import { blowsOf, posesAt, replayStart, skidMarks, skidStart, toWorld } from '../playback';
import { caseCurbs, caseVehicleParams, damageSpec, type SimpleCase } from '../simple/case';
import { hasSolution, PRE_IMPACT_T, useActive, useApp, useStill } from '../store';
import { useUi } from '../store-extra';
import { Horizon, HORIZON, type Light, SkyDome, SkyLight, SUN, SUNLIGHT } from './Atmosphere';
import { CameraRig, ViewControls } from './CameraRig';
import { Car3D, type CarSpec } from './Car3D';
import { Debris } from './Debris';
import { type CrushField, crushFieldFor, fieldFromDamage, fieldFromProfile } from './deformation';
import { Grade } from './Grade';
import { groundMaterial, tyreMarkTexture } from './ground';
import { pedsOf } from '../pedestrian';
import { Person3D } from './Person3D';
import { Rain } from './Rain';
import { RoadObjects3D } from './RoadObjects3D';
import { Roads3D } from './Roads3D';
import { PhotoGround, PhotoTile, Surroundings3D } from './Surroundings3D';
import { Sparks } from './Sparks';
import { ContactShade, underObstacles } from './ContactShade';
import { Weathering } from './Weathering';
import { Studio } from './Studio';
import { useView3D } from './viewState';

function Ghost({ pose, v }: { pose: Pose; v: VehicleParams }) {
  const pts = useMemo(() => {
    const c = Math.cos(pose.psi);
    const s = Math.sin(pose.psi);
    const cs = bodyCorners(v).map((p) => new THREE.Vector3(pose.x + c * p.x - s * p.y, pose.y + s * p.x + c * p.y, 0.03));
    return [...cs, cs[0]];
  }, [pose, v]);
  return <Line points={pts} color={EVIDENCE_COLOR} lineWidth={1.5} dashed dashSize={0.25} gapSize={0.2} transparent opacity={0.7} />;
}

/** Marks of the sliding tyres, grooves of broken wheels and scratches of the body as flat ribbons on the ground, left behind as the cars move. */
function Marks({ sc, out }: { sc: Scenario; out: SimOutcome }) {
  const geoms = useMemo(() => {
    const res: Array<{ g: THREE.BufferGeometry; times: number[]; kind: GroundMark['kind']; key: string }> = [];
    [0, 1].forEach((i) => {
      const after = groundMarks(sc, out, i);
      // wheels locked by the braking before the impact
      const t0 = skidStart(sc, out, i);
      const before = t0 < 0 ? wheelPositions(sc.vehicles[i]).map((w) => {
        const n = Math.ceil(-t0 / 0.02);
        const times = Array.from({ length: n + 1 }, (_, k) => t0 * (1 - k / n));
        return { path: times.map((t) => toWorld(posesAt(sc, out, t)[i], w.a, w.b)), times, kind: 'tyre' as const };
      }) : [];
      const slid = skidMarks(sc.vehicles[i], out, i).map((m) => ({ ...m, kind: 'tyre' as const }));
      [...after, ...before, ...slid].forEach(({ path, times, kind }, j) => {
        if (path.length < 2) return;
        const pos: number[] = [];
        const uv: number[] = [];
        const idx: number[] = [];
        const hw = kind === 'tyre' ? 0.1 : 0.035;
        let run = 0;
        path.forEach((p, k) => {
          const q = path[Math.min(path.length - 1, k + 1)];
          const o = path[Math.max(0, k - 1)];
          let dx = q.x - o.x;
          let dy = q.y - o.y;
          const L = Math.hypot(dx, dy) || 1;
          dx /= L;
          dy /= L;
          const z = groundHeight(sc.curbs, p) + 0.012;
          pos.push(p.x - dy * hw, p.y + dx * hw, z, p.x + dy * hw, p.y - dx * hw, z);
          if (k) run += Math.hypot(p.x - path[k - 1].x, p.y - path[k - 1].y);
          uv.push(0, run / 2.5, 1, run / 2.5);
          if (k) idx.push(2 * k - 2, 2 * k - 1, 2 * k, 2 * k - 1, 2 * k + 1, 2 * k);
        });
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        g.setIndex(idx);
        res.push({ key: `${i}-${j}`, times, kind, g });
      });
    });
    return res;
  }, [sc, out]);
  useEffect(() => () => geoms.forEach((l) => l.g.dispose()), [geoms]);
  useFrame(() => {
    const t = useApp.getState().time;
    for (const l of geoms) {
      let k = 0;
      while (k < l.times.length && l.times[k] <= t) k++;
      l.g.setDrawRange(0, 6 * Math.max(0, k - 1));
    }
  });
  return (
    <>
      {geoms.map((l) => (
        <mesh key={l.key} geometry={l.g} renderOrder={1}>
          <meshBasicMaterial color={l.kind === 'tyre' ? '#050505' : '#b9b6ae'} alphaMap={tyreMarkTexture()} transparent opacity={l.kind === 'tyre' ? 0.78 : l.kind === 'gouge' ? 0.8 : 0.5} depthWrite={false} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-2} />
        </mesh>
      ))}
    </>
  );
}

/* ----------------------------- ground ----------------------------- */

function GridGround() {
  return (
    <>
      <mesh receiveShadow material={groundMaterial('asphalt')}>
        <planeGeometry args={[600, 600]} />
      </mesh>
      <gridHelper args={[120, 24, '#8a8f98', '#6a6f77']} rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.01]} />
    </>
  );
}

const flat = (x0: number, x1: number, y0: number, y1: number, z: number, _color: string, key: string) => (
  <mesh key={key} position={[(x0 + x1) / 2, (y0 + y1) / 2, z]} receiveShadow material={groundMaterial('marking')}>
    <planeGeometry args={[x1 - x0, y1 - y0]} />
  </mesh>
);

/** Schematic four-arm intersection: textured asphalt, pavements on kerbs of the case's kerb height, grass, markings. */
function SchemaGround({ curbH, wet, snow }: { curbH: number; wet: boolean; snow: boolean }) {
  const o = { wet, snow };
  const E = 300;
  const half = 3.5;
  const walk = 3;
  const curb = Math.max(0.004, curbH);
  const off = half + 1.5;
  const marks: React.ReactElement[] = [];
  for (let s = off + 6; s < 150; s += 9) {
    for (const sg of [-1, 1]) {
      marks.push(flat(sg * s - 1.5, sg * s + 1.5, -0.07, 0.07, 0.006, '#e8e8e4', `dx${s}${sg}`));
      marks.push(flat(-0.07, 0.07, sg * s - 1.5, sg * s + 1.5, 0.006, '#e8e8e4', `dy${s}${sg}`));
    }
  }
  for (const sg of [-1, 1]) {
    for (let y = -half + 0.25; y < half; y += 1) {
      const x0 = sg * off;
      marks.push(flat(Math.min(x0, x0 + sg * 4), Math.max(x0, x0 + sg * 4), y, y + 0.5, 0.006, '#ecece8', `zx${sg}${y}`));
      marks.push(flat(y, y + 0.5, Math.min(x0, x0 + sg * 4), Math.max(x0, x0 + sg * 4), 0.006, '#ecece8', `zy${sg}${y}`));
    }
  }
  // stop lines (right-hand traffic)
  marks.push(flat(-off - 4.9, -off - 4.5, -half, 0, 0.006, '#ecece8', 's1'));
  marks.push(flat(off + 4.5, off + 4.9, 0, half, 0.006, '#ecece8', 's2'));
  marks.push(flat(0, half, -off - 4.9, -off - 4.5, 0.006, '#ecece8', 's3'));
  marks.push(flat(-half, 0, off + 4.5, off + 4.9, 0.006, '#ecece8', 's4'));
  const blocks: React.ReactElement[] = [];
  for (const [qx, qy] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ]) {
    const cx = qx * (half + (E - half) / 2);
    const cy = qy * (half + (E - half) / 2);
    blocks.push(
      <mesh key={`pv${qx}${qy}`} position={[cx, cy, curb / 2]} receiveShadow castShadow material={groundMaterial('pavement', o)}>
        <boxGeometry args={[E - half, E - half, curb]} />
      </mesh>,
    );
    // kerb stones along both faces of the quadrant
    for (const along of ['x', 'y'] as const) {
      const len = 60;
      const px = along === 'x' ? qx * (half + len / 2) : qx * (half + 0.075);
      const py = along === 'x' ? qy * (half + 0.075) : qy * (half + len / 2);
      blocks.push(
        <mesh key={`kb${qx}${qy}${along}`} position={[px, py, curb / 2 + 0.002]} receiveShadow castShadow material={groundMaterial('kerb', o)}>
          <boxGeometry args={along === 'x' ? [len, 0.15, curb + 0.004] : [0.15, len, curb + 0.004]} />
        </mesh>,
      );
    }
    const g0 = half + walk;
    blocks.push(
      <mesh key={`gr${qx}${qy}`} position={[qx * (g0 + (E - g0) / 2), qy * (g0 + (E - g0) / 2), curb + 0.004]} receiveShadow material={groundMaterial('grass', o)}>
        <planeGeometry args={[E - g0, E - g0]} />
      </mesh>,
    );
  }
  return (
    <>
      <mesh receiveShadow material={groundMaterial('asphalt', o)}>
        <planeGeometry args={[2 * E, 2 * E]} />
      </mesh>
      {blocks}
      {marks}
    </>
  );
}

/** Kerb stones of user-drawn kerbs (on map tiles / grid): a concrete strip on the raised side of each face. */
function KerbStones({ curbs }: { curbs: Curb[] }) {
  return (
    <>
      {curbs.map((c, k) => {
        const dx = c.b.x - c.a.x;
        const dy = c.b.y - c.a.y;
        const len = Math.min(200, Math.hypot(dx, dy));
        const ang = Math.atan2(dy, dx);
        const nx = -Math.sin(ang);
        const ny = Math.cos(ang);
        const mx = c.a.x + Math.cos(ang) * (len / 2) + nx * 0.075;
        const my = c.a.y + Math.sin(ang) * (len / 2) + ny * 0.075;
        return (
          <mesh key={k} position={[mx, my, c.height / 2]} rotation={[0, 0, ang]} castShadow receiveShadow material={groundMaterial('kerb')}>
            <boxGeometry args={[len, 0.15, c.height]} />
          </mesh>
        );
      })}
    </>
  );
}

/** Ground meshes render first (a ditch is drawn over them without the depth test, everything else after it). */
function GroundFirst({ children }: { children: React.ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => ref.current?.traverse((o) => void (o.renderOrder = -2)));
  return <group ref={ref}>{children}</group>;
}

/** Night: street lamps near the scene light the road (warm pools), the rest is dark. */
function NightLights({ obstacles, focus, lit }: { obstacles: Obstacle[]; focus: { x: number; y: number }; lit: boolean }) {
  const lamps = lit
    ? obstacles
        .filter((o) => o.kind === 'lamp')
        .sort((a, b) => Math.hypot(a.a.x - focus.x, a.a.y - focus.y) - Math.hypot(b.a.x - focus.x, b.a.y - focus.y))
        .slice(0, 6)
    : [];
  return (
    <>
      {lamps.map((o, k) => (
        <pointLight key={k} position={[o.a.x, o.a.y, 7.6]} intensity={160} distance={30} decay={2} color="#ffd59a" />
      ))}
      {/* without lamps: a weak moonlight-like fill, plus generic street lighting when the scene is lit but no lamp was placed */}
      {lit && lamps.length === 0 && <pointLight position={[focus.x, focus.y, 9]} intensity={260} distance={45} decay={2} color="#ffd59a" />}
    </>
  );
}

function TileGround({ c }: { c: SimpleCase }) {
  const src = TILE_SOURCES[c.basemap as 'osm' | 'satellite'];
  const tiles = useMemo(() => tilesFor(c.site, src, { x0: -120, x1: 120, y0: -120, y1: 120 }, 4, 64), [c.site, src]);
  return (
    <>
      <mesh position={[0, 0, -0.01]} material={groundMaterial('asphalt')}>
        <planeGeometry args={[600, 600]} />
      </mesh>
      {tiles.map((t) => (
        <PhotoTile key={t.key} t={t} z={FLAT} lift={0} wet={false} detail={c.basemap === 'osm' ? 0.4 : 1} />
      ))}
    </>
  );
}

const FLAT = () => 0;
const NONE: Obstacle[] = [];

/* ----------------------------- scene ----------------------------- */

export function Scene3D() {
  const app = useStill();
  const active = useActive();
  const simple = app.mode === 'simple';
  const replay = !simple || hasSolution(app);
  const c = app.caseData;
  const free = useUi((s) => s.simMode === 'free') && simple;

  const specs = useMemo((): Array<CarSpec | null> => {
    if (replay && active) {
      const { scenario: sc, outcome: out } = active;
      return [0, 1].slice(0, sc.alone ? 1 : 2).map((i) => {
        let field: CrushField | null = null;
        const dmg = out.damage?.[i];
        const blows = blowsOf(out, i);
        const met = out.detail && !out.dents?.some((d) => d.vehicle === i) ? { match: out.detail.height, car: i } : undefined;
        // later impacts crushed it further: the shape after the first one is needed as well
        const more = blows.length > 1 && blows[blows.length - 1].crush.some((q, k) => q - blows[0].crush[k] > 0.01);
        let first: CrushField | null | undefined;
        if (dmg?.profile && more) first = fieldFromProfile(sc.vehicles[i], { ...dmg, profile: dmg.profile.map((e, k) => ({ ...e, crush: blows[0].crush[k] })) }, met);
        if (dmg?.profile) field = fieldFromProfile(sc.vehicles[i], dmg, met);
        else if (sc.layout ?? sc.evidence.struck?.map((q) => q!.main)) field = fieldFromDamage(sc.vehicles[i], (sc.layout?.damage ?? sc.evidence.struck?.map((q) => q!.main))![i]!);
        else if (out.status !== 'NO_CONTACT') {
          const S = out.impact.S;
          field = crushFieldFor(sc.vehicles[i], out.poi[i], out.contactPoint, i === 0 ? { x: -S.x, y: -S.y } : S, out.energy[i]);
        }
        const cv = simple ? c.vehicles[i] : undefined;
        return { v: sc.vehicles[i], field, first, staticPose: null, paint: paintOf(cv?.paint, i), model3d: cv?.model3d, wheelDmg: out.damage?.[i].wheels, outcome: out };
      });
    }
    return c.vehicles.map((cv, i) => {
      if (i && free && c.alone) return null;
      const v = caseVehicleParams(cv);
      if (free) {
        // before a free run the cars wait at the start of their paths
        const [a, b] = cv.path ?? [];
        // no path yet: the car stands where it was put on the map
        if (v && !b && cv.rest) return { v, field: null, staticPose: cv.rest, paint: paintOf(cv.paint, i), model3d: cv.model3d };
        return v && a && b ? { v, field: null, staticPose: { x: a.x, y: a.y, psi: Math.atan2(b.y - a.y, b.x - a.x) }, paint: paintOf(cv.paint, i), model3d: cv.model3d } : null;
      }
      if (!v || !cv.rest) return null;
      const d = damageSpec(cv);
      // a wreck lying on its side / roof (rotation about the forward axis: + lifts the left side)
      const staticRoll = cv.restAttitude === 'roof' ? Math.PI : cv.restAttitude === 'right' ? Math.PI / 2 : cv.restAttitude === 'left' ? -Math.PI / 2 : 0;
      return { v, field: d ? fieldFromDamage(v, d) : null, staticPose: cv.rest, paint: paintOf(cv.paint, i), model3d: cv.model3d, staticRoll };
    });
  }, [replay, active, c.vehicles, c.alone, simple, free]);
  const curbs = useMemo(() => (simple ? caseCurbs(c) : (active?.scenario.curbs ?? [])), [simple, c, active]);
  const roads = simple ? (c.roads ?? []) : [];
  const wx = simple ? c.weather : undefined;
  const night = wx?.light === 'night' || wx?.light === 'nightLit';
  const dusk = wx?.light === 'dusk';
  const { quality, camera: camMode, xray, studio: darkRoom } = useView3D();
  const studio = xray && darkRoom;
  const [sharp, setSharp] = useState(1);
  const high = quality === 'high';
  const overcast = wx?.sky === 'cloudy' || wx?.sky === 'rain' || wx?.sky === 'heavyRain' || wx?.sky === 'snow' || wx?.sky === 'fog';
  const fogFar = wx?.sky === 'fog' ? Math.max(25, (wx.visibility ?? 100) * 1.3) : wx?.sky === 'heavyRain' ? 160 : wx?.sky === 'snow' ? 260 : 900;
  const fogNear = wx?.sky === 'fog' ? 4 : wx?.sky === 'heavyRain' ? 30 : 90;
  const light: Light = night ? 'night' : overcast ? 'overcast' : dusk ? 'dusk' : 'day';
  const haze = wx?.sky === 'fog' ? (night ? '#11151d' : '#b9bfc5') : wx?.sky === 'heavyRain' ? (night ? '#0d1119' : '#98a1aa') : undefined;
  const fogColor = haze ?? HORIZON(light);
  const wet = simple && (c.surface === 'wet' || wx?.sky === 'rain' || wx?.sky === 'heavyRain');
  const snow = simple && (c.surface === 'snow' || wx?.sky === 'snow');
  const schemaKerb = curbs.filter((k) => Math.hypot(k.b.x - k.a.x, k.b.y - k.a.y) > 100);
  const drawnKerbs = curbs.filter((k) => !schemaKerb.includes(k));

  const pts = replay && active ? [...active.outcome.poi, ...active.outcome.rest] : free ? c.vehicles.flatMap((v) => (v.path ?? []).map((p) => ({ ...p, psi: 0 }))) : c.vehicles.flatMap((v) => (v.rest ? [v.rest] : []));
  if (c.impact && simple && !free) pts.push({ ...c.impact, psi: 0 });
  if (!pts.length) pts.push({ x: 0, y: 0, psi: 0 });
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const span = Math.max(10, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  // look at the impact (where the action is), framed to include the rest positions
  const struck = replay && active && active.outcome.status === 'NO_CONTACT' ? pedsOf(active.outcome).find((p) => p.hit)?.hit?.at : undefined;
  const focus = struck ?? (replay && active) ? (struck ?? active!.outcome.contactPoint) : (free ? null : c.impact) ?? { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  const mid = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  const center = new THREE.Vector3(0.65 * focus.x + 0.35 * mid.x, 0.65 * focus.y + 0.35 * mid.y, 0.55);
  const d = Math.min(30, Math.max(10.5, span * 0.95));
  const basemap = simple ? c.basemap : 'none';
  const photo = useBaseSource(basemap, c.site).src;
  const isPhoto = basemap === 'ortho' && !!photo;
  // the relief is flat where the cars move
  const sur = simple && basemap !== 'schema' && basemap !== 'none' ? c.surround : undefined;
  const off = useMemo(() => (sur ? surroundOffset(sur, c.site) : null), [sur, c.site]);
  const flatR = Math.round(Math.max(30, span / 2 + 12));
  const ground = useMemo(() => relief(isPhoto && off ? sur?.terrain : undefined, off ?? { x: 0, y: 0 }, flatR), [isPhoto, off, sur, flatR]);
  const photoAt = useMemo(() => ({ x: Math.round(center.x), y: Math.round(center.y) }), [Math.round(center.x), Math.round(center.y)]); // eslint-disable-line react-hooks/exhaustive-deps
  const L = SUNLIGHT[light];
  const sun = SUN[light];
  const R = Math.min(60, Math.max(22, span * 1.3));
  const tStart = active ? replayStart(active.scenario, active.outcome) : -PRE_IMPACT_T;
  const obstacles = (simple ? c.obstacles : active?.scenario.obstacles) ?? NONE;
  const shade = useMemo(() => underObstacles(obstacles, (p) => ground(p.x, p.y) + groundHeight(curbs, p)), [obstacles, ground, curbs]);

  return (
    <>
      <Canvas
        shadows="percentage"
        dpr={high ? 1 + sharp * (Math.min(2, Math.max(1, window.devicePixelRatio)) - 1) : 1}
        gl={{ antialias: false, powerPreference: 'high-performance' }}
        camera={{ position: [center.x - 0.62 * d, center.y - 0.8 * d, 0.27 * d + 0.4], up: [0, 0, 1], fov: 34, near: 0.08, far: 2000 }}
        data-testid="scene3d"
      >
        {studio ? <Studio x={center.x} y={center.y} high={high} /> : <SkyDome light={light} fog={haze} />}
        {!studio && !haze && basemap !== 'osm' && basemap !== 'satellite' && <Horizon light={light} />}
        {!studio && <fog attach="fog" args={[fogColor, fogNear, fogFar]} />}
        {!studio && <SkyLight light={light} dim={wx?.light === 'nightLit' ? 1.6 : 1} />}
        {/* a graphics card that cannot keep up gets fewer pixels rather than fewer frames */}
        <PerformanceMonitor bounds={() => [42, 56]} factor={1} step={0.25} flipflops={3} onChange={({ factor }) => setSharp(factor)} onFallback={() => setSharp(0.25)} />
        <Weathering light={light} storm={wx?.sky === 'heavyRain'} still={studio} />
        {!studio && <ContactShade list={shade} />}
        {night && <NightLights obstacles={c.obstacles ?? []} focus={focus} lit={wx?.light === 'nightLit'} />}
        <directionalLight
          key={high ? 'h' : 'e'}
          position={[center.x + sun.x * 70, center.y + sun.y * 70, sun.z * 70]}
          intensity={studio ? 1.1 : L.power}
          color={L.color}
          castShadow
          shadow-mapSize={high ? [4096, 4096] : [1024, 1024]}
          shadow-bias={-0.0002}
          shadow-normalBias={0.025}
          shadow-radius={light === 'overcast' ? 6 : 2}
        >
          <orthographicCamera attach="shadow-camera" args={[-R, R, R, -R, 1, 200]} />
        </directionalLight>
        <SunTarget x={center.x} y={center.y} />
        <GroundFirst>
          {studio ? null : isPhoto ? (
            <PhotoGround site={c.site} src={photo} centre={photoAt} z={ground} wet={wet} high={high} />
          ) : roads.length > 0 ? (
            <Roads3D roads={roads} radii={c.corners} snow={snow} wet={wet} grass={high ? { x: center.x, y: center.y } : null} obstacles={obstacles} />
          ) : basemap === 'schema' ? (
            <SchemaGround curbH={schemaKerb.length ? Math.max(...schemaKerb.map((k) => k.height)) : 0} wet={wet} snow={snow} />
          ) : basemap === 'osm' || basemap === 'satellite' ? (
            <TileGround c={c} />
          ) : (
            <GridGround />
          )}
        </GroundFirst>
        {!studio && sur && off && <Surroundings3D s={sur} off={off} z={ground} obstacles={obstacles} />}
        <RoadObjects3D obstacles={studio ? [] : obstacles} focus={focus} active={replay ? active : null} />
        {!studio && (basemap !== 'schema' ? curbs : drawnKerbs).length > 0 && <KerbStones curbs={basemap !== 'schema' ? curbs : drawnKerbs} />}
        {replay && active && <Marks sc={active.scenario} out={active.outcome} />}
        {replay && active && active.scenario.evidence.rest.map((r, i) => r && <Ghost key={i} pose={r} v={active.scenario.vehicles[i]} />)}
        {replay && active && active.outcome.status !== 'NO_CONTACT' && (
          <mesh position={[active.outcome.contactPoint.x, active.outcome.contactPoint.y, 0.02]}>
            <ringGeometry args={[0.17, 0.21, 48]} />
            <meshBasicMaterial color="#ffd54a" transparent opacity={0.85} depthWrite={false} />
          </mesh>
        )}
        {specs.map((s, i) => s && <Car3D key={`${i}-${replay}`} spec={s} index={i} tStart={tStart} lights={night || dusk || wx?.sky === 'fog' || wet} hideTag={camMode === `driver${i}`} />)}
        {replay && active && pedsOf(active.outcome).map((p, i) => <Person3D key={`ped${i}`} run={p} index={i} />)}
        {replay && active && active.outcome.status !== 'NO_CONTACT' && <Debris sc={active.scenario} out={active.outcome} />}
        {replay && active && <Sparks sc={active.scenario} out={active.outcome} />}
        {!studio && (wx?.sky === 'rain' || wx?.sky === 'heavyRain' || wx?.sky === 'snow') && <Rain kind={wx.sky} center={center} />}
        <EffectComposer multisampling={high ? 4 : 2} enableNormalPass={false}>
          {high ? <N8AO aoRadius={0.75} intensity={2.4} distanceFalloff={0.5} halfRes quality="medium" /> : <></>}
          <Bloom luminanceThreshold={1.6} luminanceSmoothing={0.3} intensity={0.45} mipmapBlur radius={0.6} />
          <ToneMapping mode={ToneMappingMode.AGX} />
          <Grade contrast={0.35} saturation={0.06} tone={studio ? 0 : light === 'overcast' ? 0.5 : 1} />
          <Vignette offset={0.28} darkness={0.42} />
        </EffectComposer>
        <CameraRig home={center} distance={d} />
        <OrbitControls target={center} makeDefault maxPolarAngle={Math.PI / 2 - 0.02} minDistance={1.5} maxDistance={150} enableDamping enabled={camMode === 'orbit' || camMode === 'top'} />
      </Canvas>
      <ViewControls replay={replay} />
    </>
  );
}

/** The directional light aims at the scene centre (its default target is the world origin). */
function SunTarget({ x, y }: { x: number; y: number }) {
  useFrame(({ scene }) => {
    scene.traverse((o) => {
      const l = o as THREE.DirectionalLight;
      if (l.isDirectionalLight && (l.target.position.x !== x || l.target.position.y !== y)) {
        l.target.position.set(x, y, 0);
        l.target.updateMatrixWorld();
      }
    });
  });
  return null;
}
