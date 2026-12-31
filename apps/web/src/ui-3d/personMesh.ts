import * as THREE from 'three';
import { B, N } from '../pedestrian';

/**
 * A clothed person as one mesh: closed tubes round the trunk, limbs, shoes and head, laid anew over the points of the body
 * for every picture, so that sleeves and trouser legs bend with the joints instead of coming apart.
 */
export interface PersonLook {
  top: string;
  legs: string;
  hair: string;
  skin: string;
  shoes: string;
}
export const LOOKS: PersonLook[] = [
  { top: '#a8352b', legs: '#27303f', hair: '#33241a', skin: '#c89a7e', shoes: '#1b1c1f' },
  { top: '#2b6d8c', legs: '#4a443c', hair: '#8a6a43', skin: '#d6ab8f', shoes: '#e4e2dc' },
  { top: '#c4952a', legs: '#2c3a55', hair: '#1c1815', skin: '#9a6c50', shoes: '#33302c' },
  { top: '#4f7a45', legs: '#33343a', hair: '#777470', skin: '#d0a288', shoes: '#4b3527' },
];

const SEG = 14;
/** Rings of each tube. */
const TRUNK: Array<[number, number, number]> = [
  // height, half width, half depth (shares of the body height)
  [0.462, 0.045, 0.04], [0.478, 0.082, 0.058], [0.52, 0.1, 0.069], [0.57, 0.096, 0.066], [0.62, 0.09, 0.062], [0.68, 0.093, 0.065], [0.735, 0.101, 0.069], [0.78, 0.112, 0.062], [0.806, 0.106, 0.052], [0.824, 0.072, 0.044], [0.834, 0.037, 0.038], [0.836, 0.031, 0.033], [0.885, 0.03, 0.032],
];
const ARM: Array<[number, number]> = [[-0.022, 0.008], [-0.017, 0.02], [-0.006, 0.031], [0.012, 0.036], [0.04, 0.037], [0.09, 0.034], [0.15, 0.03], [0.185, 0.0285], [0.23, 0.028], [0.29, 0.025], [0.318, 0.023], [0.32, 0.0165], [0.335, 0.02], [0.355, 0.023], [0.378, 0.017], [0.388, 0.006]];
const LEG: Array<[number, number]> = [[-0.02, 0.04], [0.0, 0.054], [0.04, 0.057], [0.11, 0.05], [0.18, 0.043], [0.235, 0.038], [0.28, 0.037], [0.33, 0.037], [0.4, 0.032], [0.455, 0.03], [0.468, 0.03], [0.468, 0.018]];
/** Shoe: along the sole from the ankle, half width, half height, middle over the sole. */
const SHOE: Array<[number, number, number, number]> = [[-0.036, 0.01, 0.012, 0.018], [-0.03, 0.02, 0.022, 0.024], [-0.01, 0.0225, 0.028, 0.029], [0.02, 0.0225, 0.026, 0.026], [0.05, 0.026, 0.019, 0.019], [0.085, 0.027, 0.0145, 0.015], [0.108, 0.021, 0.011, 0.012], [0.117, 0.009, 0.006, 0.01]];
/** Head: height over its middle, half width, half depth, middle ahead of the axis. */
const HEAD: Array<[number, number, number, number]> = [[-0.064, 0.012, 0.014, 0.018], [-0.058, 0.02, 0.026, 0.013], [-0.043, 0.029, 0.038, 0.008], [-0.02, 0.036, 0.046, 0.004], [-0.004, 0.039, 0.05, 0.002], [0.012, 0.041, 0.053, 0], [0.032, 0.04, 0.052, -0.002], [0.05, 0.034, 0.045, -0.004], [0.062, 0.022, 0.031, -0.005], [0.068, 0.006, 0.009, -0.005]];

export class PersonMesh {
  readonly geometry = new THREE.BufferGeometry();
  private pos: Float32Array;
  private n = 0;
  private readonly count: number;

