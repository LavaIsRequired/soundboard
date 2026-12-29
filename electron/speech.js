// Text to speech with the voices built into Windows. Runs speak.ps1; nothing goes online.
const { app } = require('electron');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const SCRIPT = path.join(__dirname, 'speak.ps1').replace('app.asar', 'app.asar.unpacked');
const PS = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe');
const run = (args, env) => new Promise((ok, no) => {
  execFile(PS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, ...args], { windowsHide: true, timeout: 60000, encoding: 'utf8', env: { ...process.env, ...env } },
    (e, out) => (e ? no(new Error('Windows could not speak that.')) : ok(out)));
});
let voices = null;
const listVoices = () => { voices ??= run(['-Action', 'voices']).then(JSON.parse); voices.catch(() => { voices = null; }); return voices; };
async function speak({ text, voice, rate }) {
  const file = path.join(app.getPath('temp'), `soundboard-${randomUUID()}.wav`);
  try {
    await run(['-Action', 'speak', '-Out', file], { SB_TEXT: String(text).slice(0, 2000), SB_VOICE: String(voice ?? ''), SB_RATE: String(Math.min(3, Math.max(0.5, +rate || 1))) });
    return await fs.readFile(file);
  } finally { fs.rm(file, { force: true }).catch(() => {}); }
}
module.exports = { listVoices, speak };
