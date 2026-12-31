// The Studio page: a timeline of tracks and clips. What it changes lives in ../studio.js.
import { commit, COLORS, getBuffer, ingest, LONGEST, normalizeMix, SNAPS, store, TooLong, addBuffer } from '../state.js';
import { encodeSmall, encodeWav, compact, engine, normalizeGain, renderPad, trimRange } from '../engine.js';
import { addClip, audible, canStepBack, canStepForward, change, curveAt, cuttable, endOf, fadesOf, finishTake, fromSource, gridOf, lengthOf, levelAt, MAX_TRACKS, named, newTrack, openMix, player, removeClips, render, restore, setSpeed, splitClips, startStudio, startTake, stepBack, stepForward, storeBuffer, studio, TOP, toSource, trimClip } from '../studio.js';
import { asOne } from '../history.js';
import { go, ui } from '../actions.js';
import { clamp, clone, copyName, count, download, formatTime, formatValue, reason, safeFileName, uid, volToGain } from '../util.js';
import { askName, button, confirmBox, dialog, h, icon, iconButton, menu, pickFiles, readout, select, slider, swatches, toast, toggle, undoToast } from './components.js';
import { speakDialog } from './add.js';
import { memeDialog } from './memes.js';
import { widthHandle } from './editor.js';
import { flip, keepFocus, zoom } from './motion.js';
import { rackView } from './rack.js';

const ROW = 84, NAME = 20, SLOWEST = 2, CLOSEST = 4000; // pixels; the last two are pixels per second
const AUDIO = 'audio/*,video/*,.mkv';
const chosen = new Set();
let view = { from: 0, pps: 100 }, track = '', panel = '', curves = false, copied = [], page = null, scrollTop = 0;

const mix = () => studio.mix;
const picked = () => [...chosen].map((id) => studio.find(id)).filter(Boolean);
const current = () => studio.track(track) ?? mix().tracks[0];
const say = (t) => formatValue(t, 'clock');
const decibels = (v) => (v < 0.004 ? 'Silent' : formatValue(20 * Math.log10(v), 'dB'));
const fail = (e) => toast(reason(e), { bad: true });
const clipLabel = (c) => `${c.name}, starts at ${say(c.start)}, lasts ${formatTime(c.length)}${chosen.has(c.id) ? ', chosen' : ''}`;

// ---------- waveforms ----------
const BLOCK = 256, outlines = new WeakMap();
/** Lowest and highest sample of every block, so long audio draws quickly. */
function outline(buffer) {
  if (!outlines.has(buffer)) {
    const n = Math.ceil(buffer.length / BLOCK), lo = new Float32Array(n), hi = new Float32Array(n);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const d = buffer.getChannelData(c);
      for (let i = 0; i < d.length; i++) { const b = i >> 8, v = d[i]; if (v < lo[b]) lo[b] = v; else if (v > hi[b]) hi[b] = v; }
    }
    outlines.set(buffer, [lo, hi]);
  }
  return outlines.get(buffer);
}
/** Lowest and highest sample between two moments of the audio. */
function reach(buffer, from, to) {
  const rate = buffer.sampleRate, a = clamp(Math.floor(from * rate), 0, buffer.length - 1), b = clamp(Math.ceil(to * rate), a + 1, buffer.length);
  let lo = 1, hi = -1;
  if (b - a > BLOCK * 3) {
    const [l, u] = outline(buffer);
    for (let i = a >> 8; i <= (b - 1) >> 8; i++) { if (l[i] < lo) lo = l[i]; if (u[i] > hi) hi = u[i]; }
  } else for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = a; i < b; i++) { if (d[i] < lo) lo = d[i]; if (d[i] > hi) hi = d[i]; }
  }
  return [lo, hi];
}
/** Sizes a canvas to the screen's real pixels. */
function surface(canvas, w, hh) {
  const k = devicePixelRatio * zoom(), W = Math.round(w * k), H = Math.round(hh * k);
  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;
  const g = canvas.getContext('2d', { willReadFrequently: true }); // hundreds of small pictures scroll better without the graphics card
  g.clearRect(0, 0, W, H);
  return [g, W, H, k];
}

