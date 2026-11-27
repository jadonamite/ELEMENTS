import { groundHeight } from './ground.js';
import { mineAt } from './mine-road.js';
import { ROCK_HOUSE_GROUPS, ROCK_HOUSE_SITES, rockGroupCells, siteToWorld, worldToSite } from './rock-sites.js';
import type { RockGroupId, RockHouseGroup, RockHouseSite } from './rock-sites.js';
import { rockHouseClear } from './rock-bank.js';
import { BUILDING_RULES, checkBuildingSite, type BuildingSite } from './building-sites.js';

export type { RockGroupId, RockHouseGroup, RockHouseSite };
export { ROCK_HOUSE_SITES, ROCK_HOUSE_GROUPS, siteToWorld, worldToSite, rockGroupCells, rockHouseClear };

/**
 * The rock houses' view of the shared building rules. The numbers are the same object `checkBuildingSite`
 * uses, so a rock house and a settlement house can never drift apart.
 */
export const ROCK_HOUSE_RULES: { maxFoundation: number; maxBuried: number; stepRise: number; maxSteps: number; maxRampGrade: number } =
  { maxFoundation: BUILDING_RULES.maxFoundation, maxBuried: BUILDING_RULES.maxBuried,
    stepRise: BUILDING_RULES.stepRise, maxSteps: BUILDING_RULES.maxSteps, maxRampGrade: BUILDING_RULES.maxRampGrade };

const SAMPLES_ROAD_CLEAR = 6;

/** A rock house as a building site: the same footprint, frontage and access, one storey, no settlement plan. */
export function rockSiteAsBuilding(site: RockHouseSite): BuildingSite {
  return {
    id: site.id, settlement: site.group,
    x: site.x, z: site.z, yaw: site.yaw, w: site.w, d: site.d,
    floors: 1, kind: 'house', variant: site.variant, door: site.door,
    sill: site.sill, landing: site.landing, access: site.access,
  };
}

/** Every placement rule for one rock house, proved against the shipped ground and the mine road. */
export function checkRockHouseSite(site: RockHouseSite, groundAt: (x: number, z: number) => number = groundHeight):
  { ok: true } | { ok: false; reason: string } {
  return checkBuildingSite(rockSiteAsBuilding(site), {
    groundAt,
    roadClear: (x, z) => mineAt(x, z).distance >= SAMPLES_ROAD_CLEAR,
    neighbours: ROCK_HOUSE_SITES.map(rockSiteAsBuilding),
  });
}
