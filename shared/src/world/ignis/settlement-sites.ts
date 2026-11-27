import type { BuildingKind, BuildingSite } from './building-sites.js';
import { BUILDING_VARIANTS, footprintsOverlap } from './building-sites.js';
import { siteToWorld } from './rock-sites.js';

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
  /** The repair room, one of `sites`; the settlement's shrine stands beside its front. */
  repair: BuildingSite;
  /** The shrine's centre, nation-global metres. */
  shrine: { x: number; z: number };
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
// Terrace village: the street leaves the arriving road's end heading south-east, with an upper lane into the
// terraced fields and a lower lane along the scarp. 35 buildings, 6 fields, 2 field paths.
// ---------------------------------------------------------------------------------------------------------------

const TERRACE_STREET: SettlementLane = {
  // The arriving road ends on (9200, 10800) coming from (9147, 10842); the street carries on along that bearing,
  // so no site stands inside the road's shoulder and the village opens away from the road.
  id: 'terrace-street', width: 5.5,
  points: [{ x: 9200, z: 10800, h: 240 }, { x: 9340, z: 10690, h: 243 }, { x: 9480, z: 10595, h: 248 }],
};
const TERRACE_UPPER: SettlementLane = {
  // Leaves the street at station 120 and runs north toward the river, ending on the bank above it.
  id: 'terrace-upper-lane', width: 4,
  points: [{ x: 9294, z: 10726, h: 242 }, { x: 9280, z: 10860, h: 237.5 }, { x: 9200, z: 10970, h: 237 }],
};
const TERRACE_LOWER: SettlementLane = {
  // Leaves the street at station 260 and runs east along the scarp.
  id: 'terrace-lower-lane', width: 4,
  points: [{ x: 9408, z: 10644, h: 245.4 }, { x: 9510, z: 10690, h: 240 }, { x: 9620, z: 10710, h: 240 }, { x: 9720, z: 10670, h: 247 }],
};
// The village keeps to the south bank: no lane or path crosses the river until it has a bridge.
const TERRACE_PATH_WEST: SettlementLane = {
  id: 'terrace-west-path', width: 2,
  points: [{ x: 9200, z: 10970, h: 237 }, { x: 9175, z: 10945, h: 237 }, { x: 9150, z: 10925, h: 239 }],
};
const TERRACE_PATH_NORTH: SettlementLane = {
  id: 'terrace-north-path', width: 2,
  points: [{ x: 9200, z: 10970, h: 237 }, { x: 9240, z: 10960, h: 234.7 }, { x: 9262, z: 10952, h: 234 }],
};
const TERRACE_PATH_SOUTH: SettlementLane = {
  id: 'terrace-south-path', width: 2,
  points: [{ x: 9460, z: 10600, h: 247.5 }, { x: 9400, z: 10570, h: 249 }, { x: 9342, z: 10572, h: 249 }],
};
const TERRACE_PATH_EAST: SettlementLane = {
  id: 'terrace-east-path', width: 2,
  points: [{ x: 9720, z: 10670, h: 247 }, { x: 9700, z: 10790, h: 237 }, { x: 9660, z: 10870, h: 232 }, { x: 9610, z: 10930, h: 229 }, { x: 9555, z: 10960, h: 228 }],
};

/**
 * One field per terrace band, each rectangle inside a band the land already holds flat, so a field levels what
 * is there instead of raising a mound: every `level` is a multiple of `TERRACE_STEP` and within 0.15 m of the
 * ground under the whole rectangle. Neighbouring bands stand 3 m apart, so a bank between fields is one step.
 */
const TERRACE_FIELDS: readonly SettlementField[] = [
  { id: 'terrace-field-upper', x: 9284, z: 10944, w: 44, d: 26, yaw: 0.7, level: 234 },
  { id: 'terrace-field-west', x: 9132, z: 10904, w: 44, d: 26, yaw: 0.7, level: 240 },
  { id: 'terrace-field-east', x: 9490, z: 10990, w: 44, d: 26, yaw: 0.7, level: 228 },
  { id: 'terrace-field-south', x: 9316, z: 10574, w: 44, d: 26, yaw: 0.2, level: 249 },
  { id: 'terrace-field-lower', x: 9556, z: 10856, w: 56, d: 32, yaw: 0, level: 231 },
  { id: 'terrace-field-far', x: 9654, z: 10934, w: 44, d: 26, yaw: -0.2, level: 228 },
];

