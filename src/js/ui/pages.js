import { checkForUpdate, installUpdate, update } from '../update.js';
import { claimHotkey, go, reloadToast, stepBack, stepForward, switchConfig, switchProfile, ui } from '../actions.js';
import { engine } from '../engine.js';
import { canRedo, canUndo } from '../history.js';
import { VOICE_PRESETS, VOICE_START } from '../presets.js';
import { gameMic, installDriver, turnOff, turnOn } from '../gamemic.js';
import { exportBackup, exportConfig, exportPresets, exportProfile, importData, readFile, restoreBackup } from '../io.js';
import { COLORS, commit, DEFAULTS, eraseAll, files, normalizeConfig, normalizeProfile, normalizeSettings, setSetting, store } from '../state.js';
import { backUp, backupLabel, restoreAuto } from '../backup.js';
import { checkHearing, hearing } from '../hearing.js';
import { clone, copyName, formatBytes, reason, uid } from '../util.js';
import { askName, button, confirmBox, h, hotkeyInput, icon, iconButton, infoBox, menu, pickFiles, select, slider, swatches, tabs, toast, toggle, undoToast } from './components.js';
import { enter, keepFocus } from './motion.js';
import { MODES } from './editor.js';
import { rackView } from './rack.js';

// ---------- settings ----------
const VOL = { min: 0, max: 1.5, def: 1, unit: '%' };
const R = (key, label, hint, q) => ({ key, label, hint, type: 'range', q });
const T = (key, label, hint, extra) => ({ key, label, hint, type: 'toggle', ...extra });
const S = (key, label, hint, options) => ({ key, label, hint, type: 'select', options });
const K = (key, label) => ({ key, label, type: 'hotkey' });
// `when` hides a setting until the one it belongs to is on.
const SECTIONS = [
  ['Output', [
    { key: 'monitorDevice', label: 'Your speakers or headphones', hint: 'Where you hear your sounds', type: 'output' },
    T('monitorEnabled', 'Hear sounds yourself', 'Turn off to send sounds only to games and the second device'), { ...R('monitorVolume', 'Your volume', 'Only changes what you hear. The slider at the bottom of the window changes it for everyone.', VOL), when: 'monitorEnabled' },
    T('secondEnabled', 'Send to a second device', 'For streaming software or your own virtual cable. Game mic replaces this while it is on.'), { key: 'secondDevice', label: 'Second device', type: 'output', when: 'secondEnabled' }, { ...R('secondVolume', 'Second device volume', 'Also sets how loud sounds are in Game mic', VOL), when: 'secondEnabled' }, { ...T('micEnabled', 'Include your microphone', 'Sends your voice to the second device too'), when: 'secondEnabled' },
    S('latency', 'Response time', 'Pick a slower option if you hear crackling. Applies after a reload.', [['interactive', 'Fastest'], ['balanced', 'Balanced'], ['playback', 'Most stable']]),
  ]],
  ['Microphone', [
    { key: 'micDevice', label: 'Your real microphone', hint: 'Mixed with your sounds', type: 'input' }, R('micVolume', 'Microphone volume', '', { min: 0, max: 2, def: 1, unit: '%' }),
    T('micNoise', 'Noise suppression', 'Removes fans and hum from your voice'), T('micEcho', 'Echo cancellation', 'Use if you play sounds on speakers'), T('micAgc', 'Automatic voice level', 'Raises quiet speech'),
    T('voiceShape', 'Get past strict noise filters', 'Makes sounds more voice-like for games that cut them out. It changes how others hear them, so leave it off if they already come through.'),
    T('duckEnabled', 'Lower sounds while you talk', 'Only for people listening through your mic'), { ...R('duckAmount', 'Lower by', '', { min: 3, max: 40, def: 12, unit: 'dB less' }), when: 'duckEnabled' }, { ...R('duckThreshold', 'Talking starts at', 'Raise this if background noise triggers it', { min: -60, max: -10, def: -35, unit: 'dB' }), when: 'duckEnabled' },
  ]],
  ['Playback', [
    S('defaultMode', 'New sounds, when pressed', 'Each sound can be changed in its editor', MODES), T('soloMode', 'One sound at a time', 'A new sound stops the others'), R('stopFade', 'Fade when stopping', '', { min: 0, max: 3, def: 0.08, unit: 's' }),
  ]],
  ['Hotkeys', [
    { label: 'Keyboard shortcuts', hint: 'Everything you can do without a mouse', type: 'help' },
    T('hotkeysEnabled', 'Use hotkeys', 'Ctrl or Alt combinations and F keys work in games and other apps'), { ...T('globalPlainKeys', 'Single keys work everywhere too', 'Letters and the number pad play sounds in games, and also while you type in other apps', { desktop: true }), when: 'hotkeysEnabled' }, { ...S('hotkeyMode', 'Keys used as hotkeys', 'Sharing also lets “hold to play” stop when you let go. Reserve them only if a game run as administrator ignores your hotkeys.', [['share', 'Share with other apps'], ['own', 'Reserve the keys']]), desktop: true, when: 'hotkeysEnabled' },
    ...[K('hkStop', 'Stop all sounds'), K('hkMute', 'Mute sounds'), K('hkMic', 'Mute microphone'), K('hkRandom', 'Play a random sound'), K('hkNext', 'Next profile'), K('hkPrev', 'Previous profile')].map((k) => ({ ...k, when: 'hotkeysEnabled' })),
  ]],
  ['Appearance', [
    S('theme', 'Theme', '', [['petrol', 'Petrol'], ['graphite', 'Graphite'], ['midnight', 'Midnight'], ['plum', 'Plum'], ['putty', 'Putty (light)'], ['contrast', 'High contrast'], ['system', 'Match Windows']]), { key: 'accent', label: 'Accent color', type: 'color' }, S('font', 'Lettering', 'Used for titles, sound names and numbers', [['din', 'Technical'], ['plain', 'Plain'], ['wide', 'Wide and readable']]),
    S('padStyle', 'Pad style', '', [['tint', 'Tinted'], ['solid', 'Solid'], ['outline', 'Outline']]), S('padShape', 'Pad shape', 'Compact has no room for waveforms', [['compact', 'Compact'], ['standard', 'Standard'], ['tall', 'Tall']]), S('waveStyle', 'Waveforms', '', [['bars', 'Bars'], ['filled', 'Filled'], ['line', 'Line'], ['none', 'Hidden']]),
    R('padSize', 'Smallest pad size', 'Pads grow when there is room', { min: 120, max: 280, def: 168, step: 4, unit: 'px' }), R('padText', 'Pad text size', '', { min: 12, max: 24, def: 15, step: 1, unit: 'px' }), R('corners', 'Pad corner rounding', '', { min: 0, max: 24, def: 8, step: 1, unit: 'px' }),
  ]],
  ['Accessibility', [
    R('uiScale', 'Interface size', 'Makes all text and controls larger or smaller', { min: 0.8, max: 1.4, def: 1, step: 0.05, unit: '%' }), S('motion', 'Animations', 'Normal turns them off if Windows is set to reduce animations', [['normal', 'Normal'], ['quick', 'Quick'], ['relaxed', 'Relaxed'], ['off', 'Off']]),
    S('toastTime', 'Messages stay for', 'Messages with Undo and errors stay longer', [['3', '3 seconds'], ['5', '5 seconds'], ['10', '10 seconds'], ['0', 'Until dismissed']]),
  ]],
  ['Window', [
    { label: 'Version', hint: 'Updates install by themselves', type: 'version' },
    { app: 'alwaysOnTop', label: 'Stay on top of other windows', type: 'app' }, { app: 'closeToTray', label: 'Keep running when closed', hint: 'Hotkeys and Game mic keep working. Quit from the tray icon.', type: 'app' }, { app: 'launchAtLogin', label: 'Start with Windows', hint: 'Starts hidden in the tray', type: 'app' },
  ], true],
  ['Data', []],
];
const PARENTS = new Set(SECTIONS.flatMap(([, items]) => items.map((it) => it.when)));
let section = 'Output', query = '';

