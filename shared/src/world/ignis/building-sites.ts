import { siteToWorld } from './rock-sites.js';

/**
 * One placement contract for every building in the nation. The rock houses wrote these rules first
 * (`rockHouseCheck`), and this module is the wider form of that check: the same finite numbers, the same
 * floating and buried limits, the same door-to-landing rule, plus the road margin and the 2 m gap that every
 * settlement plan needs. `checkRockHouseSite` is a thin call to it, so there is one set of rules, not two.
 *
 * Conventions are the rock houses' (`rock-sites.ts`): `x`/`z` is the centre of the ground-floor footprint,
 * `yaw` is Three's `rotation.y` (local +z is the front), and `siteToWorld` is the only place a site is turned.
 */

export type BuildingKind = 'house' | 'shop' | 'works' | 'landmark';
export type BuildingAccess = 'steps' | 'ramp';

export interface BuildingSite {
  id: string;
  /** The settlement or group that owns the site; also the key the content cells are drawn from. */
  settlement: string;
  x: number; z: number;
  yaw: number;
  /** Frontage (local x) and depth (local z), metres. */
  w: number; d: number;
  floors: 1 | 2;
  kind: BuildingKind;
  /** Index into the town kit's variant table, which owns the footprint and the recipe. */
  variant: number;
  /** Door offset along the front, local x. */
  door: number;
  /** Door sill / ground-floor level, metres ASL. */
  sill: number;
  /** The lane or shoulder at the foot of the access, metres ASL. */
  landing: number;
  access: BuildingAccess;
}

/**
 * One town-kit recipe: a footprint the kit already builds, its floors, and the front it shows the street.
 * Site lists take their sizes from here and nowhere else ("the kit's variants, never new one-off meshes").
 */
export interface BuildingVariant {
  name: string;
  w: number; d: number;
  floors: 1 | 2;
  kind: BuildingKind;
  access: BuildingAccess;
  /** Kit rank: commoners in stone and charred timber, the hall in plaster and red lacquer. */
  rank: 'common' | 'merchant';
  /** An open shop front with a counter. */
  shop?: boolean;
  /** A carved upper gallery instead of a pent roof. */
  balcony?: boolean;
}

export const BUILDING_VARIANTS: readonly BuildingVariant[] = [
  { name: 'cottage', w: 9.5, d: 8.0, floors: 1, kind: 'house', access: 'steps', rank: 'common' },
  { name: 'longhouse', w: 11.0, d: 8.0, floors: 1, kind: 'house', access: 'steps', rank: 'common' },
  { name: 'farmhouse', w: 12.0, d: 9.0, floors: 2, kind: 'house', access: 'steps', rank: 'common' },
  { name: 'terrace house', w: 10.4, d: 8.0, floors: 2, kind: 'house', access: 'steps', rank: 'common' },
  { name: 'balcony house', w: 12.0, d: 9.0, floors: 2, kind: 'house', access: 'steps', rank: 'common', balcony: true },
  { name: 'shop', w: 11.0, d: 9.0, floors: 1, kind: 'shop', access: 'steps', rank: 'common', shop: true },
  { name: 'granary', w: 14.0, d: 11.0, floors: 1, kind: 'works', access: 'ramp', rank: 'common' },
  { name: 'sawmill', w: 18.0, d: 12.0, floors: 1, kind: 'works', access: 'ramp', rank: 'common' },
  { name: 'timber yard', w: 20.0, d: 14.0, floors: 1, kind: 'works', access: 'ramp', rank: 'common' },
  { name: 'hall', w: 14.0, d: 11.0, floors: 2, kind: 'landmark', access: 'steps', rank: 'merchant', balcony: true },
  { name: 'repair room', w: 14.0, d: 11.0, floors: 1, kind: 'works', access: 'steps', rank: 'common' },
];

export const BUILDING_RULES: {
  maxFoundation: number; maxBuried: number;
  stepRise: number; maxSteps: number; maxRampGrade: number;
  roadMargin: number; footprintGap: number; maxApproach: number;
} = {
  /** A foundation may reach this far below the sill. */
  maxFoundation: 8,
  /** Ground may stand at most this far above the sill: the stone ground storey hides it. */
  maxBuried: 3.4,
  stepRise: 0.16, maxSteps: 6, maxRampGrade: 0.25,
  /** Clear of a road's surface by this much beyond its half width. */
  roadMargin: 4,
  /** Between two footprints. */
  footprintGap: 2,
  /** The foot of a door's access is at most this far from a lane's edge. */
  maxApproach: 6,
};

export interface SiteCheck {
  /** The height field the site stands on. Defaults to the national field where the caller supplies it. */
  groundAt: (x: number, z: number) => number;
  /** False where (x, z) is on a road or inside its margin. */
  roadClear?: (x: number, z: number) => boolean;
  /** Other sites whose footprints must keep `footprintGap` away. */
  neighbours?: readonly BuildingSite[];
  /** Metres from (x, z) to the edge of the nearest lane or path; when given, every door must open onto one. */
  laneDistance?: (x: number, z: number) => number;
}

export type SiteVerdict = { ok: true } | { ok: false; reason: string };

const NUMERIC = ['x', 'z', 'yaw', 'w', 'd', 'door', 'sill', 'landing', 'floors'] as const;

/** Every number must be finite; NaN must never reach a transform. */
function finiteSite(site: BuildingSite): string | null {
  for (const key of NUMERIC) if (!Number.isFinite(site[key])) return `non-finite ${key}`;
  if (site.w <= 0 || site.d <= 0) return 'non-positive footprint';
  if (site.floors !== 1 && site.floors !== 2) return 'floors is not 1 or 2';
  return null;
}

