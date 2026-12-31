import { clamp, formatValue, parseValue } from '../util.js';
import { external, mark, revert } from '../history.js';
import { fromEvent } from '../hotkeys.js';
import { enter, leave, zoom } from './motion.js';

/** Creates an element. Text is always set as text, never as HTML. */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(3).filter((x) => x != null && x !== false));
  return el;
}

const ICONS = {
  board: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', studio: 'M4 5h9v4H4zM9 11h11v4H9zM4 17h7v4H4z', cut: 'M12 3v18M8 7H4v10h4M16 7h4v10h-4', curve: 'M3 18C9 18 9 6 15 6h6M9 12h.01', start: 'M6 5v14M19 5l-9 7 9 7z', pause: 'M7 5h3v14H7zM14 5h3v14h-3z', record: 'M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z', effects: 'M6 3v7M6 14v7M12 3v3M12 10v11M18 3v10M18 17v4M4 12h4M10 8h4M16 15h4',
  mic: 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3', micoff: 'M9 9v2a3 3 0 0 0 5 2.2M15 10V6a3 3 0 0 0-5.7-1.3M5 11a7 7 0 0 0 11 5.7M19 11a7 7 0 0 1-.6 2.8M12 18v3M4 3l16 18',
  library: 'M4 5h16v5H4zM4 14h16v5H4zM8 7.5h.01M8 16.5h.01', settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v4M12 18v4M4.9 4.9l2.9 2.9M16.2 16.2l2.9 2.9M2 12h4M18 12h4M4.9 19.1l2.9-2.9M16.2 7.8l2.9-2.9',
  plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6L6 18', more: 'M5 12h.01M12 12h.01M19 12h.01', play: 'M7 4l13 8-13 8z', stop: 'M6 6h12v12H6z', up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6',
  volume: 'M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11', muted: 'M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5', check: 'M5 12.5l4.5 4.5L19 7.5', select: 'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M8.5 12l2.5 2.5 4.5-5', drop: 'M12 4s6 6.4 6 10.5a6 6 0 0 1-12 0C6 10.4 12 4 12 4z',
  speech: 'M4 5h16v11H11l-4 4v-4H4zM8 9h8M8 12h5', warn: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  undo: 'M9 5L4 10l5 5M4 10h10a6 6 0 0 1 0 12h-3', redo: 'M15 5l5 5-5 5M20 10H10a6 6 0 0 0 0 12h3', earlier: 'M12 20V5M6 11l6-6 6 6', later: 'M12 4v15M6 13l6 6 6-6',
  link: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', minus: 'M5 12h14', fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', image: 'M4 5h16v14H4zM8 10h.01M4 17l5-4 3 2 4-4 4 4', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', move: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3',
};
export function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', `icon i-${name}`); s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', ICONS[name]); s.append(p);
  return s;
}
export const button = (label, onclick, { kind = '', ico, ...rest } = {}) => h('button', { type: 'button', class: `btn ${kind}`, onclick, ...rest }, ico && icon(ico), label);
export const iconButton = (name, label, onclick, props = {}) => h('button', { type: 'button', class: 'icon-btn', 'aria-label': label, title: label, onclick, ...props }, icon(name));

let toastTime = 5;
export const setToastTime = (s) => { toastTime = s; };
/**
 * Message with an Undo button. Pass `run` for actions the history can't see for itself,
 * such as deleting a profile. Ctrl+Z reaches the same step, even after the message is gone.
 */
