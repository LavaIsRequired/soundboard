import { normalizeEffects } from './effects.js';
import { clamp, clone, debounce, uid } from './util.js';
import { compact, computePeaks, encodeSmall, engine, findSilence } from './engine.js';

export const COLORS = ['#ff8f6b', '#f7b955', '#c9d65b', '#6fd08c', '#4fc9c0', '#5fb0f5', '#9a94f7', '#e58ad6'];

export const DEFAULTS = {
  // output
  monitorDevice: '', monitorEnabled: true, monitorVolume: 1, masterVolume: 0.85, muted: false,
  secondEnabled: false, secondDevice: '', secondVolume: 1,
  latency: 'interactive',
  // microphone
  micEnabled: false, micMuted: false, micDevice: '', micVolume: 1, micNoise: true, micEcho: false, micAgc: false,
  voiceShape: false, duckEnabled: false, duckAmount: 12, duckThreshold: -35,
  // playback
  defaultMode: 'restart', soloMode: false, stopFade: 0.08,
  // hotkeys
  hotkeysEnabled: true, globalPlainKeys: false, hotkeyMode: 'share',
  hkStop: 'Ctrl+Shift+Backspace', hkMute: '', hkMic: '', hkRandom: '', hkNext: 'Ctrl+Shift+PageDown', hkPrev: 'Ctrl+Shift+PageUp',
  // appearance
  theme: 'petrol', accent: '#ffb05c', padSize: 168, padStyle: 'tint', corners: 8, uiScale: 1,
  sort: 'manual', waveStyle: 'bars', padShape: 'standard', padText: 15, font: 'din',
  // comfort
  motion: 'normal', toastTime: '5',
  // racks
  masterFx: [], micFx: [],
};
const CHOICES = { hotkeyMode: ['share', 'own'], latency: ['interactive', 'balanced', 'playback'], defaultMode: ['restart', 'overlap', 'toggle', 'hold'], theme: ['petrol', 'graphite', 'midnight', 'plum', 'putty', 'contrast', 'system'], waveStyle: ['bars', 'filled', 'line', 'none'], padShape: ['compact', 'standard', 'tall'], font: ['din', 'plain', 'wide'], motion: ['normal', 'quick', 'relaxed', 'off'], toastTime: ['3', '5', '10', '0'], padStyle: ['tint', 'solid', 'outline'], sort: ['manual', 'name', 'length'] };
const RANGES = { monitorVolume: [0, 1.5], masterVolume: [0, 1.5], secondVolume: [0, 1.5], micVolume: [0, 2], duckAmount: [3, 40], duckThreshold: [-60, -10], stopFade: [0, 3], padSize: [120, 280], corners: [0, 24], padText: [12, 24], uiScale: [0.8, 1.4] };

const num = (v, lo, hi, d) => (Number.isFinite(v) ? clamp(v, lo, hi) : d);
const str = (v, d = '', max = 80) => (typeof v === 'string' ? v.slice(0, max) : d);
const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v) ? v : d);

