import { bakePad, claimHotkey, deletePad, edit, exportPad, stepBack, stepForward, trigger, ui } from '../actions.js';
import { computePeaks, engine, peaksBetween, playLength, trimRange } from '../engine.js';
import { canRedo, canUndo } from '../history.js';
import { isGlobalSafe } from '../hotkeys.js';
import { PRESETS } from '../presets.js';
import { COLORS, commit, getBuffer, normalizePad, normalizePreset, store } from '../state.js';
import { clamp, clone, formatTime } from '../util.js';
import { askName, button, h, hotkeyInput, icon, iconButton, select, slider, readout, suggestInput, swatches, tabs as tabBarView, toast, toggle, undoToast } from './components.js';
import { lookPicker } from './look.js';
import { enter, keepFocus, zoom } from './motion.js';
import { rackView } from './rack.js';

const Q = {
  volume: { label: 'Volume', min: 0, max: 1.5, def: 1, unit: '%' }, pan: { label: 'Balance', min: -1, max: 1, def: 0, unit: 'pan' },
  speed: { label: 'Speed', min: 0.25, max: 4, def: 1, unit: 'x', log: true }, speedEnd: { label: 'End speed', min: 0.25, max: 4, def: 1, unit: 'x', log: true },
  fadeIn: { label: 'Fade in', min: 0, max: 5, def: 0, unit: 's' }, fadeOut: { label: 'Fade out', min: 0, max: 5, def: 0, unit: 's' },
};
export const MODES = [['restart', 'Start over'], ['overlap', 'Overlap with itself'], ['toggle', 'Press again to stop'], ['hold', 'Play while held']];
let tab = 'sound', presetNote = '', presetsOpen = null, scrolled = { id: '', tab: '', top: 0 };

/** Which part of each sound is in view, so it survives a redraw. */
const zooms = new Map();
const CLOSEST = 0.02; // seconds across the whole view at full zoom