// ---------- the page ----------
export function studioPage() {
  startStudio();
  const ruler = h('canvas', { 'aria-hidden': 'true' }), lines = h('canvas', { class: 'st-lines', 'aria-hidden': 'true' });
  const rows = h('div', { class: 'st-rows' }), scroller = h('div', { class: 'st-scroll', onscroll: () => { if (Math.abs(scroller.scrollTop - scrollTop) < 1) return; scrollTop = scroller.scrollTop; place(); } }, rows);
  const head = h('div', { class: 'st-head', 'aria-hidden': 'true' }), ghost = h('i', { class: 'st-drop', hidden: true }), net = h('i', { class: 'st-net', hidden: true });
  const wide = h('i'), slide = h('div', { class: 'st-slide', tabindex: -1, 'aria-hidden': 'true' }, wide);
  const rulerBox = h('div', { class: 'st-ruler', role: 'slider', tabindex: 0, 'aria-label': 'Playhead', 'aria-valuemin': 0 }, ruler);
  const empty = h('div', { class: 'st-empty' }, h('h2', {}, 'Build a sound'), h('p', {}, 'Drop sounds or videos here, add some from your board, or record. Then layer them, cut them and save the result as one sound.'), h('div', { class: 'row' }, button('Add from board', () => fromBoard()), button('Choose files', () => fromFiles())));
  const timeline = h('div', { class: 'st-view' },
    h('div', { class: 'st-corner' }, h('span', {}, 'Tracks'), iconButton('plus', 'Add a track', addTrack)), rulerBox,
    lines, scroller, h('div', { class: 'st-over' }, net, ghost, empty, head), slide);
  const els = new Map(), lanes = new Map(), heads = new Map();
  let shownOrder = '', laneW = 0, shownAt = -1, held = null;

  // ----- top rows
  const undoBtn = iconButton('undo', 'Undo', () => step(stepBack, 'Undone')), redoBtn = iconButton('redo', 'Redo', () => step(stepForward, 'Redone'));
  undoBtn.title = 'Undo (Ctrl+Z)'; redoBtn.title = 'Redo (Ctrl+Y)';
  const save = button('Save to board', (e) => saveMenu(e.currentTarget), { kind: 'primary' });
  const projects = h('div', { class: 'st-project' });
  const bar = h('div', { class: 'toolbar' }, h('h1', { class: 'grow' }, 'Studio'), projects, h('div', { class: 'st-group st-undo' }, undoBtn, redoBtn), button('Add sound', (e) => menu(e.currentTarget, [['From your board', fromBoard], ...(window.desktop ? [['Search memes', fromMemes]] : []), ['Choose sounds or videos', () => fromFiles()], ...(window.desktop ? [['Type something to say', speak]] : [])]), { ico: 'plus' }), save);
  const play = iconButton('play', 'Play', () => toggle_(), { class: 'icon-btn st-key' }), rec = iconButton('record', 'Record', () => record(), { class: 'icon-btn st-key st-rec' });
  play.title = 'Play (Space)'; rec.title = 'Record onto the chosen track (R)';
  const clock = readout({ label: 'Playhead', unit: 'clock' }, () => player.position, (v) => { seek(v); reveal(v); }, 'st-clock'), total = h('span', { class: 'dim st-total' });
  clock.tabIndex = 0;
  const cut = button('Split', split, { ico: 'cut', title: 'Split at the playhead (S)' }), curveBtn = button('Volume curves', () => setCurves(!curves), { ico: 'curve', title: 'Draw loudness on the clips (V)', 'aria-pressed': 'false' });
  const tempo = readout({ label: 'Tempo', unit: ' bpm' }, () => mix().bpm, (v) => { change('tempo', () => { mix().bpm = clamp(v, 40, 300); }); drawLines(); }, 'exact st-tempo');
  tempo.tabIndex = 0;
  const snap = select('Snapping', mix().snap, SNAPS, (v) => { mix().snap = v; commit(); showTempo(); drawLines(); });
  const showTempo = () => { tempoBox.hidden = !gridOf(mix()); tempo.show(); };
  const tempoBox = h('label', { class: 'st-field st-beat' }, h('span', {}, 'Tempo'), tempo);
  const tools = h('div', { class: 'st-tools' }, h('div', { class: 'st-group' }, iconButton('start', 'Go to the start', () => { seek(0); reveal(0); }), play, rec), h('div', { class: 'st-group st-time' }, clock, total),
    h('div', { class: 'st-group' }, cut, curveBtn), h('div', { class: 'st-group' }, h('div', { class: 'st-field' }, h('span', { 'aria-hidden': 'true' }, 'Snap'), snap), tempoBox),
    h('div', { class: 'st-group st-zoom' }, iconButton('minus', 'Zoom out', () => zoomBy(1 / 1.5)), iconButton('plus', 'Zoom in', () => zoomBy(1.5)), iconButton('fit', 'Show everything', fitAll)));
  const root = h('section', { class: 'page studio', 'aria-label': 'Studio' }, bar, tools, timeline);

  function drawProjects() {
    const list = store.s.mixes;
    projects.replaceChildren(select('Project', mix().id, list.map((m) => [m.id, m.name]), switchTo), iconButton('more', 'Project options', (e) => menu(e.currentTarget, [
      ['New project', async () => { const n = await askName('New project', nameFor('My mix'), 'Create'); if (n) addProject(normalizeMix({ name: n })); }],
      ['Rename', async () => { const n = await askName('Rename project', mix().name); if (n) { change('project name', () => { mix().name = n; }); drawProjects(); } }],
      ['Duplicate', () => addProject(normalizeMix({ ...clone(mix()), id: '', padId: '', name: nameFor(mix().name) }))],
      null, ['Export as WAV', () => busy(async () => download(encodeWav(await render(mix())), `${safeFileName(mix().name)}.wav`))],
      null, ['Delete project', dropProject, { danger: true }],
    ])));
  }
  function addProject(m) { store.s.mixes.push(m); switchTo(m.id); }
  function switchTo(id) { if (player.recording) return toast('Stop recording first.'); openMix(id); forget(); commit('page'); }
  async function dropProject() {
    const m = mix(), clips = m.tracks.reduce((n, t) => n + t.clips.length, 0);
    if (clips && !await confirmBox(`Delete “${m.name}”?`, `Its ${count(clips, 'clip')} and everything you did to them are deleted. Sounds you saved to a board stay there. This can’t be undone.`, 'Delete')) return;
    store.s.mixes = store.s.mixes.filter((x) => x !== m);
    if (!store.s.mixes.length) store.s.mixes.push(normalizeMix({ name: 'My mix' }));
    switchTo(store.s.mixes[0].id);
  }

  // ----- tracks
  function trackMenu(t, at) {
    const all = mix().tracks, i = all.indexOf(t), shift = (d) => change('track order', () => { all.splice(i + d, 0, ...all.splice(i, 1)); });
    menu(at, [['Track settings', () => openPanel(t.id)], ...(all.length >= MAX_TRACKS ? [] : [['Duplicate track', () => change(`copying “${t.name}”`, () => { all.splice(i + 1, 0, { ...clone(t), id: uid(), name: copyName(t.name), clips: t.clips.map((c) => ({ ...clone(c), id: uid() })), effects: t.effects.map((e) => ({ ...clone(e), id: uid() })) }); })]]),
      ...(i > 0 ? [['Move up', () => shift(-1)]] : []), ...(i < all.length - 1 ? [['Move down', () => shift(1)]] : []),
      ...(all.length > 1 ? [null, ['Delete track', () => { change(`deleting “${t.name}”`, () => { mix().tracks = all.filter((x) => x !== t); }); if (panel === t.id) openPanel(''); }, { danger: true }]] : [])]);
  }
  function addTrack() {
    if (mix().tracks.length >= MAX_TRACKS) return toast(`A project can have ${MAX_TRACKS} tracks.`);
    change('adding a track', () => { track = newTrack().id; });
    scroller.scrollTop = scroller.scrollHeight;
  }
  // Undo replaces every track, so these look theirs up each time.
  function flag(id, t, key, letter, word) {
    return h('button', { type: 'button', class: `st-flag ${key}`, 'aria-pressed': String(t[key]), 'aria-label': `${word} ${t.name}`, title: word, onclick: () => { const x = studio.track(id); change(`${word.toLowerCase()} on “${x.name}”`, () => { x[key] = !x[key]; }); } }, letter);
  }
  function headOf(t) {
    const id = t.id, live = () => studio.track(id);
    const name = h('input', { type: 'text', class: 'st-name', value: t.name, maxlength: 40, 'aria-label': 'Track name', onchange: (e) => { const v = e.target.value.trim() || live().name; e.target.value = v; if (v !== live().name) change('track name', () => { live().name = v; }); }, onkeydown: (e) => { if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') e.target.value = live().name; e.stopPropagation(); e.target.blur(); } } });
    const vol = slider({ label: `Volume of ${t.name}`, min: 0, max: 1.5, def: 1, unit: '%' }, t.volume, (v) => change(`volume of “${live().name}”`, () => { live().volume = v; }));
    const fx = t.effects.filter((e) => e.enabled).length;
    const el = h('div', { class: 'st-track', style: { '--c': t.color }, onpointerdown: () => pickTrack(id), oncontextmenu: (e) => { if (e.target === name) return; e.preventDefault(); trackMenu(live(), { x: e.clientX, y: e.clientY }); } },
      h('div', { class: 'st-line' }, name, iconButton('more', `Options for ${t.name}`, (e) => trackMenu(live(), e.currentTarget))),
      h('div', { class: 'st-line' }, flag(id, t, 'mute', 'M', 'Mute'), flag(id, t, 'solo', 'S', 'Solo'), h('button', { type: 'button', class: 'st-flag fx', 'aria-label': `Effects on ${t.name}`, title: fx ? `Effects (${fx})` : 'Effects', 'aria-pressed': String(fx > 0), onclick: () => openPanel(id) }, 'FX'), vol));
    el.vol = vol;
    return el;
  }
  const pickTrack = (id) => { if (track === id) return; track = id; showTrack(); };
  const showTrack = () => { track = current().id; for (const [id, el] of heads) el.classList.toggle('current', id === track); for (const [id, el] of lanes) el.classList.toggle('current', id === track); };

  // ----- clips
  function clipEl(c) {
    const canvas = h('canvas', { 'aria-hidden': 'true' }), name = h('span', { class: 'clip-name' });
    const el = h('div', { class: 'clip', 'data-clip': c.id, tabindex: 0, role: 'group', onfocus: () => { if (!held && el.matches(':focus-visible')) { if (!chosen.has(c.id)) choose([c.id]); reveal(c.start, endOf(c)); } } },
      canvas, name, h('i', { class: 'edge left' }), h('i', { class: 'edge right' }), h('i', { class: 'fade left', title: 'Fade in' }), h('i', { class: 'fade right', title: 'Fade out' }));
    Object.assign(el, { canvas, name, points: [] });
    return el;
  }
  /** Rebuilds what the project's shape decides, and reuses the rest. */
  function draw() {
    const m = mix(), live = new Set(), was = document.activeElement, order = m.tracks.map((t) => t.id).join();
    for (const t of m.tracks) {
      let lane = lanes.get(t.id), hd = heads.get(t.id);
      if (!lane) { lanes.set(t.id, lane = h('div', { class: 'lane', 'data-lane': t.id })); lane.row = h('div', { class: 'st-row', 'data-row': t.id }, lane); }
      lane.style.setProperty('--c', t.color); lane.classList.toggle('quiet', !audible(m, t));
      const looks = JSON.stringify([t.name, t.color, t.mute, t.solo, t.effects.filter((x) => x.enabled).length]);
      if (hd?.looks !== looks) { // a slider being dragged must stay the same slider
        const next = headOf(t);
        next.looks = looks; heads.set(t.id, next);
        if (hd) keepFocus(hd.parentNode, () => hd.replaceWith(next)); else lane.before(next);
      } else if (!hd.vol.contains(was)) hd.vol.show(t.volume);
    }
    if (order !== shownOrder) { shownOrder = order; flip(rows, 'data-row', () => rows.replaceChildren(...m.tracks.map((t) => lanes.get(t.id).row))); }
    for (const id of lanes.keys()) if (!m.tracks.some((t) => t.id === id)) { lanes.delete(id); heads.delete(id); }
    for (const t of m.tracks) for (const c of t.clips) {
      live.add(c.id);
      let el = els.get(c.id);
      if (!el) els.set(c.id, el = clipEl(c));
      if (el.parentNode !== lanes.get(t.id)) lanes.get(t.id).append(el);
    }
    for (const [id, el] of els) if (!live.has(id)) { el.remove(); els.delete(id); chosen.delete(id); }
    scroller.scrollTop = scrollTop;
    empty.hidden = live.size > 0 || !!player.recording;
    save.disabled = !live.size || !!player.recording;
    showTrack(); showTempo(); place();
    if (was !== document.activeElement && was !== document.body && rows.contains(was)) was.focus({ preventScroll: true }); // moving an element drops its focus
  }
  const X = (t) => Math.round(t * view.pps) - Math.round(view.from * view.pps);
  /** Puts everything where the current view says, and draws the waveforms that can be seen. */
  function place() {
    if (!laneW) return;
    const m = mix(), css = getComputedStyle(root), end = lengthOf(m), light = document.documentElement.dataset.theme === 'putty', bg = css.getPropertyValue('--bg').trim(), text = css.getPropertyValue('--text').trim();
    const tall = scroller.clientHeight, shownRow = m.tracks.map((_, i) => (i + 1) * ROW > scrollTop && i * ROW < scrollTop + tall);
    m.tracks.forEach((t, i) => t.clips.forEach((c) => {
      const el = els.get(c.id);
      if (!el) return;
      const a = X(c.start), b = Math.max(a + 3, X(endOf(c))), w = b - a, from = Math.max(0, -a), to = Math.min(w, laneW - a);
      el.style.left = `${a}px`; el.style.width = `${w}px`;
      el.classList.toggle('chosen', chosen.has(c.id)); el.classList.toggle('slim', w < 44); el.classList.toggle('curved', curves);
      el.classList.toggle('lost', player.lost.has(c.fileId));
      const label = clipLabel(c), shown = player.lost.has(c.fileId) ? `${c.name} (audio missing)` : c.name;
      if (el.getAttribute('aria-label') !== label) el.setAttribute('aria-label', label);
      if (el.name.textContent !== shown) el.name.textContent = shown;
      if (to <= from || !shownRow[i]) { el.canvas.style.width = '0'; return; }
      const next = Math.min(to, ...t.clips.filter((o) => o !== c && o.start > c.start && o.start < endOf(c)).map((o) => X(o.start) - a)); // a neighbor on top hides the rest
      el.name.style.left = `${from}px`; el.name.style.maxWidth = `${Math.max(0, next - from)}px`;
      const f = fadesOf(t, c);
      el.style.setProperty('--in', `${Math.min(w, (c.fadeIn || 0) * view.pps)}px`); el.style.setProperty('--out', `${Math.min(w, (c.fadeOut || 0) * view.pps)}px`);
      Object.assign(el.canvas.style, { left: `${from}px`, width: `${to - from}px` });
      drawClip(el, c, f, from, to - from, light ? `color-mix(in oklab, ${t.color} 62%, #000)` : t.color, bg, text);
      drawPoints(el, c, w);
    }));
    drawRuler(css); drawLines(css); movehead();
    const most = Math.max(end * 1.25, end + 10, view.from + laneW / view.pps);
    wide.style.width = `${Math.min(8e6, most * view.pps)}px`;
    const left = view.from * view.pps;
    if (Math.abs(slide.scrollLeft - left) > 1) slide.scrollLeft = left;
    const time = `/ ${say(end)}`;
    if (total.textContent !== time) total.textContent = time;
  }
  const waveH = ROW - 7 - NAME;
  const yOf = (v, H = waveH) => H - (v / TOP) * H;
  function drawClip(el, c, f, from, w, ink, bg, text) {
    const [g, W, H, k] = surface(el.canvas, w, waveH), buffer = player.buffers.get(c.fileId), mid = H / 2, x0 = from / view.pps, dx = 1 / k / view.pps;
    if (!buffer) return;
    g.fillStyle = ink; g.globalAlpha = 0.92;
    let was = null;
    for (let i = 0; i < W; i++) {
      const x = x0 + i * dx;
      if (x > c.length) break;
      const s0 = toSource(c, x), s1 = toSource(c, Math.min(c.length, x + dx)), level = levelAt(c, f, x);
      let [lo, hi] = reach(buffer, Math.min(s0, s1), Math.max(s0, s1));
      lo = clamp(lo * level, -1, 1); hi = clamp(hi * level, -1, 1);
      if (was) { const a = Math.min(lo, was[1]), b = Math.max(hi, was[0]); was = [lo, hi]; lo = a; hi = b; } else was = [lo, hi]; // no gaps between columns
      const top = Math.round(mid - hi * (mid - 1)), low = Math.round(mid - lo * (mid - 1));
      g.fillRect(i, top, 1, Math.max(1, low - top));
    }
    g.globalAlpha = 1;
    // Fades shade the part they take away.
    for (const [len, at] of [[f.into, (x) => x], [f.out, (x) => c.length - x]]) {
      if (len * view.pps < 3) continue;
      const edge = [];
      for (let i = 0; i <= W; i += 2) { const d = at(x0 + i * dx); if (d >= -dx * 2 && d <= len + dx * 2) edge.push([i, H - Math.sin(clamp(d / len, 0, 1) * Math.PI / 2) * H]); }
      if (edge.length < 2) continue;
      g.beginPath(); g.moveTo(edge[0][0], 0); edge.forEach(([x, y]) => g.lineTo(x, y)); g.lineTo(edge.at(-1)[0], 0); g.closePath();
      g.globalAlpha = 0.42; g.fillStyle = bg; g.fill(); g.globalAlpha = 0.8;
      g.beginPath(); edge.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.strokeStyle = ink; g.lineWidth = 1.5 * k; g.stroke(); g.globalAlpha = 1;
    }
    if (curves || c.points.length) {
      const y = (v) => clamp(yOf(v, H), k, H - k), at = (x) => y(curveAt(c.points, toSource(c, x)));
      const xs = [x0, ...c.points.map((p) => fromSource(c, p.t)).filter((x) => x > x0 && x < x0 + W * dx).sort((a, b) => a - b), Math.min(c.length, x0 + W * dx)];
      g.beginPath(); xs.forEach((x, i) => { const px = (x - x0) / dx; if (i) g.lineTo(px, at(x)); else g.moveTo(px, at(x)); });
      g.lineJoin = 'round'; g.strokeStyle = bg; g.globalAlpha = 0.6; g.lineWidth = 4 * k; g.stroke();
      g.strokeStyle = text; g.globalAlpha = curves ? 1 : 0.55; g.lineWidth = 1.5 * k; g.stroke(); g.globalAlpha = 1;
    }
  }
  /** Handles for the volume curve. */
  function drawPoints(el, c, w) {
    const list = curves ? c.points : [];
    while (el.points.length > list.length) el.points.pop().remove();
    list.forEach((p, i) => {
      let b = el.points[i];
      if (!b) { b = h('b', { class: 'point', role: 'slider', tabindex: 0, 'aria-label': 'Volume point', 'aria-valuemin': 0, 'aria-valuemax': 150 }); el.points.push(b); el.append(b); }
      const x = fromSource(c, p.t) * view.pps;
      b.i = i; b.hidden = x < -1 || x > w + 1;
      b.style.left = `${clamp(x, 0, w)}px`; b.style.top = `${NAME + clamp(yOf(p.v), 1, waveH - 1)}px`;
      b.setAttribute('aria-valuenow', Math.round(p.v * 100)); b.setAttribute('aria-valuetext', `${decibels(p.v)} at ${say(c.start + fromSource(c, p.t))}`);
    });
  }
  /** Line spacing that stays readable at any zoom. `size` lines make one labeled step. */
  function spacing() {
    const grid = gridOf(mix());
    if (grid) { let s = grid; const beat = 60 / mix().bpm; while (s * view.pps < 9) s = s < beat ? s * 2 : s < beat * 4 ? beat * 4 : s * 2; let name = Math.max(s, beat); while (name * view.pps < 44) name = name < beat * 4 ? beat * 4 : name * 2; if (name * view.pps > 240 && name <= beat) name = beat / 4; return { small: s, name, text: (t) => { if (name < beat) { const q = Math.round(t / name); return `${Math.floor(q / 16) + 1}.${(Math.floor(q / 4) % 4) + 1}.${(q % 4) + 1}`; } const n = Math.round(t / beat); return n % 4 || name < beat * 4 ? `${Math.floor(n / 4) + 1}.${(n % 4) + 1}` : `${n / 4 + 1}`; } }; }
    const name = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => s * view.pps > 64) ?? 900, places = name < 0.1 ? 2 : name < 1 ? 1 : 0;
    return { small: name / 5, name, text: (t) => (t >= 60 || name >= 60 ? `${Math.floor((t + 1e-6) / 60)}:${((t + 1e-6) % 60).toFixed(places).padStart(places ? places + 3 : 2, '0')}` : `${t.toFixed(places)}s`) };
  }
  const each = (gap, fn) => { for (let i = Math.max(0, Math.floor(view.from / gap)); i * gap < view.from + laneW / view.pps; i++) fn(i * gap, i); };
  function drawRuler(css = getComputedStyle(root)) {
    const [g, W, H, k] = surface(ruler, laneW, 28), s = spacing(), tick = Math.min(s.small, s.name), every = Math.round(s.name / tick);
    g.font = `${11 * k}px ${css.getPropertyValue('--display')}`; g.textBaseline = 'middle';
    each(tick, (t, i) => { const x = Math.round(X(t) * k), main = i % every === 0; g.fillStyle = css.getPropertyValue(main ? '--dim' : '--line'); g.fillRect(x, H - (main ? 10 : 5) * k, Math.max(1, Math.round(k)), H); });
    g.fillStyle = css.getPropertyValue('--dim');
    each(s.name, (t) => { const x = X(t) * k; if (x >= -1 && x + g.measureText(s.text(t)).width + 6 * k < W) g.fillText(s.text(t), x + 5 * k, 11 * k); });
  }
  function drawLines(css = getComputedStyle(root)) {
    if (!laneW) return;
    const [g, , H, k] = surface(lines, laneW, scroller.clientHeight), s = spacing(), every = Math.max(1, Math.round(s.name / s.small));
    g.fillStyle = css.getPropertyValue('--line');
    each(s.small, (t, i) => { const main = i % every === 0; if (!main && !gridOf(mix())) return; g.globalAlpha = main ? 0.5 : 0.22; g.fillRect(Math.round(X(t) * k), 0, Math.max(1, Math.round(k)), H); });
    g.globalAlpha = 1;
  }

  // ----- the view
  function look(from, pps = view.pps) {
    view.pps = clamp(pps, SLOWEST, CLOSEST);
    view.from = clamp(from, 0, Math.max(0, LONGEST - laneW / view.pps));
    place();
  }
  const zoomAt = (t, k) => { const px = (t - view.from) * view.pps, pps = clamp(view.pps * k, SLOWEST, CLOSEST); look(t - px / pps, pps); };
  function zoomBy(k) { const p = player.position, seen = p >= view.from && p <= view.from + laneW / view.pps; zoomAt(seen ? p : view.from + laneW / view.pps / 2, k); }
  function fitAll() { const end = lengthOf(mix()); look(0, end ? (laneW - 24) / end : 100); }
  /** Brings a stretch of time into view with as little movement as possible. */
  function reveal(a, b = a) {
    const span = laneW / view.pps, edge = Math.min(span * 0.08, 40 / view.pps);
    if (a < view.from + (view.from ? edge : 0)) look(a - edge); else if (b > view.from + span - edge) look(Math.min(a - edge, b - span + edge));
  }
  const timeAt = (e) => { const r = rulerBox.getBoundingClientRect(); return (e.clientX - r.left) / zoom() / view.pps + Math.round(view.from * view.pps) / view.pps; };
  const seek = (t) => { player.seek(t); movehead(); };
  function movehead() {
    const t = player.position, x = X(t);
    head.style.transform = `translateX(${x}px)`; head.hidden = x < 0 || x > laneW;
    if (document.activeElement !== clock) clock.show();
    rulerBox.setAttribute('aria-valuemax', Math.ceil(lengthOf(mix()))); rulerBox.setAttribute('aria-valuenow', t.toFixed(3)); rulerBox.setAttribute('aria-valuetext', say(t));
    const off = !!player.recording || !cuttable(t, chosen).length;
    if (cut.disabled !== off) cut.disabled = off;
    shownAt = t;
  }

  // ----- choosing and snapping
  function choose(ids, add = false) {
    if (!add) chosen.clear();
    for (const id of ids) if (add && chosen.has(id)) chosen.delete(id); else chosen.add(id);
    const first = picked()[0];
    if (first) track = first.track.id;
    showTrack(); place();
    if (panel) commit('editor');
  }
  const edges = (skip) => [0, player.at, ...mix().tracks.flatMap((t) => t.clips.filter((c) => !skip.has(c.id)).flatMap((c) => [c.start, endOf(c)]))];
  /** Shifts a set of moments together so the nearest one lands on a line or an edge. Returns the shift. */
  function snapBy(times, skip, off) {
    const m = mix(), grid = gridOf(m), near = 9 / view.pps;
    if (off || m.snap === 'off') return 0;
    let best = grid ? Math.round(times[0] / grid) * grid - times[0] : Infinity;
    for (const t of times) for (const e of edges(skip)) if (Math.abs(e - t) < near && Math.abs(e - t) < Math.abs(best)) best = e - t;
    return Number.isFinite(best) ? best : 0;
  }
  const snapped = (t, skip = new Set(), off = false) => Math.max(0, t + snapBy([t], skip, off));

  // ----- dragging
  /** Follows the pointer until release, and scrolls along when it reaches an edge. Escape puts everything back. */
  function drag(e, move, done) {
    let last = e, moved = false, raf = 0;
    const id = e.pointerId, go = (m) => {
      if (m.pointerId !== id) return;
      last = m;
      if (!moved && Math.abs(m.clientX - e.clientX) + Math.abs(m.clientY - e.clientY) < 4) return;
      if (!moved) { moved = true; timeline.setPointerCapture(id); } // only now, so plain clicks still reach the clip
      move(m);
    };
    const creep = () => {
      raf = requestAnimationFrame(creep);
      const r = rulerBox.getBoundingClientRect(), over = last.clientX > r.right - 16 ? last.clientX - r.right + 16 : last.clientX < r.left + 16 ? last.clientX - r.left - 16 : 0;
      if (moved && over && (over > 0 || view.from > 0)) { look(view.from + clamp(over, -40, 40) * 0.35 / view.pps); move(last); }
    };
    const end = (cancel) => {
      cancelAnimationFrame(raf); held = null;
      removeEventListener('pointermove', go); removeEventListener('pointerup', up); removeEventListener('pointercancel', stop);
      if (timeline.hasPointerCapture(id)) timeline.releasePointerCapture(id);
      timeline.classList.remove('dragging');
      if (cancel) { restore(); draw(); } else done?.(moved, last);
    };
    const up = () => end(false), stop = () => end(true);
    held = stop;
    addEventListener('pointermove', go); addEventListener('pointerup', up); addEventListener('pointercancel', stop);
    creep();
  }
  function moveClips(e, c) {
    const list = picked().map(({ clip, track: t }) => ({ clip, start: clip.start, row: mix().tracks.indexOf(t) })), first = list.find((x) => x.clip === c), grab = timeAt(e), y = e.clientY;
    const least = Math.min(...list.map((x) => x.start)), low = Math.min(...list.map((x) => x.row)), high = Math.max(...list.map((x) => x.row)), ids = new Set(chosen);
    drag(e, (m) => {
      timeline.classList.add('dragging');
      let d = timeAt(m) - grab;
      d += snapBy([first.start + d, first.start + d + c.length], ids, m.altKey);
      d = Math.max(d, -least);
      const down = clamp(Math.round((m.clientY - y) / zoom() / ROW), -low, mix().tracks.length - 1 - high);
      for (const x of list) {
        x.clip.start = Math.min(LONGEST - x.clip.length, x.start + d);
        const now = studio.find(x.clip.id).track, to = mix().tracks[x.row + down];
        if (now !== to) { now.clips.splice(now.clips.indexOf(x.clip), 1); to.clips.push(x.clip); lanes.get(to.id).append(els.get(x.clip.id)); }
      }
      place();
    }, (moved) => {
      if (moved) { track = studio.find(c.id).track.id; change(`moving ${named(list.map((x) => x.clip))}`); }
      els.get(c.id)?.focus({ preventScroll: true });
    });
  }
  function trim(e, c, side) {
    const off = (side === 'left' ? c.start : endOf(c)) - timeAt(e), was = clone(c);
    drag(e, (m) => { Object.assign(c, clone(was)); trimClip(c, side, snapped(timeAt(m) + off, new Set([c.id]), m.altKey)); place(); }, (moved) => moved && change(`trimming “${c.name}”`));
  }
  function fade(e, c, side) {
    const key = side === 'left' ? 'fadeIn' : 'fadeOut', off = c[key] - (side === 'left' ? timeAt(e) - c.start : endOf(c) - timeAt(e));
    drag(e, (m) => { const v = (side === 'left' ? timeAt(m) - c.start : endOf(c) - timeAt(m)) + off; c[key] = v < 3 / view.pps ? 0 : clamp(v, 0, c.length); place(); }, (moved) => moved && change(`${side === 'left' ? 'fade in' : 'fade out'} on “${c.name}”`));
  }
  function bend(e, c, el) {
    const box = () => el.getBoundingClientRect(), spot = (m) => ({ t: clamp(toSource(c, clamp(timeAt(m) - c.start, 0, c.length)), 0, c.duration), v: clamp((1 - ((m.clientY - box().top) / zoom() - 1 - NAME) / waveH) * TOP, 0, TOP) });
    let p, added = false;
    if (e.target.classList.contains('point')) { p = c.points[e.target.i]; e.target.focus(); } else {
      // The ends are pinned first, so one click makes a dip or a bump instead of moving the whole clip.
      if (!c.points.length) for (const x of [0, c.length]) c.points.push({ t: clamp(toSource(c, x), 0, c.duration), v: 1 });
      p = spot(e); added = true;
      if (Math.abs(yOf(p.v) - yOf(curveAt(c.points, p.t))) < 7) p.v = curveAt(c.points, p.t); // a click on the line itself keeps its height
      c.points.push(p); c.points.sort((a, b) => a.t - b.t); place();
      el.points[c.points.indexOf(p)]?.focus();
    }
    const y = e.clientY, v0 = p.v, t0 = p.t, x0 = spot(e).t;
    drag(e, (m) => {
      const i = c.points.indexOf(p), n = spot(m);
      p.t = clamp(t0 + n.t - x0, c.points[i - 1]?.t ?? 0, c.points[i + 1]?.t ?? c.duration);
      p.v = clamp(v0 - ((m.clientY - y) / zoom() / waveH) * TOP, 0, TOP);
      if (!m.altKey && Math.abs(p.v - 1) < 0.03) p.v = 1;
      place();
    }, (moved) => (moved || added) && change(`volume curve on “${c.name}”`));
  }
  function dropPoint(c, i) { change(`volume curve on “${c.name}”`, () => { c.points.splice(i, 1); }); els.get(c.id)?.focus({ preventScroll: true }); }
  function lasso(e, id) {
    const from = timeAt(e), box = scroller.getBoundingClientRect(), z = zoom(), y0 = (e.clientY - box.top) / z + scroller.scrollTop, keep = e.ctrlKey || e.shiftKey ? new Set(chosen) : new Set();
    drag(e, (m) => {
      const to = timeAt(m), y1 = clamp((m.clientY - box.top) / z, 0, box.height / z) + scroller.scrollTop, [a, b] = [from, to].sort((p, q) => p - q), [c, d] = [y0, y1].sort((p, q) => p - q);
      net.hidden = false;
      Object.assign(net.style, { left: `${X(Math.max(0, a))}px`, width: `${X(b) - X(Math.max(0, a))}px`, top: `${c - scroller.scrollTop}px`, height: `${d - c}px` });
      chosen.clear(); keep.forEach((x) => chosen.add(x));
      mix().tracks.forEach((t, i) => { if (i * ROW < d && (i + 1) * ROW > c) for (const x of t.clips) if (x.start < b && endOf(x) > a) chosen.add(x.id); });
      place();
    }, (moved) => {
      net.hidden = true;
      if (moved) { if (panel) commit('editor'); return; }
      pickTrack(id); choose([]); seek(snapped(from, undefined, e.altKey));
    });
  }
  scroller.addEventListener('pointerdown', (e) => {
    const lane = e.target.closest('.lane');
    if (!lane || held) return;
    const el = e.target.closest('.clip'), hit = el && studio.find(el.dataset.clip);
    if (e.button || player.recording) return;
    e.preventDefault();
    if (!hit) { document.activeElement?.blur(); return lasso(e, lane.dataset.lane); }
    const c = hit.clip, side = e.target.classList.contains('left') ? 'left' : 'right';
    el.focus({ preventScroll: true });
    if (e.ctrlKey || e.shiftKey) return choose([c.id], true);
    if (!chosen.has(c.id)) choose([c.id]);
    if (e.target.classList.contains('edge')) trim(e, c, side);
    else if (e.target.classList.contains('fade')) fade(e, c, side);
    else if (curves) bend(e, c, el);
    else moveClips(e, c);
  });
  scroller.addEventListener('click', (e) => { const el = e.target.closest('.clip'); if (el && !e.ctrlKey && !e.shiftKey && !curves && e.detail === 1 && !moving(e) && chosen.size > 1) choose([el.dataset.clip]); });
  let downAt = [0, 0];
  timeline.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; }, true);
  const moving = (e) => Math.abs(e.clientX - downAt[0]) + Math.abs(e.clientY - downAt[1]) >= 4;
  scroller.addEventListener('dblclick', (e) => {
    const el = e.target.closest('.clip'), hit = el && studio.find(el.dataset.clip);
    if (!hit) return;
    if (e.target.classList.contains('point')) return dropPoint(hit.clip, e.target.i);
    if (e.target.classList.contains('fade')) { const key = e.target.classList.contains('left') ? 'fadeIn' : 'fadeOut'; if (hit.clip[key]) change(`${key === 'fadeIn' ? 'fade in' : 'fade out'} on “${hit.clip.name}”`, () => { hit.clip[key] = 0; }); return; }
    if (!curves) openPanel(hit.clip.id);
  });
  scroller.addEventListener('contextmenu', (e) => {
    const el = e.target.closest('.clip'), lane = e.target.closest('.lane');
    if (!lane) return;
    e.preventDefault();
    if (player.recording) return;
    const at = { x: e.clientX, y: e.clientY };
    if (!el) { pickTrack(lane.dataset.lane); const t = snapped(timeAt(e)); return menu(at, [...(copied.length ? [['Paste here', () => { seek(t); paste(); }]] : []), ['Add from board', () => { seek(t); fromBoard(); }], ['Choose sounds or videos', () => { seek(t); fromFiles(); }]]); }
    const { clip } = studio.find(el.dataset.clip);
    if (e.target.classList.contains('point')) return menu(at, [['Delete point', () => dropPoint(clip, e.target.i)]]);
    if (!chosen.has(clip.id)) choose([clip.id]);
    clipMenu(at);
  });
  function clipMenu(at) {
    const list = picked().map((x) => x.clip), t = player.position, bent = list.some((c) => c.points.length);
    menu(at, [['Edit clip', () => openPanel(list[0].id)], ...(cuttable(t, chosen).some((c) => chosen.has(c.id)) ? [['Split at the playhead', split]] : []), ['Duplicate', duplicate], ['Copy', copy], ['Cut', () => { copy(); remove(); }],
      null, ['Reverse', () => change(`reversing ${named(list)}`, () => { for (const c of list) flipClip(c); })], ...(bent ? [['Remove volume curve', () => change(`volume curve on ${named(list)}`, () => { for (const c of list) c.points = []; })]] : []),
      null, ['Delete', remove, { danger: true }]]);
  }
  rulerBox.addEventListener('pointerdown', (e) => {
    if (e.button || held || player.recording) return;
    const to = (m) => seek(snapped(timeAt(m), undefined, m.altKey));
    to(e); drag(e, to);
  });
  timeline.addEventListener('wheel', (e) => {
    if (e.ctrlKey) { e.preventDefault(); return zoomAt(timeAt(e), Math.exp(-e.deltaY * 0.0022)); }
    const side = e.shiftKey ? e.deltaY || e.deltaX : e.deltaX, tall = scroller.scrollHeight > scroller.clientHeight;
    if (side || !tall) { e.preventDefault(); look(view.from + (side || e.deltaY) / view.pps); }
  }, { passive: false });
  slide.addEventListener('scroll', () => { const t = slide.scrollLeft / view.pps; if (Math.abs(t - view.from) * view.pps > 1.5) { view.from = t; place(); } });
  // Buttons here leave the keyboard where it was, so Space keeps meaning Play.
  root.addEventListener('mousedown', (e) => { if (e.target.closest('button:not([role=combobox])')) e.preventDefault(); });

  // ----- actions
  const stopTake = () => finishTake().then((r) => { if (r) { choose([r.clip.id]); toast(`Recorded “${r.clip.name}”.`); } }).catch(fail).finally(draw);
  const toggle_ = () => (player.recording ? stopTake() : player.toggle());
  async function record() {
    if (player.recording) return stopTake();
    const t = current();
    rec.disabled = true;
    try { await startTake(t.id); draw(); reveal(player.at); } catch (e) { fail(e); }
    rec.disabled = false;
  }
  function split() {
    const t = player.position, list = cuttable(t, chosen);
    if (!list.length || player.recording) return;
    choose(splitClips(list, t).map((c) => c.id));
  }
  const remove = () => { removeClips(new Set(chosen)); if (panel && !studio.track(panel)) openPanel(''); };
  const copy = () => { const list = picked(), first = Math.min(...list.map((x) => x.clip.start)); if (list.length) copied = list.map(({ clip, track: t }) => ({ clip: { ...clone(clip), start: clip.start - first }, row: mix().tracks.indexOf(t) })); };
  /** Puts copies in, keeping how they were arranged. */
  function insert(list, at, label) {
    const m = mix(), ids = [];
    change(label, () => { for (const { clip, row } of list) { const c = { ...clone(clip), id: uid(), start: Math.min(LONGEST - 0.01, at + clip.start) }; while (m.tracks.length <= Math.min(row, MAX_TRACKS - 1)) newTrack(m); m.tracks[clamp(row, 0, m.tracks.length - 1)].clips.push(c); ids.push(c.id); } });
    player.load(); choose(ids);
    const all = picked().map((x) => x.clip);
    reveal(Math.min(...all.map((c) => c.start)), Math.max(...all.map(endOf)));
  }
  function paste() {
    if (!copied.length) return;
    const by = mix().tracks.indexOf(current()) - Math.min(...copied.map((x) => x.row));
    insert(copied.map((x) => ({ ...x, row: x.row + by })), player.position, `pasting ${named(copied.map((x) => x.clip))}`);
  }
  function duplicate() {
    const list = picked();
    if (!list.length) return;
    const first = Math.min(...list.map((x) => x.clip.start)), last = Math.max(...list.map((x) => endOf(x.clip)));
    insert(list.map(({ clip, track: t }) => ({ clip: { ...clip, start: clip.start - first }, row: mix().tracks.indexOf(t) })), last, `copying ${named(list.map((x) => x.clip))}`);
  }
  function nudge(dx, dy) {
    const list = picked(), rowsOf = list.map((x) => mix().tracks.indexOf(x.track)), least = Math.min(...list.map((x) => x.clip.start));
    if (dy && (Math.min(...rowsOf) + dy < 0 || Math.max(...rowsOf) + dy >= mix().tracks.length)) return;
    change(`moving ${named(list.map((x) => x.clip))}`, () => list.forEach(({ clip, track: t }, i) => { clip.start = clamp(clip.start + Math.max(dx, -least), 0, LONGEST - clip.length); if (dy) { t.clips.splice(t.clips.indexOf(clip), 1); mix().tracks[rowsOf[i] + dy].clips.push(clip); } }));
    const c = list[0].clip;
    track = studio.find(c.id).track.id; showTrack();
    els.get(c.id)?.focus({ preventScroll: true }); reveal(c.start, endOf(c));
  }
  const setCurves = (v) => { curves = v; curveBtn.classList.toggle('on', v); curveBtn.setAttribute('aria-pressed', String(v)); place(); };
  setCurves(curves);
  let lastStep = null;
  function step(fn, word) { if (held || player.recording) return; const s = fn(); if (!s) return; lastStep?.close(); lastStep = s.label ? toast(`${word}: ${s.label}.`) : null; if (panel) commit('editor'); }
  function openPanel(id) { panel = id; commit('editor'); }

  // ----- adding
  /** At the playhead of the chosen track, or exactly where it was dropped. */
  const put_ = (raw, at, id, exact) => { const r = addClip({ start: at, ...raw }, id, 'adding', exact); choose([r.clip.id]); reveal(r.clip.start, endOf(r.clip)); if (!mix().tracks.some((t) => t.clips.some((c) => c !== r.clip))) roomy(r.clip); return r; };
  /** The first clip should fill a good part of the timeline. */
  const roomy = (c) => { if (c.length * view.pps > laneW * 0.9 || c.length * view.pps < laneW * 0.15) look(0, (laneW * 0.6) / Math.max(0.1, endOf(c))); };
  async function fromFiles(list, at = player.position, id = current().id) {
    list ??= await pickFiles(AUDIO, true);
    const bad = [], long = [], note = [...list].some((f) => f.type.startsWith('video/')) && toast('Taking the sound out of the video…', { sticky: true });
    for (const f of list) {
      try {
        const a = await ingest(f, f.name);
        if (a.duration > LONGEST) { long.push(f.name); continue; }
        player.buffers.set(a.fileId, await getBuffer(a.fileId));
        const r = put_({ fileId: a.fileId, duration: a.duration, name: f.name.replace(/\.[^.]+$/, '') }, at, id);
        at = endOf(r.clip); id = r.track.id;
      } catch (e) { (e instanceof TooLong ? long : bad).push(f.name); }
    }
    if (note) note.close();
    if (bad.length) toast(`Couldn’t read ${bad.join(', ')}. Use MP3, WAV, OGG, FLAC or M4A, or a video that has sound (MP4, MOV, WebM or MKV).`, { bad: true });
    if (long.length) toast(`${long.join(', ')} is too long. Audio can last 30 minutes and a video 20.`, { bad: true });
  }
  async function fromBoard() {
    const list = await boardDialog();
    let at = player.position, id = current().id;
    for (const pad of list) try { const r = put_(await clipFrom(pad), at, id); at = endOf(r.clip); id = r.track.id; } catch { toast(`“${pad.name}” could not be added. Its audio is missing.`, { bad: true }); }
  }
  /** Several in a row line up one after another. */
  function fromMemes() {
    let at = player.position, id = current().id;
    memeDialog(async (blob, name) => {
      const a = await ingest(blob, name);
      player.buffers.set(a.fileId, await getBuffer(a.fileId));
      const r = put_({ fileId: a.fileId, duration: a.duration, name }, at, id);
      at = endOf(r.clip); id = r.track.id;
      return r.track.name;
    });
  }
  const speak = () => speakDialog(async (buffer, name, a, b) => { const made = await storeBuffer(buffer, name); put_({ ...made, name, offset: a, length: b - a }, player.position, current().id); });

  // ----- saving
  async function busy(job) {
    save.disabled = true;
    let note = null;
    const slow = setTimeout(() => { note = toast('Mixing your project…', { sticky: true }); }, 700);
    try { await job(); } catch (e) { fail(e); }
    clearTimeout(slow); note?.close();
    save.disabled = !els.size;
  }
  function saveMenu(at) {
    const old = store.pad(mix().padId);
    if (!old) return busy(toBoard);
    menu(at, [[`Update “${old.name}”`, () => busy(() => updatePad(old))], ['Add as a new sound', () => busy(toBoard)]]);
  }
  async function toBoard() {
    const m = mix(), buffer = await render(m);
    let pad;
    await asOne(async () => { pad = await addBuffer(buffer, m.name, { trimStart: 0, trimEnd: null }); });
    m.padId = pad.id; commit('board');
    undoToast(`Added “${pad.name}” to ${store.profile.name}.`);
  }
  async function updatePad(pad) {
    const a = await ingest(await encodeSmall(await compact(await render(mix()))), mix().name);
    Object.assign(pad, a, { trimStart: 0, trimEnd: null }); engine.stopPad(pad.id);
    commit('board');
    undoToast(`Updated “${pad.name}”.`);
  }

  // ----- keys
  root.keys = (e) => {
    const k = e.key, ctrl = e.ctrlKey || e.metaKey, on = document.activeElement, field = on?.matches?.('input'), typing = field && on.type !== 'range' && on.type !== 'checkbox', any = chosen.size > 0;
    if (k === 'Escape' && held) { held(); return true; }
    if (typing || held || e.altKey || on?.matches?.('[role=combobox]') || on?.closest?.('[role=menu], .color-panel, .options')) return k === 'Escape' && !typing ? false : typing && ctrl ? null : false;
    if (ctrl) {
      const job = { z: e.shiftKey ? () => step(stepForward, 'Redone') : () => step(stepBack, 'Undone'), y: () => step(stepForward, 'Redone') }[k.toLowerCase()] ?? (e.shiftKey || player.recording ? null : { a: () => choose(mix().tracks.flatMap((t) => t.clips.map((c) => c.id))), c: copy, x: () => { copy(); remove(); }, v: paste, d: duplicate, 0: fitAll, '=': () => zoomBy(1.5), '+': () => zoomBy(1.5), '-': () => zoomBy(1 / 1.5) }[k.toLowerCase()]);
      if (job) job();
      return !!job;
    }
    if (k === ' ') { if (on?.matches?.('button, [type=checkbox]')) return false; if (!e.repeat) toggle_(); return true; }
    if (k === 'Escape') { if (panel) openPanel(''); else if (any) choose([]); else if (curves) setCurves(false); else return false; return true; }
    if (field) return false;
    if (k.toLowerCase() === 'r') { if (!e.repeat) record(); return true; }
    if (k.toLowerCase() === 'v') { setCurves(!curves); return true; }
    if (k === '+' || k === '=') { zoomBy(1.5); return true; }
    if (k === '-') { zoomBy(1 / 1.5); return true; }
    if (player.recording) return false;
    if (k.toLowerCase() === 's') { split(); return true; }
    if (k === 'Home' || k === 'End') { const t = k === 'Home' ? 0 : lengthOf(mix()); seek(t); reveal(t); return true; }
    const point = on?.classList?.contains('point') && studio.find(on.closest('.clip').dataset.clip), dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k];
    if (point) {
      const c = point.clip, i = on.i, p = c.points[i];
      if (k === 'Delete' || k === 'Backspace') { dropPoint(c, i); return true; }
      if (!dir) return false;
      change(`volume curve on “${c.name}”`, () => { p.v = clamp(p.v - dir[1] * (e.shiftKey ? 0.1 : 0.02), 0, TOP); p.t = clamp(p.t + dir[0] * (c.reverse ? -1 : 1) * (e.shiftKey ? 0.1 : 0.01), c.points[i - 1]?.t ?? 0, c.points[i + 1]?.t ?? c.duration); });
      return true;
    }
    if ((k === 'Delete' || k === 'Backspace') && any) { remove(); return true; }
    if (k === 'Enter' && any && on?.classList?.contains('clip')) { openPanel(on.dataset.clip); return true; }
    if ((k === 'ContextMenu' || (k === 'F10' && e.shiftKey)) && on?.classList?.contains('clip')) { clipMenu(on); return true; }
    if (dir && !on?.matches?.('button, [role=separator]')) {
      const stepBy = (gridOf(mix()) || 0.1) * (e.shiftKey ? 4 : 1);
      if (any && on !== rulerBox) nudge(dir[0] * stepBy, dir[1]);
      else if (dir[0]) { const t = Math.max(0, player.position + dir[0] * stepBy); seek(t); reveal(t); }
      else { const i = mix().tracks.indexOf(current()) + dir[1]; if (mix().tracks[i]) pickTrack(mix().tracks[i].id); }
      return true;
    }
    return false;
  };

  // ----- hooks for the app
  root.fit = () => {
    // Container queries ignore the app's own zoom, so the width is measured here.
    const room = root.clientWidth;
    if (room) for (const most of [980, 900, 800, 720, 640, 560]) root.classList.toggle(`to${most}`, room <= most);
    const w = rulerBox.clientWidth;
    if (!w) return;
    const first = !laneW;
    laneW = w;
    if (first && !view.seen) { view.seen = true; const end = lengthOf(mix()); if (end) fitAll(); }
    place();
  };
  root.restyle = () => place();
  let live = null;
  /** The take being recorded grows as you speak. */
  function drawTake() {
    const r = player.recording;
    if (!r?.start || r.frame === null) { live?.remove(); live = null; return; }
    live ??= h('div', { class: 'clip taking', 'aria-hidden': 'true' }, h('canvas'));
    const lane = lanes.get(r.trackId);
    if (live.parentNode !== lane) lane?.append(live);
    const start = Math.max(player.from, r.start()), a = X(start), b = Math.max(a + 2, X(player.position)), per = 2048 / engine.ctx.sampleRate, skip = start - r.start();
    Object.assign(live.style, { left: `${a}px`, width: `${b - a}px` });
    const from = Math.max(0, -a), w = Math.max(0, Math.min(b, laneW) - Math.max(0, a)), [g, W, H, k] = surface(live.firstChild, w, waveH);
    Object.assign(live.firstChild.style, { left: `${from}px`, width: `${w}px` });
    g.fillStyle = getComputedStyle(live).color;
    for (let i = 0; i < W; i++) { const p = r.peaks[Math.floor((skip + (from + i / k) / view.pps) / per)] ?? 0, y = Math.max(0.5 * k, p * H * 0.48); g.fillRect(i, H / 2 - y, 1, y * 2); }
  }
  let state = '';
  root.tick = () => {
    const now = player.recording ? 'rec' : player.playing ? 'on' : 'off';
    if (now !== state) {
      state = now;
      play.replaceChildren(icon(now === 'on' ? 'pause' : now === 'rec' ? 'stop' : 'play'));
      const label = now === 'on' ? 'Pause' : now === 'rec' ? 'Stop recording' : 'Play';
      play.setAttribute('aria-label', label); play.title = `${label} (Space)`; delete play.dataset.tip;
      rec.classList.toggle('live', now === 'rec'); rec.setAttribute('aria-pressed', String(now === 'rec')); root.classList.toggle('recording', now === 'rec');
      if (now !== 'rec') { drawTake(); draw(); } else save.disabled = true;
    }
    const back = canStepBack() && now !== 'rec', forward = canStepForward() && now !== 'rec';
    if (undoBtn.disabled === back) undoBtn.disabled = !back;
    if (redoBtn.disabled === forward) redoBtn.disabled = !forward;
    const t = player.position;
    if (t !== shownAt) {
      if (player.playing && !held && (t > view.from + (laneW - 8) / view.pps || t < view.from)) look(t - (player.recording ? laneW * 0.3 : 24) / view.pps); // turn the page
      movehead();
    }
    if (now === 'rec') drawTake();
  };
  root.dragOver = (e) => {
    const lane = e?.target.closest?.('.lane, .st-empty');
    ghost.hidden = !lane;
    if (lane) ghost.style.transform = `translateX(${X(snapped(timeAt(e), undefined, e.altKey))}px)`;
  };
  root.drop = (e) => { ghost.hidden = true; const lane = e.target.closest?.('.lane'), files = [...e.dataTransfer.files]; if (lane) fromFiles(files, snapped(timeAt(e), undefined, e.altKey), lane.dataset.lane); else fromFiles(files); };
  root.refresh = draw; root.arrive = () => place(); root.panelTo = openPanel; root.busy = busy;
  drawProjects(); draw();
  page = root;
  return root;
}
/** A project name that isn't taken: "My mix", then "My mix 2". */
function nameFor(n) {
  const names = new Set(store.s.mixes.map((m) => m.name));
  if (!names.has(n)) return n;
  const base = n.replace(/ \d+$/, '').slice(0, 36);
  let i = 2;
  while (names.has(`${base} ${i}`)) i++;
  return `${base} ${i}`;
}
const forget = () => { chosen.clear(); view = { from: 0, pps: 100 }; track = panel = ''; scrollTop = 0; };
const flipClip = (c) => { c.reverse = !c.reverse; };
player.addEventListener('change', () => { if (ui.page === 'studio') { page?.refresh(); panelEl?.follow?.(); } });
player.addEventListener('trouble', (e) => toast(e.detail, { bad: true }));
player.addEventListener('loaded', () => { if (ui.page === 'studio') page?.arrive(); });
document.addEventListener('keydown', (e) => {
  if (ui.page !== 'studio' || !page?.isConnected || e.defaultPrevented || document.querySelector('dialog[open], [data-capturing]')) return;
  if (page.keys(e)) e.preventDefault();
});