function control(it, devices, redraw) {
  const s = store.settings, set = (v) => { setSetting(it.key, v); if (PARENTS.has(it.key)) redraw(); };
  if (it.type === 'help') return button('Show list', shortcutHelp);
  if (it.type === 'version') return versionRow();
  if (it.type === 'app') return toggle(it.label, store.s.app[it.app], (v) => { store.s.app[it.app] = v; commit('window'); });
  if (it.type === 'toggle') return toggle(it.label, s[it.key], set);
  if (it.type === 'select') return select(it.label, s[it.key], it.options, (v) => { set(v); if (it.key === 'latency') reloadToast(); });
  if (it.type === 'range') return slider({ label: it.label, ...it.q }, s[it.key], set);
  if (it.type === 'hotkey') return hotkeyInput(it.label, s[it.key], (v) => { claimHotkey(v, null, it.key); set(v); });
  if (it.type === 'color') return swatches(['#ffb05c', '#ff8f6b', '#6fd08c', '#4fc9c0', '#5fb0f5', '#e58ad6'], s.accent, set);
  const list = it.type === 'output' ? devices.outputs : devices.inputs;
  if (list.length && !list[0].label) return button('Allow access to list devices', async () => { try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); commit('rebuild'); } catch { toast('Access was blocked, so only the default device is available.', { bad: true }); } });
  const none = it.key === 'secondDevice' ? 'Choose a device' : it.key === 'micDevice' ? 'Automatic' : 'Windows default';
  const known = !s[it.key] || list.some((d) => d.deviceId === s[it.key]);
  return select(it.label, s[it.key], [['', none], ...list.map((d) => [d.deviceId, d.label]), ...(known ? [] : [[s[it.key], 'Not connected']])], set);
}
function versionRow() {
  const text = h('span', { role: 'status' }), show = (t) => { text.textContent = t; };
  show(update.latest ? `${update.current}, ${update.latest} is ready` : update.current);
  if (update.latest) { const b = button('Update', () => installUpdate(b), { kind: 'primary' }); return h('div', { class: 'row' }, text, b); }
  return h('div', { class: 'row' }, text, button('Check now', async () => { show('Checking…'); const r = await checkForUpdate(true); if (!r.latest) show(r.problem ? `${r.current}. ${r.problem}` : `${r.current} is the latest`); }));
}
const settingRow = (it, devices, redraw) => h('div', { class: 'field' }, h('div', { class: 'field-label' }, h('span', {}, it.label), it.hint && h('small', {}, it.hint)), control(it, devices, redraw));

