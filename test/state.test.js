const test = require('node:test');
const assert = require('node:assert/strict');
const { page } = require('./helpers.js');

test('a damaged project becomes a usable one', async () => {
  const { normalizeMix } = await page('state.js');
  const mix = normalizeMix({ name: 5, bpm: 'fast', snap: 'nonsense', tracks: 'none' });
  assert.equal(mix.name, 'My mix');
  assert.equal(mix.bpm, 120);
  assert.equal(mix.snap, 'clips');
  assert.equal(mix.tracks.length, 2);
});

test('a project never has more than 32 tracks', async () => {
  const { normalizeMix } = await page('state.js');
  assert.equal(normalizeMix({ tracks: Array.from({ length: 50 }, () => ({})) }).tracks.length, 32);
});

test('files used by boards and by the Studio are both kept', async () => {
  const { filesUsed } = await page('state.js');
  const state = { profiles: [{ pads: [{ fileId: 'a', image: 'pic' }, { fileId: 'a' }] }], mixes: [{ tracks: [{ clips: [{ fileId: 'b' }] }] }] };
  assert.deepEqual(filesUsed(state).sort(), ['a', 'b', 'pic']);
});
