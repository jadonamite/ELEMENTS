import { BUILDING_RULES, checkBuildingSite, type BuildingSite, type SiteVerdict } from './building-sites.js';
import { groundHeight } from './ground.js';
import { mineAt } from './mine-road.js';
import { nationalRoadAt } from './routes.js';
import { laneNear, SETTLEMENT_SITES, SETTLEMENT_SITE_PLANS, type SettlementPlan } from './settlement-sites.js';

/**
 * The shared field as the site check sees it: the shipped ground, every national road and the mine road with
 * their margins, and every authored building as a neighbour. This is the one context the tests and the client
 * should use, so a site is judged against the same world it is built into.
 */
export function roadClear(x: number, z: number): boolean {
  const mine = mineAt(x, z);
  if (mine.distance < 5.5 / 2 + BUILDING_RULES.roadMargin) return false;
  const road = nationalRoadAt(x, z);
  return !road || road.distance >= road.route.width / 2 + BUILDING_RULES.roadMargin;
}

/** Metres to the edge of the nearest lane or field path of any authored plan. */
export function laneDistance(x: number, z: number): number {
  let best = Infinity;
  for (const plan of SETTLEMENT_SITE_PLANS) for (const lane of [...plan.lanes, ...plan.fieldPaths]) {
    best = Math.min(best, Math.max(0, laneNear(lane, x, z).distance - lane.width / 2));
  }
  return best;
}

export function checkSettlementSite(site: BuildingSite): SiteVerdict {
  return checkBuildingSite(site, { groundAt: groundHeight, roadClear, neighbours: SETTLEMENT_SITES, laneDistance });
}

/** Every site of a plan that fails, so a test or a build can name them all at once. */
export function settlementServiceFaults(plan: SettlementPlan):
  readonly { id: string; reason: string }[] {
  const faults: { id: string; reason: string }[] = [];
  for (const site of plan.sites) {
    const verdict = checkSettlementSite(site);
    if (!verdict.ok) faults.push({ id: site.id, reason: verdict.reason });
  }
  return faults;
}

export { SETTLEMENT_SITES, SETTLEMENT_SITE_PLANS };
