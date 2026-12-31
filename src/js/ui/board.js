import { addFiles, bakePad, changePads, copyEffects, deletePad, deletePads, duplicatePad, edit, exportPad, go, isTaken, pasteEffects, release, sendPads, swapAudio, trigger, ui, visiblePads } from '../actions.js';
import { engine, trimRange } from '../engine.js';
import { gameMic, turnOn } from '../gamemic.js';
import { COLORS, commit, setSetting, store } from '../state.js';
import { formatTime } from '../util.js';
import { askName, button, h, icon, iconButton, menu, pickFiles, select, toast } from './components.js';
import { memeDialog } from './memes.js';
import { recordDialog, speakDialog } from './add.js';
import { openInStudio } from './studio.js';
import { backupLabel, hasSounds, restoreAuto } from '../backup.js';
import { picture, symbol } from './look.js';
import { flip, keepFocus, still } from './motion.js';

const AUDIO = 'audio/*,video/*,.mkv,.mov,.mp3,.wav,.ogg,.oga,.opus,.flac,.m4a,.aac,.weba';
export const pickSounds = async () => addFiles(await pickFiles(AUDIO, true));
const addMenu = (e) => menu(e.currentTarget, [...(window.desktop ? [['Search memes', () => memeDialog()]] : []), ['Choose sounds or videos', pickSounds], ['Record a sound', recordDialog], ...(window.desktop ? [['Type something to say', () => speakDialog()]] : [])]);

export function padMenu(pad, at) {
  const others = store.s.profiles.filter((p) => p !== store.profile);
  const busy = (job, fail) => job.catch(() => toast(fail, { bad: true }));
  const to = (word, move) => (others.length > 3 ? [[`${word} to…`, () => menu(at, others.map((p) => [p.name, () => sendPads([pad], p, move)]))]] : others.map((p) => [`${word} to ${p.name}`, () => sendPads([pad], p, move)]));
  menu(at, [
    ['Edit sound', () => edit(pad.id)], ['Open in Studio', () => openInStudio(pad)], ['Duplicate', () => duplicatePad(pad)], ['Replace audio file', async () => { const [f] = await pickFiles(AUDIO); if (f) swapAudio(pad, f); }],
    ['Copy effects', () => copyEffects(pad)], ...(ui.copied ? [['Paste effects', () => pasteEffects([pad])]] : []), null,
    ['Export as WAV', () => busy(exportPad(pad), 'The export failed.')], ['Save mix as new sound', () => busy(bakePad(pad), 'The mix could not be saved.')],
    ...(others.length ? [null, ...to('Copy', false), ...to('Move', true)] : []),
    null, ['Delete', () => deletePad(pad), { danger: true }],
  ]);
}

/** Small waveform in two layers: a base, and a bright one that is uncovered as the sound plays. */
export function wave(peaks) {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'), lit = document.createElementNS(NS, 'path'), n = peaks.length || 1;
  const style = store.settings.waveStyle, amp = (v) => Math.max(1, v * 19), at = (sign) => peaks.map((v, i) => `${i * 4 + 2} ${20 + sign * amp(v)}`);
  s.setAttribute('viewBox', `0 0 ${n * 4} 40`); s.setAttribute('preserveAspectRatio', 'none'); s.setAttribute('class', `wave ${style}`); s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', !peaks.length ? '' : style === 'bars' ? peaks.map((v, i) => `M${i * 4 + 2} ${20 - amp(v)}V${20 + amp(v)}`).join('') : style === 'filled' ? `M${at(-1).join('L')}L${at(1).reverse().join('L')}Z` : `M${peaks.map((v, i) => `${i * 4 + 2} ${20 + (i % 2 ? 1 : -1) * amp(v)}`).join('L')}`);
  lit.setAttribute('d', p.getAttribute('d')); lit.setAttribute('class', 'lit'); s.append(p, lit);
  return s;
}
/** Puts a pad right before or after another one. */
function movePad(pad, beside, after) {
  const pads = store.profile.pads;
  if (pad === beside) return;
  pads.splice(pads.indexOf(pad), 1);
  pads.splice(pads.indexOf(beside) + after, 0, pad);
  commit('board');
}

