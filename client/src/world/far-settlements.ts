import { BatchedMesh, BoxGeometry, BufferAttribute, BufferGeometry, Color, Group, Matrix4, MeshBasicMaterial, MeshStandardMaterial, Points, PointsMaterial, Vector3, type FogExp2, type Material, type Mesh } from 'three';
import type { Bucket } from './builder.js';
import { createSmoke, nightness } from './effects.js';
import { LOOKS, resolveSurface, surfaceColor, type Surface } from './materials.js';
import { terrainAir } from './national-view.js';
import type { SettlementFarPlan } from './settlements.js';

const GLOW_LIGHTS = new Set<Bucket>(['window', 'forge']);
const NOT_MASS = new Set<Bucket>(['window', 'forge', 'lava', 'ao', 'wet', 'water', 'fresh_water', 'paper']);
/** Chimneys per settlement that carry far smoke; one draw per settlement either way. */
const SMOKE_PER_SETTLEMENT = 4;

export interface FarSettlements {
  group: Group;
  stats: { masses: number; shownMasses: number; lights: number; shownLights: number; calls: number; triangles: number };
  setEnabled(enabled: boolean): void;
  update(isLoaded: (id: string) => boolean): void;
  dispose(): void;
}

/**
 * Streamed settlements as seen from afar: the large pieces of each settlement's own build plan (walls, roofs, towers,
 * quays) as boxes in their surface's average colour, its windows and fires as lights at night, its chimneys smoking.
 * A settlement's far version hides while its near build is loaded, so the two never draw together.
 */
export function farSettlements(plans: readonly SettlementFarPlan[], fog: FogExp2, low: boolean, debug = false): FarSettlements {
  const group = new Group(); group.name = 'far-settlements';
  const masses: Array<{ id: string; matrix: Matrix4; color: Color }> = [];
  const lights: Array<{ id: string; p: Vector3 }> = [];
  const size = new Vector3(), centre = new Vector3();
  for (const plan of plans) {
    for (const piece of plan.pieces) {
      size.subVectors(piece.max, piece.min); centre.addVectors(piece.min, piece.max).multiplyScalar(0.5);
      if (GLOW_LIGHTS.has(piece.bucket)) { lights.push({ id: plan.id, p: centre.clone().applyMatrix4(piece.matrix) }); continue; }
      if (NOT_MASS.has(piece.bucket)) continue;
      const surface = resolveSurface(piece.bucket as Surface, low);
      if (LOOKS[surface].overlay) continue;
      // Only what reads from afar: standing pieces with some breadth, not beams, posts, paving or trim.
      const [, mid, big] = [size.x, size.y, size.z].sort((a, b) => a - b);
      if (size.y < 0.3 || big! < 2 || mid! < 1.2) continue;
      const matrix = piece.matrix.clone().multiply(new Matrix4().makeTranslation(centre.x, centre.y, centre.z)).multiply(new Matrix4().makeScale(size.x, size.y, size.z));
      masses.push({ id: plan.id, matrix, color: surfaceColor(surface).multiplyScalar(LOOKS[surface].scan) });
    }
    for (const e of plan.emitters) lights.push({ id: plan.id, p: e.position.clone() });
  }

  const material: Material = debug
    ? new MeshBasicMaterial({ color: 0xff00ff, fog: false })
    : terrainAir(new MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), fog);
  material.name = 'far-settlements';
  const unit = new BoxGeometry(1, 1, 1);
  const batch = new BatchedMesh(Math.max(1, masses.length), unit.getAttribute('position').count, unit.index!.count, material);
  batch.name = 'far-settlement-masses'; batch.frustumCulled = false; batch.sortObjects = false;
  const box = batch.addGeometry(unit); unit.dispose();
  const instances = new Map<string, number[]>();
  for (const m of masses) {
    const i = batch.addInstance(box); batch.setMatrixAt(i, m.matrix);
    if (!debug) batch.setColorAt(i, m.color);
    let list = instances.get(m.id); if (!list) instances.set(m.id, list = []); list.push(i);
  }
  batch.computeBoundingSphere();
  group.add(batch);

  // Lights are screen-sized points so a lit window still reads kilometres away.
  const positions = new Float32Array(lights.length * 3);
  const lightGeometry = new BufferGeometry();
  lightGeometry.setAttribute('position', new BufferAttribute(positions, 3));
  const lightMaterial = new PointsMaterial({
    color: debug ? 0xffffff : 0xffb062, size: debug ? 16 : 4, sizeAttenuation: false,
    transparent: true, depthWrite: false, depthTest: !debug, fog: false,
  });
  const points = new Points(lightGeometry, lightMaterial);
  points.name = 'far-settlement-lights'; points.frustumCulled = false;
  group.add(points);

  const smoke = new Map<string, Mesh>();
  for (const plan of plans) {
    if (!plan.chimneys.length) continue;
    const step = Math.max(1, Math.floor(plan.chimneys.length / SMOKE_PER_SETTLEMENT));
    const sources = plan.chimneys.filter((_, i) => i % step === 0).slice(0, SMOKE_PER_SETTLEMENT);
    const mesh = createSmoke(sources, 6, { rise: 140, drift: [30, 10], size: [8, 45], speed: 0.025, opacity: 0.6, color: 0x5a5450, lit: 0x6a3820 });
    mesh.name = `far-smoke:${plan.id}`; mesh.frustumCulled = false;
    group.add(mesh); smoke.set(plan.id, mesh);
  }

  const stats = { masses: masses.length, shownMasses: 0, lights: lights.length, shownLights: 0, calls: 0, triangles: 0 };
  let enabled = true, shownKey = '';
  return {
    group, stats,
    setEnabled(value) { enabled = value; group.visible = value; },
    update(isLoaded) {
      const shown = plans.filter(p => !isLoaded(p.id)).map(p => p.id);
      const key = shown.join('|');
      if (key !== shownKey) {
        shownKey = key;
        const set = new Set(shown);
        stats.shownMasses = 0;
        for (const [id, list] of instances) for (const i of list) { batch.setVisibleAt(i, set.has(id)); if (set.has(id)) stats.shownMasses++; }
        for (const [id, mesh] of smoke) mesh.visible = set.has(id);
        // Shown lights are packed to the front of the buffer and drawn as one range.
        let n = 0;
        for (const l of lights) if (set.has(l.id)) { positions.set([l.p.x, l.p.y, l.p.z], n * 3); n++; }
        stats.shownLights = n;
        lightGeometry.setDrawRange(0, n);
        lightGeometry.getAttribute('position').needsUpdate = true;
        lightGeometry.computeBoundingSphere();
      }
      const night = nightness.value;
      points.visible = debug || night > 0.05;
      lightMaterial.opacity = debug ? 1 : Math.min(1, night * 1.5);
      stats.calls = !enabled ? 0 : (stats.shownMasses ? 1 : 0) + (points.visible && stats.shownLights ? 1 : 0) + [...smoke.values()].filter(m => m.visible).length;
      stats.triangles = enabled ? stats.shownMasses * 12 : 0;
    },
    dispose() {
      group.removeFromParent(); batch.dispose(); material.dispose(); lightGeometry.dispose(); lightMaterial.dispose();
      for (const mesh of smoke.values()) { mesh.geometry.dispose(); (mesh.material as Material).dispose(); }
    },
  };
}
