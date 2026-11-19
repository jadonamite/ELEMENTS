import type { BuildingKind, BuildingSite } from './building-sites.js';
import { BUILDING_VARIANTS } from './building-sites.js';

/**
 * The two settlement plans of nation step 2, authored as site lists over their own street plans: Terrace
 * village on its terraced fields, and Pinewatch in the pine wood. Each street plan starts on the road that
 * arrives at the settlement (`route-plans.ts`: `terrace-arrival`, `forest`), so the village faces its road
 * instead of the shared one-lane cross. Buildings are placed along the lanes; the ground those lanes and pads
 * need is shaped in `settlement-ground.ts` from these same numbers.
 *
 * Conventions are the rock houses': a site's `x`/`z` is the footprint centre, `yaw` is Three's `rotation.y`
 * with local +z on the front, `siteToWorld` is the only place a site is turned, and every site's `landing` is
 * the lane height at its own frontage.
 */

/** A lane vertex with the height the lane holds there, metres ASL. */
export interface LanePoint { x: number; z: number; h: number }
export interface SettlementLane {
  id: string;
  /** Metres of walking surface. */
  width: number;
  points: readonly LanePoint[];
}
/** A levelled field patch: a rectangle about its centre, `w` along local x. */
export interface SettlementField {
  id: string; x: number; z: number; w: number; d: number; yaw: number; level: number;
}
export interface SettlementPlan {
  id: string;
  name: string;
  /** Precinct centre, nation-global metres. */
  x: number; z: number;
  /** Level precinct floor the site pads and lanes are cut to, metres ASL. */
  floor: number;
  industry: 'farming' | 'forestry';
  lanes: readonly SettlementLane[];
  /** Narrow earth paths from the lanes out between the fields, at walking grade. */
  fieldPaths: readonly SettlementLane[];
  fields: readonly SettlementField[];
  sites: readonly BuildingSite[];
  /** Metres from the precinct centre the plan reaches, footprints included. */
  reach: number;
}

/** Nearest point on a lane: distance and the lane's held height there. Held height is linear along a segment. */
export function laneNear(lane: SettlementLane, x: number, z: number): { distance: number; h: number } {
  let distance = Infinity, h = lane.points[0]!.h;
  for (let i = 1; i < lane.points.length; i++) {
    const a = lane.points[i - 1]!, b = lane.points[i]!;
    const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
    const t = l2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / l2)) : 0;
    const d = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
    if (d < distance) { distance = d; h = a.h + (b.h - a.h) * t; }
  }
  return { distance, h };
}

/** A point and frame at `station` metres along a lane; `nx`/`nz` is the left normal of travel. */
export function laneAt(lane: SettlementLane, station: number): { x: number; z: number; h: number; nx: number; nz: number } {
  let left = Math.max(0, station);
  for (let i = 1; i < lane.points.length; i++) {
    const a = lane.points[i - 1]!, b = lane.points[i]!;
    const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
    if (left <= length || i === lane.points.length - 1) {
      const t = length ? Math.min(1, left / length) : 0;
      const run = length || 1;
      return { x: a.x + dx * t, z: a.z + dz * t, h: a.h + (b.h - a.h) * t, nx: dz / run, nz: -dx / run };
    }
    left -= length;
  }
  const p = lane.points[lane.points.length - 1]!;
  return { x: p.x, z: p.z, h: p.h, nx: 0, nz: 1 };
}

export function laneLength(lane: SettlementLane): number {
  let total = 0;
  for (let i = 1; i < lane.points.length; i++) {
    total += Math.hypot(lane.points[i]!.x - lane.points[i - 1]!.x, lane.points[i]!.z - lane.points[i - 1]!.z);
  }
  return total;
}

/**
 * One site on a lane's side. `setback` is from the lane centre to the front wall; the front faces the lane.
 * `side` +1 is the lane's left of travel, -1 its right.
 */
export interface SiteRequest {
  settlement: string;
  lane: SettlementLane;
  station: number;
  side: 1 | -1;
  setback: number;
  variant: number;
  id: string;
  door?: number;
  kind?: BuildingKind;
}

/** Front-wall setback that keeps a 3.5 m walk between the lane's edge and every doorstep. */
export const LANE_WALK = 3.5;

