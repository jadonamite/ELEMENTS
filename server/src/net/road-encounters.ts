import {
  CLEARED_ENCOUNTER_CORPSE_SECONDS,
  type DayNightConfig,
  type RoadEncounter,
  RoadEncounterDecider,
  groundHeight,
  nightnessAt,
  regionFor,
  toGlobal,
} from '@elements/shared';
import { balance } from './balance.js';
import { nationalRegion, networkPosition } from './coordinates.js';
import { ServerEnemy } from './enemies.js';
import type { ZoneWorld } from './world.js';

/**
 * Manages national road encounters dynamically in a region room.
 * Encounters fire when a traveller comes within 26m, roll ambush odds,
 * spawn 3 enemies, and clear them after the fight ends.
 */
export class ServerRoadEncounters {
  readonly decider = new RoadEncounterDecider();
  readonly activeEnemies = new Set<string>();
  private readonly deadTimers = new Map<string, number>();
  private activeSpot: RoadEncounter | null = null;

  update(
    dt: number,
    now: number,
    world: ZoneWorld,
    clockMinute: number,
    dayNight: DayNightConfig = balance.world.dayNight,
    rng: () => number = Math.random,
  ): string[] {
    const notices: string[] = [];

    // Clean up dead enemies after dead timer
    for (const [id, t] of this.deadTimers.entries()) {
      if (now >= t) {
        world.enemies.delete(id);
        this.activeEnemies.delete(id);
        this.deadTimers.delete(id);
      }
    }

    // Check if current active encounter fight has ended
    if (this.activeSpot) {
      const living = [...this.activeEnemies].map(id => world.enemies.get(id)).filter(e => e && e.alive);
      if (living.length === 0) {
        for (const id of this.activeEnemies) {
          if (!this.deadTimers.has(id)) this.deadTimers.set(id, now + CLEARED_ENCOUNTER_CORPSE_SECONDS);
        }
        this.activeSpot = null;
      }
      return notices;
    }

    const region = nationalRegion(world.zone);
    if (!region) return notices;

    const nightness = nightnessAt(clockMinute, dayNight);

    for (const player of world.players.values()) {
      if (!player.alive || player.inFight) continue;
      const globalPos = toGlobal({ x: player.x, y: 0, z: player.z }, region.origin);

      const candidate = this.decider.evaluate(
        now,
        globalPos.x,
        globalPos.z,
        nightness,
        player.inFight,
        null,
        rng,
      );

      if (candidate) {
        const spotRegion = regionFor({ x: candidate.spot.x, y: groundHeight(candidate.spot.x, candidate.spot.z), z: candidate.spot.z });
        if (spotRegion.id !== world.zone) continue;

        this.activeSpot = candidate.spot;
        notices.push(candidate.notice);

        for (const spawn of candidate.spawns) {
          const local = networkPosition(world.zone, spawn);
          const enemy = new ServerEnemy({
            id: spawn.id,
            kind: spawn.kind,
            x: local.x,
            z: local.z,
          }, rng);
          enemy.target = player.id;
          enemy.state = 'chase';
          world.enemies.set(enemy.id, enemy);
          this.activeEnemies.add(enemy.id);
        }
        break;
      }
    }

    return notices;
  }

  despawn(world: ZoneWorld): void {
    for (const id of this.activeEnemies) {
      world.enemies.delete(id);
    }
    this.activeEnemies.clear();
    this.deadTimers.clear();
    this.activeSpot = null;
  }
}
