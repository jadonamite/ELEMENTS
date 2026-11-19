import {
  type DayNightConfig,
  nightnessAt,
  NIGHT_FROM,
  sindrStreet,
  sindrSentryDistance,
  standOff,
  type RobberGangState,
  type DeserterBandState,
  type OutlawSenses,
  type OutlawLimits,
  type OutlawDecision,
  type PlayerCarry,
  type PlayerLocation,
  type Point3,
  RuleDecider,
  createRobberGang,
  createDeserterBand,
  evaluateDeserterAmbush,
  DESERTER_DEFAULTS,
  type DeserterTuning,
  recordPlayerDefeat,
  recordPlayerFled,
  GANG_DEFAULTS,
  SINDR_HIDEOUT,
  LEGACY_SINDR_ORIGIN,
  toGlobal,
  toLocal,
} from '@elements/shared';
import { balance } from './balance.js';
import { nationalRegion } from './coordinates.js';
import { ServerEnemy } from './enemies.js';
import { reportCrimeNear } from '../economy/agents/events/worldEvents.js';
import type { EnemyKind } from './zones.js';
import type { ServerPlayer, ZoneWorld } from './world.js';
import type { ZoneEconomy } from './zone-economy.js';

const outlawTuning = (balance.monsters as Record<string, unknown>)?.outlaws as {
  robberGangs?: OutlawLimits;
  deserterBands?: DeserterTuning;
} | undefined;

export const DEFAULT_ROBBER_LIMITS: OutlawLimits = outlawTuning?.robberGangs ?? GANG_DEFAULTS;
export const DEFAULT_DESERTER_TUNING: DeserterTuning = outlawTuning?.deserterBands ?? DESERTER_DEFAULTS;

export function toSindrLocal(zone: string, pos: { x: number; y?: number; z: number }): Point3 {
  const region = nationalRegion(zone);
  if (!region) return { x: pos.x, y: pos.y ?? 0, z: pos.z };
  const global = toGlobal({ x: pos.x, y: pos.y ?? 0, z: pos.z }, region.origin);
  return toLocal(global, LEGACY_SINDR_ORIGIN);
}

export function fromSindrLocal(zone: string, pos: { x: number; y?: number; z: number }): Point3 {
  const region = nationalRegion(zone);
  if (!region) return { x: pos.x, y: pos.y ?? 0, z: pos.z };
  const global = toGlobal({ x: pos.x, y: pos.y ?? 0, z: pos.z }, LEGACY_SINDR_ORIGIN);
  return toLocal(global, region.origin);
}

/** A robber gang run by the server in online zones, visible and identical for all players. */
export class ServerRobberGang {
  readonly state: RobberGangState;
  readonly decider = new RuleDecider();
  readonly limits: OutlawLimits;
  readonly activeEnemyIds = new Set<string>();
  private evaluateTimer = 0;
  private ambushCooldown = 0;
  private fleeTimer = 0;
  private lastDecision: OutlawDecision | null = null;
  private readonly deadTimers = new Map<string, number>();

  constructor(
    id = 'sindr_alleys_gang',
    name = 'Sindr Alley Cutthroats',
    hideout = SINDR_HIDEOUT,
    limits: OutlawLimits = DEFAULT_ROBBER_LIMITS,
  ) {
    this.limits = limits;
    this.state = createRobberGang(id, name, hideout, this.limits);
  }

  get decision(): OutlawDecision | null {
    return this.lastDecision;
  }

  evaluate(senses: OutlawSenses): OutlawDecision {
    const decision = this.decider.decide(this.state, senses, this.limits);
    this.lastDecision = decision;
    return decision;
  }

  spawnAmbush(player: ServerPlayer, world: ZoneWorld): void {
    this.despawn(world);
    reportCrimeNear({ zone: world.zone, x: player.x, z: player.z, kind: 'robbery', now: Date.now() });
    this.state.state = 'ambushing';
    this.state.currentTargetId = player.accountId;

    const count = this.state.members.length;
    for (let i = 0; i < count; i++) {
      const member = this.state.members[i]!;
      const angle = (i / count) * Math.PI * 2 + 0.4;
      const spawnDist = 4.5 + (i % 2) * 2;
      const pos = standOff({ x: player.x, z: player.z }, angle, spawnDist, 0.5);

      const kind: EnemyKind = member.isLit ? 'armed' : 'robber';
      const enemy = new ServerEnemy({
        id: member.id,
        kind,
        x: pos.x,
        z: pos.z,
      });

      enemy.target = player.id;
      member.maxHealth = enemy.tune.maxHealth;
      enemy.hp = enemy.tune.maxHealth;
      member.health = enemy.hp;
      member.state = 'fighting';

      world.enemies.set(member.id, enemy);
      this.activeEnemyIds.add(member.id);
    }
  }

