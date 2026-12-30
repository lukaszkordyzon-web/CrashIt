import type { RigidState } from '../impact/kudlich-slibar';
import { type DeformableResult, simulateDeformable } from '../impact/deformable';
import { cogToFront, defaultVehicle, type VehicleParams } from '../model/vehicle';

/**
 * Standard crash tests, run with the same impact model as any other collision, so that the crush of a car can be set
 * beside what was measured in a laboratory:
 *  - wall:  full width, rigid wall, 56 km/h (NHTSA NCAP; Euro NCAP runs the same test at 50 km/h),
 *  - side:  1367 kg trolley with a honeycomb face, 62 km/h, crabbed by 27° (NHTSA NCAP),
 *  - pole:  car driven sideways, at 75° to its axis, into a rigid post of 254 mm at 32 km/h (NHTSA NCAP and Euro NCAP),
 *  - odb:   40 % overlap, fixed honeycomb block, 64 km/h (Euro NCAP until 2019, IIHS),
 *  - mpdb:  50 % overlap, 1400 kg trolley with a progressive honeycomb face, both at 50 km/h (Euro NCAP since 2020).
 * Honeycomb: crush strength × height of the face; it bottoms out on its back plate.
 */
export type CrashTest = 'wall' | 'side' | 'pole' | 'odb' | 'mpdb';

const KMH = 1 / 3.6;
const FIXED = 1e9;
const RIGID = { A: 4e7, B: 1e9 };

const body = (name: string, mass: number, length: number, width: number, barrier: NonNullable<VehicleParams['barrier']>): VehicleParams =>
  defaultVehicle(name, {
    mass,
    Iz: mass >= FIXED ? 1e10 : (mass * (length * length + width * width)) / 12,
    length,
    width,
    lf: length * 0.3,
    lr: length * 0.3,
    frontOverhang: length * 0.2,
    track: width * 0.8,
    barrier,
    // tall enough to meet the structure of any car
    bands: { front: { lo: 0.15, hi: 0.95 }, rear: { lo: 0.15, hi: 0.95 }, side: { lo: 0.15, hi: 0.95 } },
  });

const WALL = body('ściana', FIXED, 2, 6, RIGID);
const POLE = body('słup 254 mm', FIXED, 0.254, 0.254, { ...RIGID, round: 0.12 });
/** 310 kPa × 0.56 m, a third more for the speed of the crush and the stiffer bumper strip; 0.38 m deep. */
const TROLLEY = body('wózek NHTSA', 1367, 4.1, 1.676, { A: 230e3, B: 0, knees: [[0.38, 6e6]] });
/** 342 kPa, of which a car loads some 0.4 m of the 0.65 m height; 0.54 m deep, 1 m wide, on a rigid block. */
const ODB = body('bariera ODB', FIXED, 2, 1, { A: 135e3, B: 0, knees: [[0.5, 2e7]] });
/** 0.79 m deep. Too soft for its energy: takes 119–180 kJ here, 76–93 kJ in three tests by ADAC (24th ESV, paper 389). */
const PDB = body('wózek MPDB', 1400, 4.1, 1, { A: 330e3, B: 0, knees: [[0.15, 1.6e6], [0.7, 1e7]] });

const at = (x: number, y: number, psi = 0, vx = 0, vy = 0): RigidState => ({ x, y, psi, vx, vy, omega: 0 });

/** Runs a test with the car as vehicle 1. `speed` [km/h] replaces the speed of the test. */
export function runCrashTest(test: CrashTest, v: VehicleParams, opts: { speed?: number; e?: number; muC?: number; at?: number; recordDt?: number } = {}): DeformableResult {
  const o = { e: opts.e ?? 0.1, muC: opts.muC ?? 0.4, recordDt: opts.recordDt };
  const xf = cogToFront(v);
  let r: DeformableResult | null;
  if (test === 'wall') r = simulateDeformable([v, WALL], [at(-xf - 1.2, 0, 0, (opts.speed ?? 56.3) * KMH), at(0, 0, Math.PI)], o);
  else if (test === 'odb') {
    // the driver's side (left) meets the block
    const u = (opts.speed ?? 64) * KMH;
    const inner = v.width / 2 - 0.4 * v.width;
    r = simulateDeformable([v, ODB], [at(-xf - 1.2, 0, 0, u), at(0, inner + 0.5, Math.PI)], o);
  } else if (test === 'mpdb') {
    const u = (opts.speed ?? 50) * KMH;
    r = simulateDeformable([v, PDB], [at(-xf - 2.5, 0, 0, u), at(0, 0.5, Math.PI, -u)], o);
  } else if (test === 'pole') {
    const u = (opts.speed ?? 32.2) * KMH;
    const a = (75 * Math.PI) / 180;
    // the post stands still: it meets the left side `at` [m] behind the front axle
    const x = v.lf - (opts.at ?? 1.15);
    const d = v.width / 2 + 0.4;
    // the car moves to its left and forwards
    r = simulateDeformable([v, POLE], [at(0, 0, 0, u * Math.cos(a), u * Math.sin(a)), at(x + d / Math.tan(a) - v.width / 2 / Math.tan(a), d)], o);
  } else {
    const u = (opts.speed ?? 62) * KMH;
    const c = (27 * Math.PI) / 180;
    // front corner of the trolley 0.94 m ahead of the middle of the wheelbase
    const x = (v.lf - v.lr) / 2 + 0.94 - 0.838;
    const gap = 0.3;
    const y = v.width / 2 + 0.4 * 4.1 + gap + (0.5 - 0.4) * 4.1;
    r = simulateDeformable([v, TROLLEY], [at(0, 0), at(x + gap * Math.tan(c), y, -Math.PI / 2, -u * Math.sin(c), -u * Math.cos(c))], o);
  }
  if (!r) throw new Error(`${test}: no contact`);
  return r;
}