export function siteOnLane(req: SiteRequest): BuildingSite {
  const variant = BUILDING_VARIANTS[req.variant];
  if (!variant) throw new Error(`no building variant ${req.variant}`);
  const p = laneAt(req.lane, req.station);
  const offset = req.setback + variant.d / 2;
  const ox = p.nx * req.side, oz = p.nz * req.side;
  return {
    id: req.id,
    settlement: req.settlement,
    x: p.x + ox * offset, z: p.z + oz * offset,
    // The front (local +z) looks back at the lane: local +z maps to (-ox, -oz).
    yaw: Math.atan2(-ox, -oz),
    w: variant.w, d: variant.d, floors: variant.floors,
    kind: req.kind ?? variant.kind, variant: req.variant,
    door: req.door ?? 0,
    sill: p.h + 0.3, landing: p.h,
    access: variant.access,
  };
}

/** Sites along one lane side at the given stations. */
function row(settlement: string, lane: SettlementLane, side: 1 | -1, stations: readonly number[],
  plan: { setback: number; variants: readonly number[]; prefix: string },
  overrides: Readonly<Record<number, { variant: number; kind?: BuildingKind; door?: number }>> = {}): BuildingSite[] {
  return stations.map((station, i) => {
    const pick = overrides[i] ?? { variant: plan.variants[i % plan.variants.length]! };
    return siteOnLane({
      settlement, lane, station, side, setback: plan.setback, variant: pick.variant,
      ...(pick.kind === undefined ? {} : { kind: pick.kind }),
      ...(pick.door === undefined ? {} : { door: pick.door }),
      id: `ignis:building:${plan.prefix}:${side > 0 ? 'l' : 'r'}${i}`,
    });
  });
}

const stationRange = (from: number, to: number, step: number): number[] => {
  const stations: number[] = [];
  for (let s = from; s <= to + 1e-9; s += step) stations.push(Math.round(s * 10) / 10);
  return stations;
};

// ---------------------------------------------------------------------------------------------------------------
// Terrace village: terraced fields either side of a street that continues the arriving road, with an upper lane
// into the fields and a lower lane along the scarp. 35 buildings, 6 fields, 2 field paths.
// ---------------------------------------------------------------------------------------------------------------

const TERRACE_STREET: SettlementLane = {
  // The road's last two stations run (9147, 10842) -> (9200, 10800); the street continues that line both ways.
  id: 'terrace-street', width: 5.5,
  points: [{ x: 9020, z: 10945, h: 243 }, { x: 9200, z: 10800, h: 240 }, { x: 9340, z: 10690, h: 243 }],
};
const TERRACE_UPPER: SettlementLane = {
  id: 'terrace-upper-lane', width: 4,
  points: [{ x: 9106, z: 10876, h: 241.6 }, { x: 9050, z: 11020, h: 241 }, { x: 8960, z: 11120, h: 240.5 }, { x: 8850, z: 11160, h: 241 }],
};
const TERRACE_LOWER: SettlementLane = {
  id: 'terrace-lower-lane', width: 4,
  points: [{ x: 9254, z: 10757, h: 241.2 }, { x: 9380, z: 10700, h: 244 }, { x: 9500, z: 10660, h: 247 }, { x: 9620, z: 10620, h: 250 }],
};
const TERRACE_PATH_WEST: SettlementLane = {
  id: 'terrace-west-path', width: 2,
  points: [{ x: 8885, z: 11150, h: 241 }, { x: 8800, z: 11170, h: 240.5 }, { x: 8700, z: 11190, h: 240.5 }],
};
const TERRACE_PATH_EAST: SettlementLane = {
  id: 'terrace-east-path', width: 2,
  points: [{ x: 9530, z: 10650, h: 247.5 }, { x: 9560, z: 10580, h: 249 }, { x: 9480, z: 10560, h: 249.5 }],
};

const TERRACE_FIELDS: readonly SettlementField[] = [
  { id: 'terrace-field-upper', x: 8930, z: 11030, w: 70, d: 38, yaw: -1.94, level: 242 },
  { id: 'terrace-field-west', x: 8790, z: 11190, w: 60, d: 34, yaw: -1.94, level: 239 },
  { id: 'terrace-field-east', x: 9050, z: 11200, w: 50, d: 30, yaw: -1.94, level: 236 },
  { id: 'terrace-field-south', x: 9330, z: 10550, w: 60, d: 36, yaw: 0.62, level: 249 },
  { id: 'terrace-field-lower', x: 9460, z: 10730, w: 60, d: 34, yaw: 0.69, level: 246 },
  { id: 'terrace-field-far', x: 9570, z: 10640, w: 50, d: 30, yaw: 0.69, level: 252 },
];

