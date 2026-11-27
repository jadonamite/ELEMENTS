import assert from 'node:assert/strict';
import test from 'node:test';
import { checkBuildingSite, footprintsOverlap, type BuildingSite } from '../src/world/ignis/building-sites.js';
import { groundHeight, riverAt } from '../src/world/ignis/ground.js';
import { shapedLand, TERRACE_STEP } from '../src/world/ignis/land-form.js';
import { checkSettlementSite, laneDistance, roadClear, SETTLEMENT_SITES, SETTLEMENT_SITE_PLANS } from '../src/world/ignis/site-check.js';
import { laneAt, laneLength, PINEWATCH, SHRINE_PAD, TERRACE_VILLAGE } from '../src/world/ignis/settlement-sites.js';
import { SETTLEMENT_PRECINCTS } from '../src/world/ignis/settlements.js';
import { SHRINES } from '../src/net/places.js';

const ctx = { groundAt: groundHeight, roadClear, neighbours: SETTLEMENT_SITES, laneDistance };

test('Terrace village holds 36 buildings and Pinewatch 26, with their works and repair rooms', () => {
  assert.equal(TERRACE_VILLAGE.sites.length, 36);
  assert.equal(PINEWATCH.sites.length, 26);
  assert.ok(TERRACE_VILLAGE.fields.length >= 6);
  assert.deepEqual(PINEWATCH.sites.filter(s => s.kind === 'works').map(s => s.variant).sort((a, b) => a - b), [7, 8, 10], 'sawmill, timber yard and repair room');
});

test('every authored site passes the one building check', () => {
  for (const site of SETTLEMENT_SITES) {
    const verdict = checkSettlementSite(site);
    assert.ok(verdict.ok, `${site.id}: ${verdict.ok ? '' : verdict.reason}`);
  }
});

test('the building check refuses each kind of fault', () => {
  const good = TERRACE_VILLAGE.sites[0]!;
  const refused = (site: BuildingSite, neighbours: readonly BuildingSite[] = []): string => {
    const verdict = checkBuildingSite(site, { ...ctx, neighbours });
    assert.equal(verdict.ok, false, `${JSON.stringify(site)} should be refused`);
    return verdict.ok ? '' : verdict.reason;
  };
  // Turned the wrong way, the door faces away from the lane and lands on nothing.
  assert.match(refused({ ...good, yaw: good.yaw + Math.PI }), /lane/);
  assert.match(refused({ ...good, yaw: -good.yaw }), /lane|landing|overlaps/);
  refused({ ...good, landing: good.landing - 1.5 });
  assert.match(refused({ ...good, x: Number.NaN }), /non-finite/);
  assert.match(refused({ ...good, id: 'twin', x: good.x + 1 }, [good]), /overlaps/);
  const road = SETTLEMENT_PRECINCTS.find(p => p.name === 'Terrace village')!;
  // The arriving road ends on the precinct centre.
  assert.match(refused({ ...good, x: road.x, z: road.z, sill: groundHeight(road.x, road.z) + 0.3, landing: groundHeight(road.x, road.z) }), /road|landing|door/);
});

test('each plan is its own street plan, not the old shared north-south cross', () => {
  for (const plan of SETTLEMENT_SITE_PLANS) {
    const street = plan.lanes[0]!, a = laneAt(street, 0), b = laneAt(street, laneLength(street));
    const bearing = Math.abs(Math.atan2(b.x - a.x, b.z - a.z));
    assert.ok(bearing > 0.2 && Math.abs(bearing - Math.PI) > 0.2, `${plan.name} street is not north-south`);
    assert.ok(plan.lanes.length >= 3, `${plan.name} has its own lanes`);
  }
});

