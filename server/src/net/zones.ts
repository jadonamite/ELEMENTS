import {
  NATIONAL_ENCOUNTERS,
  SINDR_SPAWN,
  encounterSpawns,
  groundHeight,
  regionFor,
} from '@elements/shared';
import { nationalRegion, networkPosition, regionContains } from './coordinates.js';

export type EnemyKind = 'hound' | 'brawler' | 'armed' | 'robber' | 'deserter' | 'bender';

export interface EnemySpawn {
  id: string;
  kind: EnemyKind;
  x: number;
  z: number;
}

export interface ZoneLayout {
  /** Where a player wakes after falling. */
  respawn: { x: number; z: number };
  enemies: EnemySpawn[];
}

/** Server-owned enemies per zone. Positions are metres in the zone's own frame. */
export const ZONES: Record<string, ZoneLayout> = {
  sindr: {
    respawn: { x: SINDR_SPAWN.x, z: SINDR_SPAWN.z },
    enemies: [
      { id: 'hound_1', kind: 'hound', x: 128, z: 6 },
      { id: 'villain_1', kind: 'brawler', x: 138, z: -3 },
      { id: 'villain_2', kind: 'armed', x: 140, z: 9 },
    ],
  },
  arena: {
    respawn: { x: 0, z: 0 },
    enemies: [
      { id: 'hound_1', kind: 'hound', x: 0, z: 8 },
    ],
  },
};

export function layoutFor(zone: string): ZoneLayout {
  const local = Object.hasOwn(ZONES, zone) ? ZONES[zone] : undefined;
  if (local) return local;
  const region = nationalRegion(zone);
  if (region) {
    const enemies: EnemySpawn[] = [];
    for (const spot of NATIONAL_ENCOUNTERS) {
      const globalPoint = { x: spot.x, y: groundHeight(spot.x, spot.z), z: spot.z };
      const localSpot = networkPosition(zone, globalPoint);
      if (regionContains(region, localSpot) && regionFor(globalPoint).id === zone) {
        for (const spawn of encounterSpawns(spot)) {
          const localSpawn = networkPosition(zone, spawn);
          enemies.push({
            id: spawn.id,
            kind: spawn.kind,
            x: localSpawn.x,
            z: localSpawn.z,
          });
        }
      }
    }
    return { respawn: { x: 0, z: 0 }, enemies };
  }
  throw new Error('Unknown zone');
}
