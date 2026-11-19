import { IGNIS } from '../../../shared/src/world/ignis/coordinates.js';
import { NATIONAL_ROUTES } from '../../../shared/src/world/ignis/routes.js';
import { SETTLEMENTS } from '../../../shared/src/world/ignis/settlements.js';
import { SHRINES } from '../../../shared/src/net/places.js';
import type { LandImage } from '../world/land-map.js';

/** Where a nation-global point sits on the map, as percentages of its width and height. */
export const mapPercent = (x: number, z: number): { left: number; top: number } =>
  ({ left: (x / IGNIS.width) * 100, top: (z / IGNIS.depth) * 100 });

const SEA = [26, 58, 86] as const;
const INLAND = [46, 104, 136] as const;
const SHORE = [150, 180, 190] as const;
const LAVA = [255, 110, 30] as const;

/**
 * Paints the map from the nation's baked ground: its own colours, lit from the north-west by the same heights,
 * water over it, open lava glowing. `out` is RGBA, nx by nz.
 */
export function paintNationMap(image: LandImage, out: Uint8ClampedArray): void {
  const { nx, nz, step, rgba, heights, water } = image;
  const h = (i: number, j: number): number => heights[Math.min(nz - 1, Math.max(0, j)) * nx + Math.min(nx - 1, Math.max(0, i))]!;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, o = k * 4, wet = water[k]!;
    let r: number, g: number, b: number;
    if (wet) {
      const shore = (i > 0 && !water[k - 1]) || (i < nx - 1 && !water[k + 1]) || (j > 0 && !water[k - nx]) || (j < nz - 1 && !water[k + nx]);
      [r, g, b] = shore ? SHORE : wet === 2 ? SEA : INLAND;
    } else {
      const sx = (h(i + 1, j) - h(i - 1, j)) / (2 * step), sz = (h(i, j + 1) - h(i, j - 1)) / (2 * step);
      const shade = Math.max(0.42, Math.min(1.3, 1 - (sx + sz) * 1.5));
      const glow = rgba[o + 3]! / 255;
      r = rgba[o]! * shade * (1 - glow) + LAVA[0] * glow;
      g = rgba[o + 1]! * shade * (1 - glow) + LAVA[1] * glow;
      b = rgba[o + 2]! * shade * (1 - glow) + LAVA[2] * glow;
    }
    out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255;
  }
}

/** Each national road as an SVG path in nation metres, thinned to a point every ~40 m. */
function roadPaths(): string {
  return NATIONAL_ROUTES.map(road => {
    let last: { x: number; z: number } | null = null, d = '';
    road.points.forEach((p, n) => {
      if (last && n < road.points.length - 1 && Math.hypot(p.x - last.x, p.z - last.z) < 40) return;
      d += `${d ? 'L' : 'M'}${Math.round(p.x)} ${Math.round(p.z)}`;
      last = p;
    });
    return `<path class="nation-road is-${road.kind}" d="${d}" />`;
  }).join('');
}

/** The map of IGNIS to scale: a painted canvas, roads, places, shrine pins, the player and their drop. */
export function nationMapMarkup(): string {
  return `
    <div class="nation-map" style="aspect-ratio: ${IGNIS.width} / ${IGNIS.depth}">
      <canvas class="nation-ground" aria-hidden="true"></canvas>
      <p class="nation-pending">Charting Ignis</p>
      <svg class="nation-roads" viewBox="0 0 ${IGNIS.width} ${IGNIS.depth}" preserveAspectRatio="none" aria-hidden="true">${roadPaths()}</svg>
      ${SETTLEMENTS.map(s => {
        const at = mapPercent(s.x, s.z);
        return `<span class="nation-place${s.name === 'Sindr' ? ' is-town' : ''}" style="left:${at.left}%;top:${at.top}%">${s.name}</span>`;
      }).join('')}
      ${SHRINES.map(s => {
        const at = mapPercent(s.x, s.z);
        return `<button type="button" class="nation-shrine" data-shrine="${s.id}" style="left:${at.left}%;top:${at.top}%" aria-label="${s.name}"><span aria-hidden="true"></span></button>`;
      }).join('')}
      <span class="nation-drop" hidden aria-hidden="true"></span>
      <span class="nation-you" hidden role="img" aria-label="You are here"></span>
    </div>`;
}
