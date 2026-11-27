import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SPAWN_REGION } from '../src/net/coordinates.js';
import { createOrGetAccount, migrateDatabase, setDatabase } from '../src/db.js';
import { ensureSindrMerchants } from '../src/economy/agents/agentLoop.js';
import { ServerDeserterBand, ServerRobberGang } from '../src/net/outlaws.js';
import { ZoneWorld } from '../src/net/world.js';
import { ZoneEconomy } from '../src/net/zone-economy.js';

function setupRegion(zone = SPAWN_REGION) {
  const db = new DatabaseSync(':memory:');
  migrateDatabase(db);
  setDatabase(db);
  ensureSindrMerchants(db, 0);
  const world = new ZoneWorld(zone, () => 0.5);
  const econ = new ZoneEconomy(world, db, () => 1000, () => 0.5);
  const gang = new ServerRobberGang();
  const deserters = new ServerDeserterBand();
  return { db, world, econ, gang, deserters };
}

test('ServerRobberGang in region room: heavy purse at night in Sindr alley triggers ambush in room coordinates', () => {
  const { world, econ, gang } = setupRegion();

  createOrGetAccount('dev_alice');
  const alice = world.join('session_a', { accountId: 'dev_alice', role: 'Shaper', element: 'IGNIS', forcedCarry: 350 }, 0);
  // Sindr alley is at x: 116, z: 12 in Sindr local coords.
  // In ignis:region:3:4:0 (origin 7000, 9000; Sindr origin 6875, 9000), room x = 116 - 125 = -9.
  alice.x = -9;
  alice.z = 12;

  assert.equal(gang.state.state, 'idle');
  const nightMinute = 18;

  // Tick 1: shadowing
  gang.update(1.0, 1.0, world, econ, nightMinute);
  assert.equal(gang.state.state, 'shadowing');

  // Tick 2: calling members
  gang.update(1.0, 2.0, world, econ, nightMinute);
  assert.equal(gang.state.state, 'calling_members');

  // Tick 3: ambush
  const notices = gang.update(1.0, 3.0, world, econ, nightMinute);
  assert.equal(gang.state.state, 'ambushing');
  assert.ok(notices.length > 0);
  assert.ok(notices[0]!.includes('Robbers strike from the alley shadows'));

  // Active enemies spawned in room coordinates near Alice
  assert.ok(gang.activeEnemyIds.size >= 2);
  for (const id of gang.activeEnemyIds) {
    const enemy = world.enemies.get(id);
    assert.ok(enemy, `Enemy ${id} exists in world.enemies`);
    assert.equal(enemy.target, 'session_a');
    // Spawned around Alice at (-9, 12)
    assert.ok(Math.hypot(enemy.x - alice.x, enemy.z - alice.z) < 10, 'Spawned near Alice in room coordinates');
  }
});

test('ServerDeserterBand in region room: ambushes traveller on road out of town', () => {
  const { world, econ, deserters } = setupRegion();

  createOrGetAccount('dev_carol');
  const carol = world.join('session_c', { accountId: 'dev_carol', role: 'Shaper', element: 'IGNIS', forcedCarry: 100 }, 0);
  // Road out of town is x > 220 in Sindr coords. E.g. x = 240, z = 2.
  // In region room, x = 240 - 125 = 115, z = 2.
  carol.x = 115;
  carol.z = 2;

  const notices = deserters.update(1.0, 1.0, world, econ, 18);
  assert.equal(deserters.state.state, 'ambushing');
  assert.ok(notices.length > 0);
  assert.ok(notices[0]!.includes('Deserter band attacks on the road out of Sindr'));

  assert.ok(deserters.activeEnemyIds.size >= 2);
  for (const id of deserters.activeEnemyIds) {
    const enemy = world.enemies.get(id);
    assert.ok(enemy, `Enemy ${id} exists in world.enemies`);
    assert.equal(enemy.target, 'session_c');
    assert.ok(enemy.kind === 'deserter' || enemy.kind === 'bender');
    assert.ok(Math.hypot(enemy.x - carol.x, enemy.z - carol.z) < 10, 'Spawned near Carol in room coords');
  }

  // Wounding all but 1 member triggers flee
  const ids = [...deserters.activeEnemyIds];
  for (let i = 0; i < ids.length - 1; i++) {
    world.enemies.get(ids[i]!)!.wound(999, 'session_c');
  }
  const fleeNotices = deserters.update(0.1, 2.0, world, econ, 18);
  assert.equal(deserters.state.state, 'fleeing');
  assert.ok(fleeNotices.some(n => n.includes('fleeing into the rocks')));
});

test('ServerRobberGang in region room: sentry post nearby prevents ambush even at night with heavy purse', () => {
  const { world, econ, gang } = setupRegion();

  createOrGetAccount('dev_dave');
  const dave = world.join('session_d', { accountId: 'dev_dave', role: 'Shaper', element: 'IGNIS', forcedCarry: 500 }, 0);
  // Sentry post is at (91, -4) in Sindr coords.
  // In region room: x = 91 - 125 = -34, z = -4.
  dave.x = -34;
  dave.z = -4;

  gang.update(1.0, 1.0, world, econ, 18);
  assert.equal(gang.state.state, 'idle');
  assert.equal(gang.decision?.action, 'ignore');
  assert.ok(gang.decision?.reason.includes('Guards near'));
});


