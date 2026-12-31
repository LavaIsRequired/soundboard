const test = require('node:test');
const assert = require('node:assert/strict');
const { page } = require('./helpers.js');

test('clamp keeps a value inside its limits', async () => {
  const { clamp } = await page('util.js');
  assert.deepEqual([clamp(5, 0, 3), clamp(-1, 0, 3), clamp(2, 0, 3)], [3, 0, 2]);
});

test('clock times survive being shown and typed back', async () => {
  const { formatValue, parseValue } = await page('util.js');
  assert.equal(formatValue(62.5, 'clock'), '1:02.500');
  for (const t of [0, 0.25, 59.999, 62.5, 754.125]) assert.ok(Math.abs(parseValue(formatValue(t, 'clock'), 'clock') - t) < 0.0011, `${t}`);
});

test('file names lose the characters Windows forbids', async () => {
  const { safeFileName } = await page('util.js');
  assert.doesNotMatch(safeFileName('a<b>c:d"e/f\\g|h?i*j'), /[<>:"/\\|?*]/);
});

test('rounding never shows a full minute, second or megabyte as the smaller unit', async () => {
  const { formatBytes, formatTime } = await page('util.js');
  assert.deepEqual([59.9, 59.97, 60].map(formatTime), ['59.9s', '1:00', '1:00']);
  assert.deepEqual([1023.99 * 1024, 1023.99 * 1024 ** 2].map(formatBytes), ['1.0 MB', '1.00 GB']);
});
