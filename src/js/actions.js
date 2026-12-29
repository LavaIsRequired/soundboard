// Things the user can do, shared by the board, editor, hotkeys and tray.
import { engine, encodeWav, renderPad } from './engine.js';
import { fromEvent, isGlobalSafe, toAccelerator } from './hotkeys.js';
import { addBuffer, addSound, commit, getBuffer, on, replaceAudio, setSetting, store, warmUp } from './state.js';
import { starterBuffers } from './starter.js';
import { clone, count, download, safeFileName, uid } from './util.js';
import { asOne, redo, undo } from './history.js';
import { toast, undoToast } from './ui/components.js';

export const ui = { page: 'board', editing: null, search: '', group: '', arrange: false, selecting: null, copied: null };
export const go = (page) => { ui.page = page; if (page !== 'board') { ui.editing = null; ui.selecting = null; } commit('page'); };
export const edit = (id) => { ui.editing = id; commit('editor'); };

const released = new Set();
export async function trigger(pad, { held = false, ...opts } = {}) {
  released.delete(pad.id);
  const stopsOnRepeat = !opts.preview && (pad.mode === 'toggle' || (pad.mode === 'hold' && !held));
  if (stopsOnRepeat && engine.isPlaying(pad.id)) return engine.stopPad(pad.id);
  try {
    const buffer = await getBuffer(pad.fileId);
    if (held && pad.mode === 'hold' && released.has(pad.id)) return;
    engine.play(pad, buffer, opts);
  } catch (e) { toast(e.message || 'That sound could not be played.', { bad: true }); }
}
export function release(pad) { released.add(pad.id); if (pad.mode === 'hold') engine.stopPad(pad.id); }

export async function addFiles(list) {
  let added = 0;
  const failed = [], total = list.length;
  const busy = total > 2 && toast(`Adding ${total} sounds…`, { sticky: true });
  await asOne(async () => {
    for (const f of [...list]) {
      if (busy) busy.update(`Adding ${added + failed.length + 1} of ${total}…`);
      try { await addSound(f, f.name.replace(/\.[^.]+$/, '')); added++; commit('board'); } catch { failed.push(f.name); }
    }
  });
  if (busy) busy.close();
  if (added) toast(`Added ${count(added, 'sound')}.`);
  if (failed.length) toast(`Couldn’t read ${failed.join(', ')}. Use MP3, WAV, OGG, FLAC or M4A.`, { bad: true });
}
export async function addStarters() {
  await asOne(async () => { for (const { name, icon, buffer } of starterBuffers(engine.ctx)) await addBuffer(buffer, name, { icon }); });
  commit('board');
}

export function duplicatePad(pad) {
  const copy = { ...clone(pad), id: uid(), name: `${pad.name} copy`.slice(0, 80), hotkey: '' }, pads = store.profile.pads;
  pads.splice(pads.findIndex((p) => p.id === pad.id) + 1, 0, copy);
  commit('board');
  return copy;
}
export async function swapAudio(pad, file) {
  try { await replaceAudio(pad, file); } catch { return toast(`Couldn’t read ${file.name}. Use MP3, WAV, OGG, FLAC or M4A.`, { bad: true }); }
  engine.stopPad(pad.id);
  commit('board', 'editor');
  undoToast(`“${pad.name}” now uses ${file.name}.`);
}
export function copyEffects(pad) { ui.copied = { from: pad.name, speed: pad.speed, speedEnd: pad.speedEnd, keepPitch: pad.keepPitch, effects: clone(pad.effects) }; toast(`Copied effects from “${pad.name}”.`); }
/** Changes several pads at once, with one Undo. */
export function changePads(pads, message, change) {
  pads.forEach(change);
  for (const p of pads) engine.updatePad(p, { speed: true });
  commit('board', 'editor');
  undoToast(message);
}
export function pasteEffects(pads) {
  const { from, effects, ...speed } = ui.copied;
  changePads(pads, `Pasted effects from “${from}”.`, (p) => Object.assign(p, speed, { effects: clone(effects).map((x) => ({ ...x, id: uid() })) }));
}
export function deletePads(list) {
  const profile = store.profile, gone = new Set(list);
  list.forEach((p) => engine.stopPad(p.id));
  if (list.some((p) => p.id === ui.editing)) edit(null);
  profile.pads = profile.pads.filter((p) => !gone.has(p));
  commit('board');
  undoToast(list.length === 1 ? `Deleted “${list[0].name}”.` : `Deleted ${count(list.length, 'sound')}.`);
}
export function playRandom() { const l = visiblePads(); if (l.length) trigger(l[Math.floor(Math.random() * l.length)]); }

