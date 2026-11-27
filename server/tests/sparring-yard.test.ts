import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SPAWN_REGION } from '../src/net/coordinates.js';
import { createOrGetAccount, migrateDatabase, setDatabase } from '../src/db.js';
import { ensureSindrMerchants } from '../src/economy/agents/agentLoop.js';
import { ServerSparringYard } from '../src/net/sparring-yard.js';
import { ZoneWorld } from '../src/net/world.js';
import { ZoneRoom } from '../src/rooms/ZoneRoom.js';

function setup(zone = SPAWN_REGION) {
  const db = new DatabaseSync(':memory:');
  migrateDatabase(db);
  setDatabase(db);
  ensureSindrMerchants(db, 0);
  const world = new ZoneWorld(zone, () => 0.5);
  const yard = new ServerSparringYard();
  return { db, world, yard };
}

test('ServerSparringYard: player entering yard triggers spawn of brawler and armed challengers', () => {
  const { world, yard } = setup();

  createOrGetAccount('dev_alice');
  const alice = world.join('session_a', { accountId: 'dev_alice', role: 'Shaper', element: 'IGNIS' }, 0);
  // Sparring yard center is at (124, -36) in Sindr coords.
  // In SPAWN_REGION (ignis:region:3:4:0), region center is (125, 0), so room coords: x = 124 - 125 = -1, z = -36.
  alice.x = -1;
  alice.z = -36;

  assert.equal(yard.yardSpawned, false);
  assert.equal(yard.activeYardIds.size, 0);

  const notices = yard.update(0.1, 0.1, world);

  assert.equal(yard.yardSpawned, true);
  assert.equal(yard.activeYardIds.size, 2);
  assert.ok(notices.some(n => n.includes("Master's Sparring Yard: Defeat the challengers! (K: summon partner)")));

  const enemies = [...yard.activeYardIds].map(id => world.enemies.get(id)!);
  assert.equal(enemies.length, 2);

  const brawler = enemies.find(e => e.kind === 'brawler');
  const armed = enemies.find(e => e.kind === 'armed');

  assert.ok(brawler, 'Brawler must be spawned');
  assert.equal(brawler.hp, 100);
  assert.equal(brawler.target, alice.id);
  assert.equal(brawler.state, 'chase');

  assert.ok(armed, 'Armed challenger must be spawned');
  assert.equal(armed.hp, 110);
  assert.equal(armed.target, alice.id);
  assert.equal(armed.state, 'chase');
});

test('ServerSparringYard: defeating yard challengers clears yard and cleans up corpses after dead timer', () => {
  const { world, yard } = setup();

  createOrGetAccount('dev_bob');
  const bob = world.join('session_b', { accountId: 'dev_bob', role: 'Shaper', element: 'IGNIS' }, 0);
  bob.x = -1;
  bob.z = -36;

  yard.update(0.1, 0.1, world);
  assert.equal(yard.activeYardIds.size, 2);

  const enemyIds = [...yard.activeYardIds];
  const e1 = world.enemies.get(enemyIds[0]!)!;
  const e2 = world.enemies.get(enemyIds[1]!)!;

  // Kill both challengers
  e1.wound(200, bob.id);
  e2.wound(200, bob.id);
  assert.equal(e1.alive, false);
  assert.equal(e2.alive, false);

  const notices = yard.update(0.1, 1.0, world);
  assert.ok(notices.some(n => n === 'The sparring yard is clear.'));
  assert.equal(yard.activeYardIds.size, 0);

  // Still in world as corpses before 12s
  assert.ok(world.enemies.has(e1.id));
  assert.ok(world.enemies.has(e2.id));

  // Advance time past 12s dead timer
  yard.update(0.1, 14.0, world);
  assert.equal(world.enemies.has(e1.id), false, 'Corpse 1 must be removed after dead timer');
  assert.equal(world.enemies.has(e2.id), false, 'Corpse 2 must be removed after dead timer');
});

test('ServerSparringYard: spawnDuel spawns partner 4m ahead, limits to 2 active duels', () => {
  const { world, yard } = setup();

  createOrGetAccount('dev_carol');
  const carol = world.join('session_c', { accountId: 'dev_carol', role: 'Shaper', element: 'IGNIS' }, 0);
  carol.x = 10;
  carol.z = 20;
  carol.facing = 0; // facing north (+z)

  // Duel 1
  const d1 = yard.spawnDuel(carol, world);
  assert.ok(d1, 'First duel should spawn');
  assert.ok(['brawler', 'armed', 'bender'].includes(d1.enemy.kind));
  assert.equal(d1.enemy.hp, 120);
  assert.equal(d1.enemy.target, carol.id);
  assert.equal(d1.enemy.state, 'chase');
  assert.ok(d1.notice.includes(`Challenged ${d1.enemy.kind}! Press Tab to lock/unlock.`));
  // Facing 0 means forward is (sin(0), cos(0)) = (0, 1), so spawn at (10, 24)
  assert.ok(Math.abs(d1.enemy.x - 10) < 0.01);
  assert.ok(Math.abs(d1.enemy.z - 24) < 0.01);

  // Duel 2
  const d2 = yard.spawnDuel(carol, world);
  assert.ok(d2, 'Second duel should spawn');

  // Duel 3: capped at 2 active duels
  const d3 = yard.spawnDuel(carol, world);
  assert.equal(d3, null, 'Third duel should be rejected when 2 active duels exist');
});

test('ZoneRoom: integrates ServerSparringYard and handles duel message', () => {
  const db = new DatabaseSync(':memory:');
  migrateDatabase(db);
  setDatabase(db);
  ensureSindrMerchants(db, 0);

  const room = new ZoneRoom();
  room.onCreate({ zone: SPAWN_REGION });

  assert.ok(room.sparringYard, 'sparringYard must be initialized in SPAWN_REGION');

  createOrGetAccount('dev_dan');
  const dan = room.world.join('client_dan', { accountId: 'dev_dan', role: 'Shaper', element: 'IGNIS' }, 0);
  dan.x = -1;
  dan.z = -36;

  // Stepping room updates sparring yard and spawns yard enemies
  room.sparringYard.update(0.1, 0.1, room.world);
  assert.equal(room.sparringYard.activeYardIds.size, 2);

  // Client requests a duel via onMessage
  let sentMsgType = '';
  let sentMsgData: unknown = null;
  const mockClient = {
    sessionId: 'client_dan',
    send: (type: string, data: unknown) => {
      sentMsgType = type;
      sentMsgData = data;
    },
  };

  // Trigger duel handler registered in room
  (room as unknown as { onMessageEvents: { emit: (type: string, client: unknown, data: unknown) => void } }).onMessageEvents.emit('duel', mockClient, {});
  assert.equal(sentMsgType, 'duel_partner');
  assert.ok(sentMsgData && typeof (sentMsgData as { enemyId: string }).enemyId === 'string');

  clearInterval((room as unknown as { _simulationInterval: NodeJS.Timeout })._simulationInterval);
  room.onDispose();
});
