// Keeps Soundboard up to date by itself. A new version comes from the web address in package.json ("updateFeed")
// or from an "updates" folder beside Soundboard.exe. It downloads quietly, and goes in when Soundboard closes.
// Every release is signed. A copy only accepts files signed with the matching key, wherever they came from.
const { app } = require('electron');
const { execFile } = require('node:child_process');
const { createHash, verify } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { updateFeed = '', updateKey = '' } = require('../package.json');

const PORTABLE = process.env.PORTABLE_EXECUTABLE_FILE; // set by the single-file version; missing when installed
const KIND = PORTABLE ? 'portable' : 'setup', EXE = PORTABLE || process.execPath;
const FEED = process.env.SOUNDBOARD_FEED || updateFeed; // the variable is for tests; signatures are still checked
const LOCAL = PORTABLE && path.join(path.dirname(PORTABLE), 'updates');
const MAX = 400 * 1024 * 1024;

const parts = (v) => v.split('.').map(Number);
const newer = (a, b) => { const x = parts(a), y = parts(b), i = [0, 1, 2].find((n) => x[n] !== y[n]); return i !== undefined && x[i] > y[i]; };
const dir = () => path.join(app.getPath('userData'), 'Updates');
const noteFile = () => path.join(dir(), 'state.json');
const note = () => { try { return JSON.parse(fs.readFileSync(noteFile(), 'utf8')); } catch { return {}; } };
function remember(patch) { try { fs.mkdirSync(dir(), { recursive: true }); fs.writeFileSync(noteFile(), JSON.stringify({ ...note(), ...patch })); } catch { /* only costs a repeated check */ } }