export function undoToast(text, run) {
  const entry = run ? external(run) : mark();
  if (!entry) return;
  entry.onundone = toast(text, { action: 'Undo', run: () => revert(entry) }).close;
}
/** Short message. Its timer waits while the pointer or keyboard focus is on it. */
export function toast(text, { action, run, bad = false, sticky = false } = {}) {
  // The same message again replaces the first one instead of stacking up.
  for (const old of document.querySelectorAll('#toasts .toast')) if (!action && old.firstChild.textContent === text) old.remove();
  const label = h('span', {}, text);
  let left = false;
  const close = () => { if (left) return; left = true; clearTimeout(timer); leave(el, { x: 8 }); };
  const act = action && (() => { close(); run(); });
  const el = h('div', { class: `toast ${bad ? 'bad' : ''}` }, label, action && button(action, act, { kind: 'small', title: action === 'Undo' ? 'Ctrl+Z' : null }), iconButton('close', 'Dismiss', close));
  const box = document.getElementById('toasts');
  box.append(el);
  for (const old of [...box.querySelectorAll('.toast')].slice(0, -4)) old.remove(); // never the update prompt
  enter(el, { y: 8 });
  let timer = 0;
  const wait = () => { clearTimeout(timer); if (!sticky && toastTime) timer = setTimeout(close, toastTime * (bad || action ? 1800 : 1000)); };
  for (const t of ['pointerenter', 'focusin']) el.addEventListener(t, () => clearTimeout(timer));
  for (const t of ['pointerleave', 'focusout']) el.addEventListener(t, wait);
  wait();
  return { close, update: (t) => { label.textContent = t; } };
}

// ---------- floating panels ----------
let openPanel = null;
export const closePanel = () => openPanel?.();
/** Places `el` beside an element or point and closes it on an outside press, scroll or resize. */
export function float(at, el, { match = false, center = false, onclose } = {}) {
  openPanel?.();
  const host = (at instanceof Element && at.closest('dialog')) || document.body, z = zoom();
  host.append(el);
  const r = at instanceof Element ? at.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y, width: 0 };
  if (match) el.style.minWidth = `${r.width / z}px`;
  const b = el.getBoundingClientRect(), above = r.bottom + b.height + 10 > innerHeight && r.top > innerHeight - r.bottom;
  // Panels wider than a button on the right half of the window line up with its right edge.
  const end = at instanceof Element && b.width > r.width && (r.left + r.right) / 2 > innerWidth / 2;
  const left = clamp(center ? r.left + (r.width - b.width) / 2 : end ? r.right - b.width : r.left, 8, Math.max(8, innerWidth - b.width - 8));
  el.style.left = `${left / z}px`;
  el.style.top = `${clamp(above ? r.top - b.height - 5 : r.bottom + 5, 8, Math.max(8, innerHeight - b.height - 8)) / z}px`;
  el.style.transformOrigin = above ? 'bottom' : 'top';
  enter(el, { y: above ? 4 : -4, size: 0.985, ms: 120 });
  const away = (e) => { if (!el.contains(e.target) && !(at instanceof Element && at.contains(e.target))) close(); };
  const scrolled = (e) => { if (!el.contains(e.target)) close(); };
  function close() {
    if (openPanel !== close) return;
    openPanel = null;
    removeEventListener('pointerdown', away, true); removeEventListener('scroll', scrolled, true); removeEventListener('resize', close);
    leave(el, { ms: 80 });
    onclose?.();
  }
  openPanel = close;
  addEventListener('pointerdown', away, true); addEventListener('scroll', scrolled, true); addEventListener('resize', close);
  return close;
}

