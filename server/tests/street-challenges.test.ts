import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SPAWN_REGION } from '../src/net/coordinates.js';
import { createOrGetAccount, migrateDatabase, setDatabase } from '../src/db.js';
import { ensureSindrMerchants } from '../src/economy/agents/agentLoop.js';
import { getStanding } from '../src/economy/crimeService.js';
import { ServerStreetChallenges } from '../src/net/street-challenges.js';
import { ZoneWorld } from '../src/net/world.js';
import { ZoneEconomy } from '../src/net/zone-economy.js';

function setup(zone = SPAWN_REGION) {
  const db = new DatabaseSync(':memory:');
  migrateDatabase(db);
  setDatabase(db);
  ensureSindrMerchants(db, 0);
  const world = new ZoneWorld(zone, () => 0.5);
  const econ = new ZoneEconomy(world, db, () => 1000, () => 0.5);
  const challenges = new ServerStreetChallenges({ firstWait: 0.1, betweenWait: 90 }, db);
  return { db, world, econ, challenges };
}

test('ServerStreetChallenges: challenger spawns in challenge state, walks up, but does not strike', () => {
  const { world, econ, challenges } = setup();

  createOrGetAccount('dev_alice');
  const alice = world.join('session_a', { accountId: 'dev_alice', role: 'Shaper', element: 'IGNIS' }, 0);
  // Sindr street: x = 100, z = 0 (in region room x = 100 - 125 = -25, z = 0)
  alice.x = -25;
  alice.z = 0;

  // Initial wait countdown
  assert.equal(challenges.phase, 'waiting');
  const notices = challenges.update(0.2, 0.2, world, econ);
  assert.equal(challenges.phase, 'offered');
  assert.ok(notices.some(n => n.includes('A cutthroat of the Sindr Alley gang calls you out')));

  // Challenger enemy exists in world
  const challenger = challenges.challenger;
  assert.ok(challenger, 'Challenger enemy created');
  assert.equal(challenger.state, 'challenge');
  assert.equal(challenger.kind, 'robber');
  assert.equal(challenger.hp, 100);

  // Stepping while in challenge state: challenger moves towards player but strikes no one
  const strikes = challenger.step(0.5, 0.7, [{ id: alice.id, x: alice.x, z: alice.z, alive: alice.alive }]);
  assert.equal(strikes.length, 0, 'Challenger in challenge state must not strike');
});

test('ServerStreetChallenges: consent via accept starts brawl, gang arrives at 4s, guard sees and levies red flag', () => {
  const { db, world, econ, challenges } = setup();

  createOrGetAccount('dev_bob');
  const bob = world.join('session_b', { accountId: 'dev_bob', role: 'Shaper', element: 'IGNIS' }, 0);
  // Position bob near sentry post at (91, -4) in Sindr coords -> room coords: x = 91 - 125 = -34, z = -4
  bob.x = -34;
  bob.z = -4;

  // Trigger offer
  challenges.update(0.2, 0.2, world, econ);
  assert.equal(challenges.phase, 'offered');

  // Player accepts
  const acceptNotices = challenges.accept(bob.id);
  assert.equal(challenges.phase, 'fighting');
  assert.ok(acceptNotices.some(n => n.includes('Brawling in the street breaks the law')));

  const challenger = challenges.challenger!;
  assert.equal(challenger.state, 'chase');

  // Update in fighting phase: guard is at (91, -4) which is distance 0 from Bob -> guard sees brawl!
  const fightNotices = challenges.update(1.0, 1.2, world, econ);
  assert.ok(fightNotices.some(n => n.includes('The town watch saw you brawling: one red flag')));

  // Red flag was issued in database via flagFromRoom
  const standing = getStanding('dev_bob', db);
  assert.equal(standing.redFlags, 1);
  assert.equal(standing.hasBounty, false);

  // Gang arrives after 4 seconds of fighting
  challenges.update(3.5, 4.7, world, econ);
  assert.equal(challenges.gangMates.length, 2, '2 gang mates arrive');
  for (const mate of challenges.gangMates) {
    assert.equal(mate.state, 'chase');
    assert.equal(mate.kind, 'robber');
  }

  // Defeating all fighters ends the challenge
  challenger.wound(999, bob.id);
  for (const mate of challenges.gangMates) mate.wound(999, bob.id);

  const endNotices = challenges.update(0.1, 4.8, world, econ);
  assert.ok(endNotices.some(n => n.includes('The street is yours. Take what they carried.')));
  assert.equal(challenges.phase, 'waiting');
});

