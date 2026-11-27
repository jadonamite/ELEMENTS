import { BUILDING_RULES, type BuildingSite } from '../../../shared/src/world/ignis/building-sites.js';
import type { WorldBuilder } from './builder.js';

/**
 * Steps or a ramp from a building's sill down to its landing, between stone cheek walls, with colliders.
 * Built in the site's own frame: origin at the footprint centre, y = 0 at the sill, local +z the front.
 */
export function siteAccess(b: WorldBuilder, site: Pick<BuildingSite, 'sill' | 'landing' | 'door' | 'access' | 'd'>): void {
  const frontZ = site.d / 2;
  const drop = Math.max(0.05, site.sill - site.landing);
  if (site.access === 'steps') {
    const stepRise = BUILDING_RULES.stepRise;
    const numSteps = Math.max(1, Math.min(BUILDING_RULES.maxSteps, Math.round(drop / stepRise)));
    const actualRiser = drop / numSteps;
    const stepTread = 0.32;
    const stepW = 1.8;
    const run = numSteps * stepTread;
    const treadThick = Math.min(actualRiser, 0.1);

    for (let i = 0; i < numSteps; i++) {
      const stepZ = frontZ + (i + 0.5) * stepTread;
      const topY = -i * actualRiser;
      b.box('worn_flagstones', site.door, topY - treadThick / 2, stepZ, stepW, treadThick, stepTread);
      b.solid(site.door, topY - treadThick / 2, stepZ, stepW, treadThick, stepTread);
    }

    // Cheek walls flanking steps
    const leftX = site.door - stepW / 2 - 0.125;
    const rightX = site.door + stepW / 2 + 0.125;
    b.box('ashlar_stone_blocks', leftX, -drop / 2 + 0.2, frontZ + run / 2, 0.25, drop + 0.4, run);
    b.box('ashlar_stone_blocks', rightX, -drop / 2 + 0.2, frontZ + run / 2, 0.25, drop + 0.4, run);
    b.solid(leftX, -drop / 2 + 0.2, frontZ + run / 2, 0.25, drop + 0.4, run);
    b.solid(rightX, -drop / 2 + 0.2, frontZ + run / 2, 0.25, drop + 0.4, run);

    // Newel stones at the foot
    b.box('basalt_rock_face', leftX, -drop + 0.35, frontZ + run - 0.1, 0.32, 0.7, 0.32);
    b.box('basalt_rock_face', rightX, -drop + 0.35, frontZ + run - 0.1, 0.32, 0.7, 0.32);
    b.solid(leftX, -drop + 0.35, frontZ + run - 0.1, 0.32, 0.7, 0.32);
    b.solid(rightX, -drop + 0.35, frontZ + run - 0.1, 0.32, 0.7, 0.32);
  } else {
    // Ramp: grade <= 25%
    const run = Math.max(1.6, drop / 0.22);
    const rampW = 1.8;
    // Positive pitch about local x lowers the +z end: the ramp falls from the sill to the landing.
    const pitch = Math.atan2(drop, run);

    b.box('packed_dirt_road', site.door, -drop / 2, frontZ + run / 2, rampW, 0.1, Math.hypot(drop, run), { x: pitch });
    b.solidTilted(site.door, -drop / 2, frontZ + run / 2, rampW, 0.1, run, pitch);

    // Cheek walls flanking ramp
    const leftX = site.door - rampW / 2 - 0.125;
    const rightX = site.door + rampW / 2 + 0.125;
    b.box('ashlar_stone_blocks', leftX, -drop / 2 + 0.2, frontZ + run / 2, 0.25, drop + 0.4, run);
    b.box('ashlar_stone_blocks', rightX, -drop / 2 + 0.2, frontZ + run / 2, 0.25, drop + 0.4, run);
    b.solid(leftX, -drop / 2 + 0.2, frontZ + run / 2, 0.25, drop + 0.4, run);
    b.solid(rightX, -drop / 2 + 0.2, frontZ + run / 2, 0.25, drop + 0.4, run);
  }
}
