import assert from 'node:assert/strict';
import test from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { FogExp2, MeshBasicMaterial, Vector3 } from 'three';
import { LEGACY_SINDR_ORIGIN as ORIGIN } from '../../shared/dist/world/ignis/coordinates.js';
import { ROCK_HOUSE_GROUPS } from '../../shared/dist/world/ignis/rock-houses.js';
import { SETTLEMENT_PRECINCTS } from '../../shared/dist/world/ignis/settlements.js';
import { WorldBuilder, seeded } from '../src/world/builder.js';
import { farSettlements } from '../src/world/far-settlements.js';
import { rockHouse } from '../src/world/rock-houses.js';
import { SettlementStream } from '../src/world/settlements.js';
import { groundHeight } from '../../shared/dist/world/ignis/ground.js';
import { ROCK_HOUSE_SITES } from '../../shared/dist/world/ignis/rock-sites.js';

async function stream() {
  await RAPIER.init();
  return new SettlementStream(new RAPIER.World({ x: 0, y: -9.81, z: 0 }), () => new MeshBasicMaterial(), false, { add: () => {}, remove: () => {} });
}

test('every streamed settlement has a far plan of its own build, inside its own reach', async () => {
  const plans = (await stream()).plans();
  const owners = [...SETTLEMENT_PRECINCTS.map(p => ({ id: p.id, x: p.x, z: p.z, reach: p.contentReach })),
    ...ROCK_HOUSE_GROUPS.filter(g => g.id === 'mine-hamlet').map(g => ({ id: g.id, x: g.x, z: g.z, reach: g.reach }))];
  assert.deepEqual(plans.map(p => p.id).sort(), owners.map(o => o.id).sort());
  const centre = new Vector3();
  for (const owner of owners) {
    const plan = plans.find(p => p.id === owner.id);
    assert.ok(plan.pieces.length > 20, `${owner.id} plans its pieces`);
    for (const piece of plan.pieces) {
      centre.addVectors(piece.min, piece.max).multiplyScalar(0.5).applyMatrix4(piece.matrix);
      assert.ok(Number.isFinite(centre.x + centre.y + centre.z), `${owner.id} piece is finite`);
      const d = Math.hypot(centre.x + ORIGIN.x - owner.x, centre.z + ORIGIN.z - owner.z);
      // The port quay and its basalt steps run out to deep water beyond the yard.
      assert.ok(d <= owner.reach + 40, `${owner.id} piece ${piece.bucket} at ${d.toFixed(0)} m is inside reach ${owner.reach}`);
    }
  }
});

test('planning a build places the same solids as building it', () => {
  const site = ROCK_HOUSE_SITES[0];
  const built = new WorldBuilder({ low: false }), planned = new WorldBuilder({ low: false, plan: true });
  for (const b of [built, planned]) rockHouse(b, site, 0, seeded(site.x + site.z + site.sill), groundHeight, ORIGIN);
  assert.deepEqual(planned.colliders, built.colliders);
  assert.deepEqual(planned.chimneys, built.chimneys);
  assert.ok(planned.pieces.length > 0);
  built.clearGeometries();
});

test('a loaded settlement hides only its own far version', async () => {
  const plans = (await stream()).plans();
  const far = farSettlements(plans, new FogExp2(0, 0.001), false);
  far.update(() => false);
  const all = far.stats.shownMasses, lights = far.stats.shownLights;
  assert.equal(all, far.stats.masses);
  assert.equal(lights, far.stats.lights);
  const terrace = 'ignis:settlement:terrace-village';
  far.update(id => id === terrace);
  assert.ok(far.stats.shownMasses < all && far.stats.shownMasses > 0, 'Terrace hides, the rest stay');
  assert.ok(far.stats.shownLights < lights);
  far.update(() => false);
  assert.equal(far.stats.shownMasses, all, 'unloading shows it again');
  far.dispose();
});