const STUDIO_KEYS = [['Space', 'Play or pause'], ['R', 'Record'], ['S', 'Split at the playhead'], ['V', 'Show volume curves'], ['Enter', 'Edit the clip'], ['Delete', 'Delete clips'], ['Arrow keys', 'Move clips, or the playhead'], ['Ctrl+D', 'Duplicate clips'], ['Ctrl+C, X, V', 'Copy, cut, paste at the playhead'], ['Ctrl+A', 'Choose every clip'], ['Home or End', 'Go to the start or end'], ['Ctrl+Z', 'Undo'], ['Ctrl+Y', 'Redo'], ['+ or −', 'Zoom in or out'], ['Ctrl and wheel', 'Zoom at the pointer'], ['Shift and wheel', 'Move along'], ['Alt while dragging', 'Ignore snapping'], ['F1', 'Show this list']];
export function shortcutHelp() {
  const s = store.settings, rows = ui.page === 'studio' ? STUDIO_KEYS : [['Ctrl+F', 'Search'], ['1 to 9', 'Play the first nine sounds'], ['Arrow keys', 'Move between sounds'], ['Enter or Space', 'Play the highlighted sound'], ['F2', 'Edit the highlighted sound'], ['Delete', 'Delete the highlighted sound'], ['Shift+F10', 'Open its options'], ['Ctrl+Z', 'Undo'], ['Ctrl+Y', 'Redo'], ['Mouse wheel on a waveform', 'Zoom in or out'], ['Shift and wheel', 'Move along a zoomed waveform'], ['Escape', 'Close the editor or a menu'], ['Enter on a slider', 'Type an exact value'], ['F1', 'Show this list'], [s.hkStop, 'Stop all sounds'], [s.hkMute, 'Mute sounds'], [s.hkMic, 'Mute microphone'], [s.hkRandom, 'Play a random sound'], [s.hkNext, 'Next profile'], [s.hkPrev, 'Previous profile']];
  return infoBox(ui.page === 'studio' ? 'Studio shortcuts' : 'Keyboard shortcuts', h('dl', { class: 'keys', tabindex: 0 }, rows.filter(([k]) => k).map(([k, t]) => h('div', {}, h('dt', {}, h('kbd', {}, k)), h('dd', {}, t)))));
}