/** Reads a release list, and returns it only if the signature is right. */
function trusted(text, key = updateKey) {
  const r = JSON.parse(text);
  if (!key || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(r.version) || typeof r.sig !== 'string') return null;
  const signed = Buffer.from(JSON.stringify({ version: r.version, files: r.files }));
  if (!verify(null, signed, { key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' }, Buffer.from(r.sig, 'base64'))) return null;
  const f = r.files?.[KIND];
  return f && /^[\w.-]+\.exe$/.test(f.name) && /^[0-9a-f]{64}$/.test(f.sha256) && f.size > 0 && f.size < MAX ? { version: r.version, ...f } : null;
}
function sha256(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    fs.createReadStream(file).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
  });
}

let ready = null, busy = null, lastWeb = -Infinity, lastSeen = '', problem = '';
/** Fetches into this app's own folder, then checks the finished file against the signed list. */
async function fetchFile(release, open) {
  const file = path.join(dir(), `${release.version}-${release.name}`);
  if (!fs.existsSync(file) || await sha256(file) !== release.sha256) {
    fs.mkdirSync(dir(), { recursive: true });
    let n = 0;
    const count = async function* (source) { for await (const c of source) { if ((n += c.length) > release.size) throw new Error('The update is larger than expected.'); yield c; } };
    try {
      await pipeline(await open(), count, fs.createWriteStream(`${file}.part`));
      if (await sha256(`${file}.part`) !== release.sha256) throw new Error('The update file is damaged or still being copied. Try again in a moment.');
      fs.renameSync(`${file}.part`, file);
    } catch (e) { fs.rmSync(`${file}.part`, { force: true }); throw e; }
  }
  for (const f of fs.readdirSync(dir())) if (/\.(exe|part)$/.test(f) && path.join(dir(), f) !== file) fs.rmSync(path.join(dir(), f), { force: true });
  const got = { version: release.version, file, sha256: release.sha256 };
  remember({ staged: got });
  return got;
}
const wanted = (r) => r && newer(r.version, app.getVersion()) && !(ready && !newer(r.version, ready.version));
async function look(force) {
  if (LOCAL) {
    let r = null;
    try { r = trusted(fs.readFileSync(path.join(LOCAL, 'latest.json'), 'utf8')); } catch { /* nothing waiting there */ }
    if (wanted(r) && fs.existsSync(path.join(LOCAL, r.name))) ready = await fetchFile(r, async () => fs.createReadStream(path.join(LOCAL, r.name)));
  }
  if (!FEED || (!force && Date.now() - lastWeb < 4 * 3600e3)) return;
  lastWeb = Date.now();
  const get = async (name, ms) => { const res = await fetch(new URL(name, FEED.endsWith('/') ? FEED : `${FEED}/`), { signal: AbortSignal.timeout(ms), cache: 'no-store' }); if (!res.ok) throw new Error(`The update page answered ${res.status}.`); return res; };
  const text = await (await get('latest.json', 20000)).text();
  lastSeen = new Date().toISOString();
  const r = trusted(text);
  if (!r) throw new Error('The update list isn’t signed by Soundboard, so it was ignored.');
  if (wanted(r)) ready = await fetchFile(r, async () => Readable.fromWeb((await get(r.name, 30 * 60e3)).body));
}
/** { current, latest, updated, failed, problem }: `latest` is a version that has arrived and been checked. */
async function check(force = false) {
  if (app.isPackaged || process.env.SOUNDBOARD_FEED) {
    busy ??= look(force).then(() => { problem = ''; }, (e) => { problem = e.name === 'TypeError' || e.name === 'TimeoutError' ? 'Couldn’t reach the update page.' : e.message; if (force) lastWeb = -Infinity; }).finally(() => { busy = null; });
    await busy;
  }
  return { current: app.getVersion(), latest: ready?.version ?? null, kind: KIND, online: !!FEED, lastSeen, problem, updated: process.argv.includes('--updated'), failed: process.argv.includes('--update-failed') };
}

// A running app can't replace itself, so a small helper waits for it to close and does the work.
// Whatever happens, it reopens Soundboard if asked to: the new version, or the old one if the change failed.
const HELPER = `
$exe = $env:SB_EXE; $file = $env:SB_NEW; $kind = $env:SB_KIND; $open = $env:SB_OPEN; $extra = $env:SB_ARGS; $hash = $env:SB_HASH; $noteTo = $env:SB_NOTE; $version = $env:SB_VERSION
Remove-Item Env:SB_*
$ok = $false; $free = $false
for ($i = 0; $i -lt 240 -and -not $free; $i++) { try { [IO.File]::Open($exe, 'Open', 'ReadWrite', 'None').Close(); $free = $true } catch { Start-Sleep -Milliseconds 250 } }
if ($free -and (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -eq $hash) {
  try {
    if ($kind -eq 'portable') { Copy-Item -LiteralPath $file -Destination "$exe.new" -Force -ErrorAction Stop; Move-Item -LiteralPath "$exe.new" -Destination $exe -Force -ErrorAction Stop; $ok = $true }
    else { $p = Start-Process -FilePath $file -ArgumentList '--updated', '/S' -PassThru -Wait; $ok = $p.ExitCode -eq 0 }
  } catch { Remove-Item -LiteralPath "$exe.new" -ErrorAction SilentlyContinue }
}
if (-not $ok) { try { $n = Get-Content -Raw -LiteralPath $noteTo | ConvertFrom-Json } catch { $n = New-Object psobject }; $n | Add-Member -Force failed $version; [IO.File]::WriteAllText($noteTo, ($n | ConvertTo-Json -Compress)) }
if ($open -eq '1') { $list = @($(if ($ok) { '--updated' } else { '--update-failed' })); if ($extra) { $list += $extra }; Start-Process -FilePath $exe -ArgumentList $list }`;
let started = false;
function startHelper({ version, file, sha256: hash }, { open, hidden }) {
  started = true;
  const env = { ...process.env, SB_EXE: EXE, SB_NEW: file, SB_KIND: KIND, SB_OPEN: open ? '1' : '0', SB_ARGS: hidden ? '--hidden' : '', SB_HASH: hash, SB_NOTE: noteFile(), SB_VERSION: version };
  for (const k of Object.keys(env)) if (k.startsWith('PORTABLE_EXECUTABLE')) delete env[k];
  // PowerShell exits at once if started fully detached, and an ordinary child dies with this app.
  // Starting it from a short-lived one gives it a hidden console and lets it outlive both.
  const code = Buffer.from(HELPER, 'utf16le').toString('base64');
  const start = `Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${code}'`;
  remember({}); // the helper needs the folder to exist
  return new Promise((ok, no) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', start], { env, cwd: app.getPath('temp'), windowsHide: true, timeout: 20000 }, (err) => { if (err) { started = false; no(new Error('Windows would not start the update.')); } else ok(); });
  });
}
/** The Update button: closes, updates and reopens. */
async function install({ hidden = false } = {}) {
  if (!ready) throw new Error('The update is no longer there.');
  if (await sha256(ready.file).catch(() => '') !== ready.sha256) { ready = null; throw new Error('The update file is damaged or still being copied. Try again in a moment.'); }
  await startHelper(ready, { open: true, hidden });
  remember({ failed: undefined });
  setTimeout(() => app.quit(), 300); // lets the reply reach the window first
}
/** True if an update should go in by itself. One that failed before waits for the button. */
const pending = () => !!ready && !started && note().failed !== ready.version;
/** Called while closing, with nothing left to do but update. */
const installOnQuit = () => (pending() ? startHelper(ready, { open: false }).catch(() => {}) : Promise.resolve());

/** At startup: puts in an update that arrived last time but had no chance to, for example because Windows shut down. */
async function resume({ hidden }) {
  if (process.argv.includes('--updated') || process.argv.includes('--update-failed') || (!app.isPackaged && !process.env.SOUNDBOARD_FEED)) return false;
  const s = note().staged;
  if (!s || !newer(s.version, app.getVersion()) || path.dirname(s.file) !== dir()) return false;
  ready = s;
  if (pending()) try { await install({ hidden }); return true; } catch { /* start the version we have */ }
  ready = null;
  return false;
}

module.exports = { resume, check, install, pending, installOnQuit, trusted, newer, get ready() { return ready; } };
