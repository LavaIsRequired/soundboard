// Import and export of profiles, configs, presets and full backups.
import { commit, files, filesUsed, normalizeConfig, normalizePreset, normalizeProfile, replaceState, store } from './state.js';
import { count, download, safeFileName, uid } from './util.js';

const toBase64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
async function fromBase64(data, type) {
  const bin = atob(data), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
async function pack(head, fileIds) {
  const parts = [JSON.stringify(head).slice(0, -1), ',"files":['];
  let first = true;
  for (const id of new Set(fileIds)) {
    const f = await files.get(id);
    if (!f) continue;
    parts.push((first ? '' : ',') + JSON.stringify({ id, name: f.name, type: f.type, data: await toBase64(f.blob) }));
    first = false;
  }
  parts.push(']}');
  return new Blob(parts, { type: 'application/json' });
}
export async function exportProfile(p) { download(await pack({ format: 'soundboard-profile', version: 1, profile: { ...p, configId: null } }, p.pads.flatMap((x) => [x.fileId, x.image]).filter(Boolean)), `${safeFileName(p.name)}.sbprofile.json`); }
export function exportConfig(c) { download(new Blob([JSON.stringify({ format: 'soundboard-config', version: 1, config: c }, null, 2)], { type: 'application/json' }), `${safeFileName(c.name)}.sbconfig.json`); }
export function exportPresets() { download(new Blob([JSON.stringify({ format: 'soundboard-presets', version: 1, presets: store.s.presets }, null, 2)], { type: 'application/json' }), 'Effect presets.sbpresets.json'); }
export async function exportBackup() {
  download(await pack({ format: 'soundboard-backup', version: 1, state: store.s }, filesUsed(store.s)), `Soundboard backup ${new Date().toISOString().slice(0, 10)}.sbbackup.json`);
}

export async function readFile(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error(`“${file.name}” isn’t a Soundboard file.`); }
  if (!/^soundboard-(profile|config|presets|backup)$/.test(data?.format)) throw new Error(`“${file.name}” isn’t a Soundboard file.`);
  return data;
}
async function storeFiles(list) {
  const map = new Map();
  for (const f of Array.isArray(list) ? list : []) {
    const id = uid();
    await files.put({ id, name: String(f.name), type: String(f.type), blob: await fromBase64(f.data, String(f.type)) });
    map.set(f.id, id);
  }
  return map;
}
/** Explains trouble with a file in plain words. Nothing on the boards changes before the whole file has been read. */
const careful = (job) => async (data) => {
  try { return await job(data); } catch (e) { throw new Error(e.name === 'QuotaExceededError' ? 'There isn’t enough disk space for that file.' : 'That file is damaged, so nothing was changed.'); }
};
const whole = (ok) => { if (!ok) throw new Error('incomplete'); };
/** Adds a profile, config or preset file. Returns a sentence describing what happened. */
export const importData = careful(async (data) => {
  if (data.format === 'soundboard-profile') {
    whole(Array.isArray(data.profile?.pads));
    const map = await storeFiles(data.files), p = normalizeProfile({ ...data.profile, id: uid(), configId: null });
    p.pads = p.pads.filter((x) => map.has(x.fileId)).map((x) => ({ ...x, id: uid(), fileId: map.get(x.fileId), image: map.get(x.image) ?? '' }));
    store.s.profiles.push(p);
    commit('profiles');
    return `Imported profile “${p.name}” with ${count(p.pads.length, 'sound')}.`;
  }
  if (data.format === 'soundboard-config') {
    whole(data.config?.settings);
    const c = normalizeConfig({ ...data.config, id: uid() });
    store.s.configs.push(c);
    commit('profiles');
    return `Imported config “${c.name}”.`;
  }
  whole(Array.isArray(data.presets));
  const list = data.presets.map((x) => normalizePreset({ ...x, id: uid() }));
  store.s.presets.push(...list);
  commit('presets');
  return `Imported ${count(list.length, 'effect preset')}.`;
});
export const restoreBackup = careful(async (data) => {
  whole(Array.isArray(data.state?.profiles) && data.state.profiles.length);
  const map = await storeFiles(data.files), { state } = data;
  for (const p of state.profiles ?? []) for (const x of p.pads ?? []) { x.fileId = map.get(x.fileId) ?? ''; x.image = map.get(x.image) ?? ''; }
  for (const m of state.mixes ?? []) for (const t of m.tracks ?? []) t.clips = (t.clips ?? []).filter((c) => map.has(c.fileId)).map((c) => ({ ...c, fileId: map.get(c.fileId) }));
  await replaceState(state);
});