function autoBackups(act) {
  const picks = h('div', { class: 'row' });
  const draw = async () => {
    const list = await desktop.backup.list().catch(() => []);
    if (!list.length) return picks.replaceChildren(h('span', { class: 'dim' }, 'None yet'));
    let chosen = list[0].name;
    picks.replaceChildren(select('Earlier versions', chosen, list.map((b) => [b.name, backupLabel(b)]), (v) => { chosen = v; }), button('Restore', async () => {
      const b = list.find((x) => x.name === chosen);
      if (!await confirmBox('Go back to this version?', `Your boards, settings and presets return to how they were: ${backupLabel(b)}. What you have now is backed up first, so you can come back.`, 'Restore', false)) return;
      try { await restoreAuto(chosen); location.reload(); } catch { toast('That backup could not be restored.', { bad: true }); }
    }));
  };
  draw();
  return [act('Earlier versions', 'Soundboard backs up by itself and keeps the last few versions, plus one for each of the last 14 days you changed something', picks),
    act('Back up now', 'Kept with the automatic ones on this computer', button('Back up now', async () => {
      try { toast(await backUp('By hand', { force: true }) ? 'Backed up.' : 'There are no sounds to back up yet.'); draw(); } catch { toast('The backup could not be saved. The disk may be full.', { bad: true }); }
    }), button('Open folder', () => desktop.backup.open()))];
}
function dataPanel() {
  const size = h('span', {}, 'Measuring…');
  files.size().then((n) => { size.textContent = `${formatBytes(n)} of audio, stored on this computer`; });
  const act = (label, hint, ...b) => h('div', { class: 'field' }, h('div', { class: 'field-label' }, h('span', {}, label), h('small', {}, hint)), h('div', { class: 'row' }, b));
  return [
    h('div', { class: 'field' }, h('div', { class: 'field-label' }, h('span', {}, 'Storage')), size),
    ...(window.desktop ? autoBackups(act) : []),
    act('Backup file', 'Every profile, config, preset and sound in one file, to keep elsewhere or move to another computer', button('Save backup', () => exportBackup().catch(() => toast('The backup could not be saved.', { bad: true }))), button('Restore', async () => {
      const [f] = await pickFiles('.json');
      if (!f) return;
      try {
        const data = await readFile(f);
        if (data.format !== 'soundboard-backup') throw new Error('That file isn’t a full backup. Import it under Profiles and configs.');
        if (await confirmBox('Restore this backup?', 'It replaces every profile, config, preset and sound you have now. This can’t be undone.', 'Replace everything')) { await restoreBackup(data); location.reload(); }
      } catch (e) { toast(e.message, { bad: true }); }
    })),
    act('Reset this config', `Puts every setting in “${store.config.name}” back to its default. Sounds aren’t affected.`, button('Reset settings', () => {
      const c = store.config, before = clone(c.settings);
      c.settings = normalizeSettings({});
      commit('settings', 'board', 'rebuild');
      undoToast('Settings reset.', () => { c.settings = before; commit('settings', 'board', 'rebuild'); });
    })),
    act('Erase everything', 'Removes all sounds, profiles, configs and automatic backups', button('Erase', async () => { if (await confirmBox('Erase everything?', 'All sounds, profiles, configs, presets and automatic backups are deleted from this computer. This can’t be undone.', 'Erase everything')) { await window.desktop?.backup.erase(); await eraseAll(); location.reload(); } }, { kind: 'danger' })),
  ];
}
export function settingsPage() {
  const nav = h('nav', { class: 'sub-nav', 'aria-label': 'Settings sections' }), body = h('div', { class: 'panel settings-body' });
  const list = SECTIONS.filter(([, , desktopOnly]) => window.desktop || !desktopOnly);
  if (!list.some(([n]) => n === section)) section = 'Output';
  const usable = (it) => (window.desktop || !it.desktop) && (!it.when || store.settings[it.when]);
  const redraw = () => keepFocus(body, draw);
  let devices = { outputs: [], inputs: [] }, dataRows = null; // made once per search, since it reads the disk
  const load = async () => { devices = await engine.devices(); draw(); };
  function draw() {
    const plain = (t) => t.toLowerCase().replace(/\s/g, ''), q = plain(query); // "backup" also finds "Back up now"
    nav.replaceChildren(...list.map(([n]) => h('button', { type: 'button', 'aria-current': !q && n === section ? 'page' : null, onclick: () => { section = n; query = search.value = ''; draw(); enter(body, { y: 3, ms: 140 }); nav.querySelector('[aria-current]')?.focus({ preventScroll: true }); } }, n)));
    if (!q) dataRows = null;
    if (q) {
      dataRows ??= dataPanel();
      const data = dataRows.filter((el) => plain(`Data ${el.textContent}`).includes(q));
      // A setting that waits for another one to be turned on is shown together with it.
      const hits = list.flatMap(([n, items]) => {
        const found = new Set(items.filter((it) => (window.desktop || !it.desktop) && plain(`${n} ${it.label} ${it.hint ?? ''}`).includes(q)));
        const needed = new Set([...found].filter((it) => !usable(it)).map((it) => it.when));
        return items.filter((it) => (found.has(it) && usable(it)) || needed.has(it.key));
      });
      body.replaceChildren(h('h2', {}, 'Results'), ...(hits.length || data.length ? [...hits.map((it) => settingRow(it, devices, redraw)), ...data] : [h('p', { class: 'dim' }, 'No settings match that search.')]));
    } else {
      const [n, items] = list.find(([x]) => x === section);
      body.replaceChildren(h('h2', {}, n), ...(n === 'Data' ? dataPanel() : items.filter(usable).map((it) => settingRow(it, devices, redraw))));
    }
  }
  const search = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search settings', title: 'Ctrl+F', value: query, oninput: (e) => { query = e.target.value; draw(); } });
  load();
  return h('div', { class: 'page' }, h('div', { class: 'toolbar' }, h('h1', {}, 'Settings'), h('span', { class: 'dim' }, `Saved in “${store.config.name}”`), h('span', { class: 'grow' }), h('div', { class: 'search' }, icon('search'), search)), h('div', { class: 'split' }, nav, body));
}

