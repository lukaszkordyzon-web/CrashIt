import * as THREE from 'three';
import childBin from '../assets/people/child.bin?inline';
import childMap from '../assets/people/child.webp?inline';
import childNormal from '../assets/people/child-normal.webp?inline';
import manBin from '../assets/people/man.bin?inline';
import manMap from '../assets/people/man.webp?inline';
import manNormal from '../assets/people/man-normal.webp?inline';
import womanBin from '../assets/people/woman.bin?inline';
import womanMap from '../assets/people/woman.webp?inline';
import womanNormal from '../assets/people/woman-normal.webp?inline';
import { B, N, type PedSpec } from '../pedestrian';

/**
 * A clothed person: one skin (made from the CC0 data of MakeHuman by scripts/bake-people.py) hung on 15 segments of the
 * computed body. A segment goes along with two points of the body; round its own axis it turns as little as it can against
 * the segment it hangs on.
 */
const FIGURES = {
  man: { bin: manBin, map: manMap, normal: manNormal },
  woman: { bin: womanBin, map: womanMap, normal: womanNormal },
  child: { bin: childBin, map: childMap, normal: childNormal },
};
export type Figure = keyof typeof FIGURES;
export const figureOf = (kind: PedSpec['kind'], index: number): Figure => (kind === 'child' ? 'child' : index % 2 ? 'woman' : 'man');

/** Segments, in the order of bake-people.py. */
const S = { pelvis: 0, belly: 1, chest: 2, neck: 3, head: 4, arm: 5, fore: 7, thigh: 9, shank: 11, foot: 13 } as const;
const SEGMENTS = 15;

interface Skin {
  geometry: THREE.BufferGeometry;
  /** Segments of the unposed figure → its own space, inverted. */
  rest: THREE.Matrix4[];
}
const cache: Partial<Record<Figure, Skin>> = {};

const V = (P: ArrayLike<number>, k: number) => new THREE.Vector3(P[3 * k], P[3 * k + 1], P[3 * k + 2]);
/** Axes along `up`, `side` as near as it can be to the given one. */
const axes = (side: THREE.Vector3, up: THREE.Vector3) => {
  const z = up.clone().normalize();
  const y = side.clone().addScaledVector(z, -side.dot(z));
  if (y.lengthSq() < 1e-8) y.set(z.y, z.z, z.x).addScaledVector(z, -(z.y * z.x + z.z * z.y + z.x * z.z));
  y.normalize();
  return new THREE.Matrix4().makeBasis(y.clone().cross(z), y, z);
};

/** Place of every segment for the given points; along the limbs as long as the two points are apart. */
function segments(P: ArrayLike<number>, base?: Frames): Frames {
  const at = Array.from({ length: N }, (_, k) => V(P, k));
  const m: THREE.Matrix4[] = [];
  const len: number[] = new Array(SEGMENTS).fill(1);
  const hips = at[B.hipL].clone().add(at[B.hipR]).multiplyScalar(0.5);
  const side1 = at[B.hipL].clone().sub(at[B.hipR]);
  const side2 = at[B.shL].clone().sub(at[B.shR]);
  const sh = at[B.shL].clone().add(at[B.shR]).multiplyScalar(0.5);
  m[S.pelvis] = axes(side1, at[B.waist].clone().sub(at[B.sacr]).add(at[B.waist]).sub(hips)).setPosition(hips);
  const spine = at[B.neck].clone().sub(at[B.waist]);
  m[S.chest] = axes(side2, spine).setPosition(sh);
  const u1 = new THREE.Vector3().setFromMatrixColumn(m[S.pelvis], 2);
  m[S.belly] = axes(side1.normalize().add(side2.clone().normalize()), u1.add(spine.clone().normalize())).setPosition(at[B.waist]);
  const nod = at[B.head].clone().sub(at[B.neck]);
  m[S.neck] = axes(side2, nod.clone().normalize().multiplyScalar(1.2).add(spine.clone().normalize())).setPosition(at[B.neck]);
  m[S.head] = axes(side2, nod).setPosition(at[B.head]);

  /** A limb: turned from the way it hangs on its parent in the unposed figure straight to where it points now. */
  const limb = (k: number, parent: number, a: number, b: number, hinge?: THREE.Vector3) => {
    const d = at[b].clone().sub(at[a]);
    len[k] = d.length();
    d.normalize();
    if (!base) {
      m[k] = axes(side2, d).setPosition(at[a]);
      return;
    }
    const q = m[parent].clone().multiply(base.m[parent].clone().invert()).multiply(base.m[k]).setPosition(0, 0, 0);
    const from = new THREE.Vector3().setFromMatrixColumn(q, 2).normalize();
    q.premultiply(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(from, d)));
    m[k] = hinge ? axes(new THREE.Vector3().setFromMatrixColumn(q, 1).add(hinge), d) : q;
    m[k].setPosition(at[a]);
  };
  for (const s of [0, 1]) {
    limb(S.arm + s, S.chest, B.shL + s, B.elL + s);
    limb(S.fore + s, S.arm + s, B.elL + s, B.haL + s);
    // the kneecap goes where the knee bends
    const bend = at[B.knL + s].clone().sub(at[B.hipL + s]).normalize().cross(at[B.anL + s].clone().sub(at[B.knL + s]).normalize());
    const l = bend.length();
    const knee = bend.multiplyScalar((2.5 * Math.min(1, l * 2)) / (l || 1));
    limb(S.thigh + s, S.pelvis, B.hipL + s, B.knL + s, base && knee);
    limb(S.shank + s, S.thigh + s, B.knL + s, B.anL + s, base && knee);
    // the foot: along the sole, its back to the shin
    const shin = at[B.knL + s].clone().sub(at[B.anL + s]);
    const sole = at[B.toL + s].clone().sub(at[B.anL + s]);
    m[S.foot + s] = axes(shin.normalize().cross(sole), sole).setPosition(at[B.anL + s]);
  }
  return { m, len };
}
interface Frames {
  m: THREE.Matrix4[];
  len: number[];
}

