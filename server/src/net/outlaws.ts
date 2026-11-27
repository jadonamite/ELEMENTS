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
  DESERTER_CAMP,
  DESERTER_DEFAULTS,
  type DeserterTuning,
  recordPlayerDefeat,
  recordPlayerFled,
  GANG_DEFAULTS,
  OUTLAW_CORPSE_SECONDS,
  CLEARED_ENCOUNTER_CORPSE_SECONDS,
  OUTLAW_FLEE_CAP_SECONDS,
  SINDR_HIDEOUT,
  LEGACY_SINDR_ORIGIN,
  inSindrStreets,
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
  corpseSeconds?: number;
  clearedCorpseSeconds?: number;
  fleeCapSeconds?: number;
  ambushCooldownSeconds?: number;
  robberGangs?: OutlawLimits;
  deserterBands?: DeserterTuning;
} | undefined;

export const DEFAULT_ROBBER_LIMITS: OutlawLimits = {
  ...GANG_DEFAULTS,
  ...outlawTuning?.robberGangs,
};
export const DEFAULT_DESERTER_TUNING: DeserterTuning = {
  ...DESERTER_DEFAULTS,
  ...outlawTuning?.deserterBands,
};

export const DESERTER_CAMP_LOCATION = DEFAULT_DESERTER_TUNING.campLocation ?? DESERTER_CAMP;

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

export type OutlawBandKind = 'robber' | 'deserter';

/** Unified outlaw band run by the server in online zones, with decider per outlaw kind. */
export class ServerOutlawBand {
  readonly kind: OutlawBandKind;
  readonly state: RobberGangState | DeserterBandState;
  readonly decider?: RuleDecider;
  readonly limits: OutlawLimits;
  readonly deserterTuning?: DeserterTuning;
  readonly activeEnemyIds = new Set<string>();
  private evaluateTimer = 0;
  private ambushCooldown = 0;
  private fleeTimer = 0;
  private lastDecision: OutlawDecision | null = null;
  private readonly deadTimers = new Map<string, number>();

  constructor(
    kind: OutlawBandKind = 'robber',
    options?: {
      id?: string;
      name?: string;
      hideout?: { x: number; z: number; name: string };
      campLocation?: { x: number; z: number };
      limits?: OutlawLimits;
      deserterTuning?: DeserterTuning;
    },
  ) {
    this.kind = kind;
    this.limits = options?.limits ?? DEFAULT_ROBBER_LIMITS;
    this.deserterTuning = options?.deserterTuning ?? DEFAULT_DESERTER_TUNING;
    if (kind === 'robber') {
      this.decider = new RuleDecider();
      this.state = createRobberGang(
        options?.id ?? 'sindr_alleys_gang',
        options?.name ?? 'Sindr Alley Cutthroats',
        options?.hideout ?? SINDR_HIDEOUT,
        this.limits,
      );
    } else {
      this.state = createDeserterBand(
        options?.id ?? 'sindr_road_deserters',
        options?.name ?? 'Slag Road Deserters',
        options?.campLocation ?? DESERTER_CAMP_LOCATION,
        this.deserterTuning,
      );
    }
  }

  get decision(): OutlawDecision | null {
    return this.lastDecision;
  }

  evaluateRobber(senses: OutlawSenses): OutlawDecision {
    const decision = this.decider!.decide(this.state as RobberGangState, senses, this.limits);
    this.lastDecision = decision;
    return decision;
  }

  evaluateDeserter(carry: PlayerCarry, location: PlayerLocation): OutlawDecision {
    const reach = this.deserterTuning?.roadReachDistance ?? DESERTER_DEFAULTS.roadReachDistance;
    const decision = evaluateDeserterAmbush(this.state as DeserterBandState, carry, location, reach);
    this.lastDecision = decision;
    return decision;
  }

  evaluate(sensesOrCarry: OutlawSenses | PlayerCarry, location?: PlayerLocation): OutlawDecision {
    if (this.kind === 'robber') {
      return this.evaluateRobber(sensesOrCarry as OutlawSenses);
    }
    return this.evaluateDeserter(sensesOrCarry as PlayerCarry, location!);
  }