let ids = 0;
/** Option list shared by the drop-down and the text field with suggestions. */
function optionList(owner, label, options, current, pick, onclose) {
  const id = `list${++ids}`;
  let active = options.findIndex(([v]) => v === current);
  const rows = options.map(([v, t], i) => h('div', { role: 'option', id: `${id}-${i}`, 'aria-selected': String(v === current), onpointermove: () => { if (active !== i) mark(i, false); }, onclick: () => { close(); pick(v); } }, v === current && icon('check'), h('span', {}, t)));
  const el = h('div', { class: 'options', role: 'listbox', id, 'aria-label': label, onpointerdown: (e) => e.preventDefault() }, rows);
  function mark(i, scroll = true) {
    rows[active]?.classList.remove('active');
    active = i;
    rows[i]?.classList.add('active');
    if (rows[i]) { owner.setAttribute('aria-activedescendant', rows[i].id); if (scroll) rows[i].scrollIntoView({ block: 'nearest' }); } else owner.removeAttribute('aria-activedescendant');
  }
  const close = float(owner, el, { match: true, center: true, onclose() { owner.setAttribute('aria-expanded', 'false'); owner.removeAttribute('aria-activedescendant'); owner.removeAttribute('aria-controls'); onclose(); } });
  owner.setAttribute('aria-expanded', 'true'); owner.setAttribute('aria-controls', id);
  mark(active);
  return { close, mark, choose: () => { if (active >= 0) rows[active].click(); else close(); }, get active() { return active; }, step: (d) => mark(clamp(active < 0 && d < 0 ? rows.length - 1 : active + d, 0, rows.length - 1)) };
}

/** Themed drop-down with full keyboard support: arrows, Home, End, type to find, Enter, Escape. */
export function select(label, value, options, onchange) {
  const text = h('span', { class: 'select-text' });
  let list = null, typed = '', typedAt = 0;
  const show = () => { text.textContent = options.find(([v]) => v === value)?.[1] ?? ''; el.setAttribute('aria-label', `${label}: ${text.textContent}`); };
  const pick = (v) => { if (v === value) return; value = v; show(); onchange(v); };
  const open = () => { list = optionList(el, label, options, value, pick, () => { list = null; }); };
  const el = h('button', {
    type: 'button', class: 'select', role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': 'false',
    onclick: (e) => { if (e.detail === 0 && list) return; if (list) list.close(); else open(); },
    onblur: () => list?.close(),
    onkeydown(e) {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const k = e.key;
      if (!list) {
        if (!['ArrowDown', 'ArrowUp', 'Enter', ' ', 'Home', 'End'].includes(k) && k.length !== 1) return;
        open();
        if (k === 'Home') list.mark(0); else if (k === 'End') list.mark(options.length - 1);
        else if (k.length === 1 && k !== ' ') find(k);
      } else if (k === 'ArrowDown') list.step(1); else if (k === 'ArrowUp') list.step(-1);
      else if (k === 'PageDown') list.step(8); else if (k === 'PageUp') list.step(-8);
      else if (k === 'Home') list.mark(0); else if (k === 'End') list.mark(options.length - 1);
      else if (k === 'Enter' || (k === ' ' && !typed)) list.choose(); else if (k === 'Escape') list.close();
      else if (k === 'Tab') return void list.choose();
      else if (k.length === 1) find(k); else return;
      e.preventDefault(); e.stopPropagation();
    },
  }, text, icon('down'));
  function find(ch) {
    const now = performance.now();
    typed = (now - typedAt > 700 ? '' : typed) + ch.toLowerCase();
    typedAt = now;
    setTimeout(() => { if (performance.now() - typedAt > 690) typed = ''; }, 700);
    const from = typed.length === 1 ? list.active + 1 : Math.max(0, list.active), order = options.map((_, i) => (from + i) % options.length);
    const i = order.find((j) => options[j][1].toLowerCase().startsWith(typed));
    if (i !== undefined) list.mark(i);
  }
  show();
  return el;
}

/** Text field that suggests existing values but accepts anything. */
export function suggestInput(label, value, known, placeholder, onchange) {
  let list = null;
  const commit = (v) => { v = v.trim(); el.value = v; if (v !== value) { value = v; onchange(v); } };
  const suggest = (all) => {
    list?.close();
    const q = el.value.trim().toLowerCase(), hits = known.filter((k) => all || k.toLowerCase().includes(q));
    if (hits.length) { list = optionList(el, label, hits.map((k) => [k, k]), value, commit, () => { list = null; }); list.mark(-1); }
  };
  const el = h('input', {
    type: 'text', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-label': label, value, placeholder, maxlength: 40, autocomplete: 'off',
    onclick: () => list || suggest(true), oninput: () => suggest(false), onblur: () => { list?.close(); commit(el.value); },
    onkeydown(e) {
      if (e.key === 'ArrowDown') { if (list) list.step(1); else suggest(true); } else if (e.key === 'ArrowUp' && list) list.step(-1);
      else if (e.key === 'Enter') { if (list && list.active >= 0) list.choose(); else { list?.close(); commit(el.value); } }
      else if (e.key === 'Escape' && list) list.close(); else return;
      e.preventDefault(); e.stopPropagation();
    },
  });
  return el;
}