// ---------- profiles and configs ----------
async function importFile() {
  const [f] = await pickFiles('.json');
  if (!f) return;
  try {
    const data = await readFile(f);
    if (data.format === 'soundboard-backup') throw new Error('That is a full backup. Restore it in Settings, Data.');
    toast(await importData(data));
  } catch (e) { toast(reason(e), { bad: true }); }
}
export async function newProfile() {
  const n = await askName('New profile', '', 'Create');
  if (!n) return;
  const p = normalizeProfile({ name: n, color: COLORS[store.s.profiles.length % COLORS.length] });
  store.s.profiles.push(p);
  switchProfile(p.id);
  go('board');
}
function removeFrom(list, item, active, onSwitch) {
  const i = list.indexOf(item);
  if (item.id === store.s[active]) onSwitch(list[i ? i - 1 : 1].id);
  const linked = store.s.profiles.filter((p) => p.configId === item.id); // when a config goes, nothing may point at it
  linked.forEach((p) => { p.configId = null; });
  list.splice(i, 1);
  commit('profiles');
  undoToast(`Deleted “${item.name}”.`, () => { list.splice(i, 0, item); linked.forEach((p) => { p.configId ??= item.id; }); commit('profiles'); });
}
const rename = async (x) => { const n = await askName('Rename', x.name); if (n) { x.name = n; commit('profiles', 'board'); } };
const copyOf = (x) => ({ ...clone(x), id: uid(), name: copyName(x.name) });
/** Options for a profile, used by the sidebar and the profiles page. */
export function profileMenu(p, at) {
  const list = store.s.profiles, i = list.indexOf(p), shift = (d) => { list.splice(i, 1); list.splice(i + d, 0, p); commit('profiles'); };
  menu(at, [['Rename', () => rename(p)], ['Next color', () => { p.color = COLORS[(COLORS.indexOf(p.color) + 1) % COLORS.length]; commit('profiles'); }],
    ...(i > 0 ? [['Move up', () => shift(-1)]] : []), ...(i < list.length - 1 ? [['Move down', () => shift(1)]] : []),
    ['Duplicate', () => { const c = copyOf(p); c.pads.forEach((x) => { x.id = uid(); }); list.splice(i + 1, 0, c); commit('profiles'); }], ['Export with sounds', () => exportProfile(p).catch(() => toast('The export failed.', { bad: true }))],
    ...(list.length > 1 ? [null, ['Delete', () => removeFrom(list, p, 'activeProfile', switchProfile), { danger: true }]] : [])]);
}
export function libraryPage() {
  const { profiles, configs } = store.s;
  const profileRow = (p) => {
    const active = p === store.profile;
    return h('li', { class: active ? 'active' : '', 'data-row': p.id }, h('span', { class: 'dot', style: { '--c': p.color } }), h('div', { class: 'grow' }, h('strong', {}, p.name), h('small', {}, `${p.pads.length} sound${p.pads.length === 1 ? '' : 's'}${active ? ', open now' : ''}`)),
      h('label', { class: 'inline' }, h('small', {}, 'Uses config'), select(`Config for ${p.name}`, p.configId ?? '', [['', 'Whichever is on'], ...configs.map((c) => [c.id, c.name])], (v) => { p.configId = v || null; if (active && v) switchConfig(v); else commit('profiles'); })),
      button(active ? 'Open' : 'Switch', () => { switchProfile(p.id); go('board'); }, { kind: 'swap' }),
      iconButton('more', `Options for ${p.name}`, (e) => profileMenu(p, e.currentTarget)));
  };
  const configRow = (c) => {
    const active = c === store.config, changed = Object.keys(DEFAULTS).filter((k) => JSON.stringify(c.settings[k]) !== JSON.stringify(DEFAULTS[k])).length;
    return h('li', { class: active ? 'active' : '', 'data-row': c.id }, h('div', { class: 'grow' }, h('strong', {}, c.name), h('small', {}, `${changed ? `${changed} setting${changed > 1 ? 's' : ''} changed from default` : 'All defaults'}${active ? ', in use' : ''}`)),
      active ? button('Edit settings', () => go('settings')) : button('Use', () => switchConfig(c.id)),
      iconButton('more', `Options for ${c.name}`, (e) => menu(e.currentTarget, [['Rename', () => rename(c)], ['Duplicate', () => { configs.push(copyOf(c)); commit('profiles'); }], ['Export', () => exportConfig(c)], ...(configs.length > 1 ? [null, ['Delete', () => removeFrom(configs, c, 'activeConfig', switchConfig), { danger: true }]] : [])])));
  };
  return h('div', { class: 'page' }, h('div', { class: 'toolbar' }, h('h1', {}, 'Profiles and configs'), h('span', { class: 'grow' }), button('Import file', importFile)),
    h('section', { class: 'panel' }, h('div', { class: 'row between' }, h('div', {}, h('h2', {}, 'Profiles'), h('p', { class: 'dim' }, 'A profile is a board: its sounds, effects and hotkeys.')), button('New profile', newProfile, { ico: 'plus' })), h('ul', { class: 'list' }, profiles.map(profileRow))),
    h('section', { class: 'panel' }, h('div', { class: 'row between' }, h('div', {}, h('h2', {}, 'Configs'), h('p', { class: 'dim' }, 'A config is a full set of settings. Link one to a profile to load both together.')), button('New config', async () => { const n = await askName('New config', '', 'Create'); if (n) { const c = normalizeConfig({ name: n }); configs.push(c); switchConfig(c.id); } }, { ico: 'plus' })), h('ul', { class: 'list' }, configs.map(configRow))));
}