/** The horizontal run of the door access, or why the sill cannot reach the landing. */
function accessRun(site: BuildingSite): { run: number } | { reason: string } {
  const drop = site.sill - site.landing;
  if (drop < 0) return { reason: 'door below the landing' };
  if (site.access === 'steps') {
    const steps = Math.ceil(drop / BUILDING_RULES.stepRise - 1e-9);
    if (steps > BUILDING_RULES.maxSteps) return { reason: `sill needs ${steps} steps` };
    return { run: Math.max(0.3, steps * 0.3) };
  }
  if (drop / BUILDING_RULES.maxRampGrade > 60) return { reason: 'ramp longer than its approach' };
  return { run: Math.max(1, drop / BUILDING_RULES.maxRampGrade) };
}

/** Whether two footprints, each widened by half the gap, overlap: separating-axis test on both houses' axes. */
export function footprintsOverlap(a: Pick<BuildingSite, 'x' | 'z' | 'yaw' | 'w' | 'd'>, b: Pick<BuildingSite, 'x' | 'z' | 'yaw' | 'w' | 'd'>,
  gap: number = BUILDING_RULES.footprintGap): boolean {
  const grow = gap / 2;
  const axes: [number, number][] = [];
  for (const site of [a, b]) {
    const c = Math.cos(site.yaw), s = Math.sin(site.yaw);
    axes.push([c, -s], [s, c]);
  }
  const dx = b.x - a.x, dz = b.z - a.z;
  for (const [ax, az] of axes) {
    const half = (site: Pick<BuildingSite, 'yaw' | 'w' | 'd'>): number => {
      const c = Math.cos(site.yaw), s = Math.sin(site.yaw);
      return Math.abs(ax * c - az * s) * (site.w / 2 + grow) + Math.abs(ax * s + az * c) * (site.d / 2 + grow);
    };
    if (Math.abs(dx * ax + dz * az) > half(a) + half(b)) return false;
  }
  return true;
}

/**
 * Every placement rule for one building. Returns the first failure, with a "non-finite ..." reason whenever an
 * input or a sampled height is not a number. The caller supplies the ground, the roads and the neighbours, so
 * the check itself holds no ground of its own and cannot import a field that imports it back.
 */
export function checkBuildingSite(site: BuildingSite, ctx: SiteCheck): SiteVerdict {
  const bad = finiteSite(site);
  if (bad) return { ok: false, reason: bad };
  const access = accessRun(site);
  if ('reason' in access) return { ok: false, reason: access.reason };
  const run = access.run;

  // The footprint on a 1 m grid through both corners, then the door threshold and the access foot.
  const nx = Math.max(1, Math.ceil(site.w)), nz = Math.max(1, Math.ceil(site.d));
  let min = Infinity, max = -Infinity, onRoad = false;
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= nz; j++) {
      const p = siteToWorld(site, -site.w / 2 + (i * site.w) / nx, -site.d / 2 + (j * site.d) / nz);
      if (ctx.roadClear && !ctx.roadClear(p.x, p.z)) onRoad = true;
      const h = ctx.groundAt(p.x, p.z);
      if (!Number.isFinite(h)) return { ok: false, reason: 'non-finite ground under the footprint' };
      min = Math.min(min, h); max = Math.max(max, h);
    }
  }
  if (onRoad) return { ok: false, reason: `footprint inside a road's ${BUILDING_RULES.roadMargin} m margin` };

  const threshold = siteToWorld(site, site.door, site.d / 2);
  const thresholdGround = ctx.groundAt(threshold.x, threshold.z);
  if (!Number.isFinite(thresholdGround)) return { ok: false, reason: 'non-finite ground at the door' };
  const foot = siteToWorld(site, site.door, site.d / 2 + run);
  const footGround = ctx.groundAt(foot.x, foot.z);
  if (!Number.isFinite(footGround)) return { ok: false, reason: 'non-finite ground at the access foot' };

  // Nothing floats: the foundation is drawn to this lowest point.
  if (site.sill - min > BUILDING_RULES.maxFoundation) {
    return { ok: false, reason: `foundation ${(site.sill - min).toFixed(2)} m below the sill` };
  }
  // Nothing is buried past the stone ground storey.
  if (max - site.sill > BUILDING_RULES.maxBuried) {
    return { ok: false, reason: `rear ground ${(max - site.sill).toFixed(2)} m above the sill` };
  }
  // The door lands: its threshold is never buried, and the foot of the access meets the lane or shoulder.
  if (thresholdGround > site.sill + 1e-9) return { ok: false, reason: 'door threshold above the sill' };
  if (Math.abs(footGround - site.landing) > 0.15) {
    return { ok: false, reason: `landing ${site.landing.toFixed(2)} does not meet the ground at the access foot (${footGround.toFixed(2)})` };
  }
  // The door opens onto its lane: the access foot reaches it, and the back of the house is further from it.
  if (ctx.laneDistance) {
    const back = siteToWorld(site, site.door, -site.d / 2);
    const toFoot = ctx.laneDistance(foot.x, foot.z), toBack = ctx.laneDistance(back.x, back.z);
    if (toFoot > BUILDING_RULES.maxApproach || toFoot >= toBack) return { ok: false, reason: 'door does not open onto a lane' };
  }
  for (const other of ctx.neighbours ?? []) {
    if (other.id !== site.id && footprintsOverlap(site, other)) return { ok: false, reason: `overlaps ${other.id}` };
  }
  return { ok: true };
}