/** Waveform with trim handles. Wheel zooms, Shift+wheel or a drag moves along. */
function waveform(pad, onedit) {
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const handle = (key, label) => h('div', { class: `trim ${key}`, role: 'slider', tabindex: 0, 'aria-label': label, 'aria-valuemin': 0 });
  const a = handle('start', 'Trim start'), b = handle('end', 'Trim end'), head = h('div', { class: 'playhead' }), info = h('p', { class: 'wave-info', role: 'status' });
  const box = h('div', { class: 'wave-box' }, canvas, a, b, head);
  const map = h('canvas', { 'aria-hidden': 'true' }), frameBox = h('i'), overview = h('div', { class: 'overview', hidden: true }, map, frameBox);
  let buffer = null, peaks = null, peaksFor = '', loudest = 0.01, from = 0, to = 1;
  const range = () => trimRange(pad, buffer), at = (t) => (t - from) / (to - from), timeAt = (e, el = box, lo = from, hi = to) => { const r = el.getBoundingClientRect(); return lo + ((e.clientX - r.left) / r.width) * (hi - lo); };
  const field = (label, key) => readout({ label, unit: 's.' }, () => (buffer ? range()[key === 'start' ? 0 : 1] : 0), (v) => buffer && setTrim(key, v), 'exact');
  const fields = { start: field('Trim start', 'start'), end: field('Trim end', 'end') };
  for (const f of Object.values(fields)) f.tabIndex = 0;
  const zoomBtn = (ico, label, run) => iconButton(ico, label, () => { if (buffer) run(); });
  const middle = () => { const [s, e] = range(), c = (from + to) / 2; return to - from >= buffer.duration ? (s + e) / 2 : c; };
  const less = zoomBtn('minus', 'Zoom out', () => zoomAt(middle(), 2)), more = zoomBtn('plus', 'Zoom in', () => zoomAt(middle(), 0.5)), fit = zoomBtn('fit', 'Show the whole sound', () => view(0, buffer.duration));
  const tools = h('div', { class: 'wave-tools' }, h('label', {}, 'Start', fields.start), h('label', {}, 'End', fields.end), h('span', { class: 'grow' }), less, more, fit);

  function view(start, length) {
    const d = buffer.duration;
    length = clamp(length, Math.min(CLOSEST, d), d);
    from = clamp(start, 0, d - length); to = from + length;
    zooms.set(pad.id, [from, to]);
    draw();
  }
  /** Zooms while keeping the moment `t` where it is on screen. */
  const zoomAt = (t, factor) => { const length = clamp((to - from) * factor, Math.min(CLOSEST, buffer.duration), buffer.duration); view(t - clamp(at(t), 0, 1) * length, length); };
  const reveal = (t) => { if (t < from || t > to) view(t - (to - from) / 2, to - from); };

  function place() {
    const [s, e] = range(), d = buffer.duration, whole = to - from >= d - 1e-6;
    for (const [el, v] of [[a, s], [b, e]]) {
      const x = at(v);
      el.style.left = `${x * 100}%`; el.classList.toggle('away', x < -0.001 || x > 1.001);
      el.setAttribute('aria-valuemax', d.toFixed(3)); el.setAttribute('aria-valuenow', v.toFixed(3)); el.setAttribute('aria-valuetext', `${v.toFixed(3)} seconds`);
    }
    for (const f of Object.values(fields)) if (document.activeElement !== f) f.show();
    overview.hidden = whole; less.disabled = fit.disabled = whole; more.disabled = to - from <= CLOSEST + 1e-6;
    frameBox.style.left = `${(from / d) * 100}%`; frameBox.style.width = `${((to - from) / d) * 100}%`;
    info.textContent = `Lasts ${formatTime(playLength(pad, buffer))}${e - s < d - 0.005 ? `, cut from ${formatTime(d)}` : ''}${pad.reverse ? '. Plays backward.' : ''}`;
  }
  /** Size the canvas for the screen, and return it with its drawing tools. */
  function surface(el) {
    const w = (el.width = Math.round(el.clientWidth * devicePixelRatio)), hh = (el.height = Math.round(el.clientHeight * devicePixelRatio));
    return [el.getContext('2d'), w, hh, Math.max(1, Math.floor(w / (3 * devicePixelRatio)))];
  }
  function draw() {
    if (!buffer || !canvas.clientWidth) return;
    place();
    const [g, w, hh, cols] = surface(canvas), key = `${from}|${to}|${cols}`, css = getComputedStyle(canvas), quiet = css.getPropertyValue('--line'), [s, e] = range();
    if (key !== peaksFor) { peaksFor = key; peaks = peaksBetween(buffer, from, to, cols); }
    const ink = document.documentElement.dataset.theme === 'putty' ? `color-mix(in oklab, ${pad.color} 55%, #26241f)` : pad.color; // darker on the light theme, like the pads
    // Fades are in playing time; scale them by speed to draw against the source. Reversed sounds start at the right.
    const speedEnd = pad.loop ? pad.speed : pad.speedEnd ?? pad.speed, rise = pad.fadeIn * pad.speed, fall = pad.loop ? 0 : pad.fadeOut * speedEnd;
    const bars = (list, lo, hi, size, wide, height) => list.forEach((v, i) => {
      const t = lo + ((i + 0.5) / list.length) * (hi - lo), inside = t >= s && t <= e, played = pad.reverse ? e - t : t - s, left = e - s - played;
      const env = inside ? Math.min(1, rise ? played / rise : 1, fall ? left / fall : 1) : 1, amp = Math.max(devicePixelRatio / 2, (v / loudest) * env * height * 0.46);
      size.fillStyle = inside ? ink : quiet;
      size.fillRect(i * (wide / list.length), height / 2 - amp, (wide / list.length) * 0.62, amp * 2);
    });
    bars(peaks, from, to, g, w, hh);
    ruler(g, w, hh, css);
    if (!overview.hidden) { const [mg, mw, mh, mc] = surface(map); bars(computePeaks(buffer, mc), 0, buffer.duration, mg, mw, mh); }
  }
  /** Times along the bottom while zoomed in. */
  function ruler(g, w, hh, css) {
    if (overview.hidden) return;
    const k = devicePixelRatio, step = [0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30, 60, 300].find((x) => (x / (to - from)) * w > 70 * k) ?? 600;
    g.font = `${11 * k}px "Segoe UI", sans-serif`; g.textBaseline = 'bottom';
    for (let i = Math.ceil(from / step); i * step < to; i++) {
      const x = at(i * step) * w, text = step >= 60 ? formatTime(i * step) : `${(i * step).toFixed(step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0)}s`;
      if (x + g.measureText(text).width + 8 * k > w) continue;
      g.fillStyle = css.getPropertyValue('--panel'); g.globalAlpha = 0.75; g.fillRect(x, hh - 15 * k, g.measureText(text).width + 8 * k, 15 * k); g.globalAlpha = 1;
      g.fillStyle = css.getPropertyValue('--dim'); g.fillRect(x, hh - 15 * k, k, 15 * k); g.fillText(text, x + 4 * k, hh - k);
    }
  }
  function setTrim(key, t) {
    const [s, e] = range(), d = buffer.duration;
    if (key === 'start') pad.trimStart = clamp(t, 0, e - 0.01);
    else { const v = clamp(t, s + 0.01, d); pad.trimEnd = v >= d - 0.0005 ? null : v; }
    draw(); onedit();
  }
  /** Follows the pointer from press to release. */
  const drag = (el, begin) => el.addEventListener('pointerdown', (e) => {
    if (e.button || !buffer) return;
    const move = begin(e);
    if (!move) return;
    el.setPointerCapture(e.pointerId);
    const stop = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', stop); el.removeEventListener('pointercancel', stop); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', stop); el.addEventListener('pointercancel', stop);
  });
  for (const [el, key] of [[a, 'start'], [b, 'end']]) {
    drag(el, (e) => { e.stopPropagation(); el.focus(); const off = range()[key === 'start' ? 0 : 1] - timeAt(e); return (m) => setTrim(key, clamp(timeAt(m) + off, from, to)); });
    el.addEventListener('focus', () => buffer && reveal(range()[key === 'start' ? 0 : 1]));
    el.addEventListener('keydown', (e) => {
      const dir = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!dir || !buffer || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      const step = Math.min(0.01, (to - from) / 150) * (e.shiftKey ? 10 : 1);
      setTrim(key, range()[key === 'start' ? 0 : 1] + dir * step);
      reveal(range()[key === 'start' ? 0 : 1]);
    });
  }
  drag(box, (e) => { if (overview.hidden) return null; const x0 = e.clientX, f0 = from, len = to - from, wide = box.getBoundingClientRect().width; return (m) => view(f0 - ((m.clientX - x0) / wide) * len, len); });
  drag(overview, (e) => { const go = (m) => { const len = to - from; view(timeAt(m, overview, 0, buffer.duration) - len / 2, len); }; go(e); return go; });
  box.addEventListener('wheel', (e) => {
    if (!buffer || !(e.deltaX || e.deltaY)) return;
    e.preventDefault();
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) view(from + ((e.deltaX || e.deltaY) / 600) * (to - from), to - from);
    else zoomAt(timeAt(e), 2 ** (e.deltaY / 240));
  }, { passive: false });
  getBuffer(pad.fileId).then((x) => {
    buffer = x; loudest = Math.max(0.01, ...computePeaks(buffer, 400));
    const [lo, hi] = zooms.get(pad.id) ?? [0, x.duration];
    if (hi <= x.duration) [from, to] = [lo, hi]; else [from, to] = [0, x.duration];
    draw();
  }, () => { info.textContent = 'The audio for this sound is missing.'; });
  new ResizeObserver(draw).observe(box);
  const el = h('div', { class: 'wave-area' }, box, overview, tools);
  el.info = info;
  el.draw = draw;
  el.tick = () => {
    const v = engine.voices.findLast((x) => x.pad.id === pad.id);
    if (!v || !buffer) { head.hidden = true; return; }
    const [s, e] = range(), x = at(pad.reverse ? e - v.progress * (e - s) : s + v.progress * (e - s));
    head.hidden = x < 0 || x > 1;
    head.style.left = `${x * 100}%`;
  };
  return el;
}