  constructor(
    private H: number,
    private head: number,
    look: PersonLook,
  ) {
    const tubes = [TRUNK.length, ARM.length, ARM.length, LEG.length, LEG.length, SHOE.length, SHOE.length, HEAD.length];
    this.count = tubes.reduce((a, r) => a + r * SEG + 2, 0);
    this.pos = new Float32Array(3 * this.count);
    const idx: number[] = [];
    const col = new Float32Array(3 * this.count);
    let o = 0;
    tubes.forEach((rings, k) => {
      // the arms and legs are laid from the top down, the other tubes the other way round
      const face = k > 0 && k < 5 ? (a: number, b: number, c: number) => idx.push(a, b, c) : (a: number, b: number, c: number) => idx.push(a, c, b);
      for (let r = 0; r < rings - 1; r++)
        for (let s = 0; s < SEG; s++) {
          const [a, b] = [o + r * SEG + s, o + r * SEG + ((s + 1) % SEG)];
          face(a, b, a + SEG);
          face(b, b + SEG, a + SEG);
        }
      const [lo, hi] = [o + rings * SEG, o + rings * SEG + 1];
      const last = o + (rings - 1) * SEG;
      for (let s = 0; s < SEG; s++) {
        face(lo, o + ((s + 1) % SEG), o + s);
        face(hi, last + s, last + ((s + 1) % SEG));
      }
      for (let v = 0; v < rings * SEG + 2; v++) {
        const r = v >= rings * SEG ? (v === rings * SEG ? 0 : rings - 1) : Math.floor(v / SEG);
        const a = ((v % SEG) / SEG) * 2 * Math.PI; // 0 = left, a quarter = front
        let c = look.legs;
        if (k === 0) c = r < 2 ? look.legs : r > 10 ? look.skin : look.top;
        else if (k < 3) c = r > 10 ? look.skin : look.top;
        else if (k > 4 && k < 7) c = look.shoes;
        else if (k === 7) c = HEAD[r][0] > 0.03 || (HEAD[r][0] > -0.03 && Math.sin(a) < 0.25 - (0.03 - HEAD[r][0]) * 6) ? look.hair : look.skin;
        new THREE.Color(c).toArray(col, 3 * (o + v));
      }
      o += rings * SEG + 2;
    });
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(3 * this.count), 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.geometry.setIndex(idx);
  }

  /** One tube: middle, axes to the side and to the front (with their half sizes) of every ring. */
  private tube(rings: number, ring: (r: number, c: THREE.Vector3, u: THREE.Vector3, v: THREE.Vector3) => void, square = 1) {
    const [c, u, v] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const ends: THREE.Vector3[] = [];
    for (let r = 0; r < rings; r++) {
      ring(r, c, u, v);
      if (r === 0 || r === rings - 1) ends.push(c.clone());
      for (let s = 0; s < SEG; s++) {
        const a = (s / SEG) * 2 * Math.PI;
        const [x, y] = [Math.cos(a), Math.sin(a)];
        const [p, q] = [Math.sign(x) * Math.abs(x) ** square, Math.sign(y) * Math.abs(y) ** square];
        this.pos[this.n++] = c.x + u.x * p + v.x * q;
        this.pos[this.n++] = c.y + u.y * p + v.y * q;
        this.pos[this.n++] = c.z + u.z * p + v.z * q;
      }
    }
    for (const e of ends) {
      this.pos[this.n++] = e.x;
      this.pos[this.n++] = e.y;
      this.pos[this.n++] = e.z;
    }
  }

