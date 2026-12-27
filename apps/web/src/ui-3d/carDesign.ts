import { cogToFront, cogToRear, type VehicleParams } from '@crashit/physics-core';
import { type Look, LOOKS } from './carLook';
import { Curve, type Field, smax } from './skin';

/**
 * Body styling per body type. All curves are laid out from the real dimensions of the vehicle (length, width, height,
 * axle positions, wheel size), so every catalogue entry gets its own proportions. X runs from the rear bumper (0) to
 * the front bumper (L), y to the left, z up.
 */
export type Style = 'city' | 'hatchback' | 'liftback' | 'sedan' | 'kombi' | 'suv' | 'van';

export interface Design {
  style: Style;
  L: number;
  /** Half width. */
  hw: number;
  H: number;
  /** Rear / front axle. */
  Xr: number;
  Xf: number;
  wr: number;
  archR: number;
  /** Half track. */
  ht: number;
  clear: number;
  /** Implicit body surface (< 0 inside). */
  f: Field;
  /** Centre-line height of the upper surface, already shifted for the plan curvature of the screens. */
  top: (X: number, y: number) => number;
  topSlope: (X: number, y: number) => number;
  /** Centre-line X of the surface line passing through (X, y): the screens are curved in plan. */
  shift: (X: number, y: number) => number;
  /** Half width of the body side at (X, z). */
  side: (X: number, z: number) => number;
  /** Belt line (bottom of the side windows). */
  belt: (X: number) => number;
  /** Windscreen base / top, rear screen top / base on the centre line. */
  cowl: [number, number];
  header: [number, number];
  roofEnd: [number, number];
  deck: [number, number];
  /** B-pillar, end of the rear door glass, end of the last side window. */
  Xb: number;
  Xc: number;
  Xd: number;
  /** Rear screen lies in the upright tailgate (hatch, estate, SUV) rather than in the sloping top. */
  upright: boolean;
  /** Styling of the particular model, if known. */
  look?: Look;
  /** X of the front / rear face on the centre line. */
  faceF: (z: number) => number;
  faceR: (z: number) => number;
  /** Signed distance above each side crease (NaN outside its length). */
  creases: Array<(X: number, z: number) => number>;
  slant: number;
  kink: number;
  hasQuarter: boolean;
  /** Seeded choice 0..n−1 for styling variants. */
  pick: (n: number, salt: number) => number;
}

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

const lineAt = (p: Array<[number, number]>, X: number) => {
  let k = 0;
  while (k < p.length - 2 && X > p[k + 1][0]) k++;
  return p[k][1] + ((p[k + 1][1] - p[k][1]) * (X - p[k][0])) / (p[k + 1][0] - p[k][0]);
};