// ---------- effects ----------
let rackTab = 'masterFx';
export function effectsPage() {
  const s = store.settings, presets = store.s.presets;
  let live = null;
  const undoBtn = button('Undo', stepBack, { kind: 'tool', ico: 'undo', title: 'Ctrl+Z', 'aria-label': 'Undo' }), redoBtn = button('Redo', stepForward, { kind: 'tool', ico: 'redo', title: 'Ctrl+Y', 'aria-label': 'Redo' });
  const note = h('p', { class: 'dim' }), rack = h('div', { role: 'tabpanel' });
  const voiceTools = () => {
    const test = button('Test my voice', async () => {
      const say = (t, busy) => { test.lastChild.textContent = t; test.disabled = busy; };
      try { await engine.testVoice(4, (step) => say(step === 'recording' ? 'Speak now…' : 'Playing it back…', true)); }
      catch (e) { toast(e.message, { bad: true }); }
      say('Test my voice', false);
    }, { ico: 'mic' });
    const use = (p) => { const had = s.micFx.length; s.micFx.splice(0, Infinity, ...p.effects()); commit('settings'); show(); if (had) undoToast(`Voice set to “${p.name}”.`); };
    return h('section', { class: 'panel' }, h('div', { class: 'row between' }, h('div', {}, h('h2', {}, 'Voice presets'), h('p', { class: 'dim' }, 'The test records you for four seconds, then plays back what others hear.')), test),
      h('div', { class: 'chips' }, VOICE_PRESETS.map((p) => h('button', { type: 'button', class: 'chip', onclick: () => use(p) }, p.name))));
  };
  const show = () => { note.textContent = rackTab === 'masterFx' ? 'These apply on top of each sound’s own effects.' : 'These change your voice for everyone listening through your mic. You won’t hear them live, so use “Test my voice”.'; const voice = rackTab === 'micFx'; rack.replaceChildren(...(voice ? [voiceTools()] : []), live = rackView(s[rackTab], () => commit('settings'), voice ? { start: VOICE_START, voice } : {})); };
  show();
  const page = h('div', { class: 'page' }, h('div', { class: 'toolbar' }, h('h1', {}, 'Effects'), h('span', { class: 'grow' }), undoBtn, redoBtn),
    tabs('Effect targets', [['masterFx', 'All sounds'], ['micFx', 'Your voice']], rackTab, (k) => { if (rackTab === k) return; rackTab = k; show(); enter(rack, { y: 3, ms: 140 }); }), note, rack,
    h('section', { class: 'panel' }, h('div', { class: 'row between' }, h('h2', {}, 'Your presets'), h('div', { class: 'row' }, button('Import', importFile), presets.length > 0 && button('Export presets', exportPresets))),
      presets.length ? h('ul', { class: 'list' }, presets.map((p) => h('li', {}, h('div', { class: 'grow' }, h('strong', {}, p.name), h('small', {}, `${p.effects.length} effect${p.effects.length === 1 ? '' : 's'}`)), button('Rename', async () => { const n = await askName('Rename preset', p.name); if (n) { p.name = n; commit('presets'); } }), iconButton('trash', `Delete ${p.name}`, () => { const i = presets.indexOf(p); presets.splice(i, 1); commit('presets'); undoToast(`Deleted “${p.name}”.`, () => { presets.splice(i, 0, p); commit('presets'); }); }))))
        : h('p', { class: 'dim' }, 'Build a chain on any sound, then choose “Save as preset” to keep it here.')));
  page.restyle = () => live.restyle();
  page.tick = () => { live.tick(); if (undoBtn.disabled === canUndo()) undoBtn.disabled = !canUndo(); if (redoBtn.disabled === canRedo()) redoBtn.disabled = !canRedo(); };
  page.tick();
  return page;
}