/** Tabs with one sliding underline and arrow-key movement. */
export function tabs(label, items, current, onpick) {
  const line = h('i', { class: 'tab-line' });
  const btns = items.map(([k, t]) => h('button', { type: 'button', role: 'tab', onclick: () => { set(k); onpick(k); } }, t));
  const el = h('div', { class: 'tabs', role: 'tablist', 'aria-label': label, onkeydown(e) {
    const i = btns.indexOf(document.activeElement), to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: btns.length - 1 }[e.key];
    if (to === undefined || i < 0) return;
    e.preventDefault();
    const b = btns[(to + btns.length) % btns.length];
    b.click(); b.focus();
  } }, btns, line);
  function place() { const b = btns[items.findIndex(([k]) => k === current)]; if (b?.offsetWidth) { line.style.left = `${b.offsetLeft}px`; line.style.width = `${b.offsetWidth}px`; } }
  function set(k) { current = k; btns.forEach((b, i) => { const on = items[i][0] === k; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }); place(); }
  set(current);
  new ResizeObserver(place).observe(el);
  el.label = (k, t) => { btns[items.findIndex(([x]) => x === k)].textContent = t; place(); };
  return el;
}

export function toggle(label, value, onchange, id) {
  return h('input', { type: 'checkbox', role: 'switch', class: 'switch', 'aria-label': label, checked: value, id, onchange: (e) => onchange(e.target.checked) });
}
const toPos = (q, v) => (q.log ? Math.log(v / q.min) / Math.log(q.max / q.min) : (v - q.min) / (q.max - q.min));
const fromPos = (q, x) => (q.log ? q.min * (q.max / q.min) ** x : q.min + x * (q.max - q.min));
const quantize = (q, v) => clamp(q.step ? Math.round(v / q.step) * q.step : v, q.min, q.max);

/** Editable readout: click and type an exact value, Enter to apply. */
export function readout(q, get, set, cls) {
  const el = h('input', { type: 'text', class: `readout ${cls}`, 'aria-label': `${q.label}, exact value`, tabindex: -1, spellcheck: 'false' });
  el.show = () => { el.value = formatValue(get(), q.unit); };
  el.addEventListener('focus', () => el.select());
  el.addEventListener('change', () => { const v = parseValue(el.value, q.unit); if (v !== null) set(v); el.show(); });
  el.addEventListener('blur', el.show);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') el.show(); e.preventDefault(); e.stopPropagation(); (el.owner ?? el).focus(); } });
  return el;
}
/** Shared arrow-key steps for sliders. Returns the new value, or null for other keys. */
function keyStep(q, v, e) {
  const dir = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5 }[e.key];
  if (dir) {
    const n = fromPos(q, clamp(toPos(q, v) + dir * (e.shiftKey ? 0.004 : 0.02), 0, 1));
    return q.step && Math.abs(n - v) < q.step * Math.abs(dir) ? v + Math.sign(dir) * q.step * Math.abs(dir) : n;
  }
  return e.key === 'Home' ? q.min : e.key === 'End' ? q.max : null;
}

