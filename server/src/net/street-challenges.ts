import { DatabaseSync } from 'node:sqlite';
import {
  CLEARED_ENCOUNTER_CORPSE_SECONDS,
  inSindrStreets,
  OUTLAW_CORPSE_SECONDS,
  sindrGuardDistance,
  standClear,
  standOff,
  STREET_CHALLENGE,
} from '@elements/shared';
import { getDatabase } from '../db.js';
import { ServerEnemy } from './enemies.js';
import { flagFromRoom } from './money.js';
import { fromSindrLocal, toSindrLocal } from './outlaws.js';
import type { ZoneWorld, ServerPlayer } from './world.js';
import type { ZoneEconomy } from './zone-economy.js';

export interface ServerStreetChallengeOptions {
  firstWait?: number;
  betweenWait?: number;
  approachDistance?: number;
  refuseDistance?: number;
  gangArrivesSeconds?: number;
  gangMatesCount?: number;
  guardSightRange?: number;
}

export type StreetChallengePhase = 'waiting' | 'offered' | 'fighting';

let challengeCounter = 0;

export class ServerStreetChallenges {
  phase: StreetChallengePhase = 'waiting';
  wait: number;
  targetPlayerId: string | null = null;
  challenger: ServerEnemy | null = null;
  gangMates: ServerEnemy[] = [];
  fightTime = 0;
  gangCalled = false;
  seenByGuard = false;
  private readonly deadTimers = new Map<string, number>();

  readonly options: Required<ServerStreetChallengeOptions>;

  constructor(
    options: ServerStreetChallengeOptions = {},
    private readonly db: DatabaseSync = getDatabase(),
  ) {
    this.options = {
      firstWait: options.firstWait ?? STREET_CHALLENGE.firstWait,
      betweenWait: options.betweenWait ?? STREET_CHALLENGE.betweenWait,
      approachDistance: options.approachDistance ?? STREET_CHALLENGE.approachDistance,
      refuseDistance: options.refuseDistance ?? STREET_CHALLENGE.refuseDistance,
      gangArrivesSeconds: options.gangArrivesSeconds ?? STREET_CHALLENGE.gangArrivesSeconds,
      gangMatesCount: options.gangMatesCount ?? STREET_CHALLENGE.gangMatesCount,
      guardSightRange: options.guardSightRange ?? STREET_CHALLENGE.guardSightRange,
    };
    this.wait = this.options.firstWait;
  }

  /**
   * Accepts the challenge currently offered.
   * Can be called via player interaction key (context action) or weapon strike.
   */
  accept(playerId?: string): string[] {
    if (this.phase !== 'offered' || !this.challenger) return [];
    if (!playerId || !this.targetPlayerId || playerId !== this.targetPlayerId) return [];

    this.challenger.engage();
    this.phase = 'fighting';
    this.fightTime = 0;
    this.gangCalled = false;
    this.seenByGuard = false;
    return ['Brawling in the street breaks the law. Watch for the guard.'];
  }