function bytes(url: string): ArrayBuffer {
  const s = atob(url.slice(url.indexOf(',') + 1));
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b.buffer;
}
const rests = new WeakMap<Skin, Frames>();

function skinOf(name: Figure): Skin {
  const old = cache[name];
  if (old) return old;
  const buf = bytes(FIGURES[name].bin);
  const [n, m] = new Uint32Array(buf, 0, 2);
  let o = 8;
  const rest = new Float32Array(buf, o, 3 * N);
  o += 12 * N;
  const pos = new Int16Array(buf, o, 3 * n);
  o += 6 * n;
  const nor = new Int8Array(buf, o, 3 * n);
  o += 3 * n + (n % 2);
  const uv = new Uint16Array(buf, o, 2 * n);
  o += 4 * n;
  const bone = new Uint8Array(buf, o, 4 * n);
  o += 4 * n;
  const weight = new Uint8Array(buf, o, 4 * n);
  o += 4 * n;
  const index = new Uint16Array(buf, o, m);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(pos, (x) => x / 16384), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3, true));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2, true));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(bone, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4, true));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  const frames = segments(rest);
  const skin = { geometry: g, rest: frames.m.map((q) => q.clone().invert()) };
  rests.set(skin, frames);
  return (cache[name] = skin);
}

const materials: Partial<Record<Figure, THREE.MeshStandardMaterial>> = {};
function materialOf(name: Figure): THREE.MeshStandardMaterial {
  const old = materials[name];
  if (old) return old;
  const load = (url: string, srgb: boolean) => {
    const t = new THREE.TextureLoader().load(url);
    t.flipY = false;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const f = FIGURES[name];
  return (materials[name] = new THREE.MeshStandardMaterial({ map: load(f.map, true), normalMap: load(f.normal, false), roughness: 0.82, metalness: 0, alphaTest: 0.45, side: THREE.DoubleSide, envMapIntensity: 0.9 }));
}

export class PersonMesh {
  readonly mesh: THREE.SkinnedMesh;
  private bones: THREE.Bone[];
  private skin: Skin;
  constructor(
    private H: number,
    figure: Figure,
    plain = false,
  ) {
    this.skin = skinOf(figure);
    this.bones = Array.from({ length: SEGMENTS }, () => new THREE.Bone());
    this.mesh = new THREE.SkinnedMesh(this.skin.geometry, plain ? undefined : materialOf(figure));
    // the segments are laid in the world directly, not as children of one another
    this.mesh.bind(new THREE.Skeleton(this.bones, this.bones.map(() => new THREE.Matrix4())), new THREE.Matrix4());
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
  }
  /** Lay the figure over the points of the body. */
  update(P: ArrayLike<number>): void {
    const base = rests.get(this.skin)!;
    const now = segments(P, base);
    const stretch = new THREE.Matrix4();
    for (let k = 0; k < SEGMENTS; k++) {
      const limb = k >= S.arm && k < S.foot;
      stretch.makeScale(this.H, this.H, limb ? now.len[k] / base.len[k] : this.H);
      this.bones[k].matrixWorld.copy(now.m[k]).multiply(stretch).multiply(this.skin.rest[k]);
    }
  }
  /** Places of all corners of the figure (for the checks: the screen does this on the graphics card). */
  corners(): Float32Array {
    const g = this.skin.geometry;
    const [p, b, w] = [g.attributes.position, g.attributes.skinIndex, g.attributes.skinWeight];
    const out = new Float32Array(3 * p.count);
    const [q, r] = [new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < p.count; i++) {
      r.set(0, 0, 0);
      for (let k = 0; k < 4; k++) {
        const f = w.getComponent(i, k);
        if (f) r.addScaledVector(q.fromBufferAttribute(p, i).applyMatrix4(this.bones[b.getComponent(i, k)].matrixWorld), f);
      }
      r.toArray(out, 3 * i);
    }
    return out;
  }
  dispose(): void {
    this.mesh.skeleton.dispose();
  }
}
