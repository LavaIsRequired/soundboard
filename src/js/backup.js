// Automatic backups. The files live in electron/backups.js; this decides when to make one and what goes in.
import { commit, files, replaceState, store } from './state.js';
import { clone } from './util.js';

const usedIds = (s) => [...new Set(s.profiles.flatMap((p) => p.pads.flatMap((x) => [x.fileId, x.image])).filter(Boolean))];
const soundCount = (s) => s.profiles.reduce((n, p) => n + p.pads.length, 0);
export const hasSounds = () => soundCount(store.s) > 0;
async function fingerprint(s) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([s.profiles, s.configs, s.presets])));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
let last = 0, working = null;
/** Makes a backup unless nothing changed since the last one. Returns true if one was made. */
export function backUp(reason, { force = false } = {}) {
  working = (working ?? Promise.resolve()).catch(() => {}).then(async () => {
    if (!window.desktop || !hasSounds()) return false; // an empty board must never push out good backups
    const state = clone(store.s), print = await fingerprint(state);
    if (!force && print === store.s.app.backedUp) return false;
    const ids = usedIds(state), missing = new Set(await desktop.backup.missing(ids)), list = [];
    for (const id of ids) {
      const f = await files.get(id);
      if (!f) continue;
      if (missing.has(id)) await desktop.backup.put(id, await f.blob.arrayBuffer());
      list.push({ id, name: f.name, type: f.type });
    }
    await desktop.backup.save({ format: 'soundboard-auto', version: 1, reason, sounds: soundCount(state), profiles: state.profiles.length, files: list, state });
    last = Date.now();
    store.s.app.backedUp = print;
    commit();
    return true;
  });
  return working;
}
/** Puts a backup back. Whatever is on the boards now is backed up first. */
export async function restoreAuto(name) {
  await backUp('Before restoring');
  const data = await desktop.backup.read(name), have = new Set(await files.keys());
  for (const f of data.files) if (!have.has(f.id)) await files.put({ ...f, blob: new Blob([await desktop.backup.get(f.id)], { type: f.type }) });
  await replaceState({ ...data.state, app: store.s.app });
}
export function backupLabel(b) {
  const d = new Date(b.made), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(b.made).setHours(0, 0, 0, 0)) / 864e5);
  const day = days === 0 ? 'Today' : days === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `${day}, ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} (${b.sounds} sound${b.sounds === 1 ? '' : 's'})`;
}
/** One soon after starting, then at most every two hours while things change. */
export function startBackups(failed) {
  if (!window.desktop) return;
  let told = false;
  const go = () => { if (!last || Date.now() - last > 2 * 3600e3) backUp('Automatic').catch(() => { if (!told) { told = true; failed(); } }); };
  setTimeout(go, 60e3);
  setInterval(go, 10 * 60e3);
}
