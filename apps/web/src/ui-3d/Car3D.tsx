import { cogHeightOf, type Pose, rollCogHeight, type Scenario, type SimOutcome, type VehicleParams, type WheelDamage } from '@crashit/physics-core';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { type Paint, VEH_COLORS } from '../colors';
import { carStress } from '../stress';
import { useUi } from '../store-extra';
import { ForceArrows } from './ForceArrows';
import { StressWords } from './StressWords';
import { bindBars, LOADED, SOFT, stressLook } from './stressLook';
import { studioLight } from './Studio';
import { brakingAt, crushProgress, posesAt, steerAt, skidsBefore, rollAt, staticAttitude, suspensionTrack } from '../playback';
import { caseCurbs } from '../simple/case';
import { getActive, replayEnd, useActive, useApp } from '../store';
import { carBody, type MatName } from './carBody';
import { carMaterials, crackMaterial, ghostMaterial, paintMaterial, plateMaterial, polish, reflect } from './carMaterials';
import { wheelGeometry } from './carWheel';
import { useCustomModel } from './customModel';
import { type CrushField, fieldsOf, shatter, tornAt, wheelPush } from './deformation';
import { type Crushed, crushAssembly, type PartKind, type SheetMesh } from './sheet';
import { useView3D } from './viewState';

export interface CarSpec {
  v: VehicleParams;
  field: CrushField | null;
  /** Fixed pose (wreck view before solving); null = animated from the active outcome. */
  staticPose: Pose | null;
  paint: Paint;
  model3d?: { key: string; flip: boolean; part?: number };
  /** Wheels bent / jammed by the crush (replay only). */
  wheelDmg?: WheelDamage[];
  /** Outcome being replayed (crush grows with the contact phase of the detailed model). */
  outcome?: SimOutcome;
  /** Roll of a wreck shown at rest (on its side / roof) [rad]. */
  staticRoll?: number;
}

interface Part {
  mat: MatName | 'custom' | 'crack';
  geom: THREE.BufferGeometry;
  material?: THREE.Material | THREE.Material[];
  /** Undeformed and final shape; null = not touched by the crush. */
  morph: { base: Float32Array; baseN: Float32Array; delta: Float32Array; normal: Float32Array } | null;
  /** Index without the shattered pieces, used once the crush has developed. */
  whole?: THREE.BufferAttribute;
  brokenIndex?: THREE.BufferAttribute;
  /** Where the sheet is torn (see `tearable`). */
  tear?: Float32Array;
}

const BRITTLE: Partial<Record<MatName, number>> = { glass: 0.035, privacy: 0.035, lens: 0.05, tailLens: 0.05, drl: 0.05, tailLed: 0.05, beam: 0.06, projector: 0.06, indicator: 0.06, mirror: 0.05 };
/** Crush share at which glass and lamps burst. */
const BURST = 0.3;

/** How the parts of a material take the crush: panels fold and tear, fittings go with their panel, the rest is rigid. */
const KIND: Partial<Record<Part['mat'], PartKind>> = {
  seam: 'on', seal: 'on', slat: 'on', lampBase: 'on', tailBase: 'on', lens: 'on', tailLens: 'on', drl: 'on', tailLed: 'on', indicator: 'on',
  beam: 'hard', projector: 'hard', mirror: 'hard', plate: 'hard', seat: 'hard', iron: 'hard', alloy: 'hard', spring: 'hard', tank: 'hard',
};
/** Long rails and pipes of these materials bend all the same. */
const LONG = new Set<Part['mat']>(['iron', 'alloy']);

