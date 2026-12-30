/** Vehicle parameters (SI). Body frame: x forward, y left, origin at CoG. */
export interface VehicleParams {
  name: string;
  /** Mass [kg]. */
  mass: number;
  /** Yaw moment of inertia about the CoG [kg·m²]. */
  Iz: number;
  /** CoG → front axle [m]. */
  lf: number;
  /** CoG → rear axle [m]. */
  lr: number;
  /** Track width [m]. */
  track: number;
  /** Overall body length [m]. */
  length: number;
  /** Overall body width [m]. */
  width: number;
  /** Front axle → front bumper [m]. */
  frontOverhang: number;
  /** Body height for 3D [m]. */
  height: number;
  /** Tyre cornering stiffness per wheel [N/rad]. */
  cAlpha: number;
  /**
   * Effective cornering stiffness per wheel at the static load, front / rear axle [N/rad] (the front one lowered by
   * the compliance of the steering and roll steer); cAlpha when absent.
   */
  cAlphaFront?: number;
  cAlphaRear?: number;
  /** Turning circle, kerb to kerb [m] (manufacturer's figure); ≈ 3.9 × wheelbase when absent. */
  turnCircle?: number;
  /** Driven axle(s). Default front. */
  drive?: 'FWD' | 'RWD' | 'AWD';
  /** Engine power [W] (limits the traction at speed); ≈ 65 W/kg when absent. */
  power?: number;
  /** Rolling resistance coefficient [-]. */
  rollingResistance: number;
  /** CRASH3 stiffness A [N/m] of the damaged zone. */
  crushA: number;
  /** CRASH3 stiffness B [N/m²] of the damaged zone. */
  crushB: number;
  /** Width of the damaged zone [m] (used for energy split and 3D). */
  damageWidth: number;
  /** Body style for visualisation (vehicle-db BodyType); generic box when absent. */
  bodyType?: string;
  /** Catalogue id, for the appearance only. */
  modelId?: string;
  /** Wheel radius [m] (visualisation, kerb climbing). */
  wheelRadius?: number;
  /** CoG height above the road [m] (load transfer, body roll/pitch); ≈ 0.37·height when absent. */
  cogHeight?: number;
  /**
   * Crush that the structure absorbs before the passenger compartment deforms [m]: front (engine bay up to the
   * firewall), rear (overhang + boot), side over the compartment (door + B-pillar). Defaults from the geometry.
   */
  crumpleFront?: number;
  crumpleRear?: number;
  crumpleSide?: number;
  /** CRASH3 stiffness of each face [A N/m, B N/m²] for the detailed structure model; crushA/B when absent. */
  stiffness?: Partial<Record<'front' | 'rear' | 'side', { A: number; B: number }>>;
  /**
   * Not a car but a test barrier, wall or post: the same force–crush law all round, A [N/m] + B [N/m²]·c + Σ k·(c − d)₊
   * with the knees [d, k]; no rails, pillars or wheels. `round`: corner radius [m].
   */
  barrier?: { A: number; B: number; knees?: Array<[number, number]>; round?: number };
  /** Height of the load-bearing structure above the road [m] (see structureBand); from the body height when absent. */
  bands?: Partial<Record<'front' | 'rear' | 'side', { lo: number; hi: number }>>;
}

export const wheelbase = (v: VehicleParams): number => v.lf + v.lr;
/** Distance CoG → front bumper. */
export const cogToFront = (v: VehicleParams): number => v.lf + v.frontOverhang;
/** Distance CoG → rear bumper. */
export const cogToRear = (v: VehicleParams): number => v.length - cogToFront(v);

export function defaultVehicle(name: string, overrides: Partial<VehicleParams> = {}): VehicleParams {
  return {
    name,
    mass: 1400,
    Iz: 2200,
    lf: 1.15,
    lr: 1.5,
    track: 1.52,
    length: 4.5,
    width: 1.8,
    frontOverhang: 0.9,
    height: 1.45,
    cAlpha: 60_000,
    rollingResistance: 0.015,
    crushA: 35_000,
    crushB: 400_000,
    damageWidth: 1.4,
    ...overrides,
  };
}

/** Body outline corners (FL, FR, RR, RL) in body frame. */
export function bodyCorners(v: VehicleParams): Array<{ x: number; y: number }> {
  const f = cogToFront(v);
  const r = -cogToRear(v);
  const w = v.width / 2;
  return [
    { x: f, y: w },
    { x: f, y: -w },
    { x: r, y: -w },
    { x: r, y: w },
  ];
}