/** Drag handle on the editor's left edge. */
export function widthHandle() {
  const LEAST = 340, set = (w) => { const v = Math.round(clamp(w, LEAST, 900)); store.s.app.editorWidth = v; document.documentElement.style.setProperty('--editor', `${v}px`); el.setAttribute('aria-valuenow', v); dispatchEvent(new Event('editorwidth')); };
  const real = () => el.parentElement.offsetWidth; // the window can hold it narrower than was asked for
  const el = h('div', { class: 'width-handle', role: 'separator', tabindex: 0, 'aria-orientation': 'vertical', 'aria-label': 'Editor width', 'aria-valuemin': LEAST, 'aria-valuemax': 900, 'aria-valuenow': store.s.app.editorWidth, title: 'Drag to resize. Double-click to reset.',
    onpointerdown(e) {
      if (e.button) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const x = e.clientX, w = real(), z = zoom(), move = (m) => set(w + (x - m.clientX) / z);
      el.addEventListener('pointermove', move);
      el.addEventListener('lostpointercapture', () => { el.removeEventListener('pointermove', move); set(real()); commit(); }, { once: true });
    },
    ondblclick: () => { set(440); commit(); },
    onkeydown(e) { const d = { ArrowLeft: 24, ArrowRight: -24 }[e.key]; if (d) { e.preventDefault(); set(real() + d); set(real()); commit(); } },
  });
  return el;
}