interface Source {
  geom: THREE.BufferGeometry;
  mat: Part['mat'];
  material?: Part['material'];
}
function deformAll(src: Source[], field: CrushField | null, height: number): Part[] {
  const whole = (p: Source): Part => ({ mat: p.mat, geom: p.geom, material: p.material, morph: null });
  if (!field) return src.map(whole);
  const meshes: SheetMesh[] = src.map(({ geom, mat }) => {
    if (!geom.attributes.normal) geom.computeVertexNormals();
    const pos = Float32Array.from(geom.attributes.position.array as Float32Array);
    return { pos, nrm: Float32Array.from(geom.attributes.normal.array as Float32Array), index: geom.index?.array ?? Uint32Array.from({ length: pos.length / 3 }, (_, i) => i), kind: LONG.has(mat) ? 'sheet' : (KIND[mat] ?? 'sheet'), onTop: mat === 'plate' };
  });
  const res = crushAssembly(field, meshes, height, src);
  return src.flatMap((p, k) => {
    const m = res[k];
    return m ? deformed(p, meshes[k], m, field, height) : [whole(p)];
  });
}

function deformed({ geom: src, mat, material }: Source, { pos: base, nrm: baseN }: SheetMesh, m: Crushed, field: CrushField, height: number): Part[] {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(base.slice(), 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(baseN.slice(), 3));
  for (const k of ['uv', 'uv1', 'color', 'bar']) if (src.attributes[k]) geom.setAttribute(k, src.attributes[k]);
  geom.setIndex(src.index);
  for (const g of src.groups) geom.addGroup(g.start, g.count, g.materialIndex);
  const part: Part = { mat, geom, material, morph: { base, baseN, delta: m.delta, normal: m.normal } };
  const out = [part];
  const limit = BRITTLE[mat as MatName];
  if (!src.index || src.groups.length > 1) return out;
  let I: ArrayLike<number> = src.index.array;
  const count = I.length;
  if (limit !== undefined) {
    // the windscreen is laminated: it cracks but stays in the frame
    const s = shatter(base, I, m.delta, limit, mat === 'glass' ? (cx, cy, cz) => Math.abs(cy) < 0.2 && cx > 0.15 && cz > 0.55 * height : undefined);
    if (s.laminated.length) out.push(cracked(part, s.laminated));
    I = s.index;
  } else {
    const rip = SKIN.has(mat);
    const kept: number[] = [];
    const tear = m.tear ?? new Float32Array(base.length / 3);
    let any = !!m.tear;
    for (let k = 0; rip && k < tear.length; k++) {
      const q = Math.max(...fieldsOf(field).map((f) => tornAt(f, base[3 * k], base[3 * k + 1], base[3 * k + 2], height)));
      if (q > 0.2) any = true;
      tear[k] = Math.max(tear[k], q);
    }
    if (any && mat !== 'custom') {
      part.tear = tear;
      geom.setAttribute('tear', new THREE.BufferAttribute(new Float32Array(tear.length), 1));
    }
    for (let k = 0; k < I.length; k += 3) if (!((m.torn?.[k / 3] ?? 0) > (mat === 'custom' ? 0 : 1)) && Math.min(tear[I[k]], tear[I[k + 1]], tear[I[k + 2]]) < 0.75) kept.push(I[k], I[k + 1], I[k + 2]);
    I = kept;
  }
  if (I.length < count) {
    part.whole = src.index;
    part.brokenIndex = new THREE.BufferAttribute(Uint32Array.from(I), 1);
  }
  return out;
}

