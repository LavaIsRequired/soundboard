import { addFiles, go, initHotkeys, stopEverything, switchConfig, switchProfile, ui } from './actions.js';
import { engine } from './engine.js';
import { gameMic, startGameMic } from './gamemic.js';
import { startUpdates } from './update.js';
import { startBackups } from './backup.js';
import { commit, loadState, on, setSetting, store, warmUp } from './state.js';
import { startHistory } from './history.js';
import { formatTime } from './util.js';
import { boardPage, markPlaying, showProgress, tickPads, wave } from './ui/board.js';
import { closePanel, h, icon, iconButton, initTips, select, setToastTime, slider, toast } from './ui/components.js';
import { crossfade, enter, flip, keepFocus, setMotion } from './ui/motion.js';
import { editorView } from './ui/editor.js';
import { player, studio } from './studio.js';
import { studioPage, studioPanel, studioPanelKey } from './ui/studio.js';
import { effectsPage, gameMicPage, libraryPage, newProfile, profileMenu, settingsPage, shortcutHelp } from './ui/pages.js';

const $ = (id) => document.getElementById(id);
const PAGES = { board: ['Board', 'board', boardPage], studio: ['Studio', 'studio', studioPage], effects: ['Effects', 'effects', effectsPage], gamemic: ['Game mic', 'mic', gameMicPage], library: ['Profiles and configs', 'library', libraryPage], settings: ['Settings', 'settings', settingsPage] };
/** The room there really is, counting the interface size, which media queries don't. The style sheet uses these names. */
const room = { narrow: false };
function measureRoom() {
  const z = store.settings.uiScale, w = innerWidth / z, tall = innerHeight / z, main = $('main').clientWidth / z, was = room.narrow, root = document.documentElement.classList;
  room.narrow = w <= 1100;
  for (const [name, on] of Object.entries({ narrow: room.narrow, tiny: w <= 760, short: tall <= 720, squat: tall <= 460 })) root.toggle(name, on);
  root.toggle('main860', main <= 860); root.toggle('main700', main <= 700);
  if (was !== room.narrow && $('rail').firstChild) drawRail();
}
let page = null, editor = null;

const drawRail = () => keepFocus($('rail'), () => flip($('rail'), 'data-profile', renderRail));
function renderRail() {
  $('rail').replaceChildren(
    h('nav', { 'aria-label': 'Pages' }, Object.entries(PAGES).map(([k, [name, ico]]) => h('button', { type: 'button', title: room.narrow ? name : null, 'aria-current': ui.page === k ? 'page' : null, onclick: () => go(k) }, icon(ico), h('span', { class: 'label' }, name), k === 'gamemic' && gameMic.state === 'on' && h('span', { class: 'live-dot', title: 'On' })))),
    h('div', { class: 'rail-head' }, h('h2', {}, 'Profiles'), iconButton('plus', 'New profile', newProfile)),
    h('div', { class: 'profiles' }, store.s.profiles.map((p) => h('button', { type: 'button', title: room.narrow ? p.name : null, 'data-profile': p.id, oncontextmenu: (e) => { e.preventDefault(); profileMenu(p, { x: e.clientX, y: e.clientY }); }, 'aria-current': p === store.profile ? 'true' : null, onclick: () => { switchProfile(p.id); go('board'); } }, h('span', { class: 'dot', style: { '--c': p.color } }), h('span', { class: 'label' }, p.name), h('span', { class: 'count' }, p.pads.length)))),
    h('label', { class: 'rail-config' }, h('small', {}, 'Config'), select('Config', store.s.activeConfig, store.s.configs.map((c) => [c.id, c.name]), switchConfig)));
}
function drawPage() { // the grid is measured once it is on the page
  const flipRows = (change) => flip($('main'), 'data-row', change);
  keepFocus($('main'), () => flipRows(() => { page = PAGES[ui.page][2](); $('main').replaceChildren(page); page.fit?.(); }));
}
function drawEditor() {
  closePanel();
  if (ui.page !== 'board') ui.editing = null;
  const key = ui.page === 'studio' ? studioPanelKey() : ui.editing, was = editor, same = was && key === was.key;
  editor = key ? (ui.page === 'studio' ? studioPanel() : editorView(key)) : null;
  // Pads glide to their new places when the editor opens or closes beside them.
  flip($('main'), 'data-pad', () => { if (editor) keepFocus($('editor'), () => $('editor').replaceChildren(editor)); else $('editor').replaceChildren(); page?.fit?.(); });
  if (same) editor?.restoreScroll();
  if (editor && !same) enter(editor, { x: was ? 0 : 10, y: 0 });
  if (!editor && was) document.querySelector(`[data-pad="${was.key}"] .pad-main, [data-clip="${was.key}"]`)?.focus({ preventScroll: true });
  for (const el of document.querySelectorAll('.pad')) el.classList.toggle('editing', el.dataset.pad === ui.editing);
}

