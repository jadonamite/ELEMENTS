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
const FIELD_BLEND = 6;
/** Metres of run per metre of height at a join: at most 0.375 of a metre per metre after smoothstep. */
const JOIN_RUN = 4;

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
    for (const site of plan.sites) {
      const distance = rectDistance(x, z, site.w, site.d, site.yaw, site.x, site.z) - PAD_APRON;
      h = hold(h, site.landing, Math.max(0, distance), 0, PAD_BLEND);
    }
  }
  return h;
}