// ---------- game mic ----------
/** The "Will they hear me?" panel. It redraws itself, so the page can change around it. */
function hearingPanel() {
  const box = h('section', { class: 'panel hearing' });
  const show = () => {
    const { running, steps, verdict } = hearing, look = { good: 'check', bad: 'close', warn: 'warn' };
    box.replaceChildren(...[h('div', { class: 'row between' }, h('div', { class: 'grow' }, h('h2', {}, 'Will they hear me?'), h('p', { class: steps.length && !running ? '' : 'dim', role: 'status' }, running ? 'Checking. This takes about ten seconds.' : verdict || 'Checks the whole way from your voice and sounds to the microphone games use. Anyone in voice chat with you hears one short beep.')),
      button(steps.length && !running ? 'Check again' : 'Check now', () => checkHearing(() => shownPanel?.()), { disabled: running })),
      steps.length > 0 && h('ul', { class: 'checks' }, steps.map((s) => h('li', { class: s.state }, h('span', { class: 'mark' }, s.state === 'busy' ? null : icon(look[s.state])), h('div', { class: 'grow' }, h('strong', {}, s.title), h('small', {}, s.detail)), s.fix && !running && button(s.fix[0], () => { s.fix[1](); s.fix = null; show(); }, { kind: 'small' })))),
      verdict.startsWith('Yes') && h('p', { class: 'dim' }, 'Soundboard can’t see inside the game. If they still can’t hear you, set the game’s microphone to “Default”, hold your talk key while the sound plays, and turn off noise suppression there.')].filter(Boolean));
  };
  shownPanel = show;
  show();
  return box;
}
let shownPanel = null;
export function gameMicPage() {
  const g = gameMic, on = g.state === 'on', ready = g.state !== 'unsupported' && g.state !== 'needs-driver', busy = g.state === 'starting' || g.state === 'installing', s = store.settings;
  const clean = (n) => (n ?? '').replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/, '');
  const text = {
    on: 'On. Games and voice chat hear your voice and your sounds.', off: 'Off. Only you hear your sounds.', starting: g.message, installing: g.message, error: g.message,
    unsupported: 'Game mic needs the desktop app. A web page can’t act as a microphone.', 'needs-driver': 'One thing is missing: Windows needs a virtual microphone.',
  }[g.state];
  const meter = h('div', { class: 'meter wide' }, h('i'));
  const page = h('div', { class: 'page' }, h('div', { class: 'toolbar' }, h('h1', {}, 'Game mic')),
    h('section', { class: `panel power ${on ? 'live' : ''}` }, h('div', { class: 'grow' }, h('h2', { role: 'status' }, text), h('p', { class: 'dim' }, 'While it’s on, Soundboard is your Windows default microphone, so games pick it up with no setup. Your old microphone comes back when you turn it off or quit. If you pick another microphone in Windows meanwhile, Soundboard uses it for your voice and stays the default.')),
      h('input', { type: 'checkbox', role: 'switch', class: 'switch big', 'aria-label': 'Game mic', checked: on || busy, disabled: busy || g.state === 'unsupported', onchange: (e) => (e.target.checked ? turnOn() : turnOff()) })),
    g.state === 'needs-driver' && h('section', { class: 'panel' }, h('h2', {}, 'Install VB-CABLE'), h('p', {}, 'VB-CABLE is a free virtual microphone made by VB-Audio. Soundboard downloads it from ', h('span', { class: 'nowrap' }, 'vb-audio.com'), ' (1.3 MB), checks its signature and opens the installer. Windows asks for your approval, then you press “Install Driver”. You only do this once.'), g.message && h('p', { class: 'warn' }, g.message),
      h('div', { class: 'row' }, button('Download and install', installDriver, { kind: 'primary' }), button('Open the VB-CABLE website', () => desktop.gameMic.openDriverPage()), button('Check again', turnOn))),
    on && h('section', { class: 'panel' }, h('div', { class: 'path' }, h('div', {}, h('small', {}, 'Your voice'), h('strong', {}, s.micMuted ? 'Muted' : clean(engine.micLabel) || 'No microphone found')), h('b', { 'aria-hidden': 'true' }, '+'), h('div', {}, h('small', {}, 'Your sounds'), h('strong', {}, store.profile.name)), h('b', { 'aria-hidden': 'true' }, '→'), h('div', { class: 'out' }, h('small', {}, 'What games hear'), h('strong', {}, clean(g.cable?.inputName)), meter))),
    ready && hearingPanel(),
    ready && h('section', { class: 'panel' }, h('h2', {}, 'Levels'),
      h('div', { class: 'field' }, h('div', { class: 'field-label' }, h('span', {}, 'Sounds')), slider({ label: 'Sounds in Game mic', ...VOL }, s.secondVolume, (v) => setSetting('secondVolume', v))), h('div', { class: 'field' }, h('div', { class: 'field-label' }, h('span', {}, 'Your voice')), slider({ label: 'Your voice', min: 0, max: 2, def: 1, unit: '%' }, s.micVolume, (v) => setSetting('micVolume', v))),
      h('div', { class: 'row' }, button('All microphone settings', () => { section = 'Microphone'; go('settings'); }), button('Voice effects', () => { rackTab = 'micFx'; go('effects'); }))),
    g.state !== 'needs-driver' && h('section', { class: 'panel' }, h('h2', {}, 'If people can’t hear your sounds'), h('ul', { class: 'tips' }, h('li', {}, 'Leave the game’s microphone on “Default”. Picking a device by name can stop it from following Soundboard.'), h('li', {}, 'Turn on Game mic before you start the game. Some games only look for a microphone when they open.'), h('li', {}, 'Noise suppression in a game or in Discord (Krisp) can delete anything that isn’t speech. Turn it off there, or turn on “Get past strict noise filters” in microphone settings.'), h('li', {}, 'In push-to-talk games, hold your talk key while the sound plays.'))));
  page.tick = () => { if (on) meter.firstChild.style.width = `${Math.min(100, Math.sqrt(engine.peak(engine.secondMeter)) * 100)}%`; };
  return page;
}