/** Slider with an editable readout. Double-click returns to the default. */
export function slider(q, value, oninput) {
  let v = value;
  const input = h('input', { type: 'range', min: 0, max: 1, step: 0.001, 'aria-label': q.label });
  const zero = !q.log && q.min < 0 && q.max > 0 ? toPos(q, 0) : 0; // fill grows from zero on +/- controls
  const show = (nv) => { v = nv; const x = toPos(q, v); if (+input.value !== x) input.value = x; input.style.setProperty('--p', `${Math.max(x, zero) * 100}%`); input.style.setProperty('--z', `${Math.min(x, zero) * 100}%`); input.setAttribute('aria-valuetext', formatValue(v, q.unit)); if (document.activeElement !== out) out.show(); };
  const set = (nv) => { nv = quantize(q, nv); show(nv); oninput(nv); };
  const out = readout(q, () => v, set, 'wide');
  out.owner = input;
  show(value);
  input.addEventListener('input', () => set(fromPos(q, +input.value)));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); return out.focus(); }
    const n = keyStep(q, v, e);
    if (n !== null) { e.preventDefault(); set(n); }
  });
  if (q.def !== undefined) { input.title = 'Double-click to reset. Press Enter to type a value.'; input.addEventListener('dblclick', () => set(q.def)); }
  const el = h('div', { class: 'slider' }, input, out);
  el.show = show;
  return el;
}

/** Click, then press a key combination. Escape cancels, Backspace alone clears. */
export function hotkeyInput(label, value, onchange) {
  const text = () => value || 'Set hotkey';
  const b = h('button', { type: 'button', class: `hotkey ${value ? 'set' : ''}`, 'aria-label': `${label}: ${text()}` }, text());
  const clear = iconButton('close', `Clear ${label}`, () => { finish(''); b.focus(); }, { class: 'icon-btn hotkey-clear' });
  const showClear = () => { clear.hidden = !value; };
  showClear();
  const finish = (nv) => {
    delete b.dataset.capturing;
    removeEventListener('keydown', key, true); removeEventListener('pointerdown', away, true);
    if (nv !== undefined && nv !== value) { value = nv; onchange(nv); }
    b.textContent = text(); b.classList.toggle('set', !!value); showClear(); b.setAttribute('aria-label', `${label}: ${text()}`);
  };
  const away = (e) => { if (e.target !== b) finish(); };
  const key = (e) => {
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.key === 'Escape') return finish();
    if (e.key === 'Backspace' && !e.ctrlKey && !e.altKey && !e.shiftKey) return finish('');
    const hk = fromEvent(e);
    if (hk) finish(hk);
  };
  b.addEventListener('click', () => {
    if ('capturing' in b.dataset) return;
    b.dataset.capturing = ''; b.textContent = 'Press keys…';
    addEventListener('keydown', key, true); addEventListener('pointerdown', away, true);
  });
  return h('span', { class: 'hotkey-wrap' }, b, clear);
}

