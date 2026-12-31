// Undo and redo for everything done to sounds and effect chains.
// Changes are found by comparing snapshots, so no control has to report what it did.
import { engine } from './engine.js';
import { commit, onCommit, store, warmUp } from './state.js';

const LIMIT = 200, SETTLE = 400;
const NAMES = { name: 'name', color: 'color', group: 'category', hotkey: 'hotkey', volume: 'volume', pan: 'balance', speed: 'speed', speedEnd: 'speed change', keepPitch: 'keep pitch', reverse: 'reverse', loop: 'loop', normalize: 'loudness', keepNatural: 'keep natural', trimStart: 'trim', trimEnd: 'trim', fadeIn: 'fade in', fadeOut: 'fade out', mode: 'press behavior', choke: 'cut-off group', effects: 'effects', fileId: 'audio file', icon: 'symbol', image: 'picture' };
const RACKS = { masterFx: 'effects for all sounds', micFx: 'voice effects' };
let past = [], future = [], base = null, timer = 0, paused = 0, dirty = false;

// Waveform previews are by far the longest part of a sound and are only ever replaced whole.
const previews = new WeakMap();
function text(v) {
  if (!Array.isArray(v) || typeof v[0] !== 'number') return JSON.stringify(v);
  if (!previews.has(v)) previews.set(v, JSON.stringify(v));
  return previews.get(v);
}
function snapshot() {
  const pads = new Map();
  for (const pad of store.profile.pads) {
    const json = {};
    for (const k in pad) json[k] = text(pad[k]);
    pads.set(pad.id, { pad, json });
  }
  return { profile: store.profile, config: store.config, order: [...pads.keys()], pads, racks: Object.fromEntries(Object.keys(RACKS).map((k) => [k, JSON.stringify(store.settings[k])])) };
}
function compare(a, b) {
  const edits = [], racks = [];
  for (const [id, now] of b.pads) {
    const was = a.pads.get(id);
    if (was) for (const k in now.json) if (was.json[k] !== now.json[k]) edits.push({ id, name: now.pad.name, key: k, before: was.json[k], after: now.json[k] });
  }
  const added = [...b.pads.values()].filter((x) => !a.pads.has(x.pad.id)).map((x) => x.pad);
  const removed = [...a.pads.values()].filter((x) => !b.pads.has(x.pad.id)).map((x) => x.pad);
  const moved = a.order.join() !== b.order.join();
  if (a.config === b.config) for (const k of Object.keys(RACKS)) if (a.racks[k] !== b.racks[k]) racks.push({ key: k, before: a.racks[k], after: b.racks[k] });
  return edits.length || racks.length || moved ? { profile: b.profile, edits, racks, added, removed, order: moved && [a.order, b.order], config: b.config } : null;
}
function describe({ edits, racks, added, removed }) {
  const one = (list, verb) => (list.length === 1 ? `${verb} “${list[0].name}”` : `${verb} ${list.length} sounds`);
  if (removed.length) return one(removed, 'deleting');
  if (added.length) return one(added, 'adding');
  if (edits.length) {
    const ids = new Set(edits.map((e) => e.id)), what = [...new Set(edits.map((e) => NAMES[e.key]).filter(Boolean))];
    return `${what.length === 1 ? what[0] : what.includes('audio file') ? 'audio file' : 'changes'} on ${ids.size === 1 ? `“${edits[0].name}”` : `${ids.size} sounds`}`;
  }
  return racks.length ? RACKS[racks[0].key] : 'new order';
}