const TERRACE_SETTLEMENT = 'ignis:settlement:terrace-village';
/** Street houses stand 9 m off the centreline: past the road's margin and clear of its shoulder. */
const STREET_SETBACK = 9;
const TERRACE_SITES: readonly BuildingSite[] = [
  ...row(TERRACE_SETTLEMENT, TERRACE_STREET, 1, stationRange(30, 340, 25.83), {
    setback: STREET_SETBACK, variants: [0, 1, 3, 0, 2], prefix: 'terrace-street',
  }, {
    5: { variant: 5, kind: 'shop', door: 1.6 },
  }),
  // The right side leaves the lower lane's junction (station 260) open.
  ...row(TERRACE_SETTLEMENT, TERRACE_STREET, -1, [...stationRange(36, 236, 25), 290, 315, 340], {
    setback: STREET_SETBACK, variants: [1, 0, 2, 4, 0], prefix: 'terrace-street',
  }, {
    2: { variant: 5, kind: 'shop', door: -1.4 },
    6: { variant: 9, kind: 'landmark' },
  }),
  ...row(TERRACE_SETTLEMENT, TERRACE_UPPER, 1, [40, 80, 120, 160, 200, 240], {
    setback: LANE_WALK + 2, variants: [0, 2, 1, 0, 3], prefix: 'terrace-upper',
  }, {
    5: { variant: 6, kind: 'works' },
  }),
  ...row(TERRACE_SETTLEMENT, TERRACE_LOWER, 1, [90, 150, 210, 270], {
    setback: LANE_WALK + 2, variants: [0, 1, 0], prefix: 'terrace-lower',
  }),
];

// ---------------------------------------------------------------------------------------------------------------
// Pinewatch: the street leaves the forest road's end heading south, the saw lane runs east with the mill and the
// timber yard, and cottages line the west lane. 25 buildings, two of them works.
// ---------------------------------------------------------------------------------------------------------------

const PINEWATCH_STREET: SettlementLane = {
  // The forest road ends on (4500, 5500) coming from (4521, 5554); the street carries on along that bearing.
  id: 'pinewatch-street', width: 5.5,
  points: [{ x: 4500, z: 5500, h: 634 }, { x: 4430, z: 5320, h: 629.5 }, { x: 4370, z: 5140, h: 626 }],
};
const PINEWATCH_SAW: SettlementLane = {
  id: 'pinewatch-saw-lane', width: 4,
  points: [{ x: 4471, z: 5425, h: 632.1 }, { x: 4580, z: 5420, h: 633 }, { x: 4690, z: 5400, h: 633.5 }, { x: 4800, z: 5380, h: 634 }],
};
const PINEWATCH_WEST: SettlementLane = {
  id: 'pinewatch-west-lane', width: 4,
  points: [{ x: 4409, z: 5257, h: 628.3 }, { x: 4300, z: 5270, h: 628 }, { x: 4190, z: 5290, h: 629 }, { x: 4090, z: 5310, h: 630 }],
};
const PINEWATCH_SPUR: SettlementLane = {
  id: 'pinewatch-south-spur', width: 3.5,
  points: [{ x: 4384, z: 5181, h: 626.8 }, { x: 4280, z: 5200, h: 627 }, { x: 4180, z: 5220, h: 628 }],
};

const PINEWATCH_SETTLEMENT = 'ignis:settlement:pinewatch';
const PINEWATCH_SITES: readonly BuildingSite[] = [
  ...row(PINEWATCH_SETTLEMENT, PINEWATCH_STREET, 1, stationRange(32, 375, 42.875), {
    setback: STREET_SETBACK, variants: [0, 1, 2, 0, 3], prefix: 'pinewatch-street',
  }, {
    4: { variant: 5, kind: 'shop', door: 1.5 },
  }),
  ...row(PINEWATCH_SETTLEMENT, PINEWATCH_STREET, -1, stationRange(40, 378, 48.285), {
    setback: STREET_SETBACK, variants: [0, 2, 1, 0], prefix: 'pinewatch-street',
  }),
  ...row(PINEWATCH_SETTLEMENT, PINEWATCH_SAW, -1, [30, 120, 210, 275], {
    setback: LANE_WALK + 4, variants: [0], prefix: 'pinewatch-saw',
  }, {
    1: { variant: 7, kind: 'works' },
    2: { variant: 8, kind: 'works' },
  }),
  ...row(PINEWATCH_SETTLEMENT, PINEWATCH_WEST, -1, [50, 110, 170, 230], {
    setback: LANE_WALK + 2, variants: [0, 1, 0], prefix: 'pinewatch-west',
  }),
];