  update(
    dt: number,
    _now: number,
    world: ZoneWorld,
    economy: ZoneEconomy,
    clockMinute: number,
    dayNight: DayNightConfig = balance.world.dayNight,
  ): string[] {
    const notices: string[] = [];
    this.ambushCooldown = Math.max(0, this.ambushCooldown - dt);
    this.evaluateTimer += dt;

    // Clean up dead members after 6 seconds so clients finish the death animation
    for (const [id, timer] of this.deadTimers.entries()) {
      const remaining = timer - dt;
      if (remaining <= 0) {
        this.deadTimers.delete(id);
        world.enemies.delete(id);
        this.activeEnemyIds.delete(id);
      } else {
        this.deadTimers.set(id, remaining);
      }
    }

    if (this.state.state === 'ambushing') {
      let aliveCount = 0;
      let totalHealth = 0;
      let maxTotalHealth = 0;

      for (const member of this.state.members) {
        const enemy = world.enemies.get(member.id);
        if (enemy && enemy.alive) {
          aliveCount++;
          member.state = 'fighting';
          member.health = enemy.hp;
          totalHealth += enemy.hp;
          maxTotalHealth += enemy.tune.maxHealth;
        } else {
          if (member.state !== 'dead') {
            member.state = 'dead';
            member.health = 0;
            this.deadTimers.set(member.id, 6);
          }
        }
      }

      const healthFraction = maxTotalHealth > 0 ? totalHealth / maxTotalHealth : 0;

      const target = this.state.currentTargetId
        ? [...world.players.values()].find((p) => p.accountId === this.state.currentTargetId && p.alive)
        : null;

      if (!target && this.state.currentTargetId) {
        recordPlayerFled(this.state, this.state.currentTargetId, Date.now());
        this.state.state = 'fleeing';
        this.fleeTimer = 0;
        for (const id of this.activeEnemyIds) {
          world.enemies.get(id)?.flee();
        }
      } else if (aliveCount === 0) {
        if (this.state.currentTargetId) {
          recordPlayerDefeat(this.state, this.state.currentTargetId, Date.now());
        }
        this.state.state = 'idle';
        this.state.currentTargetId = null;
        this.ambushCooldown = this.limits.ambushCooldownSeconds ?? 45;
        this.activeEnemyIds.clear();
      } else if (aliveCount <= Math.ceil(this.state.members.length * 0.5) || healthFraction < this.limits.fleeHealthFraction) {
        this.state.state = 'fleeing';
        this.fleeTimer = 0;
        this.ambushCooldown = this.limits.ambushCooldownSeconds ?? 45;
        for (const id of this.activeEnemyIds) {
          world.enemies.get(id)?.flee();
        }
        if (this.state.currentTargetId) {
          recordPlayerDefeat(this.state, this.state.currentTargetId, Date.now());
        }
        notices.push('Robbers are losing and fleeing back to their hideout!');
      }

      return notices;
    }

    if (this.state.state === 'fleeing') {
      this.fleeTimer += dt;
      let allFarOrDead = true;

      for (const id of this.activeEnemyIds) {
        const enemy = world.enemies.get(id);
        if (enemy && enemy.alive) {
          const enemyInSindr = toSindrLocal(world.zone, enemy);
          const distToHideout = Math.hypot(enemyInSindr.x - this.state.hideout.x, enemyInSindr.z - this.state.hideout.z);
          if (distToHideout > 2) {
            allFarOrDead = false;
          }
        }
      }

      if (this.fleeTimer >= 15 || allFarOrDead) {
        for (const id of this.activeEnemyIds) {
          world.enemies.delete(id);
        }
        this.activeEnemyIds.clear();
        this.state.state = 'idle';
        this.state.currentTargetId = null;
      }

      return notices;
    }

    if (this.evaluateTimer >= 1.0) {
      this.evaluateTimer = 0;

      const nightness = nightnessAt(clockMinute, dayNight);
      const isNight = nightness >= NIGHT_FROM;
      const hour = isNight ? 23 : 14;
      const timeOfDay: 'day' | 'night' = isNight ? 'night' : 'day';

      let targetPlayer: ServerPlayer | null = null;
      let bestCarry = -1;

      for (const player of world.players.values()) {
        if (!player.alive) continue;
        const posInSindr = toSindrLocal(world.zone, player);
        const street = sindrStreet(posInSindr.x, posInSindr.z);
        if (street === 'road_out_of_town') continue;
        if (posInSindr.x < -100 || posInSindr.x > 220 || Math.abs(posInSindr.z) > 120) continue;

        const carry = economy.carried(player);
        if (carry.chroma > bestCarry) {
          bestCarry = carry.chroma;
          targetPlayer = player;
        }
      }

      if (!targetPlayer) {
        this.state.state = 'idle';
        this.state.currentTargetId = null;
        return notices;
      }

      const carry = economy.carried(targetPlayer);
      const posInSindr = toSindrLocal(world.zone, targetPlayer);
      const zoneType = sindrStreet(posInSindr.x, posInSindr.z);
      const sentryDistance = sindrSentryDistance(posInSindr.x, posInSindr.z);
      const sentriesNear = sentryDistance < this.limits.sentrySafeDistance;

      const senses: OutlawSenses = {
        playerCarry: {
          accountId: targetPlayer.accountId,
          chroma: carry.chroma,
          satchelWeight: carry.weight,
        },
        playerLocation: {
          x: posInSindr.x,
          z: posInSindr.z,
          zoneType,
        },
        timeOfDay,
        hour,
        sentriesNear,
        sentryDistance,
      };

      const decision = this.evaluate(senses);

      if (decision.action === 'ambush' && this.ambushCooldown <= 0) {
        this.spawnAmbush(targetPlayer, world);
        notices.push(`Robbers strike from the alley shadows! (${decision.reason})`);
      } else if (decision.action === 'shadow') {
        this.state.state = 'shadowing';
        this.state.currentTargetId = targetPlayer.accountId;
      } else if (decision.action === 'call_members') {
        this.state.state = 'calling_members';
        this.state.currentTargetId = targetPlayer.accountId;
      } else if (decision.action === 'ignore') {
        this.state.state = 'idle';
        this.state.currentTargetId = null;
      }
    }

    return notices;
  }