// ---------- sounds from the board ----------
/** What a pad becomes on the timeline. A plain one keeps its original audio; one with effects is mixed down first. */
async function clipFrom(pad) {
  const buffer = await getBuffer(pad.fileId), [a, b] = trimRange(pad, buffer), whole = { name: pad.name };
  if (pad.effects.some((e) => e.enabled) || pad.speedEnd != null || (pad.keepPitch && pad.speed !== 1) || pad.pan) return { ...whole, ...await storeBuffer(await renderPad(pad, buffer), pad.name) };
  player.buffers.set(pad.fileId, buffer);
  const gain = 20 * Math.log10(Math.max(0.001, volToGain(pad.volume) * (pad.normalize ? normalizeGain(pad, buffer) : 1)));
  return { ...whole, fileId: pad.fileId, duration: buffer.duration, offset: a, length: (b - a) / pad.speed, speed: pad.speed, reverse: pad.reverse, gain: Math.round(gain * 10) / 10, fadeIn: Math.min(pad.fadeIn, (b - a) / pad.speed / 2), fadeOut: Math.min(pad.fadeOut, (b - a) / pad.speed / 2) };
}
function boardDialog() {
  const all = store.s.profiles.filter((p) => p.pads.length), take = new Set();
  if (!all.length) { toast('Your boards have no sounds yet. Choose a file or record something instead.'); return Promise.resolve([]); }
  let from = all.includes(store.profile) ? store.profile : all[0], ok;
  const find = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search sounds', oninput: () => draw() }), list = h('div', { class: 'pick-list', role: 'group', 'aria-label': 'Sounds' });
  function draw() {
    const q = find.value.trim().toLowerCase(), hits = from.pads.filter((p) => p.name.toLowerCase().includes(q));
    list.replaceChildren(...(hits.length ? hits.map((p) => h('button', { type: 'button', class: 'pick-row', 'aria-pressed': String(take.has(p)), style: { '--c': p.color }, onclick: (e) => { if (!take.delete(p)) take.add(p); e.currentTarget.setAttribute('aria-pressed', String(take.has(p))); show(); } }, h('span', { class: 'dot' }), h('span', { class: 'label' }, p.name), h('span', { class: 'count' }, formatTime(p.duration)), h('span', { class: 'pick-tick' }, icon('check')))) : [h('p', { class: 'dim' }, 'No sounds match.')]));
  }
  const show = () => { ok.disabled = !take.size; ok.textContent = take.size > 1 ? `Add ${take.size} sounds` : 'Add'; };
  draw();
  const body = h('div', { class: 'stack' }, h('div', { class: 'row pick-top' }, h('label', { class: 'search grow' }, icon('search'), find), all.length > 1 && select('Profile', from.id, all.map((p) => [p.id, p.name]), (v) => { from = all.find((p) => p.id === v); draw(); })), list);
  return dialog('Add from your board', body, 'Add', false, 'Cancel', { ready: (b) => { ok = b; show(); find.focus(); } }).then((yes) => (yes ? [...take] : []));
}
/** Starts a project from one sound on the board. */
export async function openInStudio(pad) {
  try {
    const raw = await clipFrom(pad), m = normalizeMix({ name: nameFor(pad.name.slice(0, 40)), tracks: [{ clips: [{ ...raw, start: 0 }] }, {}] }), kept = new Map(player.buffers);
    store.s.mixes.push(m); forget(); openMix(m.id);
    kept.forEach((b, id) => { if (id === raw.fileId) player.buffers.set(id, b); });
    go('studio');
  } catch { toast(`“${pad.name}” could not be opened. Its audio is missing.`, { bad: true }); }
}