// Everything loaded from disk or an imported file goes through these.
export function normalizeSettings(raw = {}) {
  const out = {};
  for (const [key, def] of Object.entries(DEFAULTS)) {
    const v = raw?.[key];
    if (CHOICES[key]) out[key] = CHOICES[key].includes(v) ? v : def;
    else if (RANGES[key]) out[key] = num(v, ...RANGES[key], def);
    else if (Array.isArray(def)) out[key] = normalizeEffects(v);
    else if (key === 'accent') out[key] = hex(v, def);
    else out[key] = typeof v === typeof def ? (typeof v === 'string' ? v.slice(0, 200) : v) : def;
  }
  if (raw?.reduceMotion === true && raw.motion === undefined) out.motion = 'off'; // from version 1.0
  if (raw?.showWaveforms === false) out.waveStyle = 'none'; // a switch of its own until version 1.5
  return out;
}
export function normalizePad(r = {}) {
  const duration = num(r.duration, 0, 1e5, 0);
  return {
    id: str(r.id) || uid(), fileId: str(r.fileId), name: str(r.name, 'Untitled') || 'Untitled', color: hex(r.color, COLORS[0]), group: str(r.group, '', 40), icon: str(r.icon, '', 20), image: str(r.image), hotkey: str(r.hotkey, '', 40),
    duration, peaks: Array.isArray(r.peaks) ? r.peaks.slice(0, 64).map((x) => num(x, 0, 1, 0)) : [],
    volume: num(r.volume, 0, 1.5, 1), pan: num(r.pan, -1, 1, 0), speed: num(r.speed, 0.25, 4, 1), speedEnd: r.speedEnd == null ? null : num(r.speedEnd, 0.25, 4, null),
    keepPitch: !!r.keepPitch, reverse: !!r.reverse, loop: !!r.loop, normalize: !!r.normalize, keepNatural: !!r.keepNatural,
    trimStart: num(r.trimStart, 0, 1e5, 0), trimEnd: r.trimEnd == null ? null : num(r.trimEnd, 0, 1e5, null), fadeIn: num(r.fadeIn, 0, 10, 0), fadeOut: num(r.fadeOut, 0, 10, 0),
    mode: CHOICES.defaultMode.includes(r.mode) ? r.mode : 'restart', choke: Math.round(num(r.choke, 0, 8, 0)), effects: normalizeEffects(r.effects),
  };
}
export const normalizeProfile = (r = {}) => ({ id: str(r.id) || uid(), name: str(r.name, 'Profile', 40) || 'Profile', color: hex(r.color, COLORS[4]), configId: str(r.configId) || null, pads: Array.isArray(r.pads) ? r.pads.map(normalizePad) : [] });
export const normalizeConfig = (r = {}) => ({ id: str(r.id) || uid(), name: str(r.name, 'Config', 40) || 'Config', settings: normalizeSettings(r.settings) });
export const normalizePreset = (r = {}) => ({ id: str(r.id) || uid(), name: str(r.name, 'Preset', 40) || 'Preset', speed: num(r.speed, 0.25, 4, 1), effects: normalizeEffects(r.effects) });
export const SNAPS = [['off', 'Off'], ['clips', 'To clips'], ['bar', 'To bars'], ['beat', 'To beats'], ['half', 'To half beats'], ['quarter', 'To quarter beats']];
export const LONGEST = 1800; // seconds in one Studio project
export function normalizeClip(r = {}) {
  const duration = num(r.duration, 0.01, 1e5, 0.01), speed = num(r.speed, 0.25, 4, 1), offset = num(r.offset, 0, duration - 0.001, 0);
  const points = (Array.isArray(r.points) ? r.points : []).filter((p) => Number.isFinite(p?.t) && Number.isFinite(p?.v)).map((p) => ({ t: clamp(p.t, 0, duration), v: clamp(p.v, 0, 1.5) })).sort((a, b) => a.t - b.t).slice(0, 200);
  return { id: str(r.id) || uid(), fileId: str(r.fileId), name: str(r.name, 'Untitled') || 'Untitled', duration, start: num(r.start, 0, LONGEST, 0), offset, length: num(r.length, 0.001, (duration - offset) / speed, (duration - offset) / speed), speed, reverse: !!r.reverse, gain: num(r.gain, -30, 24, 0), fadeIn: num(r.fadeIn, 0, LONGEST, 0), fadeOut: num(r.fadeOut, 0, LONGEST, 0), points };
}
export const normalizeTrack = (r = {}, i = 0) => ({ id: str(r.id) || uid(), name: str(r.name, `Track ${i + 1}`, 40) || `Track ${i + 1}`, color: hex(r.color, COLORS[(i * 3 + 4) % COLORS.length]), volume: num(r.volume, 0, 1.5, 1), pan: num(r.pan, -1, 1, 0), mute: !!r.mute, solo: !!r.solo, effects: normalizeEffects(r.effects), clips: Array.isArray(r.clips) ? r.clips.map(normalizeClip) : [] });
export const normalizeMix = (r = {}) => ({ id: str(r.id) || uid(), name: str(r.name, 'My mix', 40) || 'My mix', bpm: num(r.bpm, 40, 300, 120), snap: SNAPS.some(([k]) => k === r.snap) ? r.snap : 'clips', padId: str(r.padId), tracks: Array.isArray(r.tracks) && r.tracks.length ? r.tracks.slice(0, 32).map(normalizeTrack) : [normalizeTrack({}, 0), normalizeTrack({}, 1)] });
/** Every stored file something still needs: sounds, pictures and Studio clips. */
export const filesUsed = (s) => [...new Set([...(s.profiles ?? []).flatMap((p) => p.pads.flatMap((x) => [x.fileId, x.image])), ...(s.mixes ?? []).flatMap((m) => m.tracks.flatMap((t) => t.clips.map((c) => c.fileId)))].filter(Boolean))];
export function normalizeState(r = {}) {
  const mixes = (Array.isArray(r.mixes) ? r.mixes : []).map(normalizeMix);
  const profiles = (Array.isArray(r.profiles) ? r.profiles : []).map(normalizeProfile), configs = (Array.isArray(r.configs) ? r.configs : []).map(normalizeConfig);
  if (!profiles.length) profiles.push(normalizeProfile({ name: 'Main board' }));
  if (!configs.length) configs.push(normalizeConfig({ name: 'Default' }));
  for (const p of profiles) if (!configs.some((c) => c.id === p.configId)) p.configId = null;
  return {
    version: 1, profiles, configs, presets: (Array.isArray(r.presets) ? r.presets : []).map(normalizePreset),
    mixes, activeMix: mixes.some((x) => x.id === r.activeMix) ? r.activeMix : mixes[0]?.id ?? '',
    activeProfile: profiles.some((x) => x.id === r.activeProfile) ? r.activeProfile : profiles[0].id,
    activeConfig: configs.some((x) => x.id === r.activeConfig) ? r.activeConfig : configs[0].id,
    app: { gameMic: !!r.app?.gameMic, gameMicHidden: !!r.app?.gameMicHidden, ignoredVersion: str(r.app?.ignoredVersion, '', 20), alwaysOnTop: !!r.app?.alwaysOnTop, closeToTray: !!r.app?.closeToTray, launchAtLogin: !!r.app?.launchAtLogin, backedUp: str(r.app?.backedUp, '', 64), voice: str(r.app?.voice, '', 200), memeSite: str(r.app?.memeSite, '', 40), editorWidth: Math.round(num(r.app?.editorWidth, 340, 900, 440)) },
  };
}

