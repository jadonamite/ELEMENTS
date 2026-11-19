import { BatchedMesh, BoxGeometry, BufferAttribute, BufferGeometry, CircleGeometry, FogExp2, Frustum, Group, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Points, PointsMaterial, Quaternion, Sphere, Vector3, Vector4, type Material, type Camera } from 'three';
import { CRATER, landCell, RIVER, riverAt, LAKE, MINE_LENGTH, minePointAt } from '../../../shared/src/world/ignis/ground.js';
import { LEGACY_SINDR_ORIGIN as O, type Point3 } from '../../../shared/src/world/ignis/coordinates.js';
import { FAR_SETTLEMENTS } from '../../../shared/src/world/ignis/far-settlements.js';
import { tileGeometry } from './terrain-stream.js';
import { createSmoke, nightness } from './effects.js';
import { createSky, type Field } from './landscape.js';

function createRoofPrismGeometry(): BufferGeometry {
  const g = new BufferGeometry();
  const pos = [
    // South slope (+z)
    -0.5, 0, 0.5,   0.5, 0, 0.5,   0.5, 1, 0,
    -0.5, 0, 0.5,   0.5, 1, 0,    -0.5, 1, 0,
    // North slope (-z)
    0.5, 0, -0.5,  -0.5, 0, -0.5, -0.5, 1, 0,
    0.5, 0, -0.5,  -0.5, 1, 0,    0.5, 1, 0,
    // West gable (-x)
    -0.5, 0, -0.5, -0.5, 0, 0.5,  -0.5, 1, 0,
    // East gable (+x)
    0.5, 0, 0.5,   0.5, 0, -0.5,  0.5, 1, 0,
  ];
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Terrain uses its own light aerial perspective, shared across the near/far handover. */
export function terrainAir(material: MeshStandardMaterial, fog: FogExp2): MeshStandardMaterial {
  const m = material.clone(), previous = material.onBeforeCompile;
  m.fog = false;
  m.onBeforeRender = (...args) => {
    material.onBeforeRender(...args);
    for (const key of ['map', 'normalMap', 'aoMap', 'roughnessMap'] as const) {
      if (m[key] !== material[key]) { m[key] = material[key]; m.needsUpdate = true; }
    }
  };
  m.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    shader.uniforms.terrainFog = { value: fog.color };
    // Distance is taken per pixel: a distance interpolated across a very large triangle (the sea) is wrong everywhere.
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 terrainFog;')
      .replace('#include <fog_fragment>', 'gl_FragColor.rgb = mix(gl_FragColor.rgb, terrainFog, 1.0 - exp(-length(vViewPosition) * 0.000045));');
  };
  m.customProgramCacheKey = () => `${material.customProgramCacheKey()}-national-air`;
  return m;
}
export function mineRoadMesh(material: Material): Mesh {
  const n = Math.ceil(MINE_LENGTH / 2), positions = new Float32Array((n + 1) * 6), uv = new Float32Array((n + 1) * 4), indices: number[] = [];
  for (let i = 0; i <= n; i++) {
    const s = MINE_LENGTH * i / n, p = minePointAt(s), a = minePointAt(Math.max(0, s - 0.25)), b = minePointAt(Math.min(MINE_LENGTH, s + 0.25));
    const length = Math.hypot(b.x - a.x, b.z - a.z), nx = -(b.z - a.z) / length, nz = (b.x - a.x) / length;
    for (let side = 0; side <= 1; side++) {
      const w = (side * 2 - 1) * 2.75;
      positions.set([p.x + nx * w - O.x, p.y + 0.08 - O.y, p.z + nz * w - O.z], (i * 2 + side) * 3);
      uv.set([side * 5.5 / 3.2, s / 3.2], (i * 2 + side) * 2);
    }
    if (i < n) { const j = i * 2; indices.push(j, j + 1, j + 2, j + 1, j + 3, j + 2); }
  }
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(positions, 3)); g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setAttribute('uv1', g.getAttribute('uv')); g.setIndex(indices); g.computeVertexNormals(); g.computeBoundingSphere();
  const mesh = new Mesh(g, material); mesh.name = 'cinderpit-road'; mesh.receiveShadow = true; return mesh;
}
export interface NationalView {
  group: Group; sky: Mesh; ready: Promise<void>; tiles: number; visible: number;
  /** Draw objects and triangles the national view submitted for the last update. */
  stats: { calls: number; triangles: number };
  farStats: {
    totalMasses: number;
    visibleWalls: number;
    visibleRoofs: number;
    farEnabled: boolean;
    debug: boolean;
  };
  setFarEnabled(enabled: boolean): void;
  update(camera: Camera, resident?: readonly ReadonlyMap<string, { ix: number; iz: number }>[], isSettlementLoaded?: (id: string) => boolean): void; dispose(): void;
}
/**
 * The national silhouette is actual field geometry, using the same global samples as near collision. It lives in the
 * town scene and is drawn by the town camera, so the far tiles, the streamed cells and the town share one depth
 * buffer and hide each other by distance alone. Far tiles are discarded inside resident cells so the two meshes of
 * the same ground never overlap.
 */
