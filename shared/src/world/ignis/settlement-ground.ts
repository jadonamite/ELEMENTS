import { mix, smooth } from './land-form.js';
import { laneNear, SETTLEMENT_SITE_PLANS, type SettlementField } from './settlement-sites.js';

/**
 * The ground the two authored settlement plans need, applied by `baseGround` in the same step as
 * `rockHouseGround`, so the server's physics, the client's mesh and the placement checks all stand on one
 * surface. Three shapes, all held from authored numbers in `settlement-sites.ts`:
 *
 * 1. Fields: each terrace field is level over its rectangle.
 * 2. Lanes and field paths: level across their width, at the height they carry.
 * 3. Site pads: a level pad under every footprint, two metres past it, at that site's landing.
 *
 * Every join widens with the height it has to take up (the mine bank's rule), so two metres off a pad is a
 * bank, never a wall. Nothing here reads the ground it shapes, so the surface cannot depend on its own order.
 */

/** Half-width of the flat band round a lane before its bank begins. */
const LANE_BLEND = 4;
/** Flat ground this far past a footprint. */
const PAD_APRON = 2;
const PAD_BLEND = 5;
/** The shrine's square pad, wide enough for its 3 m stone ring. */
const SHRINE_PAD = 6;
const FIELD_BLEND = 6;
/** Metres of run per metre of height at a join: at most 0.19 of a metre per metre after smoothstep, which is
 * flatter than the terrace rule the land itself is cut by (3 m over a quarter of a step), and leaves room for
 * two joins to overlap without either of them breaking the half-metre-per-metre rule. */
const JOIN_RUN = 8;

function hold(height: number, target: number, distance: number, flat: number, base: number): number {
  if (distance <= flat) return target;
  const blend = Math.max(base, Math.abs(height - target) * JOIN_RUN);
  return mix(target, height, smooth(flat, flat + blend, distance));
}

/** Distance from (x, z) to a rectangle's edge, 0 inside it. */
function rectDistance(x: number, z: number, w: number, d: number, yaw: number, cx: number, cz: number): number {
  const c = Math.cos(yaw), s = Math.sin(yaw), dx = x - cx, dz = z - cz;
  const lx = dx * c - dz * s, lz = dx * s + dz * c;
  return Math.hypot(Math.max(0, Math.abs(lx) - w / 2), Math.max(0, Math.abs(lz) - d / 2));
}

function fieldGround(x: number, z: number, height: number, field: SettlementField): number {
  return hold(height, field.level, rectDistance(x, z, field.w, field.d, field.yaw, field.x, field.z), 0, FIELD_BLEND);
}

/** The two plan areas, with the box that keeps the lookup off most of the nation. */
const areas = SETTLEMENT_SITE_PLANS.map(plan => ({
  plan, margin: plan.reach + 40,
}));

export function settlementSiteGround(x: number, z: number, height: number): number {
  let h = height;
  for (const { plan, margin } of areas) {
    if (Math.abs(x - plan.x) > margin || Math.abs(z - plan.z) > margin) continue;
    for (const field of plan.fields) h = fieldGround(x, z, h, field);
    for (const lane of plan.fieldPaths) {
      const near = laneNear(lane, x, z);
      h = hold(h, near.h, near.distance, lane.width / 2, LANE_BLEND);
    }
    for (const lane of plan.lanes) {
      const near = laneNear(lane, x, z);
      h = hold(h, near.h, near.distance, lane.width / 2, LANE_BLEND);
    }
    // Pads are averaged by proximity rather than applied one after another, so the answer does not depend on
    // the order the sites are authored in and two pads meeting between two houses cannot step against each
    // other. Each pad still holds its own landing exactly where it is the only one in reach.
    let sum = 0, weight = 0, nearest = Infinity;
    // The shrine's ring stands on its own pad at the repair room's landing.
    const pads = [...plan.sites, { ...plan.repair, x: plan.shrine.x, z: plan.shrine.z, w: SHRINE_PAD, d: SHRINE_PAD }];
    for (const site of pads) {
      const distance = Math.max(0, rectDistance(x, z, site.w, site.d, site.yaw, site.x, site.z) - PAD_APRON);
      const w = 1 / (distance * distance + 0.25);
      sum += w * site.landing;
      weight += w;
      if (distance < nearest) nearest = distance;
    }
    if (weight > 0) h = hold(h, sum / weight, nearest, 0, PAD_BLEND);
  }
  return h;
}