  update(dt: number, now: number, world: ZoneWorld, economy: ZoneEconomy): string[] {
    const notices: string[] = [];

    // Clean up dead enemies after dead timer
    for (const [id, t] of this.deadTimers.entries()) {
      if (now >= t) {
        world.enemies.delete(id);
        this.deadTimers.delete(id);
      }
    }

    if (this.phase === 'waiting') {
      let eligible: ServerPlayer | null = null;
      for (const p of world.players.values()) {
        if (!p.alive || p.inFight) continue;
        const posInSindr = toSindrLocal(world.zone, p);
        if (inSindrStreets(posInSindr.x, posInSindr.z)) {
          eligible = p;
          break;
        }
      }

      if (!eligible) return notices;

      this.wait -= dt;
      if (this.wait <= 0) {
        this.spawnChallenger(eligible, world);
        notices.push('A cutthroat of the Sindr Alley gang calls you out. Accept, or walk away.');
      }
      return notices;
    }

    const target = this.targetPlayerId ? world.players.get(this.targetPlayerId) : null;
    if (!target) {
      if (this.challenger?.alive) {
        this.challenger.flee();
        this.deadTimers.set(this.challenger.id, now + OUTLAW_CORPSE_SECONDS);
      }
      for (const m of this.gangMates) {
        if (m.alive) {
          m.flee();
          this.deadTimers.set(m.id, now + OUTLAW_CORPSE_SECONDS);
        }
      }
      this.challenger = null;
      this.gangMates = [];
      this.reset(world, this.options.betweenWait, false);
      return notices;
    }

    if (this.phase === 'offered') {
      if (!target.alive) {
        if (this.challenger?.alive) {
          this.challenger.flee();
          this.deadTimers.set(this.challenger.id, now + OUTLAW_CORPSE_SECONDS);
        }
        this.challenger = null;
        this.gangMates = [];
        this.reset(world, this.options.betweenWait, false);
        return notices;
      }

      const challenger = this.challenger;
      if (!challenger || !challenger.alive) {
        this.challenger = null;
        this.gangMates = [];
        this.reset(world, this.options.betweenWait, false);
        return notices;
      }

      // Only the challenged player's own blow starts the brawl
      if (challenger.lastAttacker === target.id) {
        const acceptNotices = this.accept(target.id);
        notices.push(...acceptNotices);
        return notices;
      }

      // Any blow from someone else or leaving challenge state ends the offer
      if (challenger.hp < challenger.tune.maxHealth || challenger.state !== 'challenge') {
        if (challenger.alive) {
          challenger.flee();
          this.deadTimers.set(challenger.id, now + OUTLAW_CORPSE_SECONDS);
        } else {
          this.deadTimers.set(challenger.id, now + OUTLAW_CORPSE_SECONDS);
        }
        this.challenger = null;
        this.gangMates = [];
        this.reset(world, this.options.betweenWait, false);
        return notices;
      }

      const dist = Math.hypot(challenger.x - target.x, challenger.z - target.z);
      if (dist > this.options.refuseDistance) {
        notices.push('You walk away. The challenge goes unanswered.');
        challenger.flee();
        this.deadTimers.set(challenger.id, now + OUTLAW_CORPSE_SECONDS);
        this.challenger = null;
        this.gangMates = [];
        this.reset(world, this.options.betweenWait, false);
      }
      return notices;
    }

    if (this.phase === 'fighting') {
      this.fightTime += dt;

      // Gang mates arrive
      if (!this.gangCalled && this.fightTime >= this.options.gangArrivesSeconds) {
        this.gangCalled = true;
        this.spawnGangMates(target, world);
        notices.push('The rest of the gang runs in.');
      }

      // Guard line of sight / proximity check
      if (!this.seenByGuard) {
        const posInSindr = toSindrLocal(world.zone, target);
        const guardDist = sindrGuardDistance(posInSindr.x, posInSindr.z);
        if (guardDist <= this.options.guardSightRange) {
          this.seenByGuard = true;
          const flagResult = flagFromRoom(target.accountId, 'Brawling in the street, seen by the town watch', this.db);
          notices.push('The town watch saw you brawling: one red flag.');
          if (flagResult?.convertedToBounty) {
            notices.push('Three red flags: the watch has put a bounty on you.');
          }
        }
      }

      // Check if all fighters are dead
      const allFighters = [this.challenger, ...this.gangMates].filter((f): f is ServerEnemy => f !== null);
      if (allFighters.length > 0 && allFighters.every(f => !f.alive)) {
        notices.push('The street is yours. Take what they carried.');
        for (const f of allFighters) {
          this.deadTimers.set(f.id, now + CLEARED_ENCOUNTER_CORPSE_SECONDS);
        }
        this.challenger = null;
        this.gangMates = [];
        this.reset(world, this.options.betweenWait, false);
      }
    }

    return notices;
  }

  private spawnChallenger(player: ServerPlayer, world: ZoneWorld): void {
    const posInSindr = toSindrLocal(world.zone, player);
    const facing = player.facing + Math.PI;
    const rawPos = standOff(posInSindr, facing, this.options.approachDistance);
    const clearPos = standClear(rawPos.x, rawPos.z);
    const roomPos = fromSindrLocal(world.zone, clearPos);

    const enemyId = `sindr_street_challenger_${++challengeCounter}`;
    const enemy = new ServerEnemy({
      id: enemyId,
      kind: 'robber',
      x: roomPos.x,
      z: roomPos.z,
    }, () => 0.5);

    enemy.challenge(player.id);
    world.enemies.set(enemy.id, enemy);

    this.challenger = enemy;
    this.targetPlayerId = player.id;
    this.gangMates = [];
    this.phase = 'offered';
  }

  private spawnGangMates(player: ServerPlayer, world: ZoneWorld): void {
    const posInSindr = toSindrLocal(world.zone, player);
    for (let i = 0; i < this.options.gangMatesCount; i++) {
      const angle = player.facing + Math.PI + (i - 0.5) * 0.9;
      const rawPos = standOff(posInSindr, angle, this.options.approachDistance);
      const clearPos = standClear(rawPos.x, rawPos.z);
      const roomPos = fromSindrLocal(world.zone, clearPos);

      const enemyId = `sindr_street_gang_${++challengeCounter}`;
      const enemy = new ServerEnemy({
        id: enemyId,
        kind: 'robber',
        x: roomPos.x,
        z: roomPos.z,
      }, () => 0.5);

      enemy.target = player.id;
      enemy.state = 'chase';
      world.enemies.set(enemy.id, enemy);
      this.gangMates.push(enemy);
    }
  }

  private reset(world: ZoneWorld, wait: number, removeImmediately = true): void {
    this.phase = 'waiting';
    this.wait = wait;
    this.targetPlayerId = null;

    if (removeImmediately) {
      if (this.challenger) world.enemies.delete(this.challenger.id);
      for (const m of this.gangMates) world.enemies.delete(m.id);
      this.challenger = null;
      this.gangMates = [];
    }
  }

  despawn(world: ZoneWorld): void {
    if (this.challenger) world.enemies.delete(this.challenger.id);
    for (const m of this.gangMates) world.enemies.delete(m.id);
    this.challenger = null;
    this.gangMates = [];
    this.phase = 'waiting';
    this.targetPlayerId = null;
  }
}