test('no lane, path, field or building reaches into the river bed or banks', () => {
  for (const plan of SETTLEMENT_SITE_PLANS) {
    for (const lane of [...plan.lanes, ...plan.fieldPaths]) {
      for (let s = 0; s <= laneLength(lane); s += 2) { const p = laneAt(lane, s); assert.ok(riverAt(p.x, p.z).distance > 90, `${lane.id} at ${s} m`); }
    }
    for (const f of plan.fields) assert.ok(riverAt(f.x, f.z).distance > 90 + Math.hypot(f.w, f.d) / 2, f.id);
    for (const s of plan.sites) assert.ok(riverAt(s.x, s.z).distance > 90 + Math.hypot(s.w, s.d) / 2, s.id);
  }
});

test('each field levels a terrace band the land already holds', () => {
  for (const f of TERRACE_VILLAGE.fields) {
    assert.ok(Math.abs(f.level / TERRACE_STEP - Math.round(f.level / TERRACE_STEP)) < 1e-9, `${f.id} level is a terrace step`);
    const c = Math.cos(f.yaw), s = Math.sin(f.yaw);
    for (let i = -1; i <= 1; i += 0.25) for (let j = -1; j <= 1; j += 0.25) {
      const lx = i * f.w / 2, lz = j * f.d / 2;
      assert.ok(Math.abs(shapedLand(f.x + lx * c + lz * s, f.z - lx * s + lz * c).height - f.level) <= 0.15, f.id);
    }
  }
});

test('the ground across both settlements is continuous, finite and walkable at 1 m', () => {
  for (const plan of SETTLEMENT_SITE_PLANS) {
    const r = plan.reach + 40;
    for (let a = -r; a <= r; a += 20) for (const dir of [0, 1]) {
      let prev: number | null = null;
      for (let t = -r; t <= r; t += 1) {
        const x = plan.x + (dir ? a : t), z = plan.z + (dir ? t : a), h = groundHeight(x, z);
        assert.ok(Number.isFinite(h), `${plan.name} ground at ${x},${z}`);
        if (prev !== null) assert.ok(Math.abs(h - prev) <= 0.5, `${plan.name} step ${Math.abs(h - prev).toFixed(2)} m at ${x},${z}`);
        prev = h;
      }
    }
  }
});

test('planned precincts take their houses and reach from their site lists', () => {
  for (const plan of SETTLEMENT_SITE_PLANS) {
    const place = SETTLEMENT_PRECINCTS.find(p => p.id === plan.id)!;
    assert.equal(place.contentReach, plan.reach);
    assert.equal(place.houses.length, plan.sites.filter(s => s.kind === 'house' || s.kind === 'shop').length);
    for (const h of place.houses) assert.ok(plan.sites.some(s => s.id === h.site && Math.abs(s.x - place.x - h.x) < 1e-9));
  }
});

test('every planned shrine ring is level within 5 cm and clear of every footprint', () => {
  for (const plan of SETTLEMENT_SITE_PLANS) {
    const { x, z } = plan.shrine;
    let lo = Infinity, hi = -Infinity;
    for (let a = 0; a < 32; a++) for (const r of [0, 1, 2, 3]) {
      const h = groundHeight(x + Math.cos(a * Math.PI / 16) * r, z + Math.sin(a * Math.PI / 16) * r);
      lo = Math.min(lo, h); hi = Math.max(hi, h);
    }
    assert.ok(hi - lo <= 0.05, `${plan.name} shrine ring spread ${(hi - lo).toFixed(3)} m`);
    const pad = { x, z, yaw: plan.repair.yaw, w: SHRINE_PAD, d: SHRINE_PAD };
    for (const site of plan.sites) if (site.id !== plan.repair.id) assert.ok(!footprintsOverlap(pad, site), `${plan.name} shrine on ${site.id}`);
    const shrine = SHRINES.find(s => s.precinct === plan.id)!;
    assert.ok(Math.hypot(shrine.x - x, shrine.z - z) < 1e-9 && Math.abs(shrine.y - plan.repair.landing) < 1e-9, `${plan.name} server shrine`);
  }
});