  spawnAmbush(player: ServerPlayer, world: ZoneWorld): void {
    this.despawn(world);
    reportCrimeNear({ zone: world.zone, x: player.x, z: player.z, kind: 'robbery', now: Date.now() });
    this.state.state = 'ambushing';
    if ('currentTargetId' in this.state) {
      this.state.currentTargetId = player.accountId;
    }

    const count = this.state.members.length;
    for (let i = 0; i < count; i++) {
      const member = this.state.members[i]!;
      const angle = (i / count) * Math.PI * 2 + (this.kind === 'robber' ? 0.4 : 0);
      const spawnDist = 4.5 + (i % 2) * (this.kind === 'robber' ? 2 : 1.5);
      const pos = standOff({ x: player.x, z: player.z }, angle, spawnDist, 0.5);

      const kind: EnemyKind = this.kind === 'robber'
        ? (member.isLit ? 'armed' : 'robber')
        : (member.isLit ? 'bender' : 'deserter');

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
            const corpseSeconds = this.kind === 'robber'
              ? (this.limits.corpseSeconds ?? outlawTuning?.corpseSeconds ?? OUTLAW_CORPSE_SECONDS)
              : (this.deserterTuning?.corpseSeconds ?? outlawTuning?.corpseSeconds ?? OUTLAW_CORPSE_SECONDS);
            this.deadTimers.set(member.id, corpseSeconds);
          }
        }
      }

      const healthFraction = maxTotalHealth > 0 ? totalHealth / maxTotalHealth : 0;
      const fleeThreshold = this.limits.fleeHealthFraction ?? 0.3;

      const targetId = 'currentTargetId' in this.state ? this.state.currentTargetId : null;
      const target = targetId
        ? [...world.players.values()].find((p) => p.accountId === targetId && p.alive)
        : null;

      if (!target && targetId) {
        if (this.kind === 'robber') {
          recordPlayerFled(this.state as RobberGangState, targetId, Date.now());
        }
        this.state.state = 'fleeing';
        this.fleeTimer = 0;
        for (const id of this.activeEnemyIds) {
          world.enemies.get(id)?.flee();
        }
      } else if (aliveCount === 0) {
        if (targetId && this.kind === 'robber') {
          recordPlayerDefeat(this.state as RobberGangState, targetId, Date.now());
        }
        this.state.state = this.kind === 'robber' ? 'idle' : 'patrolling';
        if ('currentTargetId' in this.state) this.state.currentTargetId = null;
        const cooldownSeconds = this.kind === 'robber'
          ? (this.limits.ambushCooldownSeconds ?? GANG_DEFAULTS.ambushCooldownSeconds ?? 45)
          : (this.deserterTuning?.ambushCooldownSeconds ?? DESERTER_DEFAULTS.ambushCooldownSeconds ?? 45);
        this.ambushCooldown = cooldownSeconds;
        this.activeEnemyIds.clear();
      } else if (aliveCount <= Math.ceil(this.state.members.length * 0.5) || healthFraction < fleeThreshold) {
        this.state.state = 'fleeing';
        this.fleeTimer = 0;
        const cooldownSeconds = this.kind === 'robber'
          ? (this.limits.ambushCooldownSeconds ?? GANG_DEFAULTS.ambushCooldownSeconds ?? 45)
          : (this.deserterTuning?.ambushCooldownSeconds ?? DESERTER_DEFAULTS.ambushCooldownSeconds ?? 45);
        this.ambushCooldown = cooldownSeconds;
        for (const id of this.activeEnemyIds) {
          world.enemies.get(id)?.flee();
        }
        if (targetId && this.kind === 'robber') {
          recordPlayerDefeat(this.state as RobberGangState, targetId, Date.now());
        }
        notices.push(
          this.kind === 'robber'
            ? 'Robbers are losing and fleeing back to their hideout!'
            : 'Deserters broke rank and are fleeing into the rocks!',
        );
      }

      return notices;
    }

    if (this.state.state === 'fleeing') {
      this.fleeTimer += dt;
      let allFarOrDead = true;

      const retreat = 'hideout' in this.state ? this.state.hideout : this.state.campLocation;

      for (const id of this.activeEnemyIds) {
        const enemy = world.enemies.get(id);
        if (enemy && enemy.alive) {
          const enemyInSindr = toSindrLocal(world.zone, enemy);
          const distToRetreat = Math.hypot(enemyInSindr.x - retreat.x, enemyInSindr.z - retreat.z);
          if (distToRetreat > 2) {
            allFarOrDead = false;
          }
        }
      }

      const fleeCap = this.kind === 'robber'
        ? (this.limits.fleeCapSeconds ?? outlawTuning?.fleeCapSeconds ?? OUTLAW_FLEE_CAP_SECONDS)
        : (this.deserterTuning?.fleeCapSeconds ?? outlawTuning?.fleeCapSeconds ?? OUTLAW_FLEE_CAP_SECONDS);
      if (this.fleeTimer >= fleeCap || allFarOrDead) {
        for (const id of this.activeEnemyIds) {
          world.enemies.delete(id);
        }
        this.activeEnemyIds.clear();
        this.state.state = this.kind === 'robber' ? 'idle' : 'patrolling';
        if ('currentTargetId' in this.state) this.state.currentTargetId = null;
      }

      return notices;
    }

    if (this.evaluateTimer >= 1.0) {
      this.evaluateTimer = 0;

      if (this.kind === 'robber') {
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
          if (!inSindrStreets(posInSindr.x, posInSindr.z)) continue;

          const carry = economy.carried(player);
          if (carry.chroma > bestCarry) {
            bestCarry = carry.chroma;
            targetPlayer = player;
          }
        }

        if (!targetPlayer) {
          this.state.state = 'idle';
          if ('currentTargetId' in this.state) this.state.currentTargetId = null;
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

        const decision = this.evaluateRobber(senses);

        if (decision.action === 'ambush' && this.ambushCooldown <= 0) {
          this.spawnAmbush(targetPlayer, world);
          notices.push('Robbers strike from the alley shadows!');
        } else if (decision.action === 'shadow') {
          this.state.state = 'shadowing';
          if ('currentTargetId' in this.state) this.state.currentTargetId = targetPlayer.accountId;
        } else if (decision.action === 'call_members') {
          this.state.state = 'calling_members';
          if ('currentTargetId' in this.state) this.state.currentTargetId = targetPlayer.accountId;
        } else if (decision.action === 'ignore') {
          this.state.state = 'idle';
          if ('currentTargetId' in this.state) this.state.currentTargetId = null;
        }
      } else {
        // Deserters
        let targetPlayer: ServerPlayer | null = null;
        let targetCarry: PlayerCarry | null = null;
        let targetLoc: PlayerLocation | null = null;

        const camp = (this.state as DeserterBandState).campLocation;
        const reach = this.deserterTuning?.roadReachDistance ?? DESERTER_DEFAULTS.roadReachDistance;

        for (const player of world.players.values()) {
          if (!player.alive) continue;
          const posInSindr = toSindrLocal(world.zone, player);
          const zoneType = sindrStreet(posInSindr.x, posInSindr.z);
          const distToCamp = Math.hypot(posInSindr.x - camp.x, posInSindr.z - camp.z);

          if (zoneType === 'road_out_of_town' || distToCamp <= reach) {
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

        const decision = this.evaluateDeserter(targetCarry, targetLoc);
        if (decision.action === 'ambush' && this.ambushCooldown <= 0) {
          this.spawnAmbush(targetPlayer, world);
          notices.push('Deserter band attacks on the road out of Sindr!');
        }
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

export class ServerRobberGang extends ServerOutlawBand {
  constructor(
    id = 'sindr_alleys_gang',
    name = 'Sindr Alley Cutthroats',
    hideout: { x: number; z: number; name: string } = SINDR_HIDEOUT,
    limits: OutlawLimits = DEFAULT_ROBBER_LIMITS,
  ) {
    super('robber', { id, name, hideout, limits });
  }
}

export class ServerDeserterBand extends ServerOutlawBand {
  constructor(
    id = 'sindr_road_deserters',
    name = 'Slag Road Deserters',
    campLocation = DESERTER_CAMP_LOCATION,
    tuning: DeserterTuning = DEFAULT_DESERTER_TUNING,
  ) {
    super('deserter', { id, name, campLocation, deserterTuning: tuning });
  }
}
