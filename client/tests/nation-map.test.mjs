import assert from 'node:assert/strict';
import test from 'node:test';
import { mapPercent, nationMapMarkup, paintNationMap } from '../src/ui/nation-map.ts';
import { SHRINES } from '../../shared/src/net/places.ts';
import { NATIONAL_ROUTES } from '../../shared/src/world/ignis/routes.ts';
import { IGNIS } from '../../shared/src/world/ignis/coordinates.ts';

/** A 3 by 1 bake: flat dry ground, a sea cell, and a lava cell. */
const bake = (heights = [10, 10, 10]) => ({
  step: 16, nx: 3, nz: 1,
  rgba: new Uint8Array([100, 100, 100, 0, 100, 100, 100, 0, 100, 100, 100, 255]),
  heights: new Float32Array(heights),
  water: new Uint8Array([0, 2, 0]),
});

test('Nation map paint: ground keeps the bake colour, sea and lava take their own', () => {
  const out = new Uint8ClampedArray(12);
  paintNationMap({ ...bake(), water: new Uint8Array([0, 0, 0]) }, out);
  assert.deepEqual([...out.slice(0, 4)], [100, 100, 100, 255], 'flat ground: the bake colour, unshaded');
  assert.deepEqual([...out.slice(8, 11)], [255, 110, 30], 'full glow: open lava');
  paintNationMap(bake(), out);
  assert.deepEqual([...out.slice(4, 7)], [150, 180, 190], 'water beside dry land: shore');
});

test('Nation map paint: a slope facing the north-west light is brighter than one facing away', () => {
  const lit = new Uint8ClampedArray(12), dark = new Uint8ClampedArray(12);
  const dry = { water: new Uint8Array([0, 0, 0]) };
  paintNationMap({ ...bake([30, 20, 10]), ...dry }, lit);
  paintNationMap({ ...bake([10, 20, 30]), ...dry }, dark);
  assert.ok(lit[4] > 100 && dark[4] < 100, `${lit[4]} vs ${dark[4]}`);
});

test('Nation map: every shrine has a pin where it stands, every road a path', () => {
  const html = nationMapMarkup();
  for (const s of SHRINES) {
    const at = mapPercent(s.x, s.z);
    assert.ok(html.includes(`data-shrine="${s.id}" style="left:${at.left}%;top:${at.top}%"`), s.id);
  }
  assert.equal(html.match(/<path class="nation-road /g)?.length, NATIONAL_ROUTES.length);
  assert.deepEqual(mapPercent(IGNIS.width / 2, IGNIS.depth), { left: 50, top: 100 });
});