export function designOf(v: VehicleParams): Design {
  const style = (['city', 'hatchback', 'liftback', 'sedan', 'kombi', 'suv', 'van'].includes(v.bodyType ?? '') ? v.bodyType : 'hatchback') as Style;
  const look = LOOKS[v.modelId ?? ''];
  const sil = look?.sil ?? {};
  const L = v.length;
  const H = v.height;
  const hw = v.width / 2;
  const Xr = cogToRear(v) - v.lr;
  const Xf = cogToRear(v) + v.lf;
  void cogToFront;
  const van = style === 'van';
  const suv = style === 'suv';
  const wr = v.wheelRadius ?? 0.32;
  const clear = suv ? 0.21 : van ? 0.19 : 0.155;
  const h = (k: number) => k * H;
  const Lf = L - Xf; // front overhang

  // ---- centre-line silhouette
  let cowl: [number, number];
  let header: [number, number];
  let roofEnd: [number, number];
  let deck: [number, number];
  let nose: Array<[number, number]>;
  let roof: Array<[number, number]>;
  let upright = true;
  if (van) {
    cowl = [Xf + 0.2, h(0.585)];
    header = [Xf - 0.52, h(0.945)];
    roof = [[Xf - 0.95, h(0.985)], [Xf - 1.6, H], [Xr, H - 0.005]];
    roofEnd = [0.12, h(0.975)];
    deck = [0.03, h(0.56)];
    nose = [[L - 0.06, h(0.45)], [L - 0.2, h(0.505)]];
  } else {
    const hoodN = sil.hoodN ?? (suv ? 0.565 : 0.53);
    const hoodC = sil.hoodC ?? (suv ? 0.655 : style === 'city' ? 0.66 : 0.675);
    const cx = sil.cowl ?? (style === 'city' ? 0.2 : style === 'sedan' || style === 'liftback' ? 0.36 : 0.3);
    cowl = [Xf - cx, h(hoodC)];
    header = [Xf - cx - (sil.screen ?? (style === 'city' ? 0.68 : suv ? 0.72 : 0.8)), h(look ? 0.955 : 0.945)];
    const xp = (header[0] + Xr) / 2 + 0.12;
    roof = [[header[0] - 0.22, h(look ? 0.988 : 0.982)], [xp + 0.2, h(0.998)], [xp - 0.2, h(0.998)]];
    nose = look
      ? [[L - 0.05, h(hoodN + 0.012)], [L - Lf * 0.45, h(hoodN + 0.062)], [Xf + 0.05, h(hoodC - 0.03)]]
      : [[L - 0.1, h(hoodN)], [L - Lf * 0.42, h(hoodN + 0.065)], [Xf + 0.05, h(hoodC - 0.045)]];
    if (style === 'sedan') {
      roofEnd = [Xr + 0.22, h(0.945)];
      deck = [Math.max(0.5, Xr - 0.42), h(0.74)];
      upright = false;
    } else if (style === 'liftback') {
      roofEnd = [Xr + 0.08, h(0.935)];
      deck = [0.3, h(0.735)];
      upright = false;
    } else if (style === 'kombi') {
      roofEnd = [0.25, h(0.93)];
      deck = [0.09, h(0.66)];
    } else if (suv) {
      roofEnd = [0.32, h(0.94)];
      deck = [0.11, h(0.655)];
    } else {
      roofEnd = [style === 'city' ? 0.26 : 0.34, h(0.93)];
      deck = [0.13, h(0.675)];
    }
    if (sil.roofEnd) roofEnd = [sil.roofEnd[0], h(sil.roofEnd[1])];
    if (sil.deck) deck = [sil.deck[0], h(sil.deck[1])];
  }
  const topPts: Array<[number, number]> = [];
  if (upright) topPts.push([-0.3, roofEnd[1] - 0.05], roofEnd);
  else topPts.push([-0.2, deck[1] - 0.035], [0.04, deck[1] - 0.005], deck, roofEnd);
  topPts.push(...roof, header, cowl, ...nose);
  topPts.push([L + 0.3, nose[0][1] - (van ? 0.35 : look ? 0.12 : 0.22)]);
  const T = new Curve(topPts, 0.05, -0.4, L + 0.4);
  // plan curvature of the screens: strong at the windscreen, weaker at the tail
  const bend = new Curve(
    [
      [-0.2, upright ? 0 : 0.03],
      [0.3, upright ? 0.02 : 0.1],
      [Math.max(0.6, roofEnd[0] + 0.1), 0.06],
      [(roofEnd[0] + header[0]) / 2, 0.02],
      [header[0], 0.14],
      [cowl[0], van ? 0.22 : 0.3],
      [cowl[0] + 0.25, 0.16],
      [L, 0.1],
    ],
    0.08,
    -0.4,
    L + 0.4,
  );
  const crown = new Curve([[0, 0.05], [Xr, van ? 0.03 : 0.075], [header[0], van ? 0.03 : 0.075], [cowl[0], 0.03], [cowl[0] + 0.3, 0.07], [L, 0.09]], 0.1, -0.4, L + 0.4);
  // bonnet creases, fading out at both ends
  const hoodLines = look?.hood ?? [];
  const ridge = (X: number, y: number) => {
    const t = (X - cowl[0]) / (L - cowl[0]);
    if (t < 0.02 || t > 0.97) return 0;
    let s = 0;
    for (const l of hoodLines) s += l.a * Math.exp(-Math.abs(y - l.y0 - (l.y1 - l.y0) * t) / 0.05);
    return s * Math.min(1, (t - 0.02) / 0.15, (0.97 - t) / 0.12);
  };
  const top = (X: number, y: number) => T.at(X + bend.at(X) * y * y) - crown.at(X) * y * y + (hoodLines.length ? ridge(X, y) : 0);
  const topSlope = (X: number, y: number) => T.slope(X + bend.at(X) * y * y);

  // ---- front and rear faces: X as a function of the height
  const zs = clear;
  const xF = new Curve(
    van
      ? [[zs - 0.1, L - 0.16], [zs + 0.03, L - 0.05], [zs + 0.12, L - 0.005], [0.52, L], [0.66, L - 0.03], [h(0.42), L - 0.075], [h(0.5), L - 0.17]]
      : look
        ? [[zs - 0.1, L - 0.2], [zs + 0.02, L - 0.05], [zs + 0.1, L - 0.006], [h(0.3), L], [h(0.4), L - 0.004], [h((sil.hoodN ?? 0.53) - 0.04), L - 0.022], [h(sil.hoodN ?? 0.53), L - 0.05], [h(0.64), L - 0.2]]
        : [[zs - 0.1, L - 0.22], [zs + 0.02, L - 0.07], [zs + 0.1, L - 0.01], [h(0.3), L], [h(0.39), L - 0.008], [h(0.47), L - 0.04], [h(suv ? 0.565 : 0.53), L - 0.1], [h(0.62), L - 0.24]],
    0.018,
    0,
    H + 0.3,
  );
  const xR = new Curve(
    van
      ? [[zs - 0.1, 0.12], [zs + 0.05, 0.01], [0.45, 0], [0.56, 0.005], [0.6, 0.045], [h(0.55), 0.05], [h(0.9), 0.085], [H, 0.13]]
      : upright
        ? [[zs - 0.1, 0.2], [zs + 0.03, 0.05], [zs + 0.12, 0.004], [h(0.36), 0], [h(0.42), 0.01], [h(0.45), 0.045], [h(0.55), 0.055], deck.slice().reverse() as [number, number], roofEnd.slice().reverse() as [number, number], [H, roofEnd[0] + 0.12]]
        : [[zs - 0.1, 0.2], [zs + 0.03, 0.06], [zs + 0.12, 0.006], [h(0.36), 0], [h(0.43), 0.012], [h(0.455), 0.04], [h(0.6), 0.05], [deck[1] - 0.05, 0.03], [deck[1] + 0.02, 0.02], [H, 0.02]],
    0.016,
    0,
    H + 0.3,
  );

  // ---- body side
  const zB0 = sil.belt ? h(sil.belt) : van ? h(0.575) : suv ? h(0.635) : style === 'city' ? h(0.62) : h(0.635);
  const rise = sil.rise ?? (van ? 0 : suv ? 0.05 : 0.065);
  const belt = (X: number) => zB0 + rise * Math.min(1.15, Math.max(-0.4, (cowl[0] - 0.3 - X) / (cowl[0] - 0.3 - Xr)));
  const tumble = sil.tumble ?? (van ? 0.1 : suv ? 0.34 : 0.42);
  const zRef = belt(Xf);
  const sec = new Curve(
    van
      ? [[-0.95, -0.09], [-0.82, -0.03], [-0.7, -0.006], [-0.42, 0], [-0.38, -0.012], [-0.1, -0.018], [0, -0.03], [0.6, -0.03 - 0.6 * tumble], [1, -0.03 - 1.02 * tumble]]
      : [
          [-0.95, -0.16],
          [zs - zRef, -0.105],
          [zs - zRef + 0.05, -0.05],
          [zs - zRef + 0.13, -0.022],
          [zs - zRef + 0.2, -0.028],
          [-0.42, -0.02],
          [-0.2, -0.012],
          [-0.135, 0],
          [-0.12, -0.002],
          [-0.03, -0.036],
          [0, -0.05],
          [0.2, -0.05 - 0.2 * tumble],
          [0.4, -0.05 - 0.41 * tumble],
          [0.7, -0.05 - 0.8 * tumble],
        ],
    0.009,
    -1.2,
    1.2,
    0.003,
  );
  const plan = new Curve(
    van
      ? [[0, -0.02], [0.3, 0], [Xf - 0.5, 0], [Xf + 0.1, -0.01], [L - 0.4, -0.045], [L, -0.13]]
      : [[0, -0.085], [0.25, -0.045], [Xr - 0.1, -0.006], [Xr + 0.5, 0], [Xf - 0.5, 0], [Xf + 0.1, -0.005], [L - 0.45, -0.035], [L, -0.12]],
    0.1,
    -0.4,
    L + 0.4,
  );
  // the glasshouse tapers towards the tail
  const waist = new Curve([[0, van ? 0 : -0.05], [Xr, van ? 0 : -0.022], [Xr + 0.9, 0], [L, 0]], 0.12, -0.4, L + 0.4);
  const archR = wr + (suv ? 0.065 : 0.05);
  const creases = (look?.creases ?? []).map((c) => ({ a: c.a * 1.15, p: c.pts.map(([t, z]): [number, number] => [Xr + t * (Xf - Xr), z]) }));
  const deep = Math.max(0, ...creases.map((c) => c.a));
  const crease = (X: number, z: number) => {
    let s = 0;
    for (const { a, p } of creases) {
      const n = p.length - 1;
      if (X < p[0][0] || X > p[n][0]) continue;
      const q = z - lineAt(p, X);
      // sharp edge: a short step above, a long hollow below
      s = Math.max(s, a * Math.exp(-Math.abs(q) / (q > 0 ? 0.035 : 0.09)) * Math.min(1, (X - p[0][0]) / 0.2, (p[n][0] - X) / 0.2));
    }
    return s;
  };
  const bulge = sil.haunch ?? (van ? 0 : suv ? 0.016 : 0.02);
  const side = (X: number, z: number) => {
    const t = z - belt(X);
    let y = hw + (deep ? crease(X, z) - deep : 0) + plan.at(X) + sec.at(t) + (t > -0.1 ? waist.at(X) * Math.min(1, (t + 0.1) / 0.2) : 0);
    // muscular haunches round the wheel arches
    for (const w of [Xr, Xf]) {
      const d = Math.hypot(X - w, z - wr);
      if (d < archR + 0.16) {
        const q = (d - archR + 0.01) / 0.17;
        y += bulge * Math.max(0, 1 - Math.max(0, q)) ** 2 * (3 - 2 * Math.max(0, 1 - Math.max(0, q)));
      }
    }
    return Math.min(y, hw);
  };
  const kf = sil.kf ?? (van ? 0.1 : 0.17);
  const kr = sil.kr ?? (van ? 0.03 : 0.12);
  const f: Field = (X, y, z) => {
    const ay = Math.abs(y);
    const s = topSlope(X, ay);
    const fTop = (z - top(X, ay)) / Math.sqrt(1 + s * s);
    const t = z - belt(X);
    const fSide = (ay - side(X, z)) / (t > 0 ? Math.sqrt(1 + tumble * tumble) : 1);
    const u = ay / 0.75;
    const u2 = u * u;
    const sf = xF.slope(z);
    const fF = (X - xF.at(z) + kf * u2 * (0.45 + 0.55 * u)) / Math.sqrt(1 + sf * sf + (u * kf * 2.2) ** 2);
    const sr = xR.slope(z);
    const fR = (xR.at(z) - X + kr * u2 * (0.4 + 0.6 * u)) / Math.sqrt(1 + sr * sr + (u * kr * 2.2) ** 2);
    const fBot = zs - z;
    // upper edge: roof rail ≈ 9 cm radius, bonnet shoulder tighter
    const edge = van ? 0.1 : t > 0.12 ? 0.15 : 0.085;
    let q = smax(fTop, fSide, edge);
    q = smax(q, fF, van ? 0.16 : look ? 0.075 : 0.13);
    q = smax(q, fR, van ? 0.05 : 0.09);
    return smax(q, fBot, 0.05);
  };

  const Xb = van ? Xf - 1.12 : (header[0] + cowl[0]) / 2 - (style === 'city' ? 1.0 : 0.86);
  const win = look?.win;
  const Xc = win?.c !== undefined ? Xr + win.c : style === 'city' ? Math.max(0.55, Xr - 0.02) : Math.max(Xr + 0.1, Xb - 0.98);
  const Xd = win?.end !== undefined ? Xr + win.end : style === 'kombi' || suv ? 0.42 : style === 'hatchback' ? Xr - 0.12 : style === 'liftback' ? Xr - 0.12 : Xc;
  const seed = hash(v.name.replace(/\s*[12]$/, ''));
  return {
    style, L, hw, H, Xr, Xf, wr, archR, ht: v.track / 2, clear, f, top, topSlope, shift: (X, y) => X + bend.at(X) * y * y, side, belt, look, creases: creases.map(({ p }) => (X: number, z: number) => z - lineAt(p, X)), faceF: (z) => xF.at(z), faceR: (z) => xR.at(z), slant: win?.slant ?? (van ? 0 : style === 'sedan' ? 0.5 : style === 'liftback' ? 0.75 : style === 'kombi' || suv ? 0.12 : 0.35), kink: win?.kink ?? 0, hasQuarter: !van && Xd < Xc - 0.15, cowl, header, roofEnd, deck, Xb, Xc, Xd, upright,
    pick: (n, salt) => Math.floor(((Math.imul(seed ^ (salt * 0x9e3779b1), 0x85ebca6b) >>> 0) / 4294967296) * n),
  };
}
