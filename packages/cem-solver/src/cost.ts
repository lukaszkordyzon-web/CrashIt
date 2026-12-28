import {
  crushAt,
  type Face,
  type PathCurve,
  pathCurve,
  pathDemand,
  type ParamSpec,
  type ParamValues,
  type Scenario,
  type SimOutcome,
  wrapToPi,
} from "@crashit/physics-core";
import { markFit } from "./marks";

/** Huber threshold (in σ). */
export const HUBER_C = 3;
export const J_MAX = 1e4;
export const J_PENALTY = 25;

/** Huber loss on a squared residual s = r². */
export function huber(s: number, c = HUBER_C): number {
  return s <= c * c ? s : 2 * c * Math.sqrt(s) - c * c;
}

const curveCache = new WeakMap<object, PathCurve>();
const curveOf = (pts: ReadonlyArray<{ x: number; y: number }>): PathCurve => {
  let c = curveCache.get(pts);
  if (!c) {
    c = pathCurve(pts);
    curveCache.set(pts, c);
  }
  return c;
};

export interface CostTerm {
  key: string;
  label: string;
  /** Residual magnitude in σ (≥ 0, or signed for scalar terms). */
  sigma: number;
  /** Degrees of freedom (number of scalar residuals). */
  dof: number;
  /** Contribution to J after robust loss and weighting. */
  contribution: number;
}

export interface CostResult {
  J: number;
  nResiduals: number;
  penalty: number;
  terms: CostTerm[];
}

/**
 * Normalised cost J(x) = Σ ρ(r_k²) + Σ priors + Π. All residuals in units of the evidence σ (χ²-like).
 * See docs/02-specyfikacja-fazy-1.md §3.3.
 */
