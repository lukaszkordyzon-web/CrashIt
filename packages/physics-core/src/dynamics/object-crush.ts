import type { Vec2 } from '../math/vec2';
import type { Face } from '../model/layout';
import { cogToFront, cogToRear, type VehicleParams } from '../model/vehicle';
import type { WheelDamage } from '../damage/wheels';
import { drawIn, loadForce } from '../structure/body';
import { beamGain, spreadGain } from '../structure/heights';
import type { DentedShape, Placed } from '../structure/shape';

/** What a pole, a tree, a barrier or a shelter left in a car. */
export interface ObjectDent {
  t: number;
  duration: number;
  vehicle: number;
  obstacle: number;
  /** Crush of every outline element after it, earlier impacts included [m]. */
  crush: Float64Array;
  /** Deepest place that this contact added [m]. */
  depth: number;
  /** Work done on the car itself [J] (the rest went into the object). */
  energy: number;
  /** Change of speed of the car [m/s]. */
  dv: number;
  /** Damage of every wheel after it. */
  wheels: WheelDamage[];
}

const NORMAL: Array<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const NAME: Face[] = ['front', 'rear', 'left', 'right'];
/** Sampling along the face [m]. */
const DS = 0.04;
/** A post does not cut in like a knife: the metal folds round it over at least this width, the bumper beam over more of it [m].
 * For poles the plain crush-energy sum gives a third too low a speed (SAE 920605): the front resists over more than the post's width. */
const FOLD = 0.32;
const BEAM = 0.55;

/** One contact between a car and an object: how far the car is pushed in and what force that takes. */
export class ObjectContact {
  /** How far the object has given way [m, world]. */
  give: Vec2 = { x: 0, y: 0 };
  given = 0;
  /** Crush of the car when the contact began. */
  readonly before: Float64Array;
  /** Work done on the car [J], impulse on it [N·s], last moment at which it was still being pressed. */
  energy = 0;
  J: Vec2 = { x: 0, y: 0 };
  last: number;
  /** Sideways impulse that has not tipped the car yet [N·s]. */
  tip = 0;
  constructor(
    readonly t0: number,
    readonly shape: DentedShape,
    private readonly v: VehicleParams,
    /** Face of the car that is pressed in: 0 front, 1 rear, 2 left, 3 right. */
    public face = -1,
  ) {
    this.before = Float64Array.from(shape.C);
    this.last = t0;
  }

  /** The face that looks at the object; `n`: direction car → object (body frame). Kept until another one clearly does. */
  aim(n: Vec2): void {
    let best = 0;
    for (let f = 1; f < 4; f++) if (NORMAL[f][0] * n.x + NORMAL[f][1] * n.y > NORMAL[best][0] * n.x + NORMAL[best][1] * n.y) best = f;
    if (this.face < 0 || NORMAL[this.face][0] * n.x + NORMAL[this.face][1] * n.y < 0.5) this.face = best;
  }

