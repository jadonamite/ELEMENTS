import type RAPIER from '@dimforge/rapier3d-compat';
import { Vector3, type WebGLRenderer } from 'three';
import {
  LEGACY_SINDR_ORIGIN as ORIGIN,
  NATIONAL_ENCOUNTERS,
  encounterAmbushChance,
  encounterNotice,
  type RoadEncounter,
} from '@elements/shared';
import { groundHeight, waterHeight } from '../../../shared/src/world/ignis/ground.js';
import { CombatSpace } from '../attacks/space.js';
import type { VillainKind } from '../enemy.js';
import type { Fight } from '../fight.js';
import { loadHoundTemplate, type HoundTemplate } from '../monsters/hound.js';
import { loaders } from '../assets/loaders.js';

export { NATIONAL_ENCOUNTERS, type RoadEncounter };

export class NationalEncounterManager {
  private readonly visited = new Map<string, number>();
  private readonly space: CombatSpace;
  private elapsed = 0;
  private disposed = false;
  private template: HoundTemplate | null = null;
  private loading: Promise<void> | null = null;
  private loadFailed = false;

  constructor(private readonly fight: Fight, world: RAPIER.World, private readonly renderer: WebGLRenderer,
    private readonly enabled: boolean, private readonly ambush: string | null,
    private readonly notice: (message: string) => void) {
    this.space = new CombatSpace(world);
  }

  update(delta: number, hero: Vector3, nightness: number): void {
    if (!this.enabled || this.disposed || this.ambush === 'off') return;
    this.elapsed += delta;
    const x = hero.x + ORIGIN.x, z = hero.z + ORIGIN.z;
    for (const spot of NATIONAL_ENCOUNTERS) {
      const last = this.visited.get(spot.id);
      if (last !== undefined && this.elapsed - last > 180 && Math.hypot(x - spot.x, z - spot.z) > 250) {
        this.visited.delete(spot.id);
      }
    }
    if (!this.fight.heroAlive || this.fight.livingCount > 0) return;
    for (const spot of NATIONAL_ENCOUNTERS) {
      if (this.visited.has(spot.id) || Math.hypot(x - spot.x, z - spot.z) > 26) continue;
      if (spot.kind === 'hounds' && !this.template) {
        this.loadTemplate();
        return;
      }
      // Robbers and deserters wait for the villain bodies, which arrive after play starts.
      if (spot.kind !== 'hounds' && !this.fight.villainsReady) return;
      const spawns: Vector3[] = [];
      for (let i = 0; i < 3; i++) {
        const along = 8 + i * 2, side = i % 2 === 0 ? 3 : -3;
        const sx = spot.x + Math.sin(spot.heading) * along + Math.cos(spot.heading) * side;
        const sz = spot.z + Math.cos(spot.heading) * along - Math.sin(spot.heading) * side;
        if (waterHeight(sx, sz) !== null) continue;
        const y = groundHeight(sx, sz) - ORIGIN.y;
        const floor = this.space.floor(sx - ORIGIN.x, y + 2, sz - ORIGIN.z, 5);
        // Wait for terrain physics residency before attempting this encounter.
        if (floor === null || Math.abs(floor - y) > 1) return;
        spawns.push(new Vector3(sx - ORIGIN.x, floor, sz - ORIGIN.z));
      }
      if (spawns.length !== 3) continue;
      this.visited.set(spot.id, this.elapsed);
      const chance = encounterAmbushChance(spot.kind, nightness);
      if (this.ambush !== 'always' && Math.random() > chance) return;
      if (spot.kind === 'hounds') {
        this.fight.spawnHounds(this.template!, spawns[0]!);
        this.notice(encounterNotice(spot.kind));
      } else {
        const kind: VillainKind = spot.kind;
        for (const point of spawns) this.fight.spawnVillain(point, kind);
        this.notice(encounterNotice(spot.kind));
      }
      return;
    }
  }

  private loadTemplate(): void {
    if (this.loading || this.loadFailed) return;
    this.loading = loadHoundTemplate(loaders(this.renderer)).then(template => {
      if (this.disposed) this.releaseTemplate(template);
      else this.template = template;
    }).catch(() => {
      this.loadFailed = true;
      if (!this.disposed) this.notice('Ember hounds could not be loaded.');
    }).finally(() => { this.loading = null; });
  }

  private releaseTemplate(template: HoundTemplate): void {
    template.model.traverse(node => {
      if (!('isMesh' in node) || !node.isMesh) return;
      const mesh = node as import('three').Mesh;
      mesh.geometry.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      materials.forEach(material => material.dispose());
    });
  }

  dispose(): void {
    this.disposed = true;
    this.visited.clear();
    if (this.template) this.releaseTemplate(this.template);
    this.template = null;
  }
}