export const deletePad = (pad) => { if (store.profile.pads.includes(pad)) deletePads([pad]); };
/** Copies or moves sounds to another profile. */
export function sendPads(list, profile, move) {
  const from = store.profile, before = [...from.pads], used = new Set(profile.pads.map((p) => p.hotkey).filter(Boolean));
  const copies = list.map((p) => { const free = !used.has(p.hotkey); if (p.hotkey) used.add(p.hotkey); return { ...clone(p), id: uid(), hotkey: free ? p.hotkey : '' }; });
  profile.pads.push(...copies);
  if (move) {
    for (const p of list) engine.stopPad(p.id);
    if (list.some((p) => p.id === ui.editing)) edit(null);
    from.pads = from.pads.filter((p) => !list.includes(p));
  }
  commit('board', 'profiles');
  undoToast(`${move ? 'Moved' : 'Copied'} ${list.length === 1 ? `“${list[0].name}”` : count(list.length, 'sound')} to ${profile.name}.`, () => {
    profile.pads = profile.pads.filter((p) => !copies.includes(p));
    if (move) from.pads = [...before, ...from.pads.filter((p) => !before.includes(p))];
    commit('board', 'profiles');
    warmUp();
  });
}
let lastStep = null;
const say = (verb, entry) => { lastStep?.close(); lastStep = entry?.label ? toast(`${verb}: ${entry.label}.`) : null; };
export function stepBack() { const e = undo(); if (e) say('Undone', e); return !!e; }
export function stepForward() { const e = redo(); if (e) say('Redone', e); return !!e; }
export async function exportPad(pad) { download(encodeWav(await renderPad(pad, await getBuffer(pad.fileId))), `${safeFileName(pad.name)}.wav`); }
export async function bakePad(pad) {
  const buffer = await renderPad(pad, await getBuffer(pad.fileId));
  const made = await addBuffer(buffer, `${pad.name} (mixed)`, { color: pad.color, group: pad.group, trimStart: 0, trimEnd: null, normalize: false, volume: 1 });
  commit('board');
  toast(`Saved “${made.name}” as a new sound.`);
}

export function switchProfile(id) {
  if (id !== store.s.activeProfile) {
    if (store.settings.stopOnSwitch) engine.stopAll(store.settings.stopFade);
    store.s.activeProfile = id;
    if (store.s.configs.some((c) => c.id === store.profile.configId)) store.s.activeConfig = store.profile.configId;
    Object.assign(ui, { search: '', group: '', editing: null, selecting: null });
    commit('profiles', 'board', 'editor', 'settings', 'rebuild');
    warmUp();
  }
}
export function cycleProfile(step) {
  const list = store.s.profiles, i = list.findIndex((p) => p.id === store.s.activeProfile);
  switchProfile(list[(i + step + list.length) % list.length].id);
}
export function switchConfig(id) { store.s.activeConfig = id; commit('settings', 'profiles', 'board', 'rebuild'); }

export function visiblePads() {
  const q = ui.search.trim().toLowerCase(), sort = store.settings.sort;
  const list = store.profile.pads.filter((p) => (!ui.group || p.group === ui.group) && (!q || p.name.toLowerCase().includes(q) || p.group.toLowerCase().includes(q)));
  if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
  if (sort === 'length') list.sort((a, b) => a.duration - b.duration);
  return list;
}

