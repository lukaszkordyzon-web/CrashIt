import { cogToFront, cogToRear, type ElementCrush, type Scenario, type SimOutcome, type VehicleParams, wheelPositions } from '@crashit/physics-core';

/** Parts of a car that come off when the forces on them are greater than what holds them. */
export type LooseKey = 'bumperF' | 'bumperR' | 'bonnet' | 'gate' | 'doorFL' | 'doorFR' | 'doorRL' | 'doorRR' | 'mirrorL' | 'mirrorR' | 'lampL' | 'lampR' | 'plateF' | 'plateR' | 'silencer' | 'exhaust' | 'wheelFL' | 'wheelFR' | 'wheelRL' | 'wheelRR';

export interface Mount {
  key: LooseKey;
  name: string;
  mass: number;
  /** Middle of the part, body frame [m]. */
  c: [number, number, number];
  /** What the mounting carries when the other car presses on the part, and when the part is torn off by its own inertia [N]. */
  press: number;
  pull: number;
  /** Elements of the outline through which the other car presses on it. */
  on: (e: ElementCrush) => boolean;
}

/**
 * Usual masses and strengths of the mountings (clips of a bumper, hinges and lock of a door, arms of a wheel…): orders
 * of magnitude for a car, not data of the model.
 */
export function mounts(v: VehicleParams): Mount[] {
  const [F, R] = [cogToFront(v), -cogToRear(v)];
  const hw = v.width / 2;
  const [H, van] = [v.height, v.bodyType === 'van'];
  const end = (face: 'front' | 'rear', from = -9, to = 9) => (e: ElementCrush) => e.face === face && e.y >= from && e.y <= to;
  const side = (left: boolean, from: number, to: number) => (e: ElementCrush) => e.face === (left ? 'left' : 'right') && e.x >= from && e.x <= to;
  const xB = v.lf - 1.35;
  const all: Mount[] = [
    { key: 'plateF', name: 'tablica rejestracyjna przednia', mass: 0.3, c: [F, 0, 0.42], press: 45e3, pull: 450, on: end('front', -0.35, 0.35) },
    { key: 'plateR', name: 'tablica rejestracyjna tylna', mass: 0.3, c: [R, 0, 0.6], press: 45e3, pull: 450, on: end('rear', -0.35, 0.35) },
    { key: 'bumperF', name: 'zderzak przedni', mass: 6, c: [F - 0.2, 0, 0.42], press: 190e3, pull: 8500, on: end('front') },
    { key: 'bumperR', name: 'zderzak tylny', mass: 6, c: [R + 0.2, 0, 0.45], press: 170e3, pull: 8500, on: end('rear') },
    { key: 'bonnet', name: 'pokrywa silnika', mass: 16, c: [van ? F - 0.4 : v.lf + 0.1, 0, van ? 1 : 0.6 * H], press: 560e3, pull: 30e3, on: end('front') },
    { key: 'gate', name: van ? 'drzwi tylne' : 'pokrywa bagażnika', mass: 22, c: [R + 0.25, 0, 0.62 * H], press: 420e3, pull: 28e3, on: end('rear') },
    { key: 'silencer', name: 'tłumik', mass: 9, c: [R + 0.45, -0.32, 0.27], press: 260e3, pull: 10e3, on: end('rear', -hw, 0.1) },
    // reached only once the rear or a side is crushed as far as the tunnel
    { key: 'exhaust', name: 'rura wydechowa z tłumikiem środkowym', mass: 13, c: [(v.lf - v.lr) / 2 - 0.2, -0.08, 0.26], press: 420e3, pull: 13e3, on: (e) => (e.face === 'rear' ? e.dynamic > 0.35 : e.face !== 'front' && Math.abs(e.x) < 1 && e.dynamic > 0.3) },
  ];
  for (const s of [1, -1]) {
    const L = s > 0;
    const w = L ? 'lewy' : 'prawy';
    all.push(
      { key: L ? 'mirrorL' : 'mirrorR', name: `lusterko ${L ? 'lewe' : 'prawe'}`, mass: 1.2, c: [v.lf - 0.75, s * (hw + 0.08), 0.68 * H], press: 9e3, pull: 1000, on: side(L, v.lf - 1.15, v.lf - 0.3) },
      { key: L ? 'lampL' : 'lampR', name: `reflektor ${w}`, mass: 3, c: [F - 0.25, s * (hw - 0.3), 0.45 * H], press: 95e3, pull: 4200, on: L ? end('front', hw * 0.45, 9) : end('front', -9, -hw * 0.45) },
      { key: L ? 'doorFL' : 'doorFR', name: `drzwi ${L ? 'lewe' : 'prawe'} przednie`, mass: 28, c: [v.lf - 0.85, s * (hw - 0.06), 0.45 * H], press: 330e3, pull: 42e3, on: side(L, xB, v.lf - 0.3) },
    );
    if (!van && v.bodyType !== 'city') all.push({ key: L ? 'doorRL' : 'doorRR', name: `drzwi ${L ? 'lewe' : 'prawe'} tylne`, mass: 25, c: [xB - 0.45, s * (hw - 0.06), 0.45 * H], press: 330e3, pull: 38e3, on: side(L, xB - 0.95, xB) });
  }
  const r = v.wheelRadius ?? 0.31;
  const W = [['wheelFL', 'koło przednie lewe'], ['wheelFR', 'koło przednie prawe'], ['wheelRL', 'koło tylne lewe'], ['wheelRR', 'koło tylne prawe']] as const;
  wheelPositions(v).forEach((p, j) => {
    const near = side(p.b > 0, p.a - r, p.a + r);
    const ahead = p.a > 0 ? end('front', p.b > 0 ? hw * 0.6 : -9, p.b > 0 ? 9 : -hw * 0.6) : end('rear', p.b > 0 ? hw * 0.6 : -9, p.b > 0 ? 9 : -hw * 0.6);
    // from the front or rear the wheel is only reached through half a metre of crushed structure
    const deep = p.a > 0 ? F - p.a - r : p.a - R - r;
    all.push({ key: W[j][0], name: W[j][1], mass: 19, c: [p.a, p.b, r], press: 160e3, pull: 60e3, on: (e) => near(e) || (ahead(e) && e.dynamic > deep) });
  });
  return all;
}