export function nationalView(
  height: (x: number, z: number) => number,
  material: Material,
  low: boolean,
  fog: FogExp2,
  farDebug = false,
  farEnabled = true,
): NationalView {
  const farMaterial = material.clone() as MeshStandardMaterial, reserved = Array.from({ length: 33 }, () => new Vector4());
  // Cloning a Material does not retain its shader callbacks.
  farMaterial.onBeforeCompile = material.onBeforeCompile;
  farMaterial.onBeforeRender = (...args) => {
    material.onBeforeRender(...args);
    for (const key of ['map', 'normalMap', 'aoMap', 'roughnessMap'] as const) {
      const value = (material as MeshStandardMaterial)[key];
      if (farMaterial[key] !== value) { farMaterial[key] = value; farMaterial.needsUpdate = true; }
    }
  };
  farMaterial.customProgramCacheKey = material.customProgramCacheKey.bind(material);
  const previous = farMaterial.onBeforeCompile;
  farMaterial.onBeforeCompile = (shader, renderer) => {
    previous.call(farMaterial, shader, renderer);
    shader.uniforms.residentBounds = { value: reserved };
    shader.uniforms.residentCount = { value: residentCount };
    residentUniform = shader.uniforms.residentCount;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vNationalXZ;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvNationalXZ = (inverse(viewMatrix) * mvPosition).xz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vNationalXZ; uniform vec4 residentBounds[33]; uniform int residentCount;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        for (int i = 0; i < 33; i++) {
          if (i >= residentCount) break;
          vec4 b = residentBounds[i];
          if (vNationalXZ.x >= b.x && vNationalXZ.y >= b.y && vNationalXZ.x < b.z && vNationalXZ.y < b.w) discard;
        }`);
  };
  let residentCount = 0;
  let residentUniform: { value: number } | null = null;
  const group = new Group(); group.name = 'national-view';
  const sky = createSky(); sky.scale.setScalar(18000); group.add(sky);
  const n = low ? 49 : 97, vertices = n * n + 4 * n, indices = (n - 1) ** 2 * 6 + (n - 1) * 24;
  const batch = new BatchedMesh(64, vertices * 64, indices * 64, farMaterial);
  batch.name = 'national-far'; batch.frustumCulled = false; batch.sortObjects = false; group.add(batch);
  // Water and the crater take the terrain's light air, not the town's street haze, which would erase them by 2 km.
  const waterMat = terrainAir(new MeshStandardMaterial({ color: 0x2f5563, roughness: 0.32 }), fog);
  const sea = new Mesh(new PlaneGeometry(42000, 42000).rotateX(-Math.PI / 2), waterMat);
  sea.position.set(8000 - O.x, -O.y - 0.02, 9000 - O.z); sea.name = 'sea'; group.add(sea);
  const lake = new Mesh(new CircleGeometry(1, 64).rotateX(-Math.PI / 2), waterMat);
  lake.scale.set(LAKE.rx, 1, LAKE.rz); lake.position.set(LAKE.x - O.x, LAKE.height - O.y, LAKE.z - O.z); group.add(lake);
  const riverPos: number[] = [], riverIndices: number[] = [];
  RIVER.forEach((p, i) => {
    const a = RIVER[Math.max(0, i - 1)]!, b = RIVER[Math.min(RIVER.length - 1, i + 1)]!, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const nx = -(b[1] - a[1]) / len, nz = (b[0] - a[0]) / len;
    for (const side of [-1, 1]) riverPos.push(p[0] + side * nx * 9 - O.x, p[2] - O.y, p[1] + side * nz * 9 - O.z);
    if (i) { const j = (i - 1) * 2; riverIndices.push(j, j + 1, j + 2, j + 1, j + 3, j + 2); }
  });
  const riverGeometry = new BufferGeometry(); riverGeometry.setAttribute('position', new BufferAttribute(new Float32Array(riverPos), 3)); riverGeometry.setIndex(riverIndices); riverGeometry.computeVertexNormals();
  const river = new Mesh(riverGeometry, waterMat); river.name = 'national-river'; group.add(river);
  const crater = new Mesh(new CircleGeometry(CRATER.radius * 0.62, 40).rotateX(-Math.PI / 2), terrainAir(new MeshStandardMaterial({ color: 0xbd471d, emissive: 0x6a1a08, roughness: 0.9 }), fog));
  crater.position.set(CRATER.x - O.x, CRATER.floor + 6 - O.y, CRATER.z - O.z); group.add(crater);
  const plume = createSmoke(Array.from({ length: 6 }, (_, i) => new Vector3(CRATER.x - O.x + i * 8, CRATER.floor + 30 - O.y, CRATER.z - O.z)), 8,
    { rise: 420, drift: [200, 70], size: [45, 180], speed: 0.018, opacity: 0.45, color: 0x403b38, lit: 0x403b38 });
  plume.frustumCulled = false; plume.name = 'volcano-plume'; group.add(plume);
  const plumeMat = plume.material as Material;

  // Far settlements: walls and roofs as BatchedMesh, lights as Points, smoke via createSmoke
  // In debug mode (?farDebug): bright magenta, unshaded, ignoring fog
  const wallMat = farDebug
    ? new MeshBasicMaterial({ color: 0xff00ff, fog: false })
    : terrainAir(new MeshStandardMaterial({ color: 0xe6e1d8, roughness: 0.65 }), fog);
  wallMat.name = 'far-settlement-walls';
  const roofMat = farDebug
    ? new MeshBasicMaterial({ color: 0xff00ff, fog: false })
    : terrainAir(new MeshStandardMaterial({ color: 0x24201e, roughness: 0.85 }), fog);
  roofMat.name = 'far-settlement-roofs';

  const totalMasses = FAR_SETTLEMENTS.reduce((sum, s) => sum + s.masses.length, 0);
  const wallBatch = new BatchedMesh(totalMasses, totalMasses * 24, totalMasses * 36, wallMat);
  wallBatch.name = 'far-settlement-walls-batch';
  wallBatch.frustumCulled = false;
  wallBatch.perObjectFrustumCulled = false;
  wallBatch.sortObjects = false;
  group.add(wallBatch);

  const roofBatch = new BatchedMesh(totalMasses, totalMasses * 18, totalMasses * 18, roofMat);
  roofBatch.name = 'far-settlement-roofs-batch';
  roofBatch.frustumCulled = false;
  roofBatch.perObjectFrustumCulled = false;
  roofBatch.sortObjects = false;
  group.add(roofBatch);

  const unitWallGeom = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const wallGeomId = wallBatch.addGeometry(unitWallGeom);
  unitWallGeom.dispose();

  const unitRoofGeom = createRoofPrismGeometry();
  const roofGeomId = roofBatch.addGeometry(unitRoofGeom);
  unitRoofGeom.dispose();

  const settlementInstances = new Map<string, { walls: number[]; roofs: number[] }>();
  const allLightPoints: Array<{ sId: string; pos: Point3 }> = [];
  const settlementSmoke = new Map<string, Mesh>();

  for (const s of FAR_SETTLEMENTS) {
    const sWalls: number[] = [];
    const sRoofs: number[] = [];
    for (const m of s.masses) {
      const pos = new Vector3(m.x - O.x, m.y - O.y, m.z - O.z);
      const rot = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), m.yaw);
      const scale = new Vector3(m.w, m.h, m.d);
      const wallMatrix = new Matrix4().compose(pos, rot, scale);
      const wInst = wallBatch.addInstance(wallGeomId);
      wallBatch.setMatrixAt(wInst, wallMatrix);
      sWalls.push(wInst);

      if (m.roof > 0) {
        const roofPos = new Vector3(0, m.h, 0).applyQuaternion(rot).add(pos);
        const roofScale = new Vector3(m.w, m.roof, m.d);
        const roofMatrix = new Matrix4().compose(roofPos, rot, roofScale);
        const rInst = roofBatch.addInstance(roofGeomId);
        roofBatch.setMatrixAt(rInst, roofMatrix);
        sRoofs.push(rInst);
      }
    }
    settlementInstances.set(s.id, { walls: sWalls, roofs: sRoofs });

    for (const pt of s.lights) {
      allLightPoints.push({ sId: s.id, pos: pt });
    }

    if (s.smoke.length > 0) {
      const sources = s.smoke.map(p => new Vector3(p.x - O.x, p.y - O.y, p.z - O.z));
      const smokeMesh = createSmoke(sources, 4, {
        rise: 65,
        drift: [15, 5],
        size: [6, 26],
        speed: 0.03,
        opacity: 0.55,
        color: 0x3d3936,
        lit: 0x6a3820,
      });
      smokeMesh.name = `far-smoke:${s.id}`;
      smokeMesh.frustumCulled = false;
      group.add(smokeMesh);
      settlementSmoke.set(s.id, smokeMesh);
    }
  }

  const lightPositions = new Float32Array(allLightPoints.length * 3);
  const originalLightY = new Float32Array(allLightPoints.length);
  allLightPoints.forEach((item, i) => {
    lightPositions[i * 3] = item.pos.x - O.x;
    lightPositions[i * 3 + 1] = item.pos.y - O.y;
    lightPositions[i * 3 + 2] = item.pos.z - O.z;
    originalLightY[i] = item.pos.y - O.y;
  });
  const lightsGeom = new BufferGeometry();
  lightsGeom.setAttribute('position', new BufferAttribute(lightPositions, 3));
  const lightsMat = new PointsMaterial({
    color: farDebug ? 0xffffff : 0xffb855,
    size: farDebug ? 24 : 7,
    sizeAttenuation: false,
    transparent: true,
    opacity: farDebug ? 1.0 : 0,
    depthWrite: false,
    depthTest: !farDebug,
    fog: false,
  });
  const nightPoints = new Points(lightsGeom, lightsMat);
  nightPoints.frustumCulled = false;
  nightPoints.name = 'far-settlement-lights';
  nightPoints.visible = farDebug;
  group.add(nightPoints);

  let tiles = 0, visible = 0, stopped = false;
  const stats = { calls: 0, triangles: 0 }, fixed = [sea, lake, river, crater, sky, wallBatch, roofBatch, nightPoints, ...settlementSmoke.values()];
  const fixedTriangles = fixed.reduce((sum, mesh) => sum + ((mesh as Mesh).geometry?.index?.count ?? (mesh as Mesh).geometry?.getAttribute('position')?.count ?? 0) / 3, 0);
  const tileTriangles: number[] = [];
  const bounds: Sphere[] = [], frustum = new Frustum(), projection = new Matrix4();
  const ready = (async () => {
    let slice = performance.now();
    for (let ix = -1; ix <= 6; ix++) for (let iz = -1; iz <= 6; iz++) {
      if (stopped) return;
      const gx = (ix + 0.5) * 3072, gz = (iz + 0.5) * 3072;
      // Conservative polygon intersection, including all land boundary tiles.
      if (!landCell(ix, iz, 3072)) continue;
      const nearGate = Math.hypot(gx - 7100, gz - 9000) < 8000;
      const step = low || !nearGate ? 64 : 32, count = 3072 / step, heights = new Float32Array((count + 1) ** 2);
      // A far tile's grid is coarser than the river, so it would bury the water; within one grid step of the river the
      // far land is held under the surface and the river ribbon shows.
      const far = (lx: number, lz: number): number => {
        const river = riverAt(lx + O.x, lz + O.z), h = height(lx, lz);
        return river.distance < step ? Math.min(h, river.water - O.y - 1.5) : h;
      };
      for (let x = 0; x <= count; x++) {
        for (let z = 0; z <= count; z++) heights[x * (count + 1) + z] = far(ix * 3072 + x * step - O.x, iz * 3072 + z * step - O.z);
        if (performance.now() - slice > 1.5) { await new Promise(resolve => setTimeout(resolve, 0)); slice = performance.now(); }
      }
      const field: Field = { width: 3072, depth: 3072, cx: gx - O.x, cz: gz - O.z, nx: count, nz: count, heights };
      const geometry = tileGeometry(field, 32, far);
      const positions = geometry.getAttribute('position'), oldIndices = geometry.index!, kept: number[] = [];
      for (let i = 0; i < oldIndices.count; i += 3) {
        const a = oldIndices.getX(i), b = oldIndices.getX(i + 1), c = oldIndices.getX(i + 2);
        if (Math.max(positions.getY(a), positions.getY(b), positions.getY(c)) >= -O.y) kept.push(a, b, c);
      }
      geometry.setIndex(kept); tileTriangles.push(kept.length / 3);
      bounds.push(geometry.boundingSphere!.clone().translate(new Vector3(field.cx, 0, field.cz)));
      const id = batch.addGeometry(geometry), instance = batch.addInstance(id);
      batch.setMatrixAt(instance, new Matrix4().makeTranslation(field.cx, 0, field.cz)); geometry.dispose(); tiles++;
      if (performance.now() - slice > 1.5) { await new Promise(resolve => setTimeout(resolve, 0)); slice = performance.now(); }
    }
  })();
  let farWallsShown = 0;
  let farRoofsShown = 0;

  const farStats = {
    get totalMasses() { return totalMasses; },
    get visibleWalls() { return farWallsShown; },
    get visibleRoofs() { return farRoofsShown; },
    get farEnabled() { return farEnabled; },
    get debug() { return farDebug; },
  };

  return {
    group,
    sky,
    ready,
    stats,
    farStats,
    setFarEnabled(enabled: boolean) {
      farEnabled = enabled;
      wallBatch.visible = enabled;
      roofBatch.visible = enabled;
      nightPoints.visible = enabled;
      for (const smoke of settlementSmoke.values()) smoke.visible = enabled;
    },
    get tiles() { return tiles; },
    get visible() { return visible; },
    update(camera, resident, isSettlementLoaded) {
    let count = 0;
    if (resident) for (const cells of resident) for (const cell of cells.values()) {
      if (count === reserved.length) break;
      reserved[count++]!.set(cell.ix * 256 - O.x, cell.iz * 256 - O.z, (cell.ix + 1) * 256 - O.x, (cell.iz + 1) * 256 - O.z);
    }
    residentCount = count; if (residentUniform) residentUniform.value = count;
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(projection);
    let triangles = 0;
    visible = 0; bounds.forEach((sphere, i) => {
      const shown = frustum.intersectsSphere(sphere); batch.setVisibleAt(i, shown);
      if (shown) { visible++; triangles += tileTriangles[i]!; }
    });

    // Update far settlements handover visibility
    farWallsShown = 0;
    farRoofsShown = 0;
    wallBatch.visible = farEnabled;
    roofBatch.visible = farEnabled;

    for (const s of FAR_SETTLEMENTS) {
      const loaded = isSettlementLoaded ? isSettlementLoaded(s.id) : false;
      const show = farEnabled && (farDebug || !loaded);
      const instances = settlementInstances.get(s.id);
      if (instances) {
        for (const inst of instances.walls) {
          wallBatch.setVisibleAt(inst, show);
          if (show) farWallsShown++;
        }
        for (const inst of instances.roofs) {
          roofBatch.setVisibleAt(inst, show);
          if (show) farRoofsShown++;
        }
      }
      const smoke = settlementSmoke.get(s.id);
      if (smoke) smoke.visible = show;
    }

    if (farDebug) {
      nightPoints.visible = farEnabled;
      lightsMat.opacity = 1.0;
      const posAttr = lightsGeom.getAttribute('position') as BufferAttribute;
      let changed = false;
      allLightPoints.forEach((_, i) => {
        if (posAttr.getY(i) !== originalLightY[i]!) {
          posAttr.setY(i, originalLightY[i]!);
          changed = true;
        }
      });
      if (changed) posAttr.needsUpdate = true;
    } else {
      const night = nightness.value;
      nightPoints.visible = farEnabled && night > 0.05;
      if (nightPoints.visible) {
        lightsMat.opacity = Math.min(1, night * 1.5);
        const posAttr = lightsGeom.getAttribute('position') as BufferAttribute;
        let changed = false;
        allLightPoints.forEach((item, i) => {
          const loaded = isSettlementLoaded ? isSettlementLoaded(item.sId) : false;
          const targetY = loaded ? -99999 : originalLightY[i]!;
          if (posAttr.getY(i) !== targetY) {
            posAttr.setY(i, targetY);
            changed = true;
          }
        });
        if (changed) posAttr.needsUpdate = true;
      }
    }

    let fixedCalls = 0;
    for (const mesh of fixed) {
      if (mesh.visible) fixedCalls++;
    }
    stats.calls = (visible ? 1 : 0) + fixedCalls + 1;
    stats.triangles = triangles + fixedTriangles + farWallsShown * 12 + farRoofsShown * 6;
  }, dispose() {
    stopped = true; batch.dispose(); farMaterial.dispose();
    group.removeFromParent();
    group.traverse(object => { const mesh = object as Mesh; if (mesh === batch) return; mesh.geometry?.dispose(); });
    waterMat.dispose(); (crater.material as Material).dispose(); plumeMat.dispose(); (sky.material as Material).dispose();
    wallBatch.dispose(); wallMat.dispose();
    roofBatch.dispose(); roofMat.dispose();
    lightsGeom.dispose(); lightsMat.dispose();
    for (const smoke of settlementSmoke.values()) {
      smoke.geometry?.dispose();
      (smoke.material as Material)?.dispose();
    }
  } };
}
