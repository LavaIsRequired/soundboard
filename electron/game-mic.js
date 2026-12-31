// "Game mic": makes a virtual cable the Windows default microphone while the app
// runs, then puts the previous microphones back.
const { app, shell } = require('electron');
const { execFile, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const SCRIPT = path.join(__dirname, 'audio-devices.ps1').replace('app.asar', 'app.asar.unpacked'); // PowerShell can't read inside the archive
const PS = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe');
const DRIVER_PAGE = 'https://vb-audio.com/Cable/';
const DRIVER_ZIP = 'https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack46.zip';

// Virtual devices whose "speaker" side feeds a "microphone" side. Best first.
const CABLES = [
  { label: 'VB-CABLE', output: /^CABLE Input .*VB-Audio/i, input: /^CABLE Output .*VB-Audio/i },
  { label: 'Steam virtual microphone', output: /Steam Streaming Microphone/i, input: /Steam Streaming Microphone/i },
];

const stateFile = () => path.join(app.getPath('userData'), 'game-mic.json');
const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return null; } };
const writeState = (s) => (s ? fs.writeFileSync(stateFile(), JSON.stringify(s)) : fs.rmSync(stateFile(), { force: true }));

const psArgs = (args) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, ...args];
let queue = Promise.resolve();
function endpoints(...args) {
  const run = () => new Promise((resolve, reject) => {
    execFile(PS, psArgs(args), { windowsHide: true, timeout: 20000, encoding: 'utf8' }, (err, out, stderr) => {
      if (err) return reject(new Error(stderr.trim().split('\n')[0] || err.message));
      try { resolve(JSON.parse(out)); } catch (e) { reject(e); }
    });
  });
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

function findCable(list) {
  for (const c of CABLES) {
    const output = list.find((d) => d.flow === 'output' && c.output.test(d.name));
    const input = list.find((d) => d.flow === 'input' && c.input.test(d.name));
    if (output && input) return { label: c.label, output, input };
  }
  return null;
}
const isCable = (d) => CABLES.some((c) => c.input.test(d.name));
const describe = (cable, realMic) => ({
  supported: true,
  cable: cable && { label: cable.label, outputName: cable.output.name, inputName: cable.input.name },
  realMic,
});

async function status() {
  if (process.platform !== 'win32') return { supported: false, cable: null };
  return describe(findCable(await endpoints('-Action', 'list')), readState()?.realMic ?? null);
}

async function enable() {
  const list = await endpoints('-Action', 'list');
  const cable = findCable(list);
  if (!cable) return describe(null, null);
  const inputs = list.filter((d) => d.flow === 'input');
  // Keep an earlier record: after a crash the current default is our own cable.
  let state = readState();
  if (!state) {
    const previous = [0, 1, 2].map((role) => inputs.find((d) => d.roles.includes(role) && !isCable(d))?.id ?? '');
    const real = inputs.find((d) => d.roles.includes(0) && !isCable(d)) ?? inputs.find((d) => !isCable(d));
    state = { previous, realMic: real?.name ?? null };
  }
  state.cableId = cable.input.id;
  writeState(state); // written first, so an interrupted switch can still be undone
  const after = await endpoints('-Action', 'set', '-Ids', Array(3).fill(cable.input.id).join('|'));
  const now = after.find((d) => d.id === cable.input.id);
  if (!now || now.roles.length < 3) throw new Error('Windows did not accept the new default microphone');
  return describe(cable, state.realMic);
}

let retakes = [];
/**
 * Called when devices change while Game mic is on. Windows makes a newly plugged-in headset the
 * default, which would cut games off, so this takes the default back and adopts the headset as
 * the real microphone. It gives up if something else keeps fighting for it.
 */
async function keep() {
  const state = readState();
  if (!state) return null;
  const list = await endpoints('-Action', 'list'), cable = findCable(list);
  if (!cable) return { lost: true };
  if (cable.input.id === state.cableId && cable.input.roles.length === 3) return { changed: false };
  retakes = retakes.filter((t) => Date.now() - t < 60000);
  if (retakes.length >= 4) return { contested: true };
  retakes.push(Date.now());
  for (const d of list) {
    if (d.flow !== 'input' || isCable(d)) continue;
    for (const role of d.roles) state.previous[role] = d.id;
    if (d.roles.includes(0)) state.realMic = d.name;
  }
  state.cableId = cable.input.id;
  writeState(state);
  await endpoints('-Action', 'set', '-Ids', Array(3).fill(cable.input.id).join('|'));
  return { changed: true, ...describe(cable, state.realMic) };
}

/** Only roles that still point at our cable are restored; a choice made meanwhile is respected. */
function restoreIds(list, state) {
  const current = list.find((d) => d.id === state.cableId);
  return [0, 1, 2].map((role) => {
    const back = state.previous[role];
    return current?.roles.includes(role) && list.some((d) => d.id === back) ? back : '';
  });
}
async function disable() {
  const state = readState();
  if (!state) return;
  const ids = restoreIds(await endpoints('-Action', 'list'), state);
  if (ids.some(Boolean)) await endpoints('-Action', 'set', '-Ids', ids.join('|'));
  writeState(null);
}
/** For Windows shutdown, where there is no time to wait on a promise. */
function disableSync() {
  const state = readState();
  if (!state) return;
  const r = spawnSync(PS, psArgs(['-Action', 'set', '-Ids', state.previous.join('|')]), { windowsHide: true, timeout: 4000 });
  if (r.status === 0) writeState(null);
}

/** Downloads VB-CABLE from its maker, checks the signature, and starts its installer (Windows asks for approval). */
async function installDriver() {
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'soundboard-cable-'));
  const zip = path.join(dir, 'cable.zip');
  const res = await fetch(DRIVER_ZIP, { signal: AbortSignal.timeout(120000) }).catch(() => { throw new Error('the driver site couldn’t be reached'); });
  if (!res.ok) throw new Error(`The driver site answered ${res.status}`);
  fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  const script = `
    $ErrorActionPreference = 'Stop'
    $d = $env:SB_DIR
    Expand-Archive -LiteralPath (Join-Path $d 'cable.zip') -DestinationPath (Join-Path $d 'files')
    $exe = Join-Path $d 'files\\VBCABLE_Setup_x64.exe'
    $sig = Get-AuthenticodeSignature -LiteralPath $exe
    if ($sig.Status -ne 'Valid') { throw 'The driver installer is not validly signed' }
    Start-Process -FilePath $exe -WorkingDirectory (Join-Path $d 'files') -Verb RunAs -Wait`;
  await new Promise((resolve, reject) => {
    execFile(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true, env: { ...process.env, SB_DIR: dir } },
      (err, _out, stderr) => (err ? reject(new Error(stderr.trim().split('\n')[0] || err.message)) : resolve()));
  });
  fs.rm(dir, { recursive: true, force: true }, () => {});
  return status();
}

/** Switching takes several steps, so only one switch runs at a time. Otherwise a check in progress could undo a turn-off. */
let turn = Promise.resolve();
const oneAtATime = (fn) => () => { const r = turn.then(fn); turn = r.catch(() => {}); return r; };

module.exports = { status, enable: oneAtATime(enable), keep: oneAtATime(keep), disable: oneAtATime(disable), disableSync, installDriver, openDriverPage: () => shell.openExternal(DRIVER_PAGE), isActive: () => !!readState() };