// ---------- side panel ----------
let panelEl = null, panelTop = 0;
/** The panel stays open and follows what is chosen. */
export function studioPanelKey() {
  if (!panel) return '';
  if (chosen.size && !studio.track(panel)) panel = picked()[0]?.clip.id ?? '';
  return studio.track(panel) || studio.find(panel) ? panel : (panel = '');
}
const row = (label, control, hint) => h('div', { class: 'field' }, h('div', { class: 'field-label' }, h('span', {}, label), hint && h('small', {}, hint)), control);
export function studioPanel() {
  const isTrack = !!studio.track(panel), key = panel, body = h('div', { class: 'editor-body', onscroll: () => { panelTop = body.scrollTop; } });
  const parts = isTrack ? trackPanel(studio.track(key)) : clipPanel(key);
  body.append(...parts.fields.filter(Boolean));
  const root = h('aside', { class: 'editor', 'aria-label': isTrack ? 'Track settings' : 'Clip settings' }, widthHandle(), h('header', {}, parts.name, iconButton('close', 'Close', () => page.panelTo(''))), body, h('footer', { class: 'row' }, parts.foot, h('span', { class: 'grow' }), parts.drop));
  Object.assign(root, { key, tick: () => parts.tick?.(), restyle: () => parts.restyle?.(), restoreScroll: () => { body.scrollTop = panelTop; }, follow: () => parts.follow?.() });
  panelEl = root;
  return root;
}
const nameBox = (label, get, set) => { const el = h('input', { type: 'text', class: 'name', value: get(), maxlength: 80, 'aria-label': label, onchange: () => { const v = el.value.trim() || get(); el.value = v; if (v !== get()) set(v); } }); return el; };
function clipPanel(id) {
  const all = () => { const l = picked().map((x) => x.clip); return l.some((c) => c.id === id) ? l : [studio.find(id).clip]; }, c = () => studio.find(id)?.clip;
  const each = (label, fn) => change(`${label} on ${named(all())}`, () => all().forEach(fn)), shows = [];
  const slide = (q, get, set) => { const s = slider(q, get(), (v) => each(q.label.toLowerCase(), (x) => set(x, v))); shows.push(() => { if (!s.contains(document.activeElement)) s.show(get()); }); return s; };
  const exact = (label, get, set) => { const r = readout({ label, unit: 'clock' }, get, set, 'exact st-exact'); r.tabIndex = 0; r.show(); shows.push(() => { if (document.activeElement !== r) r.show(); }); return r; };
  const many = all().length > 1, reverse = toggle('Reverse', c().reverse, () => each('reverse', flipClip)), most = Math.max(5, Math.min(30, Math.ceil(c().length)));
  shows.push(() => { reverse.checked = c().reverse; });
  const clear = row('Volume curve', button('Remove', () => each('volume curve', (x) => { x.points = []; })), 'Drawn on the clip');
  const showClear = () => { clear.hidden = !all().some((x) => x.points.length); };
  shows.push(showClear); showClear();
  const name = many ? h('h2', { class: 'grow st-many' }, count(all().length, 'clip')) : nameBox('Clip name', () => c().name, (v) => change('clip name', () => { c().name = v; }));
  if (!many) shows.push(() => { if (document.activeElement !== name) name.value = c().name; });
  return {
    name,
    fields: [
      row('Volume', slide({ label: 'Volume', min: -30, max: 24, def: 0, unit: 'dB' }, () => c().gain, (x, v) => { x.gain = v; })), clear,
      row('Fade in', slide({ label: 'Fade in', min: 0, max: most, def: 0, unit: 's' }, () => c().fadeIn, (x, v) => { x.fadeIn = Math.min(v, x.length); })),
      row('Fade out', slide({ label: 'Fade out', min: 0, max: most, def: 0, unit: 's' }, () => c().fadeOut, (x, v) => { x.fadeOut = Math.min(v, x.length); })),
      h('hr'), row('Speed', slide({ label: 'Speed', min: 0.25, max: 4, def: 1, unit: 'x', log: true }, () => c().speed, setSpeed), 'Faster also sounds higher'), row('Reverse', reverse),
      !many && h('hr'), !many && row('Starts at', exact('Starts at', () => c().start, (v) => change(`moving “${c().name}”`, () => { c().start = clamp(v, 0, LONGEST - c().length); }))),
      !many && row('Lasts', exact('Lasts', () => c().length, (v) => change(`trimming “${c().name}”`, () => trimClip(c(), 'right', c().start + v))), 'No longer than the audio in it'),
    ],
    foot: button('Reset clip', () => each('reset', (x) => { setSpeed(x, 1); Object.assign(x, { gain: 0, fadeIn: 0, fadeOut: 0, reverse: false, points: [] }); })),
    drop: iconButton('trash', many ? 'Delete clips' : 'Delete clip', () => { const ids = new Set(all().map((x) => x.id)); page.panelTo(''); removeClips(ids); }),
    follow: () => { if (c()) shows.forEach((f) => f()); },
  };
}
function trackPanel(t0) {
  const id = t0.id, t = () => studio.track(id), scope = { scope: () => player.scopeOf(id), active: () => player.playing };
  const name = nameBox('Track name', () => t().name, (v) => change('track name', () => { t().name = v.slice(0, 40); }));
  const slide = (q, k) => slider(q, t()[k], (v) => change(`${q.label.toLowerCase()} of “${t().name}”`, () => { t()[k] = v; })), vol = slide({ label: 'Volume', min: 0, max: 1.5, def: 1, unit: '%' }, 'volume'), pan = slide({ label: 'Balance', min: -1, max: 1, def: 0, unit: 'pan' }, 'pan');
  const rack = rackView(t().effects, () => change(`effects on “${t().name}”`), { title: 'Effects', voice: scope });
  return {
    name, fields: [row('Volume', vol), row('Balance', pan), row('Color', swatches(COLORS, t().color, (c) => change(`color of “${t().name}”`, () => { t().color = c; }))), h('hr'), rack],
    foot: button('Reset track', () => { change(`reset on “${t().name}”`, () => { Object.assign(t(), { volume: 1, pan: 0, effects: [] }); }); commit('editor'); }),
    drop: iconButton('trash', 'Delete track', () => { if (mix().tracks.length < 2) return toast('A project needs at least one track.'); page.panelTo(''); change(`deleting “${t().name}”`, () => { mix().tracks = mix().tracks.filter((x) => x.id !== id); }); }),
    tick: () => rack.tick(), restyle: () => rack.restyle(),
    follow: () => { if (!t()) return; if (!vol.contains(document.activeElement)) vol.show(t().volume); if (!pan.contains(document.activeElement)) pan.show(t().pan); if (document.activeElement !== name) name.value = t().name; },
  };
}