const row = (label, control, hint) => h('div', { class: 'field' }, h('div', { class: 'field-label' }, h('span', {}, label), hint && h('small', {}, hint)), control);

export function editorView(id) {
  const pad = store.pad(id);
  if (!pad) return null;
  const live = (opts) => { engine.updatePad(pad, opts); commit(); };
  const wave = waveform(pad, () => commit());
  const name = h('input', { type: 'text', class: 'name', value: pad.name, maxlength: 80, 'aria-label': 'Sound name', onchange: (e) => { pad.name = e.target.value.trim() || 'Untitled'; e.target.value = pad.name; commit('board'); } });
  const play = button('Play', () => (engine.isPlaying(id) ? engine.stopPad(id) : trigger(pad, { preview: true })), { kind: 'primary', ico: 'play' });
  /** Lit only while the original is what you hear. Pressing it then brings the effects back. */
  let dry = false;
  const compare = button('Hear original', () => trigger(pad, { preview: true, dry: !dry }), { 'aria-pressed': 'false' });
  let rack = null;
  const body = h('div', { class: 'editor-body', onscroll: () => { scrolled = { id, tab, top: body.scrollTop }; } });

  const tabs = { sound: soundTab, effects: effectsTab, trigger: triggerTab, look: lookTab };
  const sliderRow = (key, opts, hint) => row(Q[key].label, slider(Q[key], pad[key] ?? pad.speed, (v) => { pad[key] = v; live(opts); wave.draw(); }), hint);
  const flag = (key, label, hint, after) => row(label, toggle(label, pad[key], (v) => { pad[key] = v; commit('board'); wave.draw(); after?.(); }), hint);
  const restart = () => { if (engine.isPlaying(id)) trigger(pad, { preview: true }); };
  function soundTab() {
    return [
      sliderRow('volume'), flag('normalize', 'Even out loudness', 'Matches this sound to the level of the others', live), sliderRow('pan'),
      h('hr'), sliderRow('speed', { speed: true }),
      row('Speed change', toggle('Speed change', pad.speedEnd != null, (v) => { pad.speedEnd = v ? clamp(pad.speed * 0.5, 0.25, 4) : null; live({ speed: true }); draw(); }), pad.loop ? 'Has no effect while Loop is on' : 'Glides to another speed by the end'),
      pad.speedEnd != null && sliderRow('speedEnd', { speed: true }),
      flag('keepPitch', 'Keep pitch', 'Changes speed without sounding higher or lower', restart), flag('reverse', 'Reverse', '', restart), flag('loop', 'Loop', 'Repeats until stopped', () => { restart(); draw(); }),
      h('hr'), sliderRow('fadeIn'), sliderRow('fadeOut'),
      h('div', { class: 'row' }, button('Reset sound', () => {
        const fresh = normalizePad({});
        for (const k of ['volume', 'pan', 'speed', 'speedEnd', 'keepPitch', 'reverse', 'loop', 'fadeIn', 'fadeOut', 'trimStart', 'trimEnd']) pad[k] = fresh[k];
        live({ speed: true }); commit('board'); wave.draw(); draw();
        undoToast('Sound settings reset.');
      })),
    ];
  }
  function applyPreset(p) {
    const had = pad.effects.length;
    pad.speed = p.speed; pad.speedEnd = null;
    pad.effects = typeof p.effects === 'function' ? p.effects() : normalizePreset(p).effects;
    presetNote = p.name;
    live({ speed: true }); commit('board'); wave.draw(); draw();
    trigger(pad, { preview: true });
    if (had) undoToast(`Applied “${p.name}”.`);
  }
  const savePreset = () => button('Save as preset', async () => {
      const n = await askName('Save effect preset', presetNote ? `My ${presetNote}` : 'My preset');
      if (!n) return;
      store.s.presets.push(normalizePreset({ name: n, speed: pad.speed, effects: clone(pad.effects) }));
      commit('presets'); draw(); toast(`Saved preset “${n}”.`);
    }, { kind: 'small', disabled: !pad.effects.length });
  function effectsTab() {
    const mine = store.s.presets, open = presetsOpen ?? !pad.effects.length, chip = (p) => h('button', { type: 'button', class: 'chip', onclick: () => applyPreset(p) }, p.name);
    return [
      h('h3', {}, h('button', { type: 'button', class: 'folder', 'aria-expanded': String(open), onclick: () => { presetsOpen = !open; draw(); } }, icon('down'), 'Presets')),
      open && h('div', { class: 'chips' }, PRESETS.map(chip), mine.map(chip)),
      rack = rackView(pad.effects, () => { live(); tabBar.label('effects', fxTitle()); }, { title: 'Effect chain', extra: savePreset }),
    ];
  }
  function triggerTab() {
    const hint = () => (!pad.hotkey ? 'Press a key or combination' : !window.desktop ? 'Works while this page is in front' : isGlobalSafe(pad.hotkey) || store.settings.globalPlainKeys ? 'Works everywhere, including in games' : 'Works only while Soundboard is in front. Add Ctrl or Alt, or use an F key, to use it in games.');
    return [
      row('Hotkey', hotkeyInput('Hotkey', pad.hotkey, (v) => { claimHotkey(v, pad); pad.hotkey = v; commit('board'); draw(); }), hint()),
      row('When pressed', select('When pressed', pad.mode, MODES, (v) => { pad.mode = v; commit(); })),
      row('Cut-off group', select('Cut-off group', String(pad.choke), [['0', 'None'], ...Array.from({ length: 8 }, (_, i) => [String(i + 1), `Group ${i + 1}`])], (v) => { pad.choke = +v; commit(); }), 'Sounds in the same group cut each other off'),
      store.settings.voiceShape && row('Keep natural in games', toggle('Keep natural in games', pad.keepNatural, (v) => { pad.keepNatural = v; engine.aimShaper(); commit(); }), 'Skips voice shaping. Best for clips of people talking, which pass filters already.'),
    ];
  }
  function lookTab() {
    const groups = [...new Set(store.profile.pads.map((p) => p.group).filter(Boolean))];
    return [
      row('Symbol or picture', lookPicker(pad, (v) => { Object.assign(pad, v); commit('board'); }), 'Shown on the pad'),
      row('Category', suggestInput('Category', pad.group, groups, 'None', (v) => { pad.group = v; commit('board'); }), 'Adds a filter above the board'),
      row('Color', swatches(COLORS, pad.color, (c) => { pad.color = c; commit('board'); wave.draw(); })),
    ];
  }
  const fxTitle = () => `Effects${pad.effects.length ? ` (${pad.effects.length})` : ''}`;
  const tabBar = tabBarView('Sound settings', [['sound', 'Sound'], ['effects', fxTitle()], ['trigger', 'Trigger'], ['look', 'Look']], tab, (k) => { if (tab === k) return; tab = k; body.scrollTop = 0; draw(); enter(body, { y: 3, ms: 140 }); });
  body.setAttribute('role', 'tabpanel');
  function draw() {
    tabBar.label('effects', fxTitle());
    rack = null;
    keepFocus(body, () => body.replaceChildren(...tabs[tab]().filter(Boolean)));
  }
  draw();
  const undoBtn = iconButton('undo', 'Undo', stepBack), redoBtn = iconButton('redo', 'Redo', stepForward);
  undoBtn.title = 'Undo (Ctrl+Z)'; redoBtn.title = 'Redo (Ctrl+Y)';
  const work = (label, job) => async (e) => { const b = e.currentTarget; b.disabled = true; try { await job(pad); } catch { toast(`${label} failed.`, { bad: true }); } b.disabled = false; };
  const root = h('aside', { class: 'editor', 'aria-label': `Edit ${pad.name}` },
    widthHandle(), h('header', {}, name, undoBtn, redoBtn, iconButton('close', 'Close editor', () => edit(null))), wave, h('div', { class: 'row play-row' }, play, compare, wave.info), tabBar, body,
    h('footer', { class: 'row' }, button('Export WAV', work('Export', exportPad)), button('Save as new sound', work('Saving', bakePad)), h('span', { class: 'grow' }), iconButton('trash', 'Delete sound', () => deletePad(pad))));
  let shown = null;
  root.tick = () => {
    wave.tick();
    rack?.tick();
    if (undoBtn.disabled === canUndo()) undoBtn.disabled = !canUndo();
    if (redoBtn.disabled === canRedo()) redoBtn.disabled = !canRedo();
    const on = engine.isPlaying(id), original = on && engine.voices.findLast((v) => v.pad.id === id).dry;
    if (original !== dry) { dry = original; compare.classList.toggle('on', dry); compare.setAttribute('aria-pressed', String(dry)); }
    if (on !== shown) { shown = on; play.replaceChildren(icon(on ? 'stop' : 'play'), on ? 'Stop' : 'Play'); }
  };
  root.key = ui.editing;
  root.restyle = () => { wave.draw(); rack?.restyle(); };
  root.restoreScroll = () => { if (scrolled.id === id && scrolled.tab === tab) body.scrollTop = scrolled.top; };
  return root;
}