/** Seconds one pass of a sound takes, from its settings alone. */
const lengthOf = (p) => { const cut = Math.max(0.01, (p.trimEnd ?? p.duration) - p.trimStart); return p.loop || p.speedEnd == null ? cut / p.speed : (2 * cut) / (p.speed + p.speedEnd); };

let dragged = null;
/** Where a dragged pad would land: on the near side of the pad under the pointer, or after the last one. */
function landing(e) {
  const over = e.target.closest?.('.pad'), el = over ?? [...document.querySelectorAll('.pad')].at(-1);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { el, pad: store.pad(el.dataset.pad), after: !over || e.clientX > r.left + r.width / 2 };
}
const unmark = () => document.querySelectorAll('.pad.drop').forEach((el) => el.classList.remove('drop', 'after'));
function padView(pad, i) {
  const s = store.settings, arrange = ui.arrange, sel = ui.selecting;
  const key = pad.hotkey || (s.hotkeysEnabled && i < 9 && !isTaken(String(i + 1)) ? String(i + 1) : '');
  const main = h('button', {
    type: 'button', class: 'pad-main', 'aria-pressed': sel ? String(sel.has(pad.id)) : null, 'aria-label': sel ? `Select ${pad.name}` : arrange ? `${pad.name}. Use left and right arrow keys to move.` : `Play ${pad.name}`,
    onpointerdown(e) { if (e.button || arrange || sel) return; main.setPointerCapture?.(e.pointerId); trigger(pad, { held: true }); },
    onpointerup: () => !arrange && !sel && release(pad), onpointercancel: () => release(pad),
    onclick(e) {
      if (sel) { if (!sel.delete(pad.id)) sel.add(pad.id); commit('selection'); } else if (e.detail === 0 && !arrange) trigger(pad);
    },
    onkeydown(e) {
      if (e.ctrlKey || e.altKey) return;
      if (!arrange && !sel && e.key === 'F2') { e.preventDefault(); return edit(pad.id); }
      if (!arrange && !sel && e.key === 'Delete') { e.preventDefault(); return deletePad(pad); }
      if (!arrange && /^Arrow/.test(e.key)) { e.preventDefault(); return moveFocus(e.currentTarget, e.key); }
      if (!arrange || !/^Arrow(Left|Right)$/.test(e.key)) return;
      e.preventDefault();
      const right = e.key === 'ArrowRight', shown = visiblePads(), beside = shown[shown.indexOf(pad) + (right ? 1 : -1)]; // past the next one you can see
      if (!beside) return;
      movePad(pad, beside, right);
      document.querySelector(`[data-pad="${pad.id}"] .pad-main`)?.focus();
    },
  },
  h('span', { class: 'pad-head' }, !pad.image && symbol(pad.icon), h('span', { class: 'pad-name' }, pad.name)), s.waveStyle !== 'none' && s.padShape !== 'compact' && wave(pad.peaks),
  h('span', { class: 'pad-foot' }, key && h('kbd', { class: pad.hotkey ? '' : 'auto' }, key), pad.loop && h('span', {}, 'Loop'), pad.effects.some((e) => e.enabled) && h('span', {}, 'FX'), h('span', { class: 'time', 'data-length': formatTime(lengthOf(pad)) }, formatTime(lengthOf(pad)))));
  return h('div', {
    class: `pad ${ui.editing === pad.id ? 'editing' : ''} ${sel?.has(pad.id) ? 'picked' : ''} ${pad.image ? 'pictured' : ''}`, 'data-pad': pad.id, style: { '--c': pad.color }, draggable: arrange ? 'true' : null,
    oncontextmenu(e) { e.preventDefault(); if (!sel) padMenu(pad, { x: e.clientX, y: e.clientY }); },
    ondragstart(e) { dragged = pad; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', pad.name); },
    ondragend() { dragged = null; unmark(); },
  }, pad.image && picture(pad.image, 'pad-picture'), h('i', { class: 'pad-glow' }), main, sel ? h('span', { class: 'pick-mark' }, icon('check')) : iconButton('more', `Options for ${pad.name}`, (e) => padMenu(pad, e.currentTarget), { class: 'icon-btn pad-more' }));
}
/** Arrow keys move between pads by where they are on screen. */
function moveFocus(from, key) {
  const a = from.getBoundingClientRect(), side = key === 'ArrowLeft' || key === 'ArrowRight', dir = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
  const all = [...document.querySelectorAll('.pad-main')];
  if (side) return all[all.indexOf(from) + dir]?.focus();
  let best = null, score = Infinity;
  for (const el of all) { const b = el.getBoundingClientRect(), dy = (b.top - a.top) * dir; if (dy < 4) continue; const d = dy * 4 + Math.abs(b.left - a.left); if (d < score) { score = d; best = el; } }
  best?.focus();
}
function selectionBar() {
  const sel = ui.selecting, pads = store.profile.pads.filter((p) => sel.has(p.id)), n = pads.length, off = { disabled: !n };
  const what = `${n} sound${n === 1 ? '' : 's'}`, others = store.s.profiles.filter((p) => p !== store.profile);
  const setSel = (v) => { ui.selecting = v; commit('selection'); };
  const send = (move) => (e) => menu(e.currentTarget, others.map((p) => [p.name, () => { sendPads(pads, p, move); if (move) setSel(new Set()); }]));
  return h('div', { class: 'banner select-bar', role: 'region', 'aria-label': 'Selected sounds' }, h('strong', { role: 'status' }, n ? `${what} selected` : 'Choose sounds'),
    button('Select all', () => setSel(new Set(visiblePads().map((p) => p.id))), { kind: 'small' }), h('span', { class: 'grow' }),
    button('Category', async () => { const g = await askName('Set category', pads[0].group, 'Apply', { none: 'None', label: 'Category' }); if (g !== null) changePads(pads, g ? `Set the category for ${what}.` : `Removed the category from ${what}.`, (p) => { p.group = g; }); }, { kind: 'small', ...off }),
    button('Color', (e) => menu(e.currentTarget, COLORS.map((c, i) => [['Coral', 'Amber', 'Lime', 'Green', 'Teal', 'Blue', 'Violet', 'Pink'][i], () => changePads(pads, `Changed the color of ${what}.`, (p) => { p.color = c; })])), { kind: 'small', ...off }),
    ui.copied && button('Paste effects', () => pasteEffects(pads), { kind: 'small', ...off }),
    others.length > 0 && button('Copy to', send(false), { kind: 'small', ...off }), others.length > 0 && button('Move to', send(true), { kind: 'small', ...off }),
    button('Delete', () => { deletePads(pads); setSel(new Set()); }, { kind: 'small danger', ...off }), button('Done', () => setSel(null), { kind: 'small primary' }));
}

/** When every board is empty but a backup exists, something probably went wrong. Offers a way back. */
function rescue() {
  const box = h('span', { class: 'rescue' });
  if (window.desktop && !hasSounds()) desktop.backup.list().then(([b]) => { if (b) box.append(button(`Restore ${backupLabel(b)}`, () => restoreAuto(b.name).then(() => location.reload(), () => toast('That backup could not be restored.', { bad: true })))); }).catch(() => {});
  return box;
}
export function boardPage() {
  const grid = h('div', { class: 'grid' }), filters = h('div', { class: 'chips filters' });
  const search = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search sounds', title: 'Ctrl+F', value: ui.search, oninput: (e) => { ui.search = e.target.value; draw(); }, onkeydown: (e) => { if (e.key === 'Enter') { const p = visiblePads()[0]; if (p && ui.search) trigger(p); } else if (e.key === 'Escape' && ui.search) { e.preventDefault(); ui.search = search.value = ''; draw(); } } });
  const arrange = button('Arrange', () => { ui.arrange = !ui.arrange; ui.selecting = null; if (ui.arrange && store.settings.sort !== 'manual') setSetting('sort', 'manual'); draw(); }, { kind: 'tool', ico: 'move', 'aria-label': 'Arrange', title: 'Drag sounds into a new order' });
  const choose = button('Select', () => { ui.selecting = ui.selecting ? null : new Set(); ui.arrange = false; commit('selection'); }, { kind: 'tool', ico: 'select', 'aria-label': 'Select', title: 'Change several sounds at once' });
  const title = h('h1'), addBtn = button('Add sounds', addMenu, { kind: 'primary', ico: 'plus', 'aria-haspopup': 'menu' });
  const sortBox = h('span');
  const SORTS = [['manual', 'My order'], ['name', 'By name'], ['length', 'By length']];
  let shownSort = null;
  const banner = h('div');
  const root = h('div', { class: 'page board',
    ondragover(e) { if (!dragged) return; e.preventDefault(); unmark(); const l = landing(e); if (l && l.pad !== dragged) l.el.classList.add('drop', ...(l.after ? ['after'] : [])); },
    ondragleave: (e) => { if (!root.contains(e.relatedTarget)) unmark(); },
    ondrop(e) { if (!dragged) return; e.preventDefault(); const d = dragged, l = landing(e); dragged = null; unmark(); if (l) movePad(d, l.pad, l.after); } },
    h('div', { class: 'toolbar' }, title, h('div', { class: 'search' }, icon('search'), search), sortBox, arrange, choose, addBtn), banner, filters, grid);
  const draw = () => keepFocus(root, () => flip(grid, 'data-pad', render));
  /** Finds the column count that gives the biggest pads without scrolling, and the widest rows among equals. */
  function fit() {
    const s = store.settings, gap = 10, main = root.parentElement, n = store.profile.pads.length, css = grid.style;
    const ratio = { compact: 0.46, tall: 0.95 }[s.padShape] ?? 0.68;
    let best = null;
    if (main && n) {
      const wide = grid.clientWidth, high = main.clientHeight - (grid.offsetTop - main.offsetTop) - 32, most = s.padSize * 1.9;
      for (let cols = 1; cols <= n && (wide - (cols - 1) * gap) / cols >= Math.min(s.padSize, wide); cols++) {
        const w = Math.min(most, (wide - (cols - 1) * gap) / cols), rows = Math.ceil(n / cols), room = (high - (rows - 1) * gap) / rows;
        if (w * ratio <= room && (!best || w > best.w - 0.5)) best = { w, cols, h: Math.min(room, w * ratio * 1.2) };
      }
    }
    root.classList.toggle('fitted', !!best);
    css.gridTemplateColumns = best ? `repeat(${best.cols}, minmax(0, ${best.w}px))` : '';
    if (best) { css.setProperty('--pad-h', `${Math.floor(best.h)}px`); css.setProperty('--grow', Math.min(1.35, Math.max(1, best.w / s.padSize)).toFixed(3)); } else { css.removeProperty('--pad-h'); css.removeProperty('--grow'); }
  }
  function render() {
    const all = store.profile.pads, s = store.settings, groups = [...new Set(all.map((p) => p.group).filter(Boolean))].sort();
    if (ui.group && !groups.includes(ui.group)) ui.group = '';
    title.textContent = store.profile.name;
    if (shownSort !== s.sort) { shownSort = s.sort; sortBox.replaceChildren(select('Sort sounds', s.sort, SORTS, (v) => { ui.arrange = false; shownSort = v; setSetting('sort', v); })); }
    choose.classList.toggle('on', !!ui.selecting); choose.setAttribute('aria-pressed', String(!!ui.selecting));
    arrange.classList.toggle('on', ui.arrange); arrange.setAttribute('aria-pressed', String(ui.arrange));
    root.classList.toggle('arranging', ui.arrange);
    const chip = (g, label) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(ui.group === g), onclick: () => { ui.group = g; draw(); } }, label);
    filters.replaceChildren(...(groups.length ? [chip('', 'All'), ...groups.map((g) => chip(g, g))] : []));
    const offer = all.length && gameMic.state === 'off' && !store.s.app.gameMicHidden;
    banner.replaceChildren(...(ui.selecting ? [selectionBar()] : offer ? [h('div', { class: 'banner offer' }, icon('mic'), h('p', { class: 'grow' }, 'Play these sounds in games and voice chat through your microphone.'), button('Turn on Game mic', () => { go('gamemic'); turnOn(); }), iconButton('close', 'Hide this', () => { store.s.app.gameMicHidden = true; commit('board'); }))] : []));
    addBtn.classList.toggle('primary', !!all.length); // an empty board has its own main button
    const list = visiblePads();
    if (list.length) grid.replaceChildren(...list.map(padView));
    else if (all.length) grid.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, 'No sounds match'), h('p', {}, 'Try another word, or clear the filter.'), button('Show all sounds', () => { ui.search = search.value = ''; ui.group = ''; draw(); })));
    else grid.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, 'This board is empty'), h('p', {}, `${window.desktop ? 'Search meme sites, or drop' : 'Drop'} audio files anywhere in this window. Most audio files work, and so do videos.`), h('div', { class: 'row' }, ...(window.desktop ? [button('Search memes', () => memeDialog(), { kind: 'primary', ico: 'search' })] : []), button('Choose files', pickSounds, { kind: window.desktop ? '' : 'primary', ico: 'plus' }), button('Record', recordDialog, { ico: 'mic' }), rescue())));
    fit();
    markPlaying();
  }
  render();
  root.redraw = draw;
  root.fit = fit;
  root.search = search;
  return root;
}