// ---------- database ----------
let db;
const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
function openDb() {
  const r = indexedDB.open('soundboard', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('files', { keyPath: 'id' }); };
  return req(r);
}
const table = (name, mode = 'readonly') => db.transaction(name, mode).objectStore(name);
export const files = {
  get: (id) => req(table('files').get(id)),
  put: (f) => req(table('files', 'readwrite').put(f)),
  remove: (id) => req(table('files', 'readwrite').delete(id)),
  keys: () => req(table('files').getAllKeys()),
  async size() { let n = 0; for (const f of await req(table('files').getAll())) n += f.blob.size; return n; },
};

// ---------- store ----------
const listeners = new Map();
export const on = (topic, fn) => { if (!listeners.has(topic)) listeners.set(topic, new Set()); listeners.get(topic).add(fn); };
export const store = {
  s: null,
  get profile() { return this.s.profiles.find((p) => p.id === this.s.activeProfile); },
  get config() { return this.s.configs.find((c) => c.id === this.s.activeConfig); },
  get settings() { return this.config.settings; },
  pad(id) { return this.profile.pads.find((p) => p.id === id); },
};
const save = debounce(() => req(table('kv', 'readwrite').put(clone(store.s), 'state')).catch(() => emit('savefailed')), 250);
function emit(topic) { listeners.get(topic)?.forEach((fn) => fn()); }
/** Call after changing store.s: saves, then tells the parts of the interface that listen. */
export function commit(...topics) { save(); topics.forEach(emit); watchers.forEach((fn) => fn()); }
const watchers = new Set();
/** Runs after every change, whatever its topic. */
export const onCommit = (fn) => watchers.add(fn);
export function setSetting(key, value) { store.settings[key] = value; commit('settings'); }

