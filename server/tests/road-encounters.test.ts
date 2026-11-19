import assert from 'node:assert/strict';
import test from 'node:test';
import { NATIONAL_ENCOUNTERS, encounterSpawns } from '@elements/shared';
import { layoutFor } from '../src/net/zones.js';
import { KINDS } from '../src/net/enemies.js';
import { killerFor } from '../src/net/money.js';
import { ZoneWorld } from '../src/net/world.js';

test('Step 1: deserter kind exists in server KINDS with balance.json tuning', () => {
  assert.ok('deserter' in KINDS, 'deserter kind exists in KINDS');
  const d = (KINDS as Record<string, unknown>)['deserter'] as { maxHealth: number; damage: number; attacks: string[]; walk: number; run: number };
  assert.ok(d, 'deserter tuning exists');
  assert.equal(d.maxHealth, 140, 'deserter has baseHealth 140 from balance.json');
  assert.equal(d.damage, 16, 'deserter has attackDamage 16 from balance.json');
  assert.ok(d.attacks.includes('heavy_1'), 'deserter has heavy_1 attack');
});

test('Step 1: national region layout spawns road encounters in room coordinates', () => {
  // Region ignis:region:1:4:0 holds fort:0, fort:1, fort:2, fort:3
  const layout = layoutFor('ignis:region:1:4:0');
  assert.ok(layout.enemies.length > 0, 'region room spawns enemies for encounters inside it');

  // Verify enemy IDs and kinds correspond to the encounters
  const kinds = new Set(layout.enemies.map(e => e.kind));
  assert.ok(kinds.has('robber'), 'spawns robber enemies');
  assert.ok(kinds.has('deserter'), 'spawns deserter enemies');

  // World initializes with these enemies and steps them
  const world = new ZoneWorld('ignis:region:1:4:0');
  assert.equal(world.enemies.size, layout.enemies.length);
  for (const enemy of world.enemies.values()) {
    assert.ok(enemy.tune, `enemy ${enemy.id} has valid tuning`);
    assert.ok(enemy.hp > 0, `enemy ${enemy.id} starts alive`);
  }
});

test('Step 1: a deserter killing a player holds the drop under an outlaw key', () => {
  const killer = killerFor('ignis:region:1:4:0', { id: 'fort:1:0', kind: 'deserter' });
  assert.equal(killer.kind, 'outlaw');
  assert.equal((killer as { kind: 'outlaw'; id: string }).id, 'ignis:region:1:4:0/fort:1:0');
});
