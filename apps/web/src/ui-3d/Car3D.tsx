import { cogHeightOf, cogToFront, type Pose, rollCogHeight, rollSection, type Scenario, type SimOutcome, type VehicleParams, type WheelDamage } from '@crashit/physics-core';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { type Paint, VEH_COLORS } from '../colors';
import { carStress } from '../stress';
import { hangingPart, type LoosePart, looseParts } from '../loose';
import { useUi } from '../store-extra';
import { patchMesh } from './ContactShade';
import { flight } from './flight';
import { type HurtWheel, hurtWheel, setMorph } from './hurtWheel';
import { heightOn, lieDown, outerPoints } from './rest';
import { ForceArrows } from './ForceArrows';
import { bindBars, LOADED, SOFT, stressLook } from './stressLook';
import { studioLight } from './Studio';
import { blowsOf, brakingAt, firstCrush, laterCrush, posesAt, steerAt, skidsBefore, rollAt, staticAttitude, suspensionTrack, wheelAngles } from '../playback';
import { caseCurbs } from '../simple/case';
import { Tag } from './Tag';
import { getActive, replayEnd, useActive, useApp } from '../store';
import { carBody, type MatName } from './carBody';
import { carMaterials, coat, crackMaterial, webMaterial, ghostMaterial, paintMaterial, plateMaterial, polish, reflect, tuck } from './carMaterials';
import { wheelGeometry } from './carWheel';
import { useCustomModel } from './customModel';
import type { Dent } from '../pedestrian';
import { dentAt, dentsOn, type Moved, pressed, webOn } from './dents';
import { roofShape, type CrushField, fieldsOf, shatter, tornAt, wheelPush } from './deformation';
import { linkage, mountsMoved, roundWheels, underSkin, wheelAt } from './linkage';
import { type Crushed, crushAssembly, type PartKind, type SheetMesh } from './sheet';
import { useView3D } from './viewState';