export async function loadState() {
  db = await openDb();
  store.s = normalizeState(await req(table('kv').get('state')));
  navigator.storage?.persist?.();
  addEventListener('pagehide', () => save.flush());
  // Audio whose last pad was deleted is cleaned up on the next start, so Undo works meanwhile.
  const used = new Set(filesUsed(store.s));
  for (const id of await files.keys()) if (!used.has(id)) await files.remove(id);
}
export async function replaceState(raw) { save.flush(); store.s = normalizeState(raw); await req(table('kv', 'readwrite').put(clone(store.s), 'state')); }
export async function eraseAll() {
  await req(table('files', 'readwrite').clear());
  await replaceState({});
}

// ---------- decoded audio ----------
const buffers = new Map();
export function getBuffer(fileId) {
  if (!buffers.has(fileId)) {
    const job = (async () => {
      const f = await files.get(fileId);
      if (!f) throw new Error('The audio for this sound is missing.');
      return engine.ctx.decodeAudioData(await f.blob.arrayBuffer());
    })();
    job.catch(() => buffers.delete(fileId));
    buffers.set(fileId, job);
  }
  return buffers.get(fileId);
}
/** Decodes the active profile ahead of time and frees the others. */
export async function warmUp() {
  const wanted = new Set(store.profile.pads.map((p) => p.fileId));
  for (const id of buffers.keys()) if (!wanted.has(id)) buffers.delete(id);
  for (const id of wanted) await getBuffer(id).catch(() => {});
}

/** Length of a video without loading all of it. */
const videoLength = (blob) => new Promise((ok) => {
  const v = document.createElement('video'), url = URL.createObjectURL(blob), done = (n) => { clearTimeout(t); URL.revokeObjectURL(url); v.removeAttribute('src'); ok(n); }, t = setTimeout(() => done(0), 8000);
  v.preload = 'metadata'; v.onloadedmetadata = () => done(v.duration); v.onerror = () => done(0); v.src = url;
});
export class TooLong extends Error {}
/** Takes the sound out of a video, so the pictures aren't stored. */
async function soundOf(blob) {
  if (await videoLength(blob) > 1200 || blob.size > 1.5e9) throw new TooLong();
  return encodeSmall(await compact(await engine.ctx.decodeAudioData(await blob.arrayBuffer())));
}

/** Stores an audio file and returns the parts of a pad that depend on it. */
export async function ingest(blob, name) {
  if (blob.type.startsWith('video/')) blob = await soundOf(blob);
  const buffer = await engine.ctx.decodeAudioData(await blob.arrayBuffer());
  const fileId = uid();
  await files.put({ id: fileId, name, type: blob.type, blob });
  buffers.set(fileId, Promise.resolve(buffer));
  const [trimStart, trimEnd] = findSilence(buffer, -50);
  const peaks = computePeaks(buffer, 48), top = Math.max(0.01, ...peaks);
  return { fileId, duration: buffer.duration, peaks: peaks.map((x) => Math.round((x / top) * 100) / 100), trimStart, trimEnd };
}
/** Swaps a pad's audio and keeps its effects, hotkey and other settings. */
export async function replaceAudio(pad, file) { Object.assign(pad, await ingest(file, file.name)); }
export async function addSound(blob, name, overrides = {}) {
  const audio = await ingest(blob, name), pads = store.profile.pads;
  const pad = normalizePad({ ...audio, name, color: COLORS[pads.length % COLORS.length], mode: store.settings.defaultMode, normalize: true, ...overrides });
  pads.push(pad);
  return pad;
}
export const addBuffer = async (buffer, name, overrides) => addSound(await encodeSmall(await compact(buffer)), name, overrides);