/** Crack pattern over the laminated windscreen (shares its deforming vertices). */
function cracked(p: Part, index: number[]): Part {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', p.geom.attributes.position);
  geom.setAttribute('normal', p.geom.attributes.normal);
  const b = p.morph!.base;
  const uv = new Float32Array((b.length / 3) * 2);
  let x0 = Infinity;
  let x1 = -Infinity;
  for (const i of index) [x0, x1] = [Math.min(x0, b[3 * i]), Math.max(x1, b[3 * i])];
  for (let i = 0; i < b.length / 3; i++) {
    uv[2 * i] = b[3 * i + 1] / 1.5 + 0.5;
    uv[2 * i + 1] = (b[3 * i] - x0) / (x1 - x0 || 1);
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geom.setIndex(index);
  return { mat: 'crack', geom, morph: null };
}

/** How far the wheel has folded at time t (a tenth of a second from the strike). */
const broke = (b: { t: number }, t: number) => Math.max(0, Math.min(1, (t - b.t) / 0.1));

/** Rolling angle of the wheels and steering angle of the front wheels along the replay. */
function wheelMotion(sc: Scenario, o: SimOutcome, i: number, tStart: number) {
  const dt = 1 / 60;
  const n = Math.ceil((replayEnd(o) - tStart) / dt) + 2;
  const v = sc.vehicles[i];
  const r = v.wheelRadius ?? 0.31;
  const at = [
    [v.lf, v.track / 2],
    [v.lf, -v.track / 2],
    [-v.lr, v.track / 2],
    [-v.lr, -v.track / 2],
  ];
  const spin = new Float32Array(4 * n);
  const steer = new Float32Array(n);
  steer[0] = steerAt(sc, o, tStart, i);
  for (let k = 1; k < n; k++) {
    const t = tStart + k * dt;
    const a = posesAt(sc, o, t - dt)[i];
    const b = posesAt(sc, o, t)[i];
    const psi = (a.psi + b.psi) / 2;
    const [c, s] = [Math.cos(psi), Math.sin(psi)];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const u = c * dx + s * dy;
    const dpsi = b.psi - a.psi;
    steer[k] = steerAt(sc, o, t, i);
    for (let j = 0; j < 4; j++) {
      const cfg = sc.wheels[i][j];
      const locked = skidsBefore(sc, o, t, i) || o.wheelBreaks?.some((b) => b.vehicle === i && b.wheel === j && b.t <= t && b.damage.state === 'broken') || (t > 0 && (cfg.mode === 'locked' || o.damage?.[i].wheels[j].state === 'jammed'));
      const along = u - dpsi * at[j][1];
      spin[4 * k + j] = spin[4 * (k - 1) + j] + (locked ? 0 : along / r);
    }
  }
  return (t: number) => {
    const k = Math.max(0, Math.min(n - 1, Math.round((t - tStart) / dt)));
    return { steer: steer[k], spin: spin.subarray(4 * k, 4 * k + 4) };
  };
}

export function Car3D({ spec, index, tStart, lights, hideTag }: { spec: CarSpec; index: number; tStart: number; lights: boolean; hideTag: boolean }) {
  const body3d = useMemo(() => carBody(spec.v), [spec.v]);
  const paint = useMemo(() => paintMaterial(spec.paint), [spec.paint]);
  const plate = useMemo(() => plateMaterial(index), [index]);
  const M = carMaterials();
  // own lamps: the brake lights of one car do not light the other's
  const tail = useMemo(() => M.m.tailLed.clone() as THREE.MeshBasicMaterial, [M]);
  useEffect(() => () => tail.dispose(), [tail]);
  const custom = useCustomModel(spec.model3d, spec.v);
  const parts = useMemo(
    () => deformAll(custom ? custom.meshes.map((m) => ({ geom: m.geometry, mat: 'custom', material: m.paintable ? paint : m.material })) : body3d.parts, spec.field, spec.v.height),
    [body3d, custom, spec.field, spec.v.height, paint],
  );
  const xray = useView3D((q) => q.xray) && !custom;
  useEffect(() => () => parts.forEach((p) => p.morph && p.geom.dispose()), [parts]);
  const simpleCase = useApp((s) => (s.mode === 'simple' ? s.caseData : null));
  const curbs = useMemo(() => (simpleCase ? caseCurbs(simpleCase) : undefined), [simpleCase]);
  const active = useActive();
  const susp = useMemo(() => {
    if (spec.staticPose) return null;
    return active ? suspensionTrack(active.scenario, active.outcome, index, tStart) : null;
  }, [spec.staticPose, active, index, tStart]);
  const motion = useMemo(() => (spec.staticPose || !active ? null : wheelMotion(active.scenario, active.outcome, index, tStart)), [spec.staticPose, active, index, tStart]);
  const still = useMemo(() => (spec.staticPose ? staticAttitude(spec.v, spec.staticPose, curbs) : null), [spec.staticPose, spec.v, curbs]);
  const group = useRef<THREE.Group>(null);
  const rollG = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  // cross-section used by the roll-over physics (same as in the post-impact model)
  const rollGeom = useMemo(() => ({ b: spec.v.track / 2 + 0.08, h: cogHeightOf(spec.v), br: 0.36 * spec.v.width, H: spec.v.height }), [spec.v]);
  const breaks = useMemo(() => {
    const all = (spec.staticPose ? null : active?.outcome.wheelBreaks)?.filter((b) => b.vehicle === index) ?? [];
    // a wheel bent first and broken later: the last one counts
    return all.filter((b, k) => !all.slice(k + 1).some((c) => c.wheel === b.wheel));
  }, [spec.staticPose, active, index]);
  const wheels = useRef<Array<THREE.Group | null>>([]);
  const spinners = useRef<Array<THREE.Group | null>>([]);
  const cracks = useRef<THREE.Group>(null);
  const beams = useRef<THREE.Group>(null);
  /** The headlamps were hit (they go out when the glass bursts). */
  const lampsHit = parts.some((p) => p.mat === 'beam' && p.brokenIndex);
  const gl = useThree((s) => s.gl);
  const lamps = useMemo(() => (xray ? studioRoom(gl) : null), [xray, gl]);
  // stress in the body: colours on the sheet metal
  const strained = useUi((q) => q.stress) && xray && !spec.staticPose;
  const stress = useMemo(() => (strained && active ? carStress(active.scenario, active.outcome, index) : null), [strained, active, index]);
  const look = useMemo(() => {
    if (!stress) return null;
    for (const p of parts) if ((LOADED as string[]).includes(p.mat) && !p.geom.attributes.bar) bindBars(p.geom, p.morph?.base ?? (p.geom.attributes.position.array as Float32Array), stress.frame);
    return stressLook(stress);
  }, [stress, parts]);
  useEffect(() => () => look?.dispose(), [look]);
  const last = useRef<{ p: number; parts: Part[] | null }>({ p: -1, parts: null });
  const hc = cogHeightOf(spec.v);
  const wg = wheelGeometry(body3d.wheels[0].r, body3d.wheelStyle, body3d.lowProfile);

  useFrame(({ scene, camera }) => {
    camera.layers.enable(1); // tags and lettering
    reflect(scene, paint);
    if (lamps) polish(scene, lamps, look?.materials ?? {});
    const st = useApp.getState();
    look?.show(st.time);
    const act = getActive();
    const pose = spec.staticPose ?? (act ? posesAt(act.scenario, act.outcome, st.time)[index] : null);
    if (group.current && pose) {
      group.current.position.set(pose.x, pose.y, 0);
      group.current.rotation.set(0, 0, pose.psi);
    }
    // roll-over: the whole car (wheels included) turns about its CoG, resting on the lowest corner of its section
    const phi = spec.staticPose ? (spec.staticRoll ?? 0) : act ? rollAt(act.outcome, st.time, index) : 0;
    if (rollG.current) {
      rollG.current.position.z = phi ? rollCogHeight(rollGeom, phi) : hc;
      rollG.current.rotation.x = phi;
    }
    const att = still ?? susp?.(st.time);
    if (att && body.current) {
      // a corner whose wheel is broken off comes down onto it
      const sag = [0, 0, 0];
      for (const b of breaks) {
        if (b.damage.state !== 'broken') continue;
        const w0 = body3d.wheels[b.wheel];
        const h = 0.13 * broke(b, st.time);
        sag[0] -= h / 4;
        sag[1] -= (Math.sign(w0.y) * h) / (2 * spec.v.track);
        sag[2] += (Math.sign(w0.x) * h) / (2 * (spec.v.lf + spec.v.lr));
      }
      body.current.position.set(0, 0, hc + att.z + sag[0]);
      body.current.rotation.set(att.roll + sag[1], att.pitch + sag[2], 0, 'YXZ');
      wheels.current.forEach((w, j) => w && (w.position.z = body3d.wheels[j].r + att.wheelZ[j]));
    }
    const progress = spec.staticPose ? 1 : crushProgress(st.time, spec.outcome);
    const mo = motion?.(st.time);
    const brakes = !spec.staticPose && !!act && brakingAt(act.scenario, act.outcome, st.time, index);
    tail.color.copy((M.m.tailLed as THREE.MeshBasicMaterial).color).multiplyScalar(brakes ? 3 : 1);
    wheels.current.forEach((w, j) => {
      if (!w) return;
      const d = spec.wheelDmg?.[j];
      // a wheel reached by the crush is driven back with it
      const w0 = body3d.wheels[j];
      w.position.x = w0.x;
      w.position.y = w0.y;
      if (d && spec.field)
        for (const f of fieldsOf(spec.field)) {
          const push = wheelPush(f, w0.x, w0.y, w0.r) * progress;
          w.position.x -= f.outward.x * push;
          w.position.y -= f.outward.y * push;
        }
      let lean = d ? d.camber * progress : 0;
      let toe = d ? d.toe * progress : 0;
      // bent by a kerb, or broken off its arm and folded under the car
      for (const b of breaks) {
        if (b.wheel !== j) continue;
        const k = broke(b, st.time);
        lean += b.damage.camber * k;
        toe += b.damage.toe * k;
        if (b.damage.state === 'broken') {
          w.position.y += Math.sign(b.damage.camber) * 0.24 * k;
          w.position.z += (0.22 - w0.r) * k;
        }
      }
      w.rotation.set(lean, 0, toe + (j < 2 && mo ? mo.steer : 0));
      const s = spinners.current[j];
      if (s && mo) s.rotation.y = (j % 2 ? -1 : 1) * mo.spin[j];
    });
    if (progress !== last.current.p || last.current.parts !== parts) {
      last.current = { p: progress, parts };
      for (const p of parts) {
        const m = p.morph;
        if (!m) continue;
        const pos = p.geom.attributes.position as THREE.BufferAttribute;
        const nor = p.geom.attributes.normal as THREE.BufferAttribute;
        const a = pos.array as Float32Array;
        const n = nor.array as Float32Array;
        for (let k = 0; k < a.length; k++) {
          a[k] = m.base[k] + progress * m.delta[k];
          n[k] = m.baseN[k] + progress * (m.normal[k] - m.baseN[k]);
        }
        pos.needsUpdate = nor.needsUpdate = true;
        if (p.tear) {
          const q = p.geom.attributes.tear as THREE.BufferAttribute;
          (q.array as Float32Array).set(p.tear);
          if (progress <= BURST) (q.array as Float32Array).fill(0);
          q.needsUpdate = true;
        }
        if (p.brokenIndex) p.geom.setIndex(progress > BURST ? p.brokenIndex : p.whole!);
      }
      if (cracks.current) cracks.current.visible = progress > BURST;
      if (beams.current) beams.current.visible = !(lampsHit && progress > BURST);
    }
  });

  return (
    <group ref={group}>
      <group ref={rollG} position={[0, 0, hc]}>
        <group position={[0, 0, -hc]}>
          {/* sprung mass: rotates about the CoG */}
          <group ref={body} position={[0, 0, hc]}>
            <group position={[0, 0, -hc]}>
              {parts
                .filter((p) => p.mat !== 'crack')
                .map((p, k) => (
                  <mesh
                    key={`${p.mat}${k}`}
                    geometry={p.geom}
                    material={p.mat === 'custom' ? p.material : xray && GHOST.has(p.mat) ? ghostMaterial() : look?.materials[p.mat as MatName] ? look.materials[p.mat as MatName]! : p.mat === 'paint' ? paint : p.mat === 'plate' ? plate : p.mat === 'tailLed' ? tail : M.m[p.mat as keyof typeof M.m]}
                    castShadow={!CLEAR.has(p.mat) && !(xray && GHOST.has(p.mat))}
                    receiveShadow={!CLEAR.has(p.mat)}
                    visible={!(look && SOFT.has(p.mat))}
                    renderOrder={CLEAR.has(p.mat) || (xray && GHOST.has(p.mat)) ? 3 : 0}
                  />
                ))}
              {!xray && parts.filter((p) => p.mat === 'paint').map((p, k) => <mesh key={`in${k}`} geometry={p.geom} material={M.liner} />)}
              <group ref={cracks}>{parts.filter((p) => p.mat === 'crack').map((p, k) => <mesh key={k} geometry={p.geom} material={crackMaterial()} renderOrder={4} />)}</group>
            </group>
          </group>
          {!custom &&
            body3d.wheels.map((w, k) => (
              <group key={`w${k}`} ref={(g) => void (wheels.current[k] = g)} position={[w.x, w.y, w.r]}>
                <group rotation={[0, 0, w.y < 0 ? Math.PI : 0]}>
                  <group ref={(g) => void (spinners.current[k] = g)}>
                    <mesh geometry={wg.tyre} material={M.tyre} castShadow receiveShadow />
                    <mesh geometry={wg.rim} material={M.rim} castShadow receiveShadow />
                    <mesh geometry={wg.back} material={M.rimDark} />
                  </group>
                  <mesh geometry={wg.disc} material={M.disc} />
                  <mesh geometry={wg.caliper} material={M.caliper} />
                </group>
              </group>
            ))}
          <group ref={beams}>{lights && !custom && <Beams spec={spec} />}</group>
        </group>
      </group>
      {xray && !spec.staticPose && (stress ? <StressWords s={stress} index={index} /> : <ForceArrows index={index} />)}
      {!hideTag && <CarTag index={index} z={spec.v.height + 0.6} />}
    </group>
  );
}
/** The skin: torn by heavy damage, transparent in the view of the structure. */
const SKIN = new Set<Part['mat']>(['paint', 'trim', 'gloss', 'seal', 'seam', 'slat', 'satin', 'chrome', 'lampBase', 'tailBase', 'dark']);
const GHOST = new Set<Part['mat']>([...SKIN, 'glass', 'privacy']);
const CLEAR = new Set<Part['mat']>(['glass', 'privacy', 'lens', 'tailLens']);

let room: { gl: THREE.WebGLRenderer; rt: THREE.WebGLRenderTarget } | null = null;
/** Lamps mirrored in the bare metal (one picture for both cars). */
const studioRoom = (gl: THREE.WebGLRenderer) => {
  if (room?.gl !== gl) room = { gl, rt: studioLight(gl) };
  return room.rt.texture;
};

/** Low beams on the road. */
function Beams({ spec }: { spec: CarSpec }) {
  const light = useRef<THREE.SpotLight>(null);
  const x = spec.v.length / 2;
  useEffect(() => {
    const l = light.current;
    if (!l) return;
    l.target.position.set(x + 14, -0.6, -0.6);
    l.parent?.add(l.target);
  }, [x]);
  return <spotLight ref={light} position={[x + 0.25, 0, 0.72]} angle={0.5} penumbra={0.75} intensity={150} distance={55} decay={1.7} color="#fff1da" />;
}

/** Floating "P1"/"P2" tag (canvas sprite, constant screen size, always on top). */
function CarTag({ index, z }: { index: number; z: number }) {
  const tex = useMemo(() => {
    const cv = document.createElement('canvas');
    cv.width = 128;
    cv.height = 56;
    const g = cv.getContext('2d')!;
    g.fillStyle = 'rgba(20,22,26,0.82)';
    g.strokeStyle = VEH_COLORS[index];
    g.lineWidth = 4;
    g.beginPath();
    g.roundRect(4, 4, 120, 48, 24);
    g.fill();
    g.stroke();
    g.fillStyle = VEH_COLORS[index];
    g.beginPath();
    g.arc(34, 28, 8, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#f1f3f5';
    g.font = '600 28px system-ui, sans-serif';
    g.textBaseline = 'middle';
    g.fillText(`P${index + 1}`, 52, 29);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [index]);
  return (
    <sprite layers={1} position={[0, 0, z]} scale={[0.06, 0.026, 1]} renderOrder={10}>
      <spriteMaterial map={tex} sizeAttenuation={false} depthTest={false} transparent toneMapped={false} />
    </sprite>
  );
}