export function computeCost(
  sc: Scenario,
  pv: ParamValues,
  out: SimOutcome,
  unknowns: ParamSpec[] = sc.unknowns,
): CostResult {
  const terms: CostTerm[] = [];
  let J = 0;
  let nRes = 0;
  const push = (
    key: string,
    label: string,
    r2: number,
    dof: number,
    signed?: number,
  ): void => {
    const c = huber(r2);
    J += c;
    nRes += dof;
    terms.push({
      key,
      label,
      sigma: signed ?? Math.sqrt(r2),
      dof,
      contribution: c,
    });
  };

  if (out.status === "NO_CONTACT") {
    const p = J_MAX + 100 * Math.abs(out.impact.un);
    return {
      J: p,
      nResiduals: 0,
      penalty: p,
      terms: [
        {
          key: "penalty",
          label: "brak kontaktu (u_n ≤ 0)",
          sigma: 0,
          dof: 0,
          contribution: p,
        },
      ],
    };
  }

  const ev = sc.evidence;
  for (let i = 0; i < 2; i++) {
    const rest = ev.rest[i];
    if (!rest) continue;
    const s = out.rest[i];
    const dx = s.x - rest.x;
    const dy = s.y - rest.y;
    push(
      `pos${i + 1}`,
      `pozycja końcowa P${i + 1}`,
      (dx * dx + dy * dy) / (rest.sigmaPos * rest.sigmaPos),
      2,
    );
    const dpsi = rest.unwrapped ? s.psi - rest.psi : wrapToPi(s.psi - rest.psi);
    const r = dpsi / rest.sigmaPsi;
    push(`psi${i + 1}`, `kąt końcowy ψ${i + 1}`, r * r, 1, r);
  }

  const [e1, e2] = ev.ees;
  const [m1, m2] = [sc.vehicles[0].mass, sc.vehicles[1].mass];
  if (e1 && e2) {
    const eObs = 0.5 * m1 * e1.value ** 2 + 0.5 * m2 * e2.value ** 2;
    const sig = Math.hypot(m1 * e1.value * e1.sigma, m2 * e2.value * e2.sigma);
    const r = (out.impact.eDef - eObs) / Math.max(sig, 1);
    push("energy", "energia deformacji (EES₁+EES₂)", r * r, 1, r);
  } else {
    [e1, e2].forEach((e, i) => {
      if (!e) return;
      const m = i === 0 ? m1 : m2;
      const sig = Math.max(m * e.value * e.sigma, 1);
      const r = (out.energy[i] - 0.5 * m * e.value ** 2) / sig;
      push(`energy${i + 1}`, `energia deformacji P${i + 1}`, r * r, 1, r);
    });
  }

  ev.pdof.forEach((p, i) => {
    if (!p) return;
    const r = wrapToPi(out.impact.pdof[i] - p.value) / p.sigma;
    push(`pdof${i + 1}`, `PDOF P${i + 1}`, r * r, 1, r);
  });

  // an impact found by driving: does it strike the parts that are damaged, and where the traces of it lie?
  ev.struck?.forEach((d, i) => {
    const prof = out.detail?.profile[i];
    if (!d || !prof) return;
    // crushed area per face, and where along the main marked face its middle lies; a second blow (the cars turning and
    // slapping their sides together) belongs to the picture as well
    let all = 0;
    let marked = 0;
    let main = 0;
    let mid = 0;
    for (const e of prof) {
      all += e.crush;
      if (e.face === d.main.face) {
        main += e.crush;
        mid += e.crush * e.s;
      }
      if (e.face === d.main.face || d.also.includes(e.face as Face)) marked += e.crush;
    }
    const wrong = all > 0 ? (1 - marked / all) / 0.25 : 4;
    const share = main > 0 ? (mid / main - d.main.center) / Math.max(0.4, d.main.width / 3) : 4;
    push(`struck${i + 1}`, `uderzone miejsce P${i + 1}`, wrong * wrong + share * share, 2);
  });
  if (ev.place) {
    const d = Math.hypot(out.contactPoint.x - ev.place.x, out.contactPoint.y - ev.place.y) / ev.place.sigma;
    push('place', 'miejsce zderzenia', d * d, 2);
  }

  // measured crush profile vs the permanent crush of the detailed structure model at the same stations
  ev.crush?.forEach((cr, i) => {
    const prof = out.detail?.profile[i];
    if (!cr || !prof) return;
    let r2 = 0;
    let sum = 0;
    cr.s.forEach((s, k) => {
      const r = (crushAt(prof, cr.face, s) - cr.c[k]) / cr.sigma;
      r2 += r * r;
      sum += r;
    });
    const n = cr.s.length;
    push(`crush${i + 1}`, `profil zgniotu P${i + 1} (C1–C${n})`, r2, n, Math.sign(sum) * Math.sqrt(r2 / n));
  });

  // roll-over as found at the scene: resting attitude and where it began
  ev.roll?.forEach((r, i) => {
    if (!r || !out.post) return;
    const R = out.post.roll[i];
    if (r.rest) {
      const target =
        r.rest === "wheels" ? 0 : r.rest === "side" ? Math.PI / 2 : Math.PI;
      const a = Math.abs(Math.atan2(Math.sin(R.phi), Math.cos(R.phi)));
      const res = (a - target) / (Math.PI / 6);
      push(
        `roll${i + 1}`,
        `położenie wraku P${i + 1} (${r.rest === "roof" ? "na dachu" : r.rest === "side" ? "na boku" : "na kołach"})`,
        res * res,
        1,
        res,
      );
    }
    if (r.start) {
      const sg = r.sigmaStart ?? 2.5;
      const d = R.start
        ? Math.hypot(R.start.x - r.start.x, R.start.y - r.start.y) / sg
        : 4;
      push(
        `rollStart${i + 1}`,
        `miejsce rozpoczęcia dachowania P${i + 1}`,
        d * d,
        1,
        d,
      );
    }
  });

  // contacts with objects found at the scene (a knocked-down lamp post, a dented barrier)
  ev.contacts?.forEach((c, k) => {
    if (!out.post) return;
    const hit = out.post.obstacleEvents.filter(
      (e) => e.vehicle === c.vehicle && e.obstacle === c.obstacle,
    );
    let r: number;
    if (!hit.length) {
      // not reached: residual grows with the miss distance (CoG to object, beyond half a car length)
      const near = out.post.obstacleNear?.[c.vehicle]?.[c.obstacle] ?? Infinity;
      r = Math.min(6, 1.5 + Math.max(0, near - 2.2) / 1.5);
    } else
      r = c.broken === null || hit.some((e) => e.broken) === c.broken ? 0 : 2;
    push(
      `contact${k + 1}`,
      `kontakt P${c.vehicle + 1} z obiektem #${c.obstacle + 1}`,
      r * r,
      1,
      r,
    );
  });

  // tyre and scrape marks: the simulated wheel tracks must run along them; a braking mark ends under a wheel at the POI
  ev.marks?.forEach((m, k) => {
    const f = markFit(sc, out, m);
    if (f.missing) return;
    // a whole mark counts as two residuals: its position across and along the track are what the drawing fixes
    const r = f.rms / m.sigma;
    push(
      `mark${k + 1}`,
      m.when === "before"
        ? `koniec śladu hamowania P${m.vehicle + 1} (${f.rms.toFixed(1)} m od koła w chwili zderzenia)`
        : `${m.kind === "tyre" ? "ślad opon" : "rysy nawierzchni"} P${m.vehicle + 1} po zderzeniu (średnio ${f.rms.toFixed(1)} m od toru)`,
      2 * r * r,
      2,
      r,
    );
  });

  // drawn paths of travel: can the car follow them at the speed it had before the impact (grip, steering lock)?
  (out.rail?.approach ?? sc.approach)?.forEach((path, i) => {
    if (!path || path.length < 2) return;
    const pre = out.impact.pre[i];
    const v = Math.hypot(pre.vx, pre.vy);
    const br = sc.approachBrake?.[i];
    const mu = pv.muRoad;
    const d = pathDemand(curveOf(path), v, mu, sc.vehicles[i], br?.dist ?? 0, br ? br.share * mu * 9.81 : 0, 9.81, sc.muPeak ?? 1);
    if (d.ratio <= 1 && !d.tooTight) return;
    // 15 % over the grip is one σ; a curve tighter than the steering lock is a hard miss
    const r = d.tooTight ? Math.max(4, (d.ratio - 1) / 0.15) : (d.ratio - 1) / 0.15;
    push(
      `path${i + 1}`,
      d.tooTight
        ? `tor jazdy P${i + 1}: łuk R ${d.radius.toFixed(1)} m ciaśniejszy niż skręt pojazdu`
        : `tor jazdy P${i + 1}: łuk R ${d.radius.toFixed(0)} m przy ${(d.speed * 3.6).toFixed(0)} km/h (max ${(d.vmax * 3.6).toFixed(0)})`,
      r * r,
      1,
      r,
    );
  });

  for (const u of unknowns) {
    if (!u.prior) continue;
    const r = (pv[u.key] - u.prior.mean) / u.prior.sigma;
    J += r * r;
    terms.push({
      key: `prior:${u.key}`,
      label: `prior ${u.key}`,
      sigma: r,
      dof: 0,
      contribution: r * r,
    });
  }

  let penalty = 0;
  if (out.status === "JAM") penalty += J_PENALTY;
  if (out.status === "NOT_STOPPED" && out.post) {
    const k0 = out.post.kinetic0[0] + out.post.kinetic0[1];
    const kEnd = out.post.kineticEnd[0] + out.post.kineticEnd[1];
    penalty += J_PENALTY + (10 * kEnd) / Math.max(k0, 1);
  }
  if (penalty > 0) {
    J += penalty;
    terms.push({
      key: "penalty",
      label:
        out.status === "JAM"
          ? "kara: zakleszczenie (JAM)"
          : "kara: brak zatrzymania",
      sigma: 0,
      dof: 0,
      contribution: penalty,
    });
  }
  return { J, nResiduals: nRes, penalty, terms };
}