// ---------- hotkeys ----------
const COMMANDS = { hkStop: () => engine.stopAll(), hkMute: () => setSetting('muted', !store.settings.muted), hkMic: () => setSetting('micMuted', !store.settings.micMuted), hkRandom: playRandom, hkNext: () => cycleProfile(1), hkPrev: () => cycleProfile(-1) };
const COMMAND_NAMES = { hkStop: 'Stop all', hkMute: 'Mute sounds', hkMic: 'Mute microphone', hkRandom: 'Play a random sound', hkNext: 'Next profile', hkPrev: 'Previous profile' };
let globals = new Map();

/** Gives a hotkey to one owner, taking it from whoever had it. */
export function claimHotkey(hk, ownerPad, ownerCommand) {
  if (!hk) return;
  for (const p of store.profile.pads) if (p !== ownerPad && p.hotkey === hk) { p.hotkey = ''; toast(`${hk} moved here from “${p.name}”.`); }
  for (const c of Object.keys(COMMANDS)) if (c !== ownerCommand && store.settings[c] === hk) { store.settings[c] = ''; toast(`${hk} moved here from “${COMMAND_NAMES[c]}”.`); }
}
function fire(hk, opts) {
  const s = store.settings;
  const cmd = Object.keys(COMMANDS).find((c) => s[c] === hk);
  if (cmd) { COMMANDS[cmd](); return true; }
  let pad = store.profile.pads.find((p) => p.hotkey === hk);
  if (!pad && opts && s.numberKeys && ui.page === 'board' && /^[1-9]$/.test(hk)) pad = visiblePads()[hk - 1];
  if (!pad) return false;
  trigger(pad, opts);
  return pad;
}
const isTaken = (hk) => Object.keys(COMMANDS).some((c) => store.settings[c] === hk) || store.profile.pads.some((p) => p.hotkey === hk);
let last = '';
export async function syncGlobalHotkeys() {
  if (!window.desktop) return;
  const s = store.settings, map = new Map();
  if (s.hotkeysEnabled && s.globalHotkeys) for (const hk of [...Object.keys(COMMANDS).map((c) => s[c]), ...store.profile.pads.map((p) => p.hotkey)]) {
    const acc = hk && (isGlobalSafe(hk) || s.globalPlainKeys) && toAccelerator(hk);
    if (acc) map.set(acc, hk);
  }
  const sig = [...map.keys()].join();
  if (sig === last) return;
  last = sig;
  const ok = new Set(await desktop.setHotkeys([...map.keys()]));
  globals = new Map([...map].filter(([a]) => ok.has(a)));
  const lost = [...map].filter(([a]) => !ok.has(a)).map(([, hk]) => hk);
  if (lost.length) toast(`Another app is using ${lost.join(', ')}, so ${lost.length > 1 ? 'they only work' : 'it only works'} while Soundboard is in front.`, { bad: true });
}
export function initHotkeys() {
  const down = new Map();
  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || document.querySelector('dialog[open], [data-capturing]')) return;
    if (e.target.closest?.('input:not([type=range],[type=checkbox]), textarea, [role=menu], .color-panel')) return;
    const hk = fromEvent(e), enabled = store.settings.hotkeysEnabled;
    const undoes = { 'Ctrl+Z': stepBack, 'Ctrl+Y': stepForward, 'Ctrl+Shift+Z': stepForward }[hk];
    if (undoes && !(enabled && isTaken(hk))) { if (undoes()) e.preventDefault(); return; }
    if (!enabled || e.target.closest?.('[role=combobox]')) return;
    if (!hk || [...globals.values()].includes(hk)) return;
    if (e.repeat) { if (down.has(e.code)) e.preventDefault(); return; }
    const hit = fire(hk, { held: true });
    if (hit) { e.preventDefault(); if (hit !== true) down.set(e.code, hit); }
  });
  addEventListener('keyup', (e) => { const p = down.get(e.code); if (p) { down.delete(e.code); release(p); } });
  addEventListener('blur', () => { down.forEach(release); down.clear(); });
  window.desktop?.onHotkey((acc) => { if (acc === '@stop') engine.stopAll(); else if (globals.has(acc)) fire(globals.get(acc)); });
  for (const t of ['settings', 'board', 'profiles', 'hotkeys']) on(t, syncGlobalHotkeys);
  syncGlobalHotkeys();
}