  despawn(world: ZoneWorld): void {
    for (const id of this.activeEnemyIds) {
      world.enemies.delete(id);
    }
    this.activeEnemyIds.clear();
    this.deadTimers.clear();
  }
}

/** A deserter band operating on the road out of Sindr toward the slag/mine road. */
export class ServerDeserterBand {
  readonly state: DeserterBandState;
  readonly tuning: DeserterTuning;
  readonly activeEnemyIds = new Set<string>();
  private evaluateTimer = 0;
  private ambushCooldown = 0;
  private fleeTimer = 0;
  private lastDecision: OutlawDecision | null = null;
  private readonly deadTimers = new Map<string, number>();

  constructor(
    id = 'sindr_road_deserters',
    name = 'Slag Road Deserters',
    campLocation = { x: 200, z: 5 },
    tuning: DeserterTuning = DEFAULT_DESERTER_TUNING,
  ) {
    this.tuning = tuning;
    this.state = createDeserterBand(id, name, campLocation, this.tuning);
  }

  get decision(): OutlawDecision | null {
    return this.lastDecision;
  }

  evaluate(carry: PlayerCarry, location: PlayerLocation): OutlawDecision {
    const decision = evaluateDeserterAmbush(this.state, carry, location, this.tuning.roadReachDistance);
    this.lastDecision = decision;
    return decision;
  }

  spawnAmbush(player: ServerPlayer, world: ZoneWorld): void {
    this.despawn(world);
    reportCrimeNear({ zone: world.zone, x: player.x, z: player.z, kind: 'robbery', now: Date.now() });
    this.state.state = 'ambushing';

    const count = this.state.members.length;
    for (let i = 0; i < count; i++) {
      const member = this.state.members[i]!;
      const angle = (i / count) * Math.PI * 2;
      const spawnDist = 4.5 + (i % 2) * 1.5;
      const pos = standOff({ x: player.x, z: player.z }, angle, spawnDist, 0.5);

      const kind: EnemyKind = member.isLit ? 'bender' : 'deserter';
      const enemy = new ServerEnemy({
        id: member.id,
        kind,
        x: pos.x,
        z: pos.z,
      });

      enemy.target = player.id;
      member.maxHealth = enemy.tune.maxHealth;
      enemy.hp = enemy.tune.maxHealth;
      member.health = enemy.hp;
      member.state = 'fighting';

      world.enemies.set(member.id, enemy);
      this.activeEnemyIds.add(member.id);
    }
  }

