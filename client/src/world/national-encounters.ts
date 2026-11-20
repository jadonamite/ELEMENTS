import type RAPIER from '@dimforge/rapier3d-compat';
import { Vector3, type WebGLRenderer } from 'three';
import {
  LEGACY_SINDR_ORIGIN as ORIGIN,
  NATIONAL_ENCOUNTERS,
  RoadEncounterDecider,
  type RoadEncounter,
} from '@elements/shared';
import { CombatSpace } from '../attacks/space.js';
import type { VillainKind } from '../enemy.js';
import type { Fight } from '../fight.js';
import { loadHoundTemplate, type HoundTemplate } from '../monsters/hound.js';
import { loaders } from '../assets/loaders.js';

export { NATIONAL_ENCOUNTERS, type RoadEncounter };

export class NationalEncounterManager {
  private readonly decider = new RoadEncounterDecider();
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
    const inFight = !this.fight.heroAlive || this.fight.livingCount > 0;

    const candidate = this.decider.evaluate(
      this.elapsed,
      x,
      z,
      nightness,
      inFight,
      this.ambush,
    );
    if (!candidate) return;

    if (candidate.spot.kind === 'hounds' && !this.template) {
      this.loadTemplate();
      return;
    }
    // Robbers and deserters wait for the villain bodies, which arrive after play starts.
    if (candidate.spot.kind !== 'hounds' && !this.fight.villainsReady) return;

    const spawns: Vector3[] = [];
    for (const s of candidate.spawns) {
      const y = s.y - ORIGIN.y;
      const floor = this.space.floor(s.x - ORIGIN.x, y + 2, s.z - ORIGIN.z, 5);
      // Wait for terrain physics residency before attempting this encounter.
      if (floor === null || Math.abs(floor - y) > 1) return;
      spawns.push(new Vector3(s.x - ORIGIN.x, floor, s.z - ORIGIN.z));
    }
    if (spawns.length !== 3) return;

    if (candidate.spot.kind === 'hounds') {
      this.fight.spawnHounds(this.template!, spawns[0]!);
    } else {
      const kind: VillainKind = candidate.spot.kind;
      for (const point of spawns) this.fight.spawnVillain(point, kind);
    }
    this.notice(candidate.notice);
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
    this.decider.reset();
    if (this.template) this.releaseTemplate(this.template);
    this.template = null;
  }
}
