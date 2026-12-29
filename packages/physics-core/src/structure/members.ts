import type { ElementCrush } from '../impact/deformable';
import type { RoofHit } from '../dynamics/post-impact';
import { cogToRear, type VehicleParams } from '../model/vehicle';

/**
 * What gives way behind the skin and in which order: the bumper beam bends, the crash box folds, the rail folds and then
 * tears, the engine is driven back against the bulkhead. Read from the crush of the outline by the usual layout of a car
 * (distances behind the bumper); an estimate, not a drawing of the model.
 */
export type MemberState = 'bent' | 'folded' | 'torn' | 'pushed';

export interface MemberDamage {
  key: string;
  /** Polish name (nominative) and the side it is on. */
  name: string;
  state: MemberState;
  /** How far it is folded, bent or pushed [m]. */
  depth: number;
  /** When it began to give way [s from the first contact]; null: not known (a later impact, no time history). */
  t: number | null;
}

/** Crush at which a front rail has folded up as far as it goes and tears off its root [m]. */
export const RAIL_TEARS = 0.45;

interface Rule {
  key: string;
  name: string;
  on: (e: ElementCrush) => boolean;
  /** Crush of the outline from which the part is reached, and the states it goes through from there on. */
  from: number;
  states: Array<[MemberState, number]>;
}

function rules(v: VehicleParams): Rule[] {
  const yr = 0.3 * v.width;
  const over = v.frontOverhang;
  const rear = cogToRear(v) - v.lr;
  const van = v.bodyType === 'van';
  const out: Rule[] = [];
  const mid = (face: 'front' | 'rear') => (e: ElementCrush) => e.face === face && Math.abs(e.s) < yr;
  // the beam reaches over the crash boxes on both sides
  const beam = (face: 'front' | 'rear') => (e: ElementCrush) => e.face === face && Math.abs(e.s) < yr + 0.12;
  const engine = Math.max(0.25, 0.5 * over);
  const bulk = v.crumpleFront ?? 0.85 * over;
  out.push({ key: 'beamF', name: 'belka zderzaka przedniego', on: beam('front'), from: 0, states: [['bent', 0.03], ['torn', 0.55]] });
  for (const s of [1, -1]) {
    const side = s > 0 ? 'lewa' : 'prawa';
    const S = s > 0 ? 'L' : 'R';
    const rail = (face: 'front' | 'rear') => (e: ElementCrush) => e.face === face && Math.abs(e.s - s * yr) < 0.12;
    out.push(
      { key: `boxF${S}`, name: `absorber energii (crash box) ${s > 0 ? 'lewy' : 'prawy'}`, on: rail('front'), from: 0.04, states: [['folded', 0.07]] },
      { key: `railF${S}`, name: `podłużnica przednia ${side}`, on: rail('front'), from: 0.15, states: [['folded', 0.18], ['torn', RAIL_TEARS]] },
      { key: `railR${S}`, name: `podłużnica tylna ${side}`, on: rail('rear'), from: 0.12, states: [['folded', 0.16], ['torn', 0.5]] },
    );
  }
  out.push(
    { key: 'radiator', name: 'chłodnica i pas przedni', on: mid('front'), from: 0.15, states: [['pushed', 0.2]] },
    { key: 'engine', name: van ? 'silnik z osprzętem' : 'silnik', on: mid('front'), from: engine, states: [['pushed', engine + 0.03]] },
    { key: 'bulkhead', name: 'przegroda czołowa (nogi kierowcy)', on: mid('front'), from: bulk, states: [['pushed', bulk + 0.02]] },
    { key: 'beamR', name: 'belka zderzaka tylnego', on: beam('rear'), from: 0, states: [['bent', 0.03]] },
    { key: 'floorR', name: 'podłoga bagażnika', on: mid('rear'), from: 0.2, states: [['folded', 0.25]] },
    { key: 'seatR', name: 'oparcie tylnej kanapy', on: mid('rear'), from: v.crumpleRear ?? rear + 0.25, states: [['pushed', (v.crumpleRear ?? rear + 0.25) + 0.02]] },
  );
  for (const face of ['left', 'right'] as const) {
    const L = face === 'left';
    const S = L ? 'L' : 'R';
    const at = (x: number, w: number) => (e: ElementCrush) => e.face === face && Math.abs(e.s - x) < w;
    const g = L ? 'lewy' : 'prawy';
    out.push(
      { key: `pillarA${S}`, name: `słupek A ${g} (dół)`, on: at(v.lf - 0.5, 0.1), from: 0.05, states: [['bent', 0.1]] },
      { key: `pillarB${S}`, name: `słupek B ${g}`, on: at(v.lf - 1.35, 0.1), from: 0.05, states: [['bent', 0.1], ['torn', 0.55]] },
      { key: `sill${S}`, name: `próg ${g}`, on: (e) => e.face === face && e.s < v.lf - 0.45 && e.s > -v.lr + 0.35, from: 0.1, states: [['bent', 0.15], ['torn', 0.6]] },
      { key: `door${S}`, name: `belka w drzwiach ${L ? 'lewych' : 'prawych'}`, on: (e) => e.face === face && e.part === 'door', from: 0.03, states: [['bent', 0.08], ['torn', 0.4]] },
    );
  }
  return out;
}

const mostOn = (profile: ElementCrush[], on: Rule['on'], c: (k: number) => number) => profile.reduce((a, e, k) => (on(e) ? Math.max(a, c(k)) : a), 0);

/**
 * Damage of the parts behind the outline, in the order it happened.
 * @param samples course of the first impact (crush of every element at time t), when it was recorded
 */
export function memberDamage(v: VehicleParams, profile: ElementCrush[], samples: Array<{ t: number; crush?: ArrayLike<number> }> = [], roof: RoofHit[] = []): MemberDamage[] {
  const out: MemberDamage[] = [];
  for (const r of rules(v)) {
    const c = mostOn(profile, r.on, (k) => profile[k].crush);
    const last = [...r.states].reverse().find(([, d]) => c >= d);
    if (!last) continue;
    const hit = samples.find((s) => s.crush && mostOn(profile, r.on, (k) => s.crush![k]) >= r.states[0][1]);
    out.push({ key: r.key, name: r.name, state: last[0], depth: c - r.from, t: hit?.t ?? null });
  }
  // the crushed profile is evened out along the face: what the course never reached came with it, at the end
  const end = samples.length ? samples[samples.length - 1].t : null;
  for (const side of ['left', 'right'] as const) {
    const h = roof.filter((q) => q.side === side);
    const deep = h.reduce((a, q) => Math.max(a, q.crush), 0);
    if (deep < 0.02) continue;
    out.push({ key: `roof${side}`, name: `dach, krawędź ${side === 'left' ? 'lewa' : 'prawa'} ze słupkami`, state: deep > 0.15 ? 'folded' : 'bent', depth: deep, t: h.find((q) => q.crush >= 0.02)!.t });
  }
  return out.sort((a, b) => (a.t ?? end ?? 9) - (b.t ?? end ?? 9));
}
