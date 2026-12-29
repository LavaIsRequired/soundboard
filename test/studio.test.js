const test = require('node:test');
const assert = require('node:assert/strict');
const { page } = require('./helpers.js');

const clip = (more = {}) => ({ id: 'c', fileId: 'f', name: 'Clip', start: 1, offset: 0, length: 2, duration: 2, speed: 1, reverse: false, gain: 0, fadeIn: 0, fadeOut: 0, points: [], ...more });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('trimming both ends in, then all the way out, brings the whole clip back', async () => {
  const { trimClip } = await page('studio.js');
  for (const reverse of [false, true]) {
    const c = clip({ reverse });
    trimClip(c, 'left', 1.5); trimClip(c, 'right', 2.2);
    near(c.start, 1.5); near(c.length, 0.7);
    trimClip(c, 'left', 0); trimClip(c, 'right', 99);
    near(c.start, 1); near(c.offset, 0); near(c.length, 2);
  }
});

test('a moment on the timeline maps to the audio and back', async () => {
  const { toSource, fromSource } = await page('studio.js');
  for (const c of [clip(), clip({ speed: 1.5, offset: 0.2, length: 1 }), clip({ reverse: true, speed: 0.5, length: 3 })]) for (const x of [0, 0.3, 0.9]) near(fromSource(c, toSource(c, x)), x);
});

test('volume curves are straight between points and level outside them', async () => {
  const { curveAt } = await page('studio.js');
  const points = [{ t: 1, v: 1 }, { t: 2, v: 0 }];
  assert.deepEqual([0, 1, 1.5, 2, 9].map((t) => curveAt(points, t)), [1, 1, 0.5, 0, 0]);
  assert.equal(curveAt([], 1), 1);
});

test('beat grids follow the tempo', async () => {
  const { gridOf } = await page('studio.js');
  assert.deepEqual(['off', 'clips', 'bar', 'beat', 'half', 'quarter'].map((snap) => gridOf({ bpm: 120, snap })), [0, 0, 2, 0.5, 0.25, 0.125]);
});
