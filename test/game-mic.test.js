// Turning Game mic on and off, against a made-up list of Windows sound devices.
const test = require('node:test');
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { main } = require('./helpers.js');

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'soundboard-test-'));
const devices = [
  ['output', 'so', 'Speakers (Steam Streaming Microphone)'],
  ['input', 'si', 'Microphone (Steam Streaming Microphone)'],
  ['input', 'cam', 'Microphone (USB CAMERA)'],
  ['input', 'oc', 'Headset Microphone (Oculus Virtual Audio Device)'],
];
let roles; // which device Windows uses as default, for each of its three purposes
cp.execFile = (_program, args, _options, done) => {
  const i = args.indexOf('-Ids');
  if (i > 0) args[i + 1].split('|').forEach((id, role) => { if (id) roles[role] = id; });
  done(null, JSON.stringify(devices.map(([flow, id, name]) => ({ flow, id, name, roles: [0, 1, 2].filter((r) => roles[r] === id) }))), '');
};
const mic = main('game-mic.js', { app: { getPath: () => folder }, shell: {} });
test.after(() => fs.rmSync(folder, { recursive: true, force: true }));

test('it takes over the default microphone and gives it back', async () => {
  roles = ['cam', 'cam', 'oc'];
  let r = await mic.enable();
  assert.deepEqual(roles, ['si', 'si', 'si']);
  assert.equal(r.realMic, 'Microphone (USB CAMERA)');
  r = await mic.enable(); // opened again after a crash
  assert.equal(r.realMic, 'Microphone (USB CAMERA)');
  await mic.disable();
  assert.deepEqual(roles, ['cam', 'cam', 'oc']);
  assert.ok(!mic.isActive());
});

test('a default you change yourself is left alone', async () => {
  await mic.enable();
  roles[2] = 'cam';
  await mic.disable();
  assert.deepEqual(roles, ['cam', 'cam', 'cam']);
});

test('a headset plugged in meanwhile becomes your microphone', async () => {
  roles = ['cam', 'cam', 'oc'];
  await mic.enable();
  devices.push(['input', 'hs', 'Microphone (New Headset)']);
  roles = ['hs', 'hs', 'hs'];
  const r = await mic.keep();
  assert.deepEqual(roles, ['si', 'si', 'si']);
  assert.equal(r.realMic, 'Microphone (New Headset)');
  assert.equal((await mic.keep()).changed, false);
  await mic.disable();
  assert.deepEqual(roles, ['hs', 'hs', 'hs']);
  devices.pop();
});

test('it stops fighting another program over the default', async () => {
  await mic.enable();
  let r;
  for (let i = 0; i < 9; i++) { roles[0] = 'cam'; r = await mic.keep(); }
  assert.ok(r.contested);
  roles = ['si', 'si', 'si'];
  await mic.disable();
});

test('turning it off during a check still gives the microphone back', async () => {
  roles = ['cam', 'cam', 'oc'];
  await mic.enable();
  roles[0] = 'cam';
  await Promise.all([mic.keep(), mic.disable()]);
  assert.ok(!roles.includes('si'));
  assert.ok(!mic.isActive());
});

test('nothing changes without a virtual microphone', async () => {
  devices.splice(0, 2);
  assert.equal((await mic.enable()).cable, null);
  assert.ok(!mic.isActive());
});