const TERRACE_SITES: readonly BuildingSite[] = [
  ...row('ignis:settlement:terrace-village', TERRACE_STREET, 1, stationRange(30, 390, 27.7), {
    setback: LANE_WALK + 2.75, variants: [0, 1, 3, 0, 2],
    prefix: 'terrace-street',
  }, {
    5: { variant: 5, kind: 'shop', door: 1.6 },
  }),
  ...row('ignis:settlement:terrace-village', TERRACE_STREET, -1, stationRange(44, 374, 33), {
    setback: LANE_WALK + 2.75, variants: [1, 0, 2, 4, 0],
    prefix: 'terrace-street',
  }, {
    2: { variant: 5, kind: 'shop', door: -1.4 },
    6: { variant: 9, kind: 'landmark' },
  }),
  ...row('ignis:settlement:terrace-village', TERRACE_UPPER, 1, [40, 84, 128, 172, 216, 260], {
    setback: LANE_WALK + 2, variants: [0, 2, 1, 0, 3],
    prefix: 'terrace-upper',
  }, {
    5: { variant: 6, kind: 'works' },
  }),
  ...row('ignis:settlement:terrace-village', TERRACE_LOWER, 1, [40, 90, 140, 190], {
    setback: LANE_WALK + 2, variants: [0, 1, 0],
    prefix: 'terrace-lower',
  }),
];

// ---------------------------------------------------------------------------------------------------------------
// Pinewatch: a street down the arriving forest road, the saw lane east with the mill and the timber yard, and
// cottages up the west lane and the north row. 25 buildings, two of them works.
// ---------------------------------------------------------------------------------------------------------------

const PINEWATCH_STREET: SettlementLane = {
  // The forest road arrives on (4521, 5554) -> (4500, 5500); the street continues that line.
  id: 'pinewatch-street', width: 5.5,
  points: [{ x: 4572, z: 5686, h: 636 }, { x: 4500, z: 5500, h: 634 }, { x: 4428, z: 5314, h: 629 }],
};
const PINEWATCH_SAW: SettlementLane = {
  id: 'pinewatch-saw-lane', width: 4,
  points: [{ x: 4540, z: 5603, h: 635.1 }, { x: 4640, z: 5570, h: 635 }, { x: 4740, z: 5540, h: 634.5 }, { x: 4840, z: 5510, h: 634.5 }],
};
const PINEWATCH_WEST: SettlementLane = {
  id: 'pinewatch-west-lane', width: 4,
  points: [{ x: 4469, z: 5420, h: 631.8 }, { x: 4360, z: 5400, h: 631 }, { x: 4250, z: 5420, h: 632 }, { x: 4150, z: 5450, h: 633 }],
};
const PINEWATCH_NORTH: SettlementLane = {
  id: 'pinewatch-north-lane', width: 3.5,
  points: [{ x: 4565, z: 5668, h: 635.8 }, { x: 4650, z: 5700, h: 637 }, { x: 4740, z: 5720, h: 639 }],
};

const PINEWATCH_SITES: readonly BuildingSite[] = [
  ...row('ignis:settlement:pinewatch', PINEWATCH_STREET, 1, stationRange(24, 350, 36.2), {
    setback: LANE_WALK + 2.75, variants: [0, 1, 2, 0, 3],
    prefix: 'pinewatch-street',
  }, {
    4: { variant: 5, kind: 'shop', door: 1.5 },
  }),
  ...row('ignis:settlement:pinewatch', PINEWATCH_STREET, -1, stationRange(46, 350, 50.7), {
    setback: LANE_WALK + 2.75, variants: [0, 2, 1, 0],
    prefix: 'pinewatch-street',
  }),
  ...row('ignis:settlement:pinewatch', PINEWATCH_SAW, -1, [30, 120, 210, 275], {
    setback: LANE_WALK + 4, variants: [0],
    prefix: 'pinewatch-saw',
  }, {
    0: { variant: 7, kind: 'works' },
    1: { variant: 8, kind: 'works' },
    3: { variant: 0 },
  }),
  ...row('ignis:settlement:pinewatch', PINEWATCH_WEST, -1, [50, 110, 170], {
    setback: LANE_WALK + 2, variants: [0, 1, 0],
    prefix: 'pinewatch-west',
  }),
  ...row('ignis:settlement:pinewatch', PINEWATCH_NORTH, 1, [60], {
    setback: LANE_WALK + 2, variants: [2],
    prefix: 'pinewatch-north',
  }),
];