  /**
   * Presses the object into the car, or the object back once the car is the stronger of the two.
   * `fMax`: force at which the object gives way, `room`: how far it can.
   */
  press(at: Placed, poly: readonly Vec2[], fMax: number, room: number): { F: number; point: Vec2; crushing: boolean; depth: number; hold: number } | null {
    const { v, shape, face: f } = this;
    const [nx, ny] = NORMAL[f];
    const [c, s] = [Math.cos(at.psi), Math.sin(at.psi)];
    const P = poly.map((p) => {
      const [x, y] = [p.x + this.give.x - at.x, p.y + this.give.y - at.y];
      const [bx, by] = [c * x + s * y, -s * x + c * y];
      return { a: nx * bx + ny * by, s: f < 2 ? by : bx };
    });
    const ends = f < 2;
    const [xf, xr, hw] = [cogToFront(v), cogToRear(v), v.width / 2];
    const offset = f === 0 ? xf : f === 1 ? xr : hw;
    const [sLo, sHi] = ends ? [-hw, hw] : [-xr, xf];
    const lo = Math.max(sLo, Math.min(...P.map((p) => p.s)));
    const hi = Math.min(sHi, Math.max(...P.map((p) => p.s)));
    if (hi - lo < 1e-3) return null;
    const most = ends ? 0.45 * v.length : 0.7 * v.width;
    const n = Math.max(3, Math.ceil((hi - lo) / DS));
    const ds = (hi - lo) / n;
    const hits: Array<{ s: number; k: number; g: number; to: number; law: number }> = [];
    for (let k = 0; k < n; k++) {
      const q = lo + (k + 0.5) * ds;
      // metal that is gone already, pushed away through the neighbouring face
      if (ends ? q > hw - shape.crushAt(2, f === 0 ? xf : -xr) + 0.02 || q < -hw + shape.crushAt(3, f === 0 ? xf : -xr) - 0.02 : q > xf - shape.crushAt(0, f === 2 ? hw : -hw) + 0.02 || q < -xr + shape.crushAt(1, f === 2 ? hw : -hw) - 0.02) continue;
      // how far in the object reaches at this place
      let a = Infinity;
      for (let i = 0; i < P.length; i++) {
        const [A, B] = [P[i], P[(i + 1) % P.length]];
        if ((A.s - q) * (B.s - q) > 0 || A.s === B.s) continue;
        a = Math.min(a, A.a + ((B.a - A.a) * (q - A.s)) / (B.s - A.s));
      }
      if (a === Infinity) continue;
      const at = shape.elementAt(f, q);
      const e = shape.st.elements[at];
      const need = Math.min(most, nx * e.x + ny * e.y - a);
      const C = shape.C[at];
      if (need <= 0 || need - C < -0.004) continue;
      hits.push({ s: q, k: at, g: need - C, to: need, law: loadForce(e, Math.max(C, 0.004)) });
    }
    if (!hits.length) return null;
    const [h0, h1] = [hits[0].s - ds / 2, hits[hits.length - 1].s + ds / 2];
    const w = hits.length * ds;
    const gain = ends ? beamGain(v, NAME[f], h0, h1) * Math.max(1, BEAM / w) : spreadGain(Math.max(FOLD, w)) * Math.max(1, FOLD / w);
    let [F, sm, g] = [0, 0, 0];
    for (const h of hits) (F += h.law * ds * gain), (sm += h.law * h.s), (g = Math.max(g, h.g));
    const mid = sm / hits.reduce((q, h) => q + h.law, 0);
    const crushing = F < fMax || this.given >= room;
    if (g > 0) {
      if (crushing) {
        for (const h of hits) shape.pressTo(h.k, h.to);
      } else {
        const [wx, wy] = [c * nx - s * ny, s * nx + c * ny];
        this.give = { x: this.give.x + g * wx, y: this.give.y + g * wy };
        this.given += g;
      }
    }
    const a = offset - shape.crushAt(f, mid);
    const [bx, by] = ends ? [nx * a, mid] : [mid, ny * a];
    let depth = 0;
    for (let k = 0; k < shape.C.length; k++) depth = Math.max(depth, shape.C[k] - this.before[k]);
    // torn metal on either side holds a post in its dent when the car swings round it
    let hold = 0;
    for (const h of hits) hold = Math.max(hold, 0.5 * h.law * Math.min(0.5, shape.C[h.k]));
    return { hold: Math.min(hold, fMax), F: crushing ? F : fMax, point: { x: at.x + c * bx - s * by, y: at.y + s * bx + c * by }, crushing, depth };
  }

  /** The object has let go: metal beside the dent is drawn in with it. Returns the deepest place added [m]. */
  close(): number {
    const { shape, before } = this;
    const add = drawIn(this.v, shape.st.elements, shape.C.map((c, k) => c - before[k]));
    let most = 0;
    shape.set(add.map((d, k) => Math.max(shape.C[k], before[k] + d)));
    for (let k = 0; k < before.length; k++) most = Math.max(most, shape.C[k] - before[k]);
    return most;
  }
}
