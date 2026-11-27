import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldPlayOnline } from '../src/auth/server-api.js';

test('shouldPlayOnline: defaults to online when signed in and game server exists', () => {
  const params = new URLSearchParams('element=IGNIS&town');
  const token = 'dev:testplayer';
  assert.equal(shouldPlayOnline(params, token), true);
});

test('shouldPlayOnline: ?offline flag forces offline play even when signed in', () => {
  const params = new URLSearchParams('element=IGNIS&town&offline');
  const token = 'dev:testplayer';
  assert.equal(shouldPlayOnline(params, token), false);
});

test('shouldPlayOnline: guest / unauthenticated player stays offline by default', () => {
  const params = new URLSearchParams('element=IGNIS&town');
  const token = null;
  assert.equal(shouldPlayOnline(params, token), false);
});

test('shouldPlayOnline: ?online forces online play even without token', () => {
  const params = new URLSearchParams('element=IGNIS&town&online');
  const token = null;
  assert.equal(shouldPlayOnline(params, token), true);
});

test('shouldPlayOnline: ?offline overrides ?online', () => {
  const params = new URLSearchParams('online&offline');
  const token = 'dev:testplayer';
  assert.equal(shouldPlayOnline(params, token), false);
});