  update(
    dt: number,
    _now: number,
    world: ZoneWorld,
    economy: ZoneEconomy,
    _clockMinute: number,
  ): string[] {
    const notices: string[] = [];
    this.ambushCooldown = Math.max(0, this.ambushCooldown - dt);
    this.evaluateTimer += dt;

    for (const [id, timer] of this.deadTimers.entries()) {
      const remaining = timer - dt;
      if (remaining <= 0) {
        this.deadTimers.delete(id);
        world.enemies.delete(id);
        this.activeEnemyIds.delete(id);
      } else {
        this.deadTimers.set(id, remaining);
      }
    }

    if (this.state.state === 'ambushing') {
      let aliveCount = 0;
      for (const member of this.state.members) {
        const enemy = world.enemies.get(member.id);
        if (enemy && enemy.alive) {
          aliveCount++;
          member.state = 'fighting';
          member.health = enemy.hp;
        } else {
          if (member.state !== 'dead') {
            member.state = 'dead';
            member.health = 0;
            this.deadTimers.set(member.id, 6);
          }
        }
      }

      if (aliveCount === 0) {
        this.state.state = 'patrolling';
        this.ambushCooldown = 45;
        this.activeEnemyIds.clear();
      } else if (aliveCount <= 1) {
        this.state.state = 'fleeing';
        this.fleeTimer = 0;
        this.ambushCooldown = 45;
        for (const id of this.activeEnemyIds) {
          world.enemies.get(id)?.flee();
        }
        notices.push('Deserters broke rank and are fleeing into the rocks!');
      }

      return notices;
    }

    if (this.state.state === 'fleeing') {
      this.fleeTimer += dt;
      let allFarOrDead = true;

      for (const id of this.activeEnemyIds) {
        const enemy = world.enemies.get(id);
        if (enemy && enemy.alive) {
          const enemyInSindr = toSindrLocal(world.zone, enemy);
          const distToCamp = Math.hypot(enemyInSindr.x - this.state.campLocation.x, enemyInSindr.z - this.state.campLocation.z);
          if (distToCamp > 2) {
            allFarOrDead = false;
          }
        }
      }

      if (this.fleeTimer >= 15 || allFarOrDead) {
        for (const id of this.activeEnemyIds) {
          world.enemies.delete(id);
        }
        this.activeEnemyIds.clear();
        this.state.state = 'patrolling';
      }

      return notices;
    }

    if (this.evaluateTimer >= 1.0) {
      this.evaluateTimer = 0;

      let targetPlayer: ServerPlayer | null = null;
      let targetCarry: PlayerCarry | null = null;
      let targetLoc: PlayerLocation | null = null;

      for (const player of world.players.values()) {
        if (!player.alive) continue;
        const posInSindr = toSindrLocal(world.zone, player);
        const zoneType = sindrStreet(posInSindr.x, posInSindr.z);
        const distToCamp = Math.hypot(posInSindr.x - this.state.campLocation.x, posInSindr.z - this.state.campLocation.z);

        if (zoneType === 'road_out_of_town' || distToCamp <= this.tuning.roadReachDistance) {
          const carry = economy.carried(player);
          targetPlayer = player;
          targetCarry = { accountId: player.accountId, chroma: carry.chroma, satchelWeight: carry.weight };
          targetLoc = { x: posInSindr.x, z: posInSindr.z, zoneType };
          break;
        }
      }

      if (!targetPlayer || !targetCarry || !targetLoc) {
        return notices;
      }

      const decision = this.evaluate(targetCarry, targetLoc);
      if (decision.action === 'ambush' && this.ambushCooldown <= 0) {
        this.spawnAmbush(targetPlayer, world);
        notices.push(`Deserter band attacks on the road out of Sindr! (${decision.reason})`);
      }
    }

    return notices;
  }

  despawn(world: ZoneWorld): void {
    for (const id of this.activeEnemyIds) {
      world.enemies.delete(id);
    }
    this.activeEnemyIds.clear();
    this.deadTimers.clear();
  }
}