/** Another board has its own steps. What can be taken back from anywhere, such as deleting a profile, stays. */
function reset() { past = past.filter((e) => e.run); future = []; base = snapshot(); dirty = false; }
/** Records whatever changed since the last look. Returns the new entry, or null. */
export function mark() {
  clearTimeout(timer);
  dirty = false;
  if (!base) return null;
  const now = snapshot();
  if (now.profile !== base.profile) { reset(); return null; }
  const change = compare(base, now);
  base = now;
  if (!change) return null;
  const entry = { ...change, label: describe(change) };
  past.push(entry);
  if (past.length > LIMIT) past.shift();
  future = [];
  return entry;
}
/** Records an action that carries its own way back, such as deleting a profile. */
export function external(run) {
  clearTimeout(timer);
  dirty = false;
  if (store.profile !== base.profile) reset(); else base = snapshot();
  const entry = { run };
  past.push(entry);
  future = [];
  return entry;
}
function apply(entry, back) {
  const { edits, racks, added, removed, order, config, profile } = entry;
  if (order) {
    const out = back ? added : removed, into = back ? removed : added, gone = new Set(out.map((p) => p.id));
    for (const id of gone) engine.stopPad(id);
    const place = new Map(order[back ? 0 : 1].map((id, i) => [id, i]));
    const pads = [...profile.pads.filter((p) => !gone.has(p.id)), ...into.filter((p) => !profile.pads.some((x) => x.id === p.id))];
    profile.pads = pads.map((p, i) => [p, place.get(p.id) ?? pads.length + i]).sort((a, b) => a[1] - b[1]).map(([p]) => p);
  }
  const touched = new Set();
  for (const e of edits) {
    const pad = profile.pads.find((p) => p.id === e.id);
    if (!pad) continue;
    pad[e.key] = JSON.parse(back ? e.before : e.after);
    if (e.key === 'fileId') engine.stopPad(pad.id);
    touched.add(pad);
  }
  for (const pad of touched) engine.updatePad(pad, { speed: true });
  for (const r of racks) config.settings[r.key] = JSON.parse(back ? r.before : r.after);
}
function settle(entry) {
  base = snapshot();
  commit('board', 'editor');
  if (entry.racks?.length) commit('settings', 'rebuild');
  if (entry.order || entry.edits?.some((e) => e.key === 'fileId')) warmUp();
}
/** Takes back one entry, wherever it is in the list, or after switching to another board. */
export function revert(entry) {
  if (entry.undone) return;
  mark();
  const i = past.indexOf(entry), newest = i >= 0 && i === past.length - 1;
  if (i >= 0) past.splice(i, 1);
  entry.undone = true;
  if (entry.run) { entry.run(); future = []; base = snapshot(); } else {
    apply(entry, true);
    if (newest) future.push(entry); else future = [];
    settle(entry);
  }
  entry.onundone?.();
}
export function undo() {
  mark();
  const entry = past.at(-1);
  if (entry) revert(entry);
  return entry ?? null;
}
export function redo() {
  mark(); // a fresh change clears what could be redone
  const entry = future.pop();
  if (!entry) return null;
  apply(entry, false);
  entry.undone = false;
  past.push(entry);
  settle(entry);
  return entry;
}
export const canUndo = () => dirty || past.length > 0;
export const canRedo = () => !dirty && future.length > 0;

/** Makes everything `job` does count as one step. */
export async function asOne(job) {
  mark();
  paused++;
  try { return await job(); } finally { paused--; mark(); }
}
export function startHistory() {
  base = snapshot();
  onCommit(() => {
    clearTimeout(timer);
    const settled = () => {
      if (paused) return;
      // Wait for a slider that is still held down, so one drag is one step.
      if (holding) { timer = setTimeout(settled, SETTLE); return; }
      mark();
    };
    timer = setTimeout(settled, SETTLE);
    if (dirty || performance.now() < nextLook) return;
    // Lights up the Undo button right away. Rests between looks, so dragging stays smooth on huge boards.
    const t = performance.now();
    dirty = store.profile === base.profile && !!compare(base, snapshot());
    nextLook = performance.now() + (performance.now() - t) * 12;
  });
  let holding = false, nextLook = 0;
  addEventListener('pointerdown', () => { if (dirty && !paused) mark(); holding = true; }, true); // a new press starts a new step
  for (const t of ['pointerup', 'pointercancel', 'blur']) addEventListener(t, () => { holding = false; }, true);
}