const REPAIR_VARIANT = BUILDING_VARIANTS.findIndex(v => v.name === 'repair room');

function repairRoom(settlement: string, lane: SettlementLane, station: number, side: 1 | -1): BuildingSite {
  return siteOnLane({ settlement, lane, station, side, setback: LANE_WALK + 2, variant: REPAIR_VARIANT, kind: 'works',
    id: `ignis:building:${settlement.split(':').pop()}:repair` });
}

/** The shrine's square pad, wide enough for its 3 m stone ring. */
export const SHRINE_PAD = 6;
/** Metres between the shrine's pad and any footprint: both pads' two-metre aprons and the 2 m gap between them,
 * so the ring's pad never shares flat ground with a house standing at another height. */
const SHRINE_CLEAR = 6;

/**
 * A settlement's shrine stands off one side of the repair room, level with its front: the first spot, nearest
 * first and either side, whose pad clears every other footprint by `SHRINE_CLEAR`.
 */
function shrineBeside(repair: BuildingSite, sites: readonly BuildingSite[]): { x: number; z: number } {
  for (const off of [5, 8, 11, 14]) {
    for (const side of [1, -1] as const) {
      const p = siteToWorld(repair, side * (repair.w / 2 + off), repair.d / 2 - 2);
      const pad = { x: p.x, z: p.z, yaw: repair.yaw, w: SHRINE_PAD, d: SHRINE_PAD };
      if (sites.every(site => site.id === repair.id || !footprintsOverlap(pad, site, SHRINE_CLEAR))) return { x: p.x, z: p.z };
    }
  }
  throw new Error(`no clear shrine spot beside ${repair.id}`);
}

const TERRACE_REPAIR = repairRoom(TERRACE_SETTLEMENT, TERRACE_UPPER, 65, -1);
const PINEWATCH_REPAIR = repairRoom(PINEWATCH_SETTLEMENT, PINEWATCH_STREET, 55, -1);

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
  fieldPaths: [TERRACE_PATH_WEST, TERRACE_PATH_NORTH, TERRACE_PATH_SOUTH, TERRACE_PATH_EAST],
  fields: TERRACE_FIELDS, sites: [...TERRACE_SITES, TERRACE_REPAIR],
  repair: TERRACE_REPAIR, shrine: shrineBeside(TERRACE_REPAIR, TERRACE_SITES),
  reach: planReach({ x: 9200, z: 10800 }, [TERRACE_STREET, TERRACE_UPPER, TERRACE_LOWER],
    [TERRACE_PATH_WEST, TERRACE_PATH_NORTH, TERRACE_PATH_SOUTH, TERRACE_PATH_EAST], TERRACE_FIELDS, [...TERRACE_SITES, TERRACE_REPAIR]),
};

export const PINEWATCH: SettlementPlan = {
  id: 'ignis:settlement:pinewatch', name: 'Pinewatch',
  x: 4500, z: 5500, floor: 634, industry: 'forestry',
  lanes: [PINEWATCH_STREET, PINEWATCH_SAW, PINEWATCH_WEST, PINEWATCH_SPUR],
  fieldPaths: [], fields: [], sites: [...PINEWATCH_SITES, PINEWATCH_REPAIR],
  repair: PINEWATCH_REPAIR, shrine: shrineBeside(PINEWATCH_REPAIR, PINEWATCH_SITES),
  reach: planReach({ x: 4500, z: 5500 }, [PINEWATCH_STREET, PINEWATCH_SAW, PINEWATCH_WEST, PINEWATCH_SPUR], [], [], [...PINEWATCH_SITES, PINEWATCH_REPAIR]),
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
 * the shrine's pad, every lane and field path, and (unless `fields` is false, for the crop itself) every field,
 * by `margin` metres.
 */
export function settlementSiteClear(x: number, z: number, margin = 0, fields = true): boolean {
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
    if (Math.max(Math.abs(x - plan.shrine.x), Math.abs(z - plan.shrine.z)) <= SHRINE_PAD / 2 + margin) return false;
    if (fields) for (const field of plan.fields) {
      const c = Math.cos(field.yaw), s = Math.sin(field.yaw), dx = x - field.x, dz = z - field.z;
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(lx) <= field.w / 2 + margin && Math.abs(lz) <= field.d / 2 + margin) return false;
    }
  }
  return true;
}
