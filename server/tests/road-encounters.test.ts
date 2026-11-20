import assert from 'node:assert/strict';
import test from 'node:test';
import { NATIONAL_ENCOUNTERS, encounterSpawns } from '@elements/shared';
import { layoutFor } from '../src/net/zones.js';
import { KINDS } from '../src/net/enemies.js';
import { killerFor } from '../src/net/money.js';
import { ServerRoadEncounters } from '../src/net/road-encounters.js';
import { ZoneWorld } from '../src/net/world.js';

test('Step 1: deserter kind exists in server KINDS with balance.json tuning', () => {
  assert.ok('deserter' in KINDS, 'deserter kind exists in KINDS');
  const d = (KINDS as Record<string, unknown>)['deserter'] as { maxHealth: number; damage: number; attacks: string[]; walk: number; run: number };
  assert.ok(d, 'deserter tuning exists');
  assert.equal(d.maxHealth, 140, 'deserter has baseHealth 140 from balance.json');
  assert.equal(d.damage, 16, 'deserter has attackDamage 16 from balance.json');
  assert.ok(d.attacks.includes('heavy_1'), 'deserter has heavy_1 attack');
});

test('Step 1: national region layout starts without standing garrisons', () => {
  const layout = layoutFor('ignis:region:1:4:0');
  assert.equal(layout.enemies.length, 0, 'region room has no standing garrisons at start');
});

test('Step 1: road encounter triggers dynamically when traveller approaches spot in region room', () => {
  const encounters = new ServerRoadEncounters();
  const world = new ZoneWorld('ignis:region:3:4:0');

  // Before player joins: no enemies
  assert.equal(world.enemies.size, 0);

  const player = world.join('sess_traveller', { accountId: 'traveller_1', role: 'Shaper', element: 'IGNIS' }, 0);
  // fort:7 spot is in SPAWN_REGION at global (6427.05, 8933.81); region origin (7000, 400, 9000) -> room pos (-572.95, -66.19)
  player.x = -572.95;
  player.z = -66.19;

  // Approach spot at night: encounter triggers, spawns 3 enemies, outputs notice
  const notices = encounters.update(1.0, 1.0, world, 18, undefined, () => 0.1);
  assert.ok(notices.some((n: string) => n.includes('Deserters break cover')));
  assert.equal(world.enemies.size, 3, 'spawns 3 enemies in room coordinates');

  for (const enemy of world.enemies.values()) {
    assert.equal(enemy.target, player.id);
    assert.equal(enemy.state, 'chase');
    assert.ok(enemy.hp > 0);
  }

  // Defeating all enemies clears active encounter
  for (const enemy of world.enemies.values()) enemy.wound(999, player.id);
  encounters.update(0.1, 1.1, world, 18);
  // Enemies marked with dead timer, cleaned up after corpse expiry
  encounters.update(13.0, 15.0, world, 18);
  assert.equal(world.enemies.size, 0, 'enemies cleared after fight ends');
});

test('Step 1: a deserter killing a player holds the drop under an outlaw key', () => {
  const killer = killerFor('ignis:region:1:4:0', { id: 'fort:1:0', kind: 'deserter' });
  assert.equal(killer.kind, 'outlaw');
  assert.equal((killer as { kind: 'outlaw'; id: string }).id, 'ignis:region:1:4:0/fort:1:0');
});
