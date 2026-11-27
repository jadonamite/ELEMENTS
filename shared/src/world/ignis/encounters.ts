import { groundHeight, waterHeight } from './ground.js';
import { NATIONAL_ROUTES, routePointAt } from './routes.js';
import { wildPlace } from './wild.js';

export type RoadEncounterKind = 'robber' | 'deserter' | 'hounds';

export interface RoadEncounter {
  id: string;
  x: number;
  z: number;
  heading: number;
  kind: RoadEncounterKind;
}

export interface RoadEncounterSpawn {
  id: string;
  kind: 'hound' | 'robber' | 'deserter';
  x: number;
  y: number;
  z: number;
}

/** Stations are measured along national roads, never along the retired east strip. */
export const NATIONAL_ENCOUNTERS: readonly RoadEncounter[] = NATIONAL_ROUTES.flatMap((road) => {
  if (road.id !== 'fort' && road.id !== 'ash' && road.id !== 'barrens') return [];
  const spots: RoadEncounter[] = [];
  for (let station = 420, index = 0; station < road.length - 240; station += 680, index++) {
    const p = routePointAt(road, station);
    const ahead = routePointAt(road, station + 8);
    spots.push({
      id: `${road.id}:${index}`,
      x: p.x,
      z: p.z,
      heading: Math.atan2(ahead.x - p.x, ahead.z - p.z),
      kind: road.id === 'barrens' ? 'hounds' : index % 2 === 0 ? 'robber' : 'deserter',
    });
  }
  // The far Barrens road is the approach into the ruined wild land.
  if (road.id === 'barrens') {
    const p = routePointAt(road, road.length - 120);
    const before = routePointAt(road, road.length - 128);
    spots.push({
      id: 'barrens:ruin-approach',
      x: p.x,
      z: p.z,
      heading: Math.atan2(p.x - before.x, p.z - before.z),
      kind: 'hounds',
    });
  }
  return spots;
}).concat((() => {
  const hollow = wildPlace('hollow');
  return [{ id: 'hollow:camp', x: hollow.x + 6, z: hollow.z + 4, heading: 0, kind: 'robber' as const }];
})());

/** Calculates the three enemy spawn positions in nation-global metres for an encounter. */
export function encounterSpawns(spot: RoadEncounter): RoadEncounterSpawn[] {
  const spawns: RoadEncounterSpawn[] = [];
  const enemyKind = spot.kind === 'hounds' ? 'hound' : spot.kind;
  for (let i = 0; i < 3; i++) {
    const along = 8 + i * 2;
    const side = i % 2 === 0 ? 3 : -3;
    const sx = spot.x + Math.sin(spot.heading) * along + Math.cos(spot.heading) * side;
    const sz = spot.z + Math.cos(spot.heading) * along - Math.sin(spot.heading) * side;
    if (waterHeight(sx, sz) !== null) continue;
    const y = groundHeight(sx, sz);
    spawns.push({
      id: `${spot.id}:${i}`,
      kind: enemyKind,
      x: sx,
      y,
      z: sz,
    });
  }
  return spawns;
}

/** Ambush odds scale with darkness from dusk to night. */
export function encounterAmbushChance(kind: RoadEncounterKind, nightness: number): number {
  const darkness = Math.max(0, Math.min(1, nightness));
  return kind === 'hounds' ? 0.4 + darkness * 0.45 : 0.3 + darkness * 0.5;
}

/** The notice shown when an encounter is triggered. */
export function encounterNotice(kind: RoadEncounterKind): string {
  if (kind === 'hounds') return 'Ember hounds are stalking the road.';
  return kind === 'robber' ? 'Robbers block the road.' : 'Deserters break cover.';
}

export interface ActiveRoadEncounter {
  spot: RoadEncounter;
  spawns: RoadEncounterSpawn[];
  notice: string;
}

/** Shared trigger rule for road encounters: proximity (26m), ambush odds, re-arming, no fight active. */
export class RoadEncounterDecider {
  private readonly visited = new Map<string, number>();

  updateRearm(elapsed: number, heroX: number, heroZ: number): void {
    for (const spot of NATIONAL_ENCOUNTERS) {
      const last = this.visited.get(spot.id);
      if (last !== undefined && elapsed - last > 180 && Math.hypot(heroX - spot.x, heroZ - spot.z) > 250) {
        this.visited.delete(spot.id);
      }
    }
  }

  evaluate(
    elapsed: number,
    heroX: number,
    heroZ: number,
    nightness: number,
    inFight: boolean,
    ambushMode: string | null = null,
    rng: () => number = Math.random,
  ): ActiveRoadEncounter | null {
    this.updateRearm(elapsed, heroX, heroZ);
    if (inFight || ambushMode === 'off') return null;

    for (const spot of NATIONAL_ENCOUNTERS) {
      if (this.visited.has(spot.id)) continue;
      if (Math.hypot(heroX - spot.x, heroZ - spot.z) > 26) continue;

      this.visited.set(spot.id, elapsed);
      const chance = encounterAmbushChance(spot.kind, nightness);
      if (ambushMode !== 'always' && rng() > chance) continue;

      return {
        spot,
        spawns: encounterSpawns(spot),
        notice: encounterNotice(spot.kind),
      };
    }
    return null;
  }

  isVisited(spotId: string): boolean {
    return this.visited.has(spotId);
  }

  markVisited(spotId: string, elapsed: number): void {
    this.visited.set(spotId, elapsed);
  }

  reset(): void {
    this.visited.clear();
  }
}
