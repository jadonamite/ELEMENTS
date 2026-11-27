import {
  CLEARED_ENCOUNTER_CORPSE_SECONDS,
  SINDR_SPARRING_YARD,
  inSindrSparringYard,
} from '@elements/shared';
import { ServerEnemy } from './enemies.js';
import { fromSindrLocal, toSindrLocal } from './outlaws.js';
import type { EnemyKind } from './zones.js';
import type { ServerPlayer, ZoneWorld } from './world.js';

let duelCounter = 0;

export class ServerSparringYard {
  yardSpawned = false;
  readonly activeYardIds = new Set<string>();
  readonly activeDuelIds = new Set<string>();
  private readonly deadTimers = new Map<string, number>();

  update(dt: number, now: number, world: ZoneWorld): string[] {
    const notices: string[] = [];

    // Clean up dead enemies after dead timer
    for (const [id, t] of this.deadTimers.entries()) {
      if (now >= t) {
        world.enemies.delete(id);
        this.activeYardIds.delete(id);
        this.activeDuelIds.delete(id);
        this.deadTimers.delete(id);
      }
    }

    // Set dead timer for newly dead yard enemies
    for (const id of this.activeYardIds) {
      const e = world.enemies.get(id);
      if (e && !e.alive && !this.deadTimers.has(id)) {
        this.deadTimers.set(id, now + CLEARED_ENCOUNTER_CORPSE_SECONDS);
      }
    }

    // Check if yard is clear of living enemies
    if (this.activeYardIds.size > 0) {
      const anyAlive = [...this.activeYardIds].some(id => world.enemies.get(id)?.alive);
      if (!anyAlive) {
        this.activeYardIds.clear();
        notices.push('The sparring yard is clear.');
      }
    }

    // Check living duel enemies and set dead timer
    for (const id of this.activeDuelIds) {
      const e = world.enemies.get(id);
      if (e && !e.alive && !this.deadTimers.has(id)) {
        this.deadTimers.set(id, now + CLEARED_ENCOUNTER_CORPSE_SECONDS);
      }
    }

    // Player yard entry/exit checks
    for (const player of world.players.values()) {
      if (!player.alive) continue;
      const posInSindr = toSindrLocal(world.zone, player);
      const dist = Math.hypot(posInSindr.x - SINDR_SPARRING_YARD.center.x, posInSindr.z - SINDR_SPARRING_YARD.center.z);

      if (dist < SINDR_SPARRING_YARD.enterRadius) {
        if (!this.yardSpawned && this.activeYardIds.size === 0) {
          this.yardSpawned = true;
          this.spawnYard(player, world);
          notices.push(SINDR_SPARRING_YARD.notice);
          break;
        } else if (!this.yardSpawned) {
          this.yardSpawned = true;
        }
      } else if (dist > SINDR_SPARRING_YARD.leaveRadius) {
        this.yardSpawned = false;
      }
    }

    return notices;
  }

  private spawnYard(player: ServerPlayer, world: ZoneWorld): void {
    for (let i = 0; i < SINDR_SPARRING_YARD.spawns.length; i++) {
      const sp = SINDR_SPARRING_YARD.spawns[i]!;
      const roomPos = fromSindrLocal(world.zone, { x: sp.x, z: sp.z });
      const enemyId = `sindr_${sp.id}_${Date.now().toString(36)}_${i}`;

      const enemy = new ServerEnemy({
        id: enemyId,
        kind: sp.kind,
        x: roomPos.x,
        z: roomPos.z,
      }, () => 0.5);

      enemy.target = player.id;
      enemy.hp = sp.hp;
      enemy.facing = Math.atan2(player.x - roomPos.x, player.z - roomPos.z);
      enemy.state = 'chase';

      world.enemies.set(enemy.id, enemy);
      this.activeYardIds.add(enemy.id);
    }
  }

  spawnDuel(player: ServerPlayer, world: ZoneWorld): { enemy: ServerEnemy; notice: string } | null {
    if (!player.alive) return null;

    // Limit active duels per player to 2
    const currentDuels = [...this.activeDuelIds].map(id => world.enemies.get(id)).filter(e => e && e.alive && e.target === player.id);
    if (currentDuels.length >= 2) return null;

    const fwdX = Math.sin(player.facing);
    const fwdZ = Math.cos(player.facing);
    const spawnX = player.x + fwdX * 4.0;
    const spawnZ = player.z + fwdZ * 4.0;

    const kinds: EnemyKind[] = ['brawler', 'armed', 'bender'];
    const kind = kinds[Math.floor(Math.random() * kinds.length)]!;
    const enemyId = `sindr_duel_${player.id}_${++duelCounter}`;

    const enemy = new ServerEnemy({
      id: enemyId,
      kind,
      x: spawnX,
      z: spawnZ,
    }, () => 0.5);

    enemy.target = player.id;
    enemy.hp = 120;
    enemy.facing = Math.atan2(player.x - spawnX, player.z - spawnZ);
    enemy.state = 'chase';

    world.enemies.set(enemy.id, enemy);
    this.activeDuelIds.add(enemy.id);

    return {
      enemy,
      notice: `Challenged ${kind}! Press Tab to lock/unlock.`,
    };
  }

  despawn(world: ZoneWorld): void {
    for (const id of this.activeYardIds) {
      world.enemies.delete(id);
    }
    for (const id of this.activeDuelIds) {
      world.enemies.delete(id);
    }
    this.activeYardIds.clear();
    this.activeDuelIds.clear();
    this.deadTimers.clear();
    this.yardSpawned = false;
  }
}
