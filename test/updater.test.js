const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const { generateKeyPairSync, sign } = require('node:crypto');
const { main } = require('./helpers.js');

const { trusted, newer } = main('updater.js', { app: { getPath: () => os.tmpdir(), getVersion: () => '1.0.0', isPackaged: false } });
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const file = (name) => ({ name, size: 10, sha256: 'a'.repeat(64) });
function list(version = '2.0.0') {
  const files = { portable: file('Soundboard.exe'), setup: file('Soundboard-Setup.exe') };
  return { version, files, sig: sign(null, Buffer.from(JSON.stringify({ version, files })), privateKey).toString('base64') };
}
const read = (r) => trusted(JSON.stringify(r), key);

test('a signed release is accepted', () => assert.equal(read(list()).version, '2.0.0'));
test('anything changed after signing is refused', () => {
  assert.equal(read({ ...list(), version: '3.0.0' }), null);
  assert.equal(read({ ...list(), sig: undefined }), null);
  const swapped = list();
  for (const f of Object.values(swapped.files)) f.sha256 = 'b'.repeat(64);
  assert.equal(read(swapped), null);
});
test('a release signed with another key is refused', () => assert.equal(trusted(JSON.stringify(list())), null));
test('versions compare by number, not by letter', () => {
  assert.deepEqual([newer('1.10.0', '1.9.9'), newer('1.5.0', '1.5.0'), newer('1.4.9', '1.5.0')], [true, false, false]);
});
