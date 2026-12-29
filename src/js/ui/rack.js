import { EFFECTS, makeEffect } from '../effects.js';
import { store } from '../state.js';
import { formatValue } from '../util.js';
import { button, h, icon, iconButton, select, slider, toggle } from './components.js';
import { effectView } from './fxview.js';
import { enter, flip, keepFocus } from './motion.js';

/** Which effects are folded to one line, for as long as the app is open. */
const folded = new Map();

/**
 * Editable effect chain. `effects` is changed in place; `onchange` runs after every edit.
 * `start` holds starting values per effect type. `voice` is set for microphone effects.
 * `title` and `extra()` add a heading and a button above the chain.
 */
export function rackView(effects, onchange, { start = {}, voice = false, title, extra } = {}) {
  const root = h('div', { class: 'rack' });
  const edit = (fn) => { fn(); onchange(); redraw(); };
  const redraw = () => keepFocus(root, () => flip(root, 'data-unit', draw));
  // A long chain starts folded, apart from its first effect.
  const isFolded = (e, i) => { if (!folded.has(e.id)) folded.set(e.id, effects.length > 3 && i > 0); return folded.get(e.id); };
  const summary = (def, e) => def.params.slice(0, 3).map((q) => (q.options ? q.options.find(([k]) => k === e.params[q.key])[1] : `${q.label} ${formatValue(e.params[q.key], q.unit)}`)).join(', ');

  function unit(e, i) {
    const def = EFFECTS[e.type], shut = isFolded(e, i), view = !shut && store.settings.fxGraphs && effectView(e, voice);
    const fold = () => { folded.set(e.id, !shut); redraw(); };
    const el = h('section', { class: `unit ${e.enabled ? '' : 'off'} ${shut ? 'folded' : ''}`, 'aria-label': def.name, 'data-unit': e.id },
      h('header', {}, toggle(`${def.name} on`, e.enabled, (v) => { e.enabled = v; onchange(); el.classList.toggle('off', !v); }),
        h('div', { class: 'grow unit-title', onclick: fold }, h('h4', {}, def.name), h('p', {}, shut ? summary(def, e) : def.about)),
        iconButton('earlier', `Move ${def.name} earlier`, () => edit(() => effects.splice(i - 1, 0, ...effects.splice(i, 1))), { disabled: i === 0 }),
        iconButton('later', `Move ${def.name} later`, () => edit(() => effects.splice(i + 1, 0, ...effects.splice(i, 1))), { disabled: i === effects.length - 1 }),
        iconButton('close', `Remove ${def.name}`, () => edit(() => effects.splice(i, 1))),
        iconButton('down', `${shut ? 'Show' : 'Hide'} ${def.name} controls`, fold, { class: 'icon-btn fold', 'aria-expanded': String(!shut) })),
      !shut && h('div', { class: `unit-body ${view ? 'with-view' : ''}` }, view && h('div', { class: 'fx-pic' }, view), h('div', { class: 'fx-sliders' }, def.params.map((q) => {
        const change = (v) => { e.params[q.key] = v; view?.draw?.(); onchange(); }, label = `${def.name}: ${q.label}`;
        return h('div', { class: 'field' }, h('div', { class: 'field-label' }, h('span', {}, q.label)), q.options
          ? select(label, e.params[q.key], q.options, change)
          : slider({ ...q, label, def: start[e.type]?.[q.key] ?? q.def }, e.params[q.key], change));
      }))));
    return el;
  }
  function draw() {
    const groups = Object.groupBy(Object.entries(EFFECTS), ([, d]) => d.group), units = effects.map(unit), anyShut = effects.some((e) => folded.get(e.id));
    const add = h('button', { type: 'button', class: 'btn add-fx', 'aria-expanded': 'false', onclick: () => { palette.hidden = !palette.hidden; add.setAttribute('aria-expanded', String(!palette.hidden)); if (!palette.hidden) { enter(palette, { y: -4 }); palette.scrollIntoView({ block: 'nearest' }); } } }, icon('plus'), 'Add effect');
    const palette = h('div', { class: 'palette', hidden: true }, Object.entries(groups).map(([g, list]) => h('div', {}, h('h5', {}, g), h('div', { class: 'chips' }, list.map(([type, d]) => h('button', { type: 'button', class: 'chip', title: d.about, onclick: () => {
      const e = makeEffect(type, start[type]);
      folded.set(e.id, false);
      edit(() => effects.push(e));
      root.querySelector(`[data-unit="${e.id}"]`).scrollIntoView({ block: 'nearest' });
    } }, d.name))))));
    const foldAll = effects.length > 1 && button(anyShut ? 'Open all' : 'Fold all', () => { for (const e of effects) folded.set(e.id, !anyShut); redraw(); }, { kind: 'small quiet' });
    const head = (title || foldAll) && h('div', { class: 'row rack-head' }, h('h3', { class: 'grow' }, title), foldAll, extra?.());
    root.replaceChildren(...[head, ...units, add, palette].filter(Boolean));
  }
  draw();
  root.restyle = () => { for (const c of root.querySelectorAll('.fx-view')) c.draw(); };
  root.tick = () => { for (const c of root.querySelectorAll('.fx-view')) c.tick(); };
  return root;
}