export interface CarSpec {
  v: VehicleParams;
  field: CrushField | null;
  /** Crush after the first impact, when later ones added to it (undefined: they did not). */
  first?: CrushField | null;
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
  morph: { base: Float32Array; baseN: Float32Array; delta: Float32Array; normal: Float32Array; first?: { delta: Float32Array; normal: Float32Array }; roof?: [Float32Array | null, Float32Array | null]; dents?: Moved[] } | null;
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
/** Solid parts: those that touch make one unit (a seat, the engine with its gearbox) up to this size [m]. */
const SOLID: Partial<Record<Part['mat'], number>> = { seat: 1.75, chrome: 1.75, iron: 1.3, alloy: 1.3, tank: 1.3, exhaust: 1.3 };

interface Source {
  geom: THREE.BufferGeometry;
  mat: Part['mat'];
  material?: Part['material'];
}
/** How far each edge of the roof is pushed in, blow by blow (roll-over). */
interface RoofCrush {
  left: number;
  right: number;
  width: number;
  /** Rear and front end of the cabin. */
  x0: number;
  x1: number;
}
function addRoof(parts: Part[], roof: RoofCrush, height: number): Part[] {
  // height of the roof above the seats, in squares of 12 cm
  const cell = (x: number, y: number) => Math.round(x / 0.12) * 100 + Math.round(y / 0.12);
  const above = new Map<number, number>();
  for (const p of parts) {
    if (p.mat !== 'paint') continue;
    const q = p.morph?.base ?? p.geom.attributes.position.array;
    for (let k = 0; k < q.length; k += 3) above.set(cell(q[k], q[k + 1]), Math.max(above.get(cell(q[k], q[k + 1])) ?? 0, q[k + 2]));
  }
  return parts.map((p) => {
    if (p.mat === 'crack' || p.mat === 'custom') return p;
    const pos = p.morph?.base ?? (p.geom.attributes.position.array as Float32Array);
    const of = (side: 'left' | 'right') => {
      if (!(roof[side] > 0)) return null;
      const d = roofShape(pos, height, roof.width, side, roof.x0, roof.x1);
      if (p.mat === 'seat')
        // the seats stand on the floor: the roof reaches the headrests only when it is down to them
        for (let k = 0; k < pos.length; k += 3) {
          const gap = Math.max(0.05, (above.get(cell(pos[k], pos[k + 1])) ?? height) - 0.05 - pos[k + 2]);
          d[k] = d[k + 1] = 0;
          d[k + 2] = Math.min(0, (d[k + 2] * roof[side] + gap) / roof[side]);
        }
      return d.some((q) => q !== 0) ? d : null;
    };
    const [l, r] = [of('left'), of('right')];
    if (!l && !r) return p;
    if (p.morph) {
      p.morph.roof = [l, r];
      return p;
    }
    const q = movable(p);
    q.morph!.roof = [l, r];
    return q;
  });
}
/** A part untouched by the crush so far: its own copy, that can move. */
function movable(p: Part): Part {
  const base = Float32Array.from(p.geom.attributes.position.array as Float32Array);
  const baseN = Float32Array.from(p.geom.attributes.normal.array as Float32Array);
  const geom = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(p.geom.attributes)) geom.setAttribute(k, a);
  geom.setAttribute('position', new THREE.BufferAttribute(base.slice(), 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(baseN.slice(), 3));
  geom.setIndex(p.geom.index);
  for (const g of p.geom.groups) geom.addGroup(g.start, g.count, g.materialIndex);
  return { ...p, geom, morph: { base, baseN, delta: new Float32Array(base.length), normal: baseN } };
}
/** Dents left by people who were hit. */
function addDents(parts: Part[], dents: Dent[]): Part[] {
  return parts.map((p) => {
    const nrm = p.geom.attributes.normal;
    if (p.mat === 'crack' || !nrm) return p;
    const pos = p.morph?.base ?? (p.geom.attributes.position.array as Float32Array);
    const moved = dents.map((d) => pressed(d, pos, p.morph?.baseN ?? nrm.array)).filter((m) => !!m);
    if (!moved.length) return p;
    const q = p.morph ? p : movable(p);
    q.morph!.dents = moved;
    return q;
  });
}

/** The parts of a car as the crush sees them. */
export function sheetMeshes(src: Source[]): SheetMesh[] {
  return src.map(({ geom, mat }) => {
    if (!geom.attributes.normal) geom.computeVertexNormals();
    const pos = Float32Array.from(geom.attributes.position.array as Float32Array);
    return { pos, nrm: Float32Array.from(geom.attributes.normal.array as Float32Array), index: geom.index?.array ?? Uint32Array.from({ length: pos.length / 3 }, (_, i) => i), kind: LONG.has(mat) ? 'sheet' : (KIND[mat] ?? 'sheet'), onTop: mat === 'plate', solid: SOLID[mat] };
  });
}

function deformAll(src: Source[], field: CrushField | null, height: number, first?: CrushField | null): Part[] {
  const whole = (p: Source): Part => ({ mat: p.mat, geom: p.geom, material: p.material, morph: null });
  if (!field) return src.map(whole);
  const meshes = sheetMeshes(src);
  const res = crushAssembly(field, meshes, height, src);
  const before = first ? crushAssembly(first, meshes, height, src) : null;
  return src.flatMap((p, k) => {
    const m = res[k];
    if (!m) return [whole(p)];
    const out = deformed(p, meshes[k], m, field, height);
    // null: the first impact did not touch this car at all
    if (first !== undefined) {
      const b = before?.[k];
      const f = b ? { delta: b.delta, normal: b.normal } : { delta: new Float32Array(m.delta.length), normal: meshes[k].nrm };
      for (const q of out) if (q.morph) q.morph.first = f;
    }
    return out;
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

interface Loose {
  part: LoosePart;
  /** Pieces of the part, one per material, about its middle. */
  pieces: Array<{ mat: MatName; geom: THREE.BufferGeometry }>;
  /** Motion of a part that came off; null: it hangs by its front end and drags along the ground. */
  fly: ReturnType<typeof flight> | null;
  mid: THREE.Vector3;
  far: Float32Array;
  front: number;
}

/** Parts that come off this car: cut out of the body in the shape they have at that moment, with their motion. */
function cutLoose(sc: Scenario, o: SimOutcome, i: number, parts: Part[], body: ReturnType<typeof carBody>, wheel: ReturnType<typeof wheelGeometry>): { loose: Loose[]; label: Map<Part, Uint8Array> } {
  const label = new Map<Part, Uint8Array>();
  const hanging = hangingPart(sc, o, i);
  const list = [...looseParts(sc, o, i), ...(hanging ? [hanging] : [])];
  const crushed = [0, 1].map((k) => o.detail!.profile[k].map((e) => ({ x: e.x - e.nx * e.crush, y: e.y - e.ny * e.crush })));
  const loose = list.map((part, no): Loose => {
    const k = firstCrush(part.t0, o, i);
    const pieces: Loose['pieces'] = [];
    const box = new THREE.Box3();
    if (!part.key.startsWith('wheel'))
      for (const p of parts) {
        if (p.mat === 'custom' || p.mat === 'crack' || !p.geom.index) continue;
        const base = p.morph?.base ?? (p.geom.attributes.position.array as Float32Array);
        const n = base.length / 3;
        let mine = label.get(p);
        const own = new Uint8Array(n);
        let any = false;
        for (let v = 0; v < n; v++) if (!mine?.[v] && body.inPart(part.key, p.mat, base[3 * v], base[3 * v + 1], base[3 * v + 2])) any = !!(own[v] = 1);
        if (!any) continue;
        if (!mine) label.set(p, (mine = new Uint8Array(n)));
        // the vertices of the piece in the shape at the moment it comes off
        const I = (p.brokenIndex ?? p.geom.index).array;
        const to = new Map<number, number>();
        const [pos, nrm, uv, idx] = [[], [], [], []] as number[][];
        const N0 = p.morph?.baseN ?? (p.geom.attributes.normal.array as Float32Array);
        const src = p.geom.attributes.uv as THREE.BufferAttribute | undefined;
        for (let q = 0; q < I.length; q += 3) {
          if (!own[I[q]] || !own[I[q + 1]] || !own[I[q + 2]]) continue;
          for (let a = 0; a < 3; a++) {
            const v = I[q + a];
            let m = to.get(v);
            if (m === undefined) {
              to.set(v, (m = pos.length / 3));
              const S = p.morph?.first ?? p.morph;
              for (let c = 0; c < 3; c++) {
                pos.push(base[3 * v + c] + k * (S?.delta[3 * v + c] ?? 0));
                nrm.push(N0[3 * v + c] + k * ((S?.normal[3 * v + c] ?? N0[3 * v + c]) - N0[3 * v + c]));
              }
              if (src) uv.push(src.getX(v), src.getY(v));
              box.expandByPoint(new THREE.Vector3(pos[3 * m], pos[3 * m + 1], pos[3 * m + 2]));
            }
            idx.push(m);
          }
        }
        for (let v = 0; v < n; v++) if (own[v]) mine[v] = no + 1;
        if (!idx.length) continue;
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geom.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
        if (src) geom.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geom.setIndex(idx);
        pieces.push({ mat: p.mat, geom });
      }
    const mid = box.isEmpty() ? new THREE.Vector3(...part.c) : box.getCenter(new THREE.Vector3());
    for (const p of pieces) p.geom.translate(-mid.x, -mid.y, -mid.z);
    // outermost points in 26 directions: enough to set the part down on the ground
    const far: number[] = [];
    const clouds = pieces.length ? pieces.map((p) => p.geom.attributes.position.array) : part.key.startsWith('wheel') ? [wheel.tyre.attributes.position.array] : [new Float32Array(3)];
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (let c = -1; c <= 1; c++) {
          let best = -Infinity;
          const at = [0, 0, 0];
          for (const C of clouds)
            for (let v = 0; v < C.length; v += 3) {
              const d = a * C[v] + b * C[v + 1] + c * C[v + 2];
              if (d > best) (best = d), (at[0] = C[v]), (at[1] = C[v + 1]), (at[2] = C[v + 2]);
            }
          far.push(...at);
        }
    const points = Float32Array.from(far);
    return { part, pieces, mid, far: points, front: box.isEmpty() ? 0 : box.max.x, fly: part === hanging ? null : flight(sc, o, i, part, mid, points, crushed, replayEnd(o)) };
  });
  for (const [p, l] of label) scraps(p.morph?.base ?? (p.geom.attributes.position.array as Float32Array), p.whole?.array ?? p.geom.index!.array, (p.brokenIndex ?? p.geom.index!).array, l);
  return { loose, label };
}
/** Bits of a panel that would be left hanging in the air when the part next to them comes off go with it (`label` is completed). */
export function scraps(pos: ArrayLike<number>, whole: ArrayLike<number>, left: ArrayLike<number>, label: Uint8Array, most = 0.4): void {
  const n = pos.length / 3;
  const same = new Int32Array(n);
  const seen = new Map<number, number>();
  for (let v = 0; v < n; v++) {
    const k = (Math.round((pos[3 * v] + 8) * 2000) * 16000 + Math.round((pos[3 * v + 1] + 4) * 2000)) * 8000 + Math.round((pos[3 * v + 2] + 1) * 2000);
    const o = seen.get(k);
    if (o === undefined) seen.set(k, v);
    same[v] = o ?? v;
  }
  const groups = (I: ArrayLike<number>, use: (t: number) => boolean) => {
    const up = same.slice();
    const find = (i: number) => {
      while (up[i] !== i) i = up[i] = up[up[i]];
      return i;
    };
    for (let t = 0; t < I.length; t += 3)
      if (use(t)) {
        up[find(I[t])] = find(I[t + 1]);
        up[find(I[t + 1])] = find(I[t + 2]);
      }
    return find;
  };
  const gone = (t: number) => label[left[t]] > 0 && label[left[t + 1]] > 0 && label[left[t + 2]] > 0;
  const before = groups(whole, () => true);
  const after = groups(left, (t) => !gone(t));
  // the part that each panel loses
  const lost = new Map<number, number>();
  for (let v = 0; v < n; v++) if (label[v]) lost.set(before(v), label[v]);
  const box = new Map<number, number[]>();
  for (let t = 0; t < left.length; t += 3) {
    if (gone(t) || !lost.has(before(left[t]))) continue;
    const g = after(left[t]);
    const b = box.get(g) ?? box.set(g, [9, 9, 9, -9, -9, -9]).get(g)!;
    for (let a = 0; a < 3; a++) for (let c = 0; c < 3; c++) (b[c] = Math.min(b[c], pos[3 * left[t + a] + c])), (b[c + 3] = Math.max(b[c + 3], pos[3 * left[t + a] + c]));
  }
  const add: Array<[number, number]> = [];
  for (let t = 0; t < left.length; t += 3) {
    if (gone(t)) continue;
    const b = box.get(after(left[t]));
    if (!b || Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) > most) continue;
    for (let a = 0; a < 3; a++) add.push([left[t + a], lost.get(before(left[t]))!]);
  }
  for (const [v, k] of add) label[v] = k;
}
/** Place of a part that hangs by its front end `s` seconds after its hangers gave way: down to the ground, or as far as it bends. */
function dangle(l: Loose, car: THREE.Matrix4, s: number): THREE.Matrix4 {
  const at = (a: number) => new THREE.Matrix4().multiplyMatrices(car, new THREE.Matrix4().makeRotationY(-a).setPosition(l.front, l.mid.y, l.mid.z)).multiply(new THREE.Matrix4().makeTranslation(l.mid.x - l.front, 0, 0));
  const p = new THREE.Vector3();
  const low = (m: THREE.Matrix4) => {
    let z = Infinity;
    for (let k = 0; k < l.far.length; k += 3) z = Math.min(z, p.fromArray(l.far, k).applyMatrix4(m).z);
    return z;
  };
  let [a, b] = [0, Math.min(0.55, 14 * Math.max(0, s) ** 2)];
  if (low(at(b)) < 0.004)
    for (let k = 0; k < 10; k++) {
      const m = (a + b) / 2;
      if (low(at(m)) < 0.004) b = m;
      else a = m;
    }
  else a = b;
  return at(a);
}
const WHEEL_KEYS = ['wheelFL', 'wheelFR', 'wheelRL', 'wheelRR'];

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

/** When a wheel lost its air or was dented in the impacts: in the first one, or a later one that added to it [s]. */
function hurtAt(o: SimOutcome | undefined, i: number, j: number): number {
  const s = o && blowsOf(o, i).find((q) => q.wheels[j].flat || (q.wheels[j].rim ?? 0) > 0.008);
  return (s?.t ?? 0) + 0.03;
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
  if (wheelAngles(o, 0, i))
    // the wheels turn, lock and spin on their own
    return (t: number) => ({ steer: steerAt(sc, o, t, i), spin: wheelAngles(o, t, i)! });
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
  // roll-over: every blow on the ground pushes the edge of the roof further in
  const blows = useMemo(() => (spec.staticPose ? [] : (spec.outcome?.post?.roofHits ?? []).filter((h) => h.vehicle === index && h.crush > 0.01)), [spec.staticPose, spec.outcome, index]);
  const roof = useMemo((): RoofCrush | null => {
    if (!blows.length) return null;
    const most = (s: string) => blows.reduce((a, h) => (h.side === s ? Math.max(a, h.crush) : a), 0);
    const van = spec.v.bodyType === 'van';
    return { left: most('left'), right: most('right'), width: spec.v.width, x0: -spec.v.lr - (van ? 0.6 : 0.1), x1: spec.v.lf - (van ? 0.2 : 0.9) };
  }, [blows, spec.v]);
  const dents = useMemo(() => (spec.staticPose ? [] : dentsOn(spec.outcome, index)), [spec.staticPose, spec.outcome, index]);
  const parts = useMemo(
    () => {
      const p = deformAll(custom ? custom.meshes.map((m) => ({ geom: m.geometry, mat: 'custom', material: m.paintable ? paint : m.material })) : body3d.parts, spec.field, spec.v.height, spec.first);
      if (!custom && spec.field) {
        const at = (f: CrushField | null | undefined, d: WheelDamage[] | null | undefined) => body3d.wheels.map((w, j) => wheelAt(w, f, d?.[j]));
        const [end, first] = [at(spec.field, spec.wheelDmg), at(spec.first, spec.outcome && blowsOf(spec.outcome, index)[0]?.wheels)];
        for (const q of p) {
          if (!q.morph || !WRAPS.has(q.mat)) continue;
          roundWheels(q.morph.base, q.morph.delta, body3d.wheels, end);
          if (q.morph.first) roundWheels(q.morph.base, q.morph.first.delta, body3d.wheels, first);
        }
      }
      const q = roof ? addRoof(p, roof, spec.v.height) : p;
      return dents.length ? addDents(q, dents) : q;
    },
    [dents, body3d, custom, spec.field, spec.first, spec.wheelDmg, spec.outcome, index, spec.v.height, paint, roof],
  );
  const webs = useMemo(
    () =>
      dents
        .filter((d) => d.web)
        .flatMap((d) => parts.filter((p) => p.mat === 'glass' || p.mat === 'custom').map((p) => ({ d, geom: webOn(d, p.geom, p.morph?.base ?? (p.geom.attributes.position.array as Float32Array)) })))
        .filter((w): w is { d: Dent; geom: THREE.BufferGeometry } => !!w.geom),
    [dents, parts],
  );
  useEffect(() => () => webs.forEach((w) => w.geom.dispose()), [webs]);
  const webMeshes = useRef<Array<THREE.Mesh | null>>([]);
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
  const rollGeom = useMemo(() => rollSection(spec.v, cogHeightOf(spec.v)), [spec.v]);
  const breaks = useMemo(() => {
    const all = (spec.staticPose ? null : active?.outcome.wheelBreaks)?.filter((b) => b.vehicle === index) ?? [];
    // a wheel bent first and broken later: the last one counts
    return all.filter((b, k) => !all.slice(k + 1).some((c) => c.wheel === b.wheel));
  }, [spec.staticPose, active, index]);
  const wheels = useRef<Array<THREE.Group | null>>([]);
  // suspension: hangs between the wheels and the body
  const links = useMemo(() => (custom ? null : linkage(body3d.links, body3d.wheels)), [custom, body3d]);
  useEffect(() => () => links?.meshes.forEach((m) => m.geom.dispose()), [links]);
  const mounts = useMemo(
    () => links && mountsMoved(links.links, parts.filter((p) => FRAME.has(p.mat)).map((p) => ({ base: p.morph?.base ?? p.geom.attributes.position.array, delta: p.morph?.delta ?? null, first: p.morph?.first ? p.morph.first.delta : null }))),
    [links, parts],
  );
  const hung = useRef('');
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
  const last = useRef<{ p: string; parts: Part[] | null; gone: string }>({ p: '', parts: null, gone: '' });
  const hc = cogHeightOf(spec.v);
  const wg = wheelGeometry(body3d.wheels[0].r, body3d.wheelStyle, body3d.lowProfile);
  const cut = useMemo(() => {
    if (custom || spec.staticPose || !active || !spec.field || active.outcome.status === 'NO_CONTACT' || !active.outcome.detail) return null;
    const r = cutLoose(active.scenario, active.outcome, index, parts, body3d, wg);
    // the shared geometry of an undeformed part is not to be cut
    for (const p of r.label.keys())
      if (!p.morph) {
        const g = new THREE.BufferGeometry();
        for (const [k, a] of Object.entries(p.geom.attributes)) g.setAttribute(k, a);
        g.setIndex(p.geom.index);
        p.geom = g;
      }
    return r;
  }, [custom, spec.staticPose, spec.field, active, index, parts, body3d, wg]);
  useEffect(() => () => cut?.loose.forEach((l) => l.pieces.forEach((p) => p.geom.dispose())), [cut]);
  // a car on its side or roof lies on what is left of its body
  const hull = useMemo(() => {
    const tr = active?.outcome.post?.trajectory ?? [];
    if (custom || !active || !tr.some((q) => Math.abs(q.s[index][6] ?? 0) > 0.05)) return null;
    const off = (cut?.loose ?? []).map((l) => l.part.key);
    const points = outerPoints((add) => {
      for (const p of parts) {
        if (p.mat === 'custom' || p.mat === 'crack' || p.mat === 'glass') continue;
        const mine = cut?.label.get(p);
        const base = p.morph?.base ?? p.geom.attributes.position.array;
        const D = p.morph?.delta;
        for (let k = 0; k < base.length; k += 3) {
          // mirrors fold or break, they do not carry the car
          if (mine?.[k / 3] || (Math.abs(base[k + 1]) > spec.v.width / 2 && (body3d.inPart('mirrorL', p.mat, base[k], base[k + 1], base[k + 2]) || body3d.inPart('mirrorR', p.mat, base[k], base[k + 1], base[k + 2])))) continue;
          const [l, r] = p.morph?.roof ?? [null, null];
          const more = (c: number) => (D?.[k + c] ?? 0) + (roof && l ? roof.left * l[k + c] : 0) + (roof && r ? roof.right * r[k + c] : 0);
          add(base[k] + more(0), base[k + 1] + more(1), base[k + 2] + more(2) - hc);
        }
      }
      body3d.wheels.forEach((w, j) => {
        if (off.some((k) => k === WHEEL_KEYS[j])) return;
        for (const y of [-0.1, 0.1]) for (let a = 0; a < 8; a++) add(w.x + w.r * Math.cos((a * Math.PI) / 4), Math.sign(w.y) * (Math.abs(w.y) - 0.02) + y, w.r + w.r * Math.sin((a * Math.PI) / 4) - hc);
      });
    });
    // on its side or roof it comes to lie on what sticks out, front and rear
    const end = rollAt(active.outcome, Infinity, index);
    const over = Math.abs(Math.atan2(Math.sin(end), Math.cos(end))) > 0.5;
    const from = tr.filter((q) => Math.abs((q.s[index][6] ?? 0) - end) > 0.15).at(-1)?.t ?? 0;
    return { points, from, lie: over ? lieDown(points, end) : null, end };
  }, [custom, active, index, cut, parts, body3d, spec.v, hc, roof]);
  // flat tyres and dented rims, each from the moment of its blow
  const hurt = useMemo((): Array<(HurtWheel & { t: number }) | null> => {
    if (custom || spec.staticPose) return [];
    return body3d.wheels.map((w, j) => {
      const kerb = breaks.find((b) => b.wheel === j);
      const crash = spec.wheelDmg?.[j];
      const all = [kerb && { d: kerb.damage, t: kerb.t }, crash && { d: crash, t: hurtAt(spec.outcome, index, j) }].filter((q) => !!q).filter((q) => q.d.flat || (q.d.rim ?? 0) > 0.008);
      if (!all.length) return null;
      const t = Math.min(...all.map((q) => q.t));
      const d = { flat: all.some((q) => q.d.flat), rim: Math.max(...all.map((q) => q.d.rim ?? 0)), state: kerb?.damage.state === 'broken' ? ('broken' as const) : all[0].d.state };
      // the blow came from the front (from behind at a rear wheel): that spot of the rim, wherever it was in its turn
      const s = j % 2 ? -1 : 1;
      const from = Math.atan2(-0.55, s * (kerb || w.x > 0 ? 1 : -1));
      return { ...hurtWheel(wg, w.r, d, from + s * (motion?.(t).spin[j] ?? 0)), t };
    });
  }, [custom, spec.staticPose, spec.wheelDmg, body3d, breaks, wg, motion]);
  useEffect(() => () => hurt.forEach((h) => [h?.tyre, h?.rim, h?.back].forEach((m) => m?.geom.dispose())), [hurt]);
  const air = useRef<{ of: unknown; k: number[][] }>({ of: null, k: [] });
  // darkness under the car, softer than its shadow from the sun
  const under = useMemo(() => patchMesh([{ x: cogToFront(spec.v) - spec.v.length / 2, y: 0, z: 0, hx: spec.v.length / 2 - 0.45, hy: spec.v.width / 2 - 0.35, soft: 0.6, dark: 0.7 }]), [spec.v]);
  useEffect(() => () => void (under.geometry.dispose(), under.dispose()), [under]);
  const flying = useRef<Array<THREE.Group | null>>([]);

  useFrame(({ scene, camera }) => {
    camera.layers.enable(1); // tags and lettering
    tuck.value = xray ? 0 : 0.04;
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
      const e = hull?.lie ? Math.max(0, Math.min(1, (st.time - hull.from) / 0.5)) : 0;
      const w = e * e * (3 - 2 * e);
      const lean = w && hull?.lie ? w * (hull.lie.phi - hull.end) : 0;
      const theta = w && hull?.lie ? w * hull.lie.theta : 0;
      // from the wheels on to the body as it tips over
      const k = Math.min(1, Math.abs(phi) / 0.3);
      const lies = phi ? (hull ? heightOn(hull.points, phi + lean, theta) : rollCogHeight(rollGeom, phi)) : hc;
      rollG.current.position.z = phi ? (1 - k) * rollCogHeight(rollGeom, phi) + k * lies : hc;
      rollG.current.rotation.set(phi + lean, theta, 0, 'YXZ');
    }
    const att = still ?? susp?.(st.time);
    if (att && body.current) {
      // a corner whose wheel is broken off comes down onto it
      const sag = [0, 0, 0];
      const down = breaks.filter((b) => b.damage.state === 'broken').map((b) => ({ wheel: b.wheel, h: 0.13 * broke(b, st.time) }));
      for (const l of cut?.loose ?? []) {
        const j = WHEEL_KEYS.indexOf(l.part.key);
        if (j >= 0 && !down.some((b) => b.wheel === j)) down.push({ wheel: j, h: 0.17 * broke({ t: l.part.t0 }, st.time) });
      }
      const soft = hurt.map((h, j) => (h?.sag && Math.abs(phi) < 0.8 && !down.some((b) => b.wheel === j) ? h.sag * Math.max(0, Math.min(1, (st.time - h.t) / 0.35)) : 0));
      soft.forEach((h, wheel) => h && down.push({ wheel, h }));
      for (const { wheel, h } of down) {
        const w0 = body3d.wheels[wheel];
        sag[0] -= h / 4;
        sag[1] -= (Math.sign(w0.y) * h) / (2 * spec.v.track);
        sag[2] += (Math.sign(w0.x) * h) / (2 * (spec.v.lf + spec.v.lr));
      }
      body.current.position.set(0, 0, hc + att.z + sag[0]);
      body.current.rotation.set(att.roll + sag[1], att.pitch + sag[2], 0, 'YXZ');
      wheels.current.forEach((w, j) => w && (w.position.z = body3d.wheels[j].r + att.wheelZ[j] - (soft[j] ?? 0)));
    }
    const progress = spec.staticPose ? 1 : firstCrush(st.time, spec.outcome, index);
    const later = spec.staticPose ? 1 : laterCrush(st.time, spec.outcome, index);
    // glass and lamps go with the first impact that reaches this car
    const burst = spec.first === null ? later : progress;
    const roofNow = blows.length ? (['left', 'right'] as const).map((s) => blows.reduce((a, h) => (h.side === s ? Math.max(a, h.crush * Math.max(0, Math.min(1, (st.time - h.t + 0.02) / 0.08))) : a), 0)) : null;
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
      const drive = (field: CrushField | null | undefined, k: number) => {
        if (d && field && k)
          for (const f of fieldsOf(field)) {
            const push = wheelPush(f, w0.x, w0.y, w0.r) * k;
            w.position.x -= f.outward.x * push;
            w.position.y -= f.outward.y * push;
          }
      };
      if (spec.first === undefined) drive(spec.field, progress);
      else {
        drive(spec.first, progress * (1 - later));
        drive(spec.field, later);
      }
      const d0 = (spec.outcome && blowsOf(spec.outcome, index)[0]?.wheels[j]) ?? d;
      let lean = d && d0 ? d0.camber * progress + (d.camber - d0.camber) * later : 0;
      let toe = d && d0 ? d0.toe * progress + (d.toe - d0.toe) * later : 0;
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
    if (links && mounts && body.current) {
      wheels.current.forEach((w) => w?.updateMatrix());
      body.current.updateMatrix();
      const F = wheels.current.map((w) => w!.matrix);
      const place = [...F, body.current.matrix].map((m) => m.elements.map((q) => q.toFixed(4)).join()).join() + `${wheels.current.map((w) => +w!.visible)}${progress},${later}`;
      if (place !== hung.current) {
        hung.current = place;
        const two = spec.first !== undefined;
        const crush = [
          { f: two ? spec.first : spec.field, k: two ? progress - later : progress },
          { f: two ? spec.field : null, k: later },
        ].filter((q): q is { f: CrushField; k: number } => !!q.f && q.k !== 0);
        // nothing holds a carrier out any more once its wheel is gone: it is pushed in with the body
        const all = F.map((m, j) => {
          if (!crush.length || wheels.current[j]!.visible) return m;
          const p = new THREE.Vector3().setFromMatrixPosition(m);
          const n = p.clone();
          underSkin(crush, spec.v.height, -9)(n);
          n.addScaledVector(p.clone().sub(n).normalize(), n.equals(p) ? 0 : -0.1);
          return m.clone().setPosition(n);
        });
        links.update(all, bodyAt.copy(body.current.matrix).multiply(lower.makeTranslation(0, 0, -hc)), (k, at) =>
          at.fromArray(two ? mounts.first : mounts.delta, 3 * k).multiplyScalar(two ? progress - later : progress).addScaledVector(more.fromArray(mounts.delta, 3 * k), two ? later : 0),
          crush.length ? underSkin(crush, spec.v.height, 1.8 * body3d.wheels[0].r) : undefined,
        );
      }
    }
    if (air.current.of !== hurt) air.current = { of: hurt, k: hurt.map(() => [-1, -1]) };
    hurt.forEach((h, j) => {
      if (!h) return;
      const was = air.current.k[j];
      const clamp = (x: number) => Math.max(0, Math.min(1, x));
      const out = Math.abs(phi) < 0.8 ? clamp((st.time - h.t) / 0.35) : 0;
      const dent = clamp((st.time - h.t) / 0.04);
      if (h.tyre && was[0] !== out) setMorph(h.tyre, out);
      if (was[1] !== dent) for (const m of [h.rim, h.back]) if (m) setMorph(m, dent);
      air.current.k[j] = [out, dent];
    });
    // parts that have come off by now
    const gone = (cut?.loose ?? []).map((l) => (st.time >= l.part.t0 ? 1 : 0));
    cut?.loose.forEach((l, k) => {
      const g = flying.current[k];
      if (g) g.visible = !!gone[k];
      if (g && gone[k] && l.fly) l.fly.at(st.time, g.position, g.quaternion);
      else if (g && gone[k] && body.current) {
        body.current.updateWorldMatrix(true, false);
        dangle(l, bodyAt.copy(body.current.matrixWorld).multiply(lower.makeTranslation(0, 0, -hc)), Math.abs(phi) < 0.6 ? st.time - l.part.t0 : 0).decompose(g.position, g.quaternion, more);
      }
      const j = WHEEL_KEYS.indexOf(l.part.key);
      if (j >= 0 && wheels.current[j]) wheels.current[j]!.visible = !gone[k];
    });
    const state = `${gone.join('')}${burst > BURST}`;
    if (last.current.gone !== state || last.current.parts !== parts) {
      for (const [p, l] of cut?.label ?? []) {
        p.whole ??= p.geom.index!;
        const I = ((burst > BURST && p.brokenIndex) || p.whole).array;
        const left: number[] = [];
        for (let k = 0; k < I.length; k += 3) if (!(gone[l[I[k]] - 1] && gone[l[I[k + 1]] - 1] && gone[l[I[k + 2]] - 1])) left.push(I[k], I[k + 1], I[k + 2]);
        p.geom.setIndex(left);
      }
      last.current.gone = state;
    }
    webs.forEach((w, k) => webMeshes.current[k] && (webMeshes.current[k]!.visible = st.time >= w.d.t));
    const shape = `${progress},${spec.first === undefined ? 0 : later},${roofNow ?? ''},${dents.map((d) => dentAt(d, st.time))}`;
    if (shape !== last.current.p || last.current.parts !== parts) {
      last.current = { p: shape, parts, gone: state };
      for (const p of parts) {
        const m = p.morph;
        if (!m) continue;
        const pos = p.geom.attributes.position as THREE.BufferAttribute;
        const nor = p.geom.attributes.normal as THREE.BufferAttribute;
        const a = pos.array as Float32Array;
        const n = nor.array as Float32Array;
        if (m.first) {
          const f = m.first;
          for (let k = 0; k < a.length; k++) {
            a[k] = m.base[k] + progress * f.delta[k] + later * (m.delta[k] - f.delta[k]);
            n[k] = m.baseN[k] + progress * (f.normal[k] - m.baseN[k]) + later * (m.normal[k] - f.normal[k]);
          }
        } else
          for (let k = 0; k < a.length; k++) {
            a[k] = m.base[k] + progress * m.delta[k];
            n[k] = m.baseN[k] + progress * (m.normal[k] - m.baseN[k]);
          }
        m.roof?.forEach((r, s) => {
          const q = roofNow?.[s] ?? 0;
          if (r && q) for (let k = 0; k < a.length; k++) a[k] += q * r[k];
        });
        for (const w of m.dents ?? []) {
          const q = dentAt(w.dent, st.time);
          if (!q) continue;
          for (let i = 0; i < w.k.length; i++)
            for (let c = 0; c < 3; c++) {
              a[3 * w.k[i] + c] += q * w.d[3 * i + c];
              n[3 * w.k[i] + c] += q * w.n[3 * i + c];
            }
        }
        pos.needsUpdate = nor.needsUpdate = true;
        if (p.tear) {
          const q = p.geom.attributes.tear as THREE.BufferAttribute;
          (q.array as Float32Array).set(p.tear);
          if (burst <= BURST) (q.array as Float32Array).fill(0);
          q.needsUpdate = true;
        }
        if (p.brokenIndex && !cut?.label.has(p)) p.geom.setIndex(burst > BURST ? p.brokenIndex : p.whole!);
      }
      if (cracks.current) cracks.current.visible = burst > BURST;
      if (beams.current) beams.current.visible = !(lampsHit && burst > BURST);
    }
  });

  return (
    <>
    {cut?.loose.map((l, k) => (
      <group key={l.part.key} ref={(g) => void (flying.current[k] = g)} visible={false}>
        {l.pieces.map((p, m) => {
          const mat = p.mat === 'paint' ? paint : p.mat === 'plate' ? plate : M.m[(xray ? p.mat : coat(p.mat as MatName)) as keyof typeof M.m];
          return (
            <group key={m}>
              <mesh geometry={p.geom} material={mat} castShadow={!CLEAR.has(p.mat)} receiveShadow />
              {p.mat === 'paint' && <mesh geometry={p.geom} material={M.liner} />}
            </group>
          );
        })}
        {l.part.key.startsWith('wheel') && (
          <group rotation={[0, 0, l.part.c[1] < 0 ? Math.PI : 0]}>
            <mesh geometry={wg.tyre} material={M.tyre} castShadow receiveShadow />
            <mesh geometry={hurt[WHEEL_KEYS.indexOf(l.part.key)]?.rim?.geom ?? wg.rim} material={M.rim} castShadow receiveShadow />
            <mesh geometry={hurt[WHEEL_KEYS.indexOf(l.part.key)]?.back?.geom ?? wg.back} material={M.rimDark} />
            <mesh geometry={wg.disc} material={M.disc} />
          </group>
        )}
      </group>
    ))}
    <group ref={group}>
      {!xray && <primitive object={under} />}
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
                    material={p.mat === 'custom' ? p.material : xray && GHOST.has(p.mat) ? ghostMaterial() : look?.materials[p.mat as MatName] ? look.materials[p.mat as MatName]! : p.mat === 'paint' ? paint : p.mat === 'plate' ? plate : p.mat === 'tailLed' ? tail : M.m[(xray ? p.mat : coat(p.mat as MatName)) as keyof typeof M.m]}
                    castShadow={!CLEAR.has(p.mat) && (xray ? !GHOST.has(p.mat) : !HIDDEN.has(p.mat))}
                    receiveShadow={!CLEAR.has(p.mat)}
                    visible={!(look && SOFT.has(p.mat))}
                    renderOrder={CLEAR.has(p.mat) || (xray && GHOST.has(p.mat)) ? 3 : 0}
                  />
                ))}
              {!xray && parts.filter((p) => p.mat === 'paint').map((p, k) => <mesh key={`in${k}`} geometry={p.geom} material={M.liner} />)}
              <group ref={cracks}>{parts.filter((p) => p.mat === 'crack').map((p, k) => <mesh key={k} geometry={p.geom} material={crackMaterial()} renderOrder={4} />)}</group>
              {webs.map((w, k) => <mesh key={`web${k}`} ref={(m) => void (webMeshes.current[k] = m)} geometry={w.geom} material={webMaterial()} renderOrder={4} visible={false} />)}
            </group>
          </group>
          {links?.meshes.map((m) => (
            <mesh key={`l${m.mat}`} geometry={m.geom} material={look?.materials[m.mat] ?? M.m[m.mat as keyof typeof M.m]} castShadow={xray} receiveShadow visible={!(look && SOFT.has(m.mat))} />
          ))}
          {!custom &&
            body3d.wheels.map((w, k) => (
              <group key={`w${k}`} ref={(g) => void (wheels.current[k] = g)} position={[w.x, w.y, w.r]}>
                <group rotation={[0, 0, w.y < 0 ? Math.PI : 0]}>
                  <group ref={(g) => void (spinners.current[k] = g)}>
                    {!hurt[k]?.tyre && <mesh geometry={wg.tyre} material={M.tyre} castShadow receiveShadow />}
                    <mesh geometry={hurt[k]?.rim?.geom ?? wg.rim} material={M.rim} castShadow receiveShadow />
                    <mesh geometry={hurt[k]?.back?.geom ?? wg.back} material={M.rimDark} />
                  </group>
                  {hurt[k]?.tyre && <mesh geometry={hurt[k]!.tyre!.geom} material={M.tyre} castShadow receiveShadow />}
                  <mesh geometry={wg.disc} material={M.disc} />
                  <mesh geometry={wg.caliper} material={M.caliper} />
                </group>
              </group>
            ))}
          <group ref={beams}>{lights && !custom && <Beams spec={spec} />}</group>
        </group>
      </group>
      {xray && !spec.staticPose && !stress && <ForceArrows index={index} />}
      {!hideTag && <Tag text={`P${index + 1}`} color={VEH_COLORS[index]} z={spec.v.height + 0.6} />}
    </group>
    </>
  );
}
/** Sheet metal and plastic round the wheels. */
const WRAPS = new Set<Part['mat']>(['paint', 'trim', 'gloss', 'seam', 'dark', 'satin', 'steel', 'boron', 'crash', 'door', 'floor', 'interior']);
/** What the suspension is bolted to. */
const FRAME = new Set<Part['mat']>(['steel', 'boron', 'crash', 'iron', 'alloy', 'interior']);
const bodyAt = new THREE.Matrix4();
const lower = new THREE.Matrix4();
const more = new THREE.Vector3();
/** The skin: torn by heavy damage, transparent in the view of the structure. */
const SKIN = new Set<Part['mat']>(['paint', 'trim', 'gloss', 'seal', 'seam', 'slat', 'satin', 'chrome', 'lampBase', 'tailBase', 'dark']);
const GHOST = new Set<Part['mat']>([...SKIN, 'glass', 'privacy']);
/** Structure under the skin: the skin casts the shadow for it. */
const HIDDEN = new Set<Part['mat']>(['iron', 'boron', 'crash', 'alloy', 'cooler', 'spring', 'exhaust', 'tank', 'steel', 'floor', 'shield']);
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