/** Metres from `centre` that a plan's built shapes reach, half diagonals and field corners included. */
function planReach(centre: { x: number; z: number }, lanes: readonly SettlementLane[], paths: readonly SettlementLane[],
  fields: readonly SettlementField[], sites: readonly BuildingSite[]): number {
  let reach = 0;
  const far = (x: number, z: number, extra: number): void => {
    reach = Math.max(reach, Math.hypot(x - centre.x, z - centre.z) + extra);
  };
  for (const lane of [...lanes, ...paths]) for (const p of lane.points) far(p.x, p.z, lane.width / 2);
  for (const f of fields) far(f.x, f.z, Math.hypot(f.w, f.d) / 2);
  for (const s of sites) far(s.x, s.z, Math.hypot(s.w, s.d) / 2);
  return Math.ceil(reach + 2);
}

export const TERRACE_VILLAGE: SettlementPlan = {
  id: 'ignis:settlement:terrace-village', name: 'Terrace village',
  x: 9200, z: 10800, floor: 240, industry: 'farming',
  lanes: [TERRACE_STREET, TERRACE_UPPER, TERRACE_LOWER],
  fieldPaths: [TERRACE_PATH_WEST, TERRACE_PATH_EAST],
  fields: TERRACE_FIELDS, sites: TERRACE_SITES,
  reach: planReach({ x: 9200, z: 10800 }, [TERRACE_STREET, TERRACE_UPPER, TERRACE_LOWER], [TERRACE_PATH_WEST, TERRACE_PATH_EAST], TERRACE_FIELDS, TERRACE_SITES),
};

export const PINEWATCH: SettlementPlan = {
  id: 'ignis:settlement:pinewatch', name: 'Pinewatch',
  x: 4500, z: 5500, floor: 634, industry: 'forestry',
  lanes: [PINEWATCH_STREET, PINEWATCH_SAW, PINEWATCH_WEST, PINEWATCH_NORTH],
  fieldPaths: [], fields: [], sites: PINEWATCH_SITES,
  reach: planReach({ x: 4500, z: 5500 }, [PINEWATCH_STREET, PINEWATCH_SAW, PINEWATCH_WEST, PINEWATCH_NORTH], [], [], PINEWATCH_SITES),
};

export const SETTLEMENT_SITE_PLANS: readonly SettlementPlan[] = [TERRACE_VILLAGE, PINEWATCH];

export function planFor(name: string): SettlementPlan | undefined {
  return SETTLEMENT_SITE_PLANS.find(plan => plan.name === name);
}

/** Every authored site in the nation, for the shared check and for clearance tests. */
export const SETTLEMENT_SITES: readonly BuildingSite[] =
  SETTLEMENT_SITE_PLANS.flatMap(plan => plan.sites);

/**
 * The one clearance test for trees, ground cover and props near these settlements: clear of every footprint,
 * lane, field path and field by `margin` metres.
 */
export function settlementSiteClear(x: number, z: number, margin = 0): boolean {
  for (const plan of SETTLEMENT_SITE_PLANS) {
    if (Math.abs(x - plan.x) > plan.reach + margin + 1 || Math.abs(z - plan.z) > plan.reach + margin + 1) continue;
    for (const site of plan.sites) {
      const c = Math.cos(site.yaw), s = Math.sin(site.yaw), dx = x - site.x, dz = z - site.z;
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(lx) <= site.w / 2 + margin + 1e-9 && Math.abs(lz) <= site.d / 2 + margin + 1e-9) return false;
    }
    for (const lane of [...plan.lanes, ...plan.fieldPaths]) {
      if (laneNear(lane, x, z).distance <= lane.width / 2 + margin + 1e-9) return false;
    }
    for (const field of plan.fields) {
      const c = Math.cos(field.yaw), s = Math.sin(field.yaw), dx = x - field.x, dz = z - field.z;
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(lx) <= field.w / 2 + margin && Math.abs(lz) <= field.d / 2 + margin) return false;
    }
  }
  return true;
}