test('ServerStreetChallenges: walking away refuses challenge and resets', () => {
  const { world, econ, challenges } = setup();

  createOrGetAccount('dev_clara');
  const clara = world.join('session_c', { accountId: 'dev_clara', role: 'Shaper', element: 'IGNIS' }, 0);
  clara.x = -25;
  clara.z = 0;

  // Trigger offer
  challenges.update(0.2, 0.2, world, econ);
  assert.equal(challenges.phase, 'offered');
  const challenger = challenges.challenger!;
  assert.ok(challenger);

  // Move Clara far away (> 22m refuse distance)
  clara.x = 50;

  const notices = challenges.update(0.1, 0.3, world, econ);
  assert.ok(notices.some(n => n.includes('The challenge goes unanswered')));
  assert.equal(challenges.phase, 'waiting');
  assert.equal(challenger.state, 'flee');
});

test('ServerStreetChallenges: consent by striking challenger begins brawl', () => {
  const { world, econ, challenges } = setup();

  createOrGetAccount('dev_dan');
  const dan = world.join('session_d', { accountId: 'dev_dan', role: 'Shaper', element: 'IGNIS' }, 0);
  dan.x = -25;
  dan.z = 0;

  challenges.update(0.2, 0.2, world, econ);
  assert.equal(challenges.phase, 'offered');
  const challenger = challenges.challenger!;

  // Dan strikes challenger with a blade
  challenger.wound(15, dan.id);
  assert.equal(challenger.hp, 85);

  const notices = challenges.update(0.1, 0.3, world, econ);
  assert.equal(challenges.phase, 'fighting');
  assert.ok(notices.some(n => n.includes('Brawling in the street breaks the law')));
});

test('ServerStreetChallenges: third red flag in street brawl converts to bounty', async () => {
  const { db, world, econ, challenges } = setup();

  createOrGetAccount('dev_eva');
  const eva = world.join('session_e', { accountId: 'dev_eva', role: 'Shaper', element: 'IGNIS' }, 0);
  // Eva stands right at west sentry post (room x = -34, z = -4)
  eva.x = -34;
  eva.z = -4;

  // Eva already has 2 red flags on her account
  const { addRedFlag } = await import('../src/economy/crimeService.js');
  addRedFlag('dev_eva', 'prior offense 1', db);
  addRedFlag('dev_eva', 'prior offense 2', db);
  assert.equal(getStanding('dev_eva', db).redFlags, 2);

  challenges.update(0.2, 0.2, world, econ);
  challenges.accept(eva.id);

  // Guard sees fight -> 3rd red flag converts to bounty!
  const notices = challenges.update(0.1, 0.3, world, econ);
  assert.ok(notices.some(n => n.includes('Three red flags: the watch has put a bounty on you')));

  const standing = getStanding('dev_eva', db);
  assert.equal(standing.hasBounty, true);
});

test('ServerStreetChallenges: blow or accept from another player does not consent and ends the offer without flagging challenged player', () => {
  const { db, world, econ, challenges } = setup();

  createOrGetAccount('dev_faye');
  const faye = world.join('session_f', { accountId: 'dev_faye', role: 'Shaper', element: 'IGNIS' }, 0);
  // Faye is near sentry post at (91, -4) -> room x = -34, z = -4
  faye.x = -34;
  faye.z = -4;

  createOrGetAccount('dev_george');
  const george = world.join('session_g', { accountId: 'dev_george', role: 'Shaper', element: 'IGNIS' }, 0);
  george.x = -32;
  george.z = -4;

  // Trigger challenge offer targeting Faye
  challenges.update(0.2, 0.2, world, econ);
  assert.equal(challenges.phase, 'offered');
  assert.equal(challenges.targetPlayerId, faye.id);
  const challenger = challenges.challenger!;
  assert.ok(challenger);

  // George attempts to accept Faye's challenge: must be rejected
  const acceptResult = challenges.accept(george.id);
  assert.deepEqual(acceptResult, []);
  assert.equal(challenges.phase, 'offered');

  // George strikes the challenger instead of Faye
  challenger.wound(15, george.id);

  // Updating the challenge: another player's blow ends the offer
  challenges.update(0.1, 0.3, world, econ);
  assert.equal(challenges.phase, 'waiting', 'Offer must end when third party strikes challenger');
  assert.equal(challenges.targetPlayerId, null);

  // Faye was never flagged because she did not consent
  const fayeStanding = getStanding('dev_faye', db);
  assert.equal(fayeStanding.redFlags, 0, 'Challenged player must not receive a red flag');
});