/** items: [label, fn, {danger}] or null for a divider. */
export function menu(at, items) {
  const back = document.activeElement;
  const el = h('div', { class: 'menu', role: 'menu' }, items.map((it) => (it ? h('button', { type: 'button', role: 'menuitem', tabindex: -1, class: it[2]?.danger ? 'danger' : '', onpointermove: (e) => e.currentTarget.focus({ preventScroll: true }), onclick: () => { shut(); it[1](); } }, it[0]) : h('hr'))));
  const all = [...el.querySelectorAll('button')], close = float(at, el);
  const shut = () => { close(); if (back?.isConnected) back.focus({ preventScroll: true }); };
  el.addEventListener('keydown', (e) => {
    const i = all.indexOf(document.activeElement), n = all.length;
    if (e.key === 'Escape' || e.key === 'Tab') shut();
    else if (e.key === 'ArrowDown') all[(i + 1) % n].focus(); else if (e.key === 'ArrowUp') all[(i - 1 + n) % n].focus();
    else if (e.key === 'Home') all[0].focus(); else if (e.key === 'End') all[n - 1].focus();
    else if (e.key.length === 1 && e.key !== ' ') all[Array.from({ length: n }, (_, j) => (i + 1 + j) % n).find((j) => all[j].textContent.toLowerCase().startsWith(e.key.toLowerCase()))]?.focus();
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  all[0].focus({ preventScroll: true });
}

/**
 * `ready` receives the main button once the dialog is on screen. `atRisk` returns a question while closing would
 * lose something; then a press outside does nothing, and Escape asks first.
 */
export function dialog(title, body, ok, danger, cancel = 'Cancel', { ready, atRisk } = {}) {
  return new Promise((resolve) => {
    let answer = false;
    const finish = (v) => { if (d.inert) return; document.removeEventListener('keydown', onKey); answer = v; d.inert = true; d.classList.add('closing'); leave(d, { y: 4 }).then(() => { if (back?.isConnected) back.focus({ preventScroll: true }); resolve(answer); }); };
    const d = h('dialog', { 'aria-label': title, closedby: 'none' }, h('form', { onsubmit: (e) => { e.preventDefault(); finish(true); } }, h('h2', {}, title), body, h('div', { class: 'row end' }, cancel && h('button', { type: 'button', class: 'btn', onclick: () => finish(false) }, cancel), h('button', { class: `btn ${danger ? 'danger' : 'primary'}` }, ok))));
    let asking = false;
    const leaveSafely = async () => {
      const question = atRisk?.();
      if (!question) return finish(false);
      if (asking) return;
      asking = true;
      if (await confirmBox(question, 'It can’t be brought back.', 'Discard')) finish(false);
      asking = false;
    };
    // Browsers may close a dialog on Escape without asking, so they are told not to. Only the newest dialog answers.
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || [...document.querySelectorAll('dialog[open]:not([inert])')].at(-1) !== d) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      leaveSafely();
    };
    document.addEventListener('keydown', onKey);
    let pressed = false;
    d.addEventListener('pointerdown', (e) => { pressed = e.target === d; });
    d.addEventListener('click', (e) => { if (e.target === d && pressed && !atRisk?.()) finish(false); });
    const back = document.activeElement;
    document.body.append(d);
    d.showModal();
    ready?.(d.querySelector('form > .end').lastChild);
    enter(d, { y: 6 });
  });
}
export const infoBox = (title, body) => dialog(title, body, 'Close', false, null);
export const confirmBox = (title, text, ok, danger = true) => dialog(title, h('p', {}, text), ok, danger);
/** Asks for a short text. Returns null if nothing was given, unless `none` names what an empty answer means. */
export async function askName(title, value, ok = 'Save', { none, label = 'Name' } = {}) {
  const input = h('input', { type: 'text', value, maxlength: 40, 'aria-label': label, required: !none, placeholder: none });
  setTimeout(() => input.select());
  return (await dialog(title, input, ok)) ? input.value.trim() || (none ? '' : null) : null;
}
export function pickFiles(accept, multiple = false) {
  return new Promise((resolve) => { const i = h('input', { type: 'file', accept, multiple }); i.addEventListener('change', () => resolve([...i.files])); i.click(); });
}
const COLOR_NAMES = { '#ff8f6b': 'Coral', '#f7b955': 'Amber', '#c9d65b': 'Lime', '#6fd08c': 'Green', '#4fc9c0': 'Teal', '#5fb0f5': 'Blue', '#9a94f7': 'Violet', '#e58ad6': 'Pink', '#ffb05c': 'Apricot' };
function toHsl(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  const hue = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue * 60, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l];
}
function toHex([hue, s, l]) {
  const f = (n) => { const k = (n + hue / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); };
  return `#${f(0)}${f(8)}${f(4)}`;
}
function colorPanel(anchor, value, onchange) {
  const hsl = toHsl(value);
  const chip = h('span', { class: 'color-now' }), hexIn = h('input', { type: 'text', 'aria-label': 'Hex color', maxlength: 7, spellcheck: 'false' });
  const paint = () => { const c = toHex(hsl); chip.style.background = c; if (document.activeElement !== hexIn) hexIn.value = c; el.style.setProperty('--hue', hsl[0]); el.style.setProperty('--sat', `${hsl[1] * 100}%`); return c; };
  const bar = (i, label, max, unit) => slider({ label, min: 0, max, unit }, hsl[i], (v) => { hsl[i] = v; onchange(paint()); });
  const bars = [bar(0, 'Hue', 360, '°'), bar(1, 'Saturation', 1, '%'), bar(2, 'Lightness', 1, '%')];
  hexIn.addEventListener('input', () => { const m = /^#?([0-9a-f]{6})$/i.exec(hexIn.value.trim()); if (!m) return; toHsl(`#${m[1]}`).forEach((v, i) => { hsl[i] = v; bars[i].show(v); }); onchange(paint()); });
  const el = h('div', { class: 'color-panel', role: 'dialog', 'aria-label': 'Custom color', onkeydown: (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.stopPropagation(); close(); anchor.focus(); } } }, h('div', { class: 'row' }, chip, hexIn), bars.map((b, i) => h('div', { class: `color-bar c${i}` }, h('small', {}, ['Hue', 'Saturation', 'Lightness'][i]), b)));
  const close = float(anchor, el);
  paint();
  hexIn.focus();
}
export function swatches(colors, value, onchange) {
  const box = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Color' });
  const pick = (c) => { value = c; draw(); onchange(c); };
  const btns = colors.map((c, i) => h('button', { type: 'button', class: 'swatch', style: { '--c': c }, 'aria-label': COLOR_NAMES[c] ?? `Color ${i + 1}`, title: COLOR_NAMES[c], onclick: () => pick(c) }));
  const custom = h('button', { type: 'button', class: 'swatch custom', 'aria-label': 'Custom color', title: 'Custom color', onclick: () => colorPanel(custom, value, pick) }, icon('drop'));
  const draw = () => { btns.forEach((b, i) => b.setAttribute('aria-pressed', String(colors[i] === value))); const own = !colors.includes(value); custom.setAttribute('aria-pressed', String(own)); custom.style.setProperty('--c', own ? value : 'transparent'); };
  box.append(...btns, custom);
  draw();
  return box;
}

// ---------- tooltips ----------
/** Replaces the browser's own tooltips with themed ones, for pointer and keyboard. */
export function initTips() {
  let tip = null, timer = 0, owner = null;
  const hide = () => { clearTimeout(timer); owner = null; if (tip) leave(tip, { ms: 70 }); tip = null; };
  const over = (target, wait) => {
    const el = target.closest?.('[title], [data-tip]');
    if (el === owner) return;
    hide();
    if (!el) return;
    if (el.title) { el.dataset.tip = el.title; if (el.getAttribute('aria-label') && el.getAttribute('aria-label') !== el.title) el.setAttribute('aria-description', el.title); else if (!el.getAttribute('aria-label') && !el.textContent.trim()) el.setAttribute('aria-label', el.title); el.removeAttribute('title'); }
    owner = el;
    timer = setTimeout(() => {
      if (!el.isConnected || openPanel) return;
      tip = h('div', { class: 'tip', 'aria-hidden': 'true' }, el.dataset.tip);
      (el.closest('dialog') ?? document.body).append(tip);
      const r = el.getBoundingClientRect(), b = tip.getBoundingClientRect(), z = zoom();
      tip.style.left = `${clamp(r.left + (r.width - b.width) / 2, 6, Math.max(6, innerWidth - b.width - 6)) / z}px`;
      tip.style.top = `${(r.top - b.height - 7 < 4 ? r.bottom + 7 : r.top - b.height - 7) / z}px`;
      enter(tip, { y: 2, ms: 110 });
    }, wait);
  };
  document.addEventListener('pointerover', (e) => over(e.target, 550));
  document.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) over(e.target, 700); else hide(); });
  for (const t of ['pointerdown', 'keydown', 'focusout', 'scroll']) document.addEventListener(t, hide, true);
}
