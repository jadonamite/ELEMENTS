import assert from 'node:assert/strict';
import test from 'node:test';
import { ResolutionGovernor } from '../src/env/resolution.ts';

/** A governor on a screen of `dpr`, with a fake clock, a memory store, and frames whose interval depends on the ratio. */
function rig({ dpr = 2, store = new Map(), costAt = () => 16.7 } = {}) {
  const applied = [];
  const memory = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const g = new ResolutionGovernor((ratio, w, h) => applied.push([ratio, w, h]), { deviceRatio: () => dpr, store: memory, targetFps: 60 });
  let now = 0;
  g.resize(1512, 812, now);
  return {
    g, applied, store,
    /** Runs `ms` of frames; each frame's interval comes from costAt(ratio), at least one display interval. */
    run(ms) { const end = now + ms; while (now < end) { now += costAt(g.ratio); g.tick(now); } },
    /** One gap with no frame drawn (a stall, a hidden tab). */
    gap(ms) { now += ms; g.tick(now); },
    at: () => now,
  };
}

test('on a 60 Hz screen that keeps up, it climbs to the screen ratio even though vsync never shows a fast frame', () => {
  const r = rig({ costAt: () => 1000 / 60 });
  assert.equal(r.g.ratio, 1);
  r.run(20_000);
  assert.equal(r.g.ratio, 2);
  assert.equal(r.store.get('elements_pixel_ratio'), '2');
});

test('a ratio that cannot keep up is left, remembered, and retried only after a doubling wait', () => {
  // Keeps 60 fps up to 1.5; at 1.75 and above frames take two display intervals.
  const r = rig({ costAt: ratio => (ratio > 1.5 ? 2000 / 60 : 1000 / 60) });
  r.run(10_000);
  assert.equal(r.g.ratio, 1.5);
  // Count probes of 1.75 over ten minutes: 30 s, 60 s, 120 s, 240 s waits, so at most 5, never every window.
  let probes = 0; let was = r.g.ratio;
  const end = r.at() + 600_000;
  while (r.at() < end) { r.run(100); if (r.g.ratio > 1.5 && was === 1.5) probes++; was = r.g.ratio; }
  assert.ok(probes >= 2 && probes <= 5, `probes ${probes}`);
  assert.equal(r.g.ratio, 1.5);
});

test('a failed probe ends early: the slow ratio does not run a whole window', () => {
  const r = rig({ costAt: ratio => (ratio > 1 ? 50 : 1000 / 60) });
  // Time spent at 1.25 on the first probe: settle (750 ms) plus about 7 late frames, far less than 60 frames at 50 ms (3 s).
  let start = -1, end = -1;
  while (end < 0 && r.at() < 10_000) { r.run(10); if (r.g.ratio > 1 && start < 0) start = r.at(); if (r.g.ratio === 1 && start >= 0) end = r.at(); }
  assert.ok(start >= 0 && end >= 0, 'probed and came back');
  assert.ok(end - start < 1_500, `at 1.25 for ${end - start} ms`);
});

test('hitches (loading, a hidden tab) are not judged as slow frames', () => {
  const r = rig({ costAt: () => 1000 / 60 });
  r.run(20_000);
  assert.equal(r.g.ratio, 2);
  // One 2 s stall and a few 300 ms gaps: the ratio stays.
  for (const ms of [2000, 300, 300, 300]) { r.gap(ms); r.run(100); }
  r.run(5_000);
  assert.equal(r.g.ratio, 2);
});

test('on a 120 Hz screen, frames at 60 fps are on budget, not late', () => {
  // The display shows 8.3 ms frames at low ratio; at 1.5 frames alternate 8.3 and 16.7, at 2 they take 25.
  const r = rig({ costAt: ratio => (ratio >= 1.75 ? 25 : ratio >= 1.5 ? 12.5 : 1000 / 120) });
  r.run(15_000);
  assert.equal(r.g.ratio, 1.5);
});

test('on a 120 Hz screen, a ratio averaging 55 fps in 8, 17 and 25 ms frames is too slow, though few frames are late', () => {
  // At 1.75: a repeating mix of 8.3, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 25 ms: mean 17.5 ms (57 fps), 10 % late.
  const mix = [8.3, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 25, 25, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 8.3];
  let i = 0;
  const r = rig({ costAt: ratio => (ratio >= 1.75 ? mix[i++ % mix.length] + 1.0 : 1000 / 60) });
  r.run(30_000);
  assert.equal(r.g.ratio, 1.5);
});

test('the next visit starts at the ratio that last kept up, never above the screen', () => {
  const store = new Map([['elements_pixel_ratio', '1.75']]);
  assert.equal(rig({ store }).g.ratio, 1.75);
  assert.equal(rig({ store, dpr: 1 }).g.ratio, 1);
  assert.equal(rig({ store: new Map([['elements_pixel_ratio', 'junk']]) }).g.ratio, 1);
});

test('resize hands the new size to apply at the current ratio', () => {
  const r = rig();
  r.g.resize(800, 600, r.at());
  assert.deepEqual(r.applied.at(-1), [1, 800, 600]);
});