  /** Lay the clothes over the points of the body. */
  update(P: ArrayLike<number>): void {
    const { H } = this;
    this.n = 0;
    const at = Array.from({ length: N }, (_, k) => new THREE.Vector3(P[3 * k], P[3 * k + 1], P[3 * k + 2]));
    const hips = at[B.hipL].clone().add(at[B.hipR]).multiplyScalar(0.5);
    const frame = (side: THREE.Vector3, up: THREE.Vector3) => {
      const z = up.clone().normalize();
      const x = side.clone().addScaledVector(z, -side.dot(z)).normalize();
      return { side: x, up: z, front: x.clone().cross(z) };
    };
    const low = frame(at[B.hipL].clone().sub(at[B.hipR]), at[B.waist].clone().sub(hips));
    const high = frame(at[B.shL].clone().sub(at[B.shR]), at[B.neck].clone().sub(at[B.waist]));
    const top = frame(high.side, at[B.head].clone().sub(at[B.neck]));

    // trunk: from the crotch over the waist to the neck, the bend spread over the belly
    this.tube(
      TRUNK.length,
      (r, c, u, v) => {
        const [z, w, d] = TRUNK[r];
        if (z < 0.61) c.copy(hips).addScaledVector(low.up, (z - 0.525) * H);
        else if (z < 0.835) c.copy(at[B.waist]).lerp(at[B.neck], (z - 0.61) / 0.225);
        else c.copy(at[B.neck]).addScaledVector(top.up, (z - 0.835) * H);
        const f = Math.max(0, Math.min(1, (z - 0.54) / 0.16));
        u.copy(low.side).lerp(high.side, f).normalize().multiplyScalar(w * H);
        v.copy(low.front).lerp(high.front, f).normalize().multiplyScalar(d * H);
        // the belly line stays round when the body folds
        if (z > 0.54 && z < 0.7) c.lerp(hips.clone().add(at[B.waist]).add(at[B.chest]).multiplyScalar(1 / 3), 0.12);
      },
      0.86,
    );
    const limb = (rings: Array<[number, number]>, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, l1: number, ref: THREE.Vector3) => {
      const [d1, d2] = [b.clone().sub(a).normalize(), c.clone().sub(b).normalize()];
      const soft = 0.045;
      const side = ref.clone();
      const dir = new THREE.Vector3();
      this.tube(rings.length, (r, m, u, v) => {
        const [s, w] = rings[r];
        // the elbow and the knee are rounded
        const e = (s - l1) / soft;
        const f = e < -1 ? 0 : e > 1 ? 1 : (e + 1) / 2;
        dir.copy(d1).lerp(d2, f);
        if (dir.lengthSq() < 1e-4) dir.copy(d2);
        dir.normalize();
        if (e < -1) m.copy(a).addScaledVector(d1, s * H);
        else if (e > 1) m.copy(b).addScaledVector(d2, (s - l1) * H);
        else {
          const [p, q] = [b.clone().addScaledVector(d1, -soft * H), b.clone().addScaledVector(d2, soft * H)];
          m.copy(p).multiplyScalar((1 - f) ** 2).addScaledVector(b, 2 * f * (1 - f)).addScaledVector(q, f * f);
        }
        side.addScaledVector(dir, -side.dot(dir));
        if (side.lengthSq() < 1e-6) side.set(dir.y, -dir.x, 0.01).addScaledVector(dir, -side.dot(dir));
        side.normalize();
        u.copy(side).multiplyScalar(w * H);
        v.copy(dir).cross(side).multiplyScalar(w * H);
      });
    };
    for (const s of [0, 1]) limb(ARM, at[B.shL + s], at[B.elL + s], at[B.haL + s], 0.176, high.side);
    for (const s of [0, 1]) limb(LEG, at[B.hipL + s], at[B.knL + s], at[B.anL + s], 0.24, low.side);
    for (const s of [0, 1]) {
      const [an, to, kn] = [at[B.anL + s], at[B.toL + s], at[B.knL + s]];
      const d = to.clone().sub(an).normalize();
      const up = kn.clone().sub(an);
      up.addScaledVector(d, -up.dot(d)).normalize();
      const [cb, sb] = [0.96, 0.28];
      const sole = d.clone().multiplyScalar(cb).addScaledVector(up, sb);
      const lift = up.clone().multiplyScalar(cb).addScaledVector(d, -sb);
      const across = lift.clone().cross(sole);
      this.tube(SHOE.length, (r, c, u, v) => {
        const [x, w, h, z] = SHOE[r];
        c.copy(an).addScaledVector(sole, x * H).addScaledVector(lift, (z - 0.044) * H);
        u.copy(across).multiplyScalar(-w * H);
        v.copy(lift).multiplyScalar(h * H);
      });
    }
    const k = H * this.head;
    this.tube(HEAD.length, (r, c, u, v) => {
      const [z, w, d, x] = HEAD[r];
      c.copy(at[B.head]).addScaledVector(top.up, z * k).addScaledVector(top.front, x * k);
      u.copy(top.side).multiplyScalar(w * k);
      v.copy(top.front).multiplyScalar(d * k);
    });
    // nose
    const o = 3 * (this.count - 2 - HEAD.length * SEG);
    for (const [r, by] of [[3, 0.009], [4, 0.006]]) {
      for (const s of [3, 4]) {
        const i = o + 3 * (r * SEG + s);
        const f = by * k * 0.8;
        this.pos[i] += top.front.x * f;
        this.pos[i + 1] += top.front.y * f;
        this.pos[i + 2] += top.front.z * f;
      }
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.computeVertexNormals();
  }
}