// ---------- transport ----------
let bars = [], master, muteBtn, micBtn, now;
function buildTransport() {
  const meter = () => { const fill = h('i'), mark = h('b'); bars.push({ fill, mark, top: 0, since: 0 }); return h('div', { class: 'vu' }, fill, mark); };
  master = slider({ label: 'Main volume', min: 0, max: 1.5, def: 0.85, unit: '%' }, store.settings.masterVolume, (v) => setSetting('masterVolume', v));
  muteBtn = h('button', { type: 'button', class: 'icon-btn', onclick: () => setSetting('muted', !store.settings.muted) });
  micBtn = h('button', { type: 'button', class: 'icon-btn', onclick: () => setSetting('micMuted', !store.settings.micMuted) });
  now = h('div', { class: 'now', role: 'group', 'aria-label': 'Now playing' });
  $('transport').replaceChildren(h('button', { type: 'button', class: 'btn stop-all', onclick: stopEverything }, icon('stop'), 'Stop all'), now, micBtn, h('div', { class: 'meters', 'aria-hidden': 'true' }, meter(), meter()), muteBtn, master);
  drawTransport(); drawNow();
}
function drawTransport() {
  const s = store.settings, set = (b, off, a, z, t) => { b.replaceChildren(icon(off ? z : a)); b.title = t; b.setAttribute('aria-label', t); b.classList.toggle('alert', off); };
  set(muteBtn, s.muted, 'volume', 'muted', s.muted ? 'Unmute sounds' : 'Mute sounds');
  set(micBtn, s.micMuted, 'mic', 'micoff', s.micMuted ? 'Unmute microphone' : 'Mute microphone');
  micBtn.hidden = !engine.secondOn || !(engine.game || s.micEnabled);
  if (!master.contains(document.activeElement)) master.show(s.masterVolume);
}
/** The newest sound gets the full strip; older ones wait beside it as chips. */
let strip = null;
function drawNow() {
  const list = engine.voices, main = list.at(-1), rest = list.slice(0, -1).reverse(), few = rest.slice(0, 4);
  if (!main) { strip = null; now.replaceChildren(h('span', { class: 'dim label' }, player.playing ? `${player.recording ? 'Recording in' : 'Playing'} “${studio.mix.name}”. Only you hear the Studio.` : 'Nothing playing')); return; }
  if (strip?.v !== main) {
    const time = h('span', { class: 'strip-time' }), el = h('div', { class: 'strip playing', style: { '--c': main.pad.color } },
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Stop ${main.pad.name}`, title: 'Stop this sound', onclick: () => engine.stopVoice(main) }, icon('stop')),
      h('span', { class: 'strip-name' }, main.pad.name), wave(main.pad.peaks), time);
    strip = { v: main, el, time };
    if (!now.querySelector('.strip')) enterSoon.push(el);
  }
  const chip = (v) => { v.chip ??= h('button', { type: 'button', class: 'voice', style: { '--c': v.pad.color }, 'aria-label': `Stop ${v.pad.name}`, title: `Stop ${v.pad.name}`, onclick: () => engine.stopVoice(v) }, h('span', {}, v.pad.name), icon('close')); return v.chip; };
  now.replaceChildren(strip.el, ...few.map(chip), ...(rest.length > few.length ? [h('span', { class: 'dim more' }, `+${rest.length - few.length}`)] : []));
  tickNow();
  enterSoon.splice(0).forEach((el) => enter(el, { y: 3 }));
}
const enterSoon = [];
function tickNow() {
  if (!strip) return;
  showProgress(strip.el, strip.v);
  const left = strip.v.remaining, text = left === null ? 'Loop' : `${formatTime(left)} left`;
  if (strip.time.textContent !== text) strip.time.textContent = text;
  for (const v of engine.voices) if (v !== strip.v) v.chip?.style.setProperty('--progress', v.progress.toFixed(2));
}
const METER_FLOOR = -54;
function tickMeters() {
  const mix = player.levels(), levels = engine.levels().map((v, i) => Math.max(v, mix[i])), t = performance.now();
  lit = false;
  levels.forEach((p, i) => {
    const m = bars[i], x = p < 0.001 ? 0 : Math.min(1, Math.max(0, 1 - (20 * Math.log10(p)) / METER_FLOOR));
    if (x >= m.top) { m.top = x; m.since = t; } else if (t - m.since > 900) m.top = Math.max(x, m.top - 0.012); // the peak mark holds, then falls
    m.fill.style.clipPath = `inset(0 ${(1 - x) * 100}% 0 0)`;
    m.mark.style.left = `${m.top * 100}%`; m.mark.style.opacity = m.top > 0.01 ? 1 : 0;
    if (x > 0 || m.top > 0.01) lit = true;
  });
}

// ---------- look ----------
/** The text color that reads best on a color: the theme's own dark or white, or plain black when neither is clear enough. */
function inkOn(color) {
  const [r, g, b] = color.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)), light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const white = 1.05 / (light + 0.05), dark = (light + 0.05) / 0.0573;
  return Math.max(white, dark) < 4.5 ? '#000000' : dark > white ? '#1a1410' : '#ffffff';
}
const light = matchMedia('(prefers-color-scheme: light)');
const LOOK = ['theme', 'accent', 'padStyle', 'padSize', 'padShape', 'padText', 'corners', 'uiScale', 'font', 'motion', 'toastTime'];
const PADS = ['padSize', 'padShape', 'uiScale', 'waveStyle', 'sort', 'hotkeysEnabled'];
const pick = (keys) => keys.map((k) => store.settings[k]).join('|');
const FONTS = { din: 'Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif', plain: '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif', wide: 'Verdana, "DejaVu Sans", sans-serif' };
let lookNow = '', padsNow = '', themeNow = '';
function updateLook() {
  const next = pick(LOOK), theme = pick(['theme']);
  if (next === lookNow) return;
  const swap = themeNow && theme !== themeNow;
  lookNow = next; themeNow = theme;
  if (swap) crossfade(applyLook); else applyLook();
}
function applyLook() {
  const s = store.settings, root = document.documentElement;
  setMotion(s.motion); setToastTime(+s.toastTime);
  root.dataset.shape = s.padShape;
  root.dataset.theme = s.theme === 'system' ? (light.matches ? 'putty' : 'graphite') : s.theme;
  root.dataset.pads = s.padStyle;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(s.accent.slice(i, i + 2), 16));
  const bright = r * 0.299 + g * 0.587 + b * 0.114;
  // Text and outlines use a shifted accent when the chosen one would be hard to see.
  const mark = root.dataset.theme === 'putty' ? 'color-mix(in oklab, var(--accent) 45%, #26241f)' : bright < 130 ? 'color-mix(in oklab, var(--accent) 50%, #fff)' : 'var(--accent)';
  const vars = { '--accent': s.accent, '--mark': mark, '--on-accent': inkOn([r, g, b]), '--display': FONTS[s.font], '--pad-text': `${s.padText}px`, '--pad': `${s.padSize}px`, '--radius': `${s.corners}px` };
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.style.zoom = s.uiScale;
  root.style.setProperty('--zoom', s.uiScale);
  measureRoom();
  // Drawn pictures don't follow the theme by themselves.
  editor?.restyle?.(); page?.restyle?.();
  const css = getComputedStyle(root);
  window.desktop?.setTitleBar(css.getPropertyValue('--bg').trim(), css.getPropertyValue('--text').trim());
}

function dropFiles() {
  const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
  let depth = 0;
  const show = (v) => document.body.classList.toggle('dropping', v);
  addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; show(!page?.drop); } });
  addEventListener('dragleave', (e) => { if (hasFiles(e) && --depth <= 0) { depth = 0; show(false); page?.dragOver?.(null); } });
  addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); page?.dragOver?.(e); } });
  addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; show(false); if (page?.drop) return page.drop(e); go('board'); addFiles(e.dataTransfer.files); });
}

let idle = 0, lit = false;
function frame() {
  requestAnimationFrame(frame);
  // The meters rest once the sound has died away.
  idle = engine.voices.length || engine.ringing.size || player.playing ? 0 : idle + 1;
  if (idle < 90 || lit) {
    tickMeters();
    tickPads();
    tickNow();
  }
  editor?.tick();
  page?.tick?.();
}

async function start() {
  document.documentElement.classList.toggle('desktop', !!window.desktop);
  await loadState();
  updateLook(); padsNow = pick(PADS);
  document.documentElement.style.setProperty('--editor', `${store.s.app.editorWidth}px`);
  startHistory();
  await engine.init(store.settings.latency);
  on('settings', () => { engine.applySettings(store.settings); player.volume(); updateLook(); drawTransport(); const p = pick(PADS); if (p !== padsNow) { padsNow = p; if (ui.page === 'board') page.redraw(); } });
  on('selection', () => { if (ui.page === 'board') page.redraw(); });
  on('board', () => { if (ui.page === 'board') page.redraw(); drawRail(); if (editor && !store.pad(ui.editing)) { ui.editing = null; drawEditor(); } });
  on('page', () => { closePanel(); drawRail(); drawPage(); drawEditor(); $('main').scrollTop = 0; enter(page); });
  on('editor', drawEditor);
  on('profiles', () => { drawRail(); if (ui.page === 'library') drawPage(); });
  on('presets', () => { if (ui.page === 'effects') drawPage(); });
  on('rebuild', () => { if (ui.page !== 'board' && ui.page !== 'studio') drawPage(); });
  on('gamemic', () => { drawRail(); drawTransport(); if (ui.page === 'gamemic' || ui.page === 'board') drawPage(); });
  on('window', () => window.desktop?.applyWindow({ ...store.s.app }));
  on('savefailed', () => toast('Your changes could not be saved. The disk may be full.', { bad: true }));
  engine.addEventListener('voices', () => { drawNow(); markPlaying(); });
  player.addEventListener('state', drawNow);
  engine.addEventListener('route', () => { drawTransport(); });
  engine.addEventListener('problem', (e) => toast(e.detail, { bad: true }));
  navigator.mediaDevices?.addEventListener('devicechange', () => { engine.applySettings(store.settings); commit('rebuild'); });
  light.addEventListener('change', applyLook);
  addEventListener('pointerdown', () => engine.resume(), true);
  addEventListener('resize', measureRoom);
  addEventListener('editorwidth', () => page?.fit?.());
  new ResizeObserver(() => { measureRoom(); requestAnimationFrame(() => page?.fit?.()); }).observe($('main'));
  addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'F1') { e.preventDefault(); shortcutHelp(); }
    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyF') { e.preventDefault(); const box = document.querySelector('#main input[type=search]'); if (box) box.select(); else { go('board'); page.search.focus(); } }
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && (ui.editing || ui.selecting || ui.arrange) && !e.defaultPrevented && !document.querySelector('dialog[open]')) { if (ui.selecting || ui.arrange) { ui.selecting = null; ui.arrange = false; commit('selection'); } else { ui.editing = null; drawEditor(); } } });
  drawRail(); drawPage(); buildTransport(); dropFiles(); initTips(); initHotkeys();
  document.body.classList.add('ready');
  // One quiet ripple across the board when the app opens.
  [...document.querySelectorAll('.pad')].slice(0, 60).forEach((el, i) => enter(el, { y: 10, ms: 260, delay: Math.min(i, 14) * 22 }));
  engine.applySettings(store.settings);
  window.desktop?.applyWindow({ ...store.s.app });
  frame();
  startGameMic();
  startUpdates();
  startBackups(() => toast('The automatic backup could not be saved. The disk may be full.', { bad: true }));
  warmUp();
}
start().catch((e) => { console.error(e); $('main').replaceChildren(h('div', { class: 'empty' }, h('h2', {}, 'Soundboard couldn’t start'), h('p', {}, e.message))); });