/**
 * Uncovers the bright waveform up to where the sound is. Backward sounds uncover from the right.
 * Moves one bar at a time, so most frames have nothing to redraw.
 */
export function showProgress(el, v) {
  const p = v.progress, lit = el.querySelector('.lit');
  if (!lit) { el.style.setProperty('--progress', p.toFixed(3)); return; }
  const [s, e] = trimRange(v.pad, v.buffer), d = v.buffer.duration, a = s / d, b = e / d, steps = (v.pad.peaks.length || 48) * (store.settings.waveStyle === 'bars' ? 1 : 4);
  const left = v.pad.reverse ? b - p * (b - a) : a, right = v.pad.reverse ? b : a + p * (b - a), snap = (x) => (Math.round(x * steps) / steps) * 100;
  const clip = `inset(0 ${(100 - snap(right)).toFixed(2)}% 0 ${snap(left).toFixed(2)}%) view-box`;
  if (lit.dataset.clip !== clip) { lit.dataset.clip = clip; lit.style.clipPath = clip; }
}
const padEl = (id) => document.querySelector(`[data-pad="${id}"]`);
let glowing = new Map(); // pad id -> smoothed loudness
export function markPlaying() {
  for (const el of document.querySelectorAll('.pad')) {
    const on = engine.isPlaying(el.dataset.pad);
    if (on === el.classList.contains('playing')) continue;
    el.classList.toggle('playing', on);
    if (on) { const v = engine.voices.findLast((x) => x.pad.id === el.dataset.pad); showProgress(el, v); continue; }
    el.querySelector('.pad-glow').style.opacity = '';
    const time = el.querySelector('.time');
    if (time) time.textContent = time.dataset.length;
  }
}
export function tickPads() {
  const now = new Map(), glow = !still();
  for (const v of engine.voices) now.set(v.pad.id, { v, level: Math.max(now.get(v.pad.id)?.level ?? 0, glow ? engine.peak(v.meter) : 0) });
  const next = new Map();
  for (const [id, { v, level }] of now) {
    const el = padEl(id);
    if (!el) continue;
    showProgress(el, v);
    // Quick to rise, slow to fall, so it breathes instead of flickering.
    const was = glowing.get(id) ?? 0, target = Math.min(1, Math.sqrt(level)), smooth = was + (target - was) * (target > was ? 0.35 : 0.08);
    next.set(id, smooth);
    if (glow) el.querySelector('.pad-glow').style.opacity = (smooth * 0.85).toFixed(2);
    const time = el.querySelector('.time');
    if (time && v.remaining !== null) { const t = formatTime(v.remaining); if (time.textContent !== t) time.textContent = t; }
  }
  glowing = next;
}
