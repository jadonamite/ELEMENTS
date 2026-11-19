import test from 'node:test';
import assert from 'node:assert/strict';
import { FAR_SETTLEMENTS, farSettlement } from '../src/world/ignis/far-settlements.js';
import { groundHeight } from '../src/world/ignis/ground.js';

test('far settlements: exports all nine settlements and provides farSettlement lookup', () => {
  assert.equal(FAR_SETTLEMENTS.length, 9, 'must have exactly nine far settlements');

  const expectedIds = [
    'ignis:settlement:sindr',
    'ignis:settlement:cinderpit',
    'ignis:settlement:pinewatch',
    'ignis:settlement:crown-lake',
    'ignis:settlement:terrace-village',
    'ignis:settlement:salt-quay',
    'ignis:settlement:march-station',
    'ignis:settlement:east-border-fort',
    'mine-hamlet',
  ];

  for (const id of expectedIds) {
    const s = farSettlement(id);
    assert.ok(s, `farSettlement should find ${id}`);
    assert.ok(s.masses.length > 0, `${id} should have building masses`);
    assert.ok(s.lights.length > 0, `${id} should have night light points`);
    assert.ok(s.smoke.length > 0, `${id} should have smoke points`);

    const shortId = id.replace(/^ignis:(settlement|rockhouse):/, '');
    const sShort = farSettlement(shortId);
    assert.equal(sShort?.id, s.id, `farSettlement should find by short id ${shortId}`);
  }
});

test('far settlements: every mass is finite, stands on groundHeight within 0.5 m, and lies inside reach', () => {
  let totalMasses = 0;

  for (const s of FAR_SETTLEMENTS) {
    assert.ok(s.reach > 0, `${s.name} reach must be positive`);
    assert.ok(Number.isFinite(s.anchor.x) && Number.isFinite(s.anchor.z), `${s.name} anchor must be finite`);

    for (const m of s.masses) {
      totalMasses++;
      // 1. All fields finite
      for (const [k, v] of Object.entries(m)) {
        assert.ok(Number.isFinite(v), `${s.name} mass field ${k} must be finite: ${v}`);
      }

      // 2. Dimensions positive
      assert.ok(m.w > 0, `${s.name} mass width must be positive: ${m.w}`);
      assert.ok(m.d > 0, `${s.name} mass depth must be positive: ${m.d}`);
      assert.ok(m.h > 0, `${s.name} mass height must be positive: ${m.h}`);
      assert.ok(m.roof >= 0, `${s.name} mass roof must be non-negative: ${m.roof}`);

      // 3. Stands on groundHeight within 0.5 m at footprint centre
      const gh = groundHeight(m.x, m.z);
      const diff = Math.abs(m.y - gh);
      assert.ok(
        diff <= 0.5,
        `${s.name} mass at (${m.x.toFixed(1)}, ${m.z.toFixed(1)}) stands at y=${m.y.toFixed(2)}, groundHeight=${gh.toFixed(2)} (diff=${diff.toFixed(3)} m > 0.5 m)`,
      );

      // 4. Lies inside its settlement's reach
      const dist = Math.hypot(m.x - s.anchor.x, m.z - s.anchor.z);
      assert.ok(
        dist <= s.reach + 0.1,
        `${s.name} mass at (${m.x.toFixed(1)}, ${m.z.toFixed(1)}) is ${dist.toFixed(1)} m from anchor (${s.anchor.x}, ${s.anchor.z}), reach=${s.reach} m`,
      );
    }

    // 5. Check lights and smoke points
    for (const pt of s.lights) {
      assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z), `${s.name} light point must be finite`);
      const dist = Math.hypot(pt.x - s.anchor.x, pt.z - s.anchor.z);
      assert.ok(dist <= s.reach + 10, `${s.name} light point is within reach envelope`);
    }

    for (const pt of s.smoke) {
      assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z), `${s.name} smoke point must be finite`);
      const dist = Math.hypot(pt.x - s.anchor.x, pt.z - s.anchor.z);
      assert.ok(dist <= s.reach + 10, `${s.name} smoke point is within reach envelope`);
    }
  }

  assert.ok(totalMasses >= 50, `must have substantive far building masses across the nation (got ${totalMasses})`);
});