export interface LoosePart extends Mount {
  /** The mounting gives way [s from the first contact]. */
  t: number;
  /** Comes free: a part held between the cars drops when they part. */
  t0: number;
  /** Pressed off by the other car or torn off by its own inertia, the force then and what the mounting carries [N]. */
  by: 'press' | 'pull';
  force: number;
}

const cache = new WeakMap<object, Array<{ off: LoosePart[]; hanging: LoosePart | null }>>();
/** Share of its strength at which the rubber hangers of the silencer give way, while the pipe still holds it. */
const HANGERS = 0.6;

/** Parts of car i that come off in the impact, in order. Only the detailed model knows the forces on the parts. */
export const looseParts = (sc: Scenario, o: SimOutcome, i: number): LoosePart[] => partsOf(sc, o, i).off;
/** Silencer torn from its hangers, but still on its pipe: its end drags along the ground. */
export const hangingPart = (sc: Scenario, o: SimOutcome, i: number): LoosePart | null => partsOf(sc, o, i).hanging;

function partsOf(sc: Scenario, o: SimOutcome, i: number): { off: LoosePart[]; hanging: LoosePart | null } {
  const d = o.detail;
  if (!d?.samples.some((s) => s.load)) return { off: [], hanging: null };
  let all = cache.get(d);
  if (!all)
    cache.set(
      d,
      (all = [0, 1].map((k) => {
        const first = (m: Mount, share: number): LoosePart[] => {
          const on = d.profile[k].flatMap((e, j) => (m.on(e) ? [j] : []));
          for (const s of d.samples) {
            const press = on.reduce((a, j) => a + (s.load?.[k][j] ?? 0), 0);
            const a = s.veh[k];
            // acceleration of the car where the part sits
            const g = Math.hypot(a.ax - a.alpha * m.c[1] - a.omega ** 2 * m.c[0], a.ay + a.alpha * m.c[0] - a.omega ** 2 * m.c[1]);
            const pull = m.mass * g;
            if (press / m.press + pull / m.pull < share) continue;
            const by = press / m.press > pull / m.pull ? 'press' : 'pull';
            return [{ ...m, t: s.t, t0: by === 'press' ? Math.max(s.t, d.duration) : s.t, by, force: by === 'press' ? press : pull }];
          }
          return [];
        };
        const list = mounts(sc.vehicles[k]);
        const off = list.flatMap((m) => first(m, 1)).sort((a, b) => a.t - b.t);
        // nothing is left to hold it when the pipe in front of it is gone
        const free = off.some((p) => p.key === 'silencer' || p.key === 'exhaust') ? [] : first(list.find((m) => m.key === 'silencer')!, HANGERS);
        return { off, hanging: free.length ? { ...free[0], t0: Math.max(free[0].t, d.duration) } : null };
      })),
    );
  return all[i];
}

/** When each wheel (FL, FR, RL, RR) was torn off; null: it was not. */
export const tornOff = (sc: Scenario, o: SimOutcome, i: number): Array<number | null> => (['wheelFL', 'wheelFR', 'wheelRL', 'wheelRR'] as const).map((k) => looseParts(sc, o, i).find((p) => p.key === k)?.t0 ?? null);
