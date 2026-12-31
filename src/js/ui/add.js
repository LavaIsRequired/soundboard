// Two more ways to add a sound: record one, or type something for Windows to say.
import { asOne } from '../history.js';
import { edit } from '../actions.js';
import { computePeaks, engine, findSilence } from '../engine.js';
import { addBuffer, commit, store } from '../state.js';
import { formatTime, reason } from '../util.js';
import { button, dialog, h, select, slider, toast, toggle } from './components.js';

const LONGEST = 300;
const field = (label, hint, control) => h('div', { class: 'field' }, h('div', { class: 'field-label' }, h('span', {}, label), hint && h('small', {}, hint)), control);
async function addAndEdit(buffer, name, more) {
  let pad;
  await asOne(async () => { pad = await addBuffer(buffer, name, more); });
  commit('board');
  edit(pad.id);
  toast(`Added “${pad.name}”.`);
}
/** A Listen button that plays only on your own speakers. */
function listenButton(get) {
  let stop = null;
  const show = (t) => { b.textContent = t; };
  const b = button('Listen', async () => {
    if (stop) return stop();
    b.disabled = true;
    try { const buffer = await get(); if (!buffer) return; stop = engine.preview(buffer, () => { stop = null; show('Listen'); }); show('Stop'); }
    catch (e) { toast(reason(e), { bad: true }); }
    finally { b.disabled = false; }
  });
  b.stop = () => stop?.();
  return b;
}

export async function recordDialog() {
  let take = null, rec = null, timer = 0, ok, over = false, filters = false;
  const name = h('input', { type: 'text', maxlength: 80, value: `Recording ${new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`, 'aria-label': 'Name' });
  const status = h('p', { class: 'dim', role: 'status' }, 'Uses your real microphone. Nobody in your game hears this.'), time = h('strong', { class: 'rec-time' }, formatTime(0)), bar = h('i'), wave = h('div', { class: 'rec-wave', 'aria-hidden': 'true' });
  const listen = listenButton(async () => take);
  listen.disabled = true;
  const main = button('Record', () => (rec ? finish() : begin()), { kind: 'primary', ico: 'mic' });
  const say = (t) => { main.lastChild.textContent = t; };
  async function begin() {
    listen.stop(); main.disabled = true;
    try { rec = await engine.startRecording({ filters }); } catch (e) { status.textContent = reason(e); main.disabled = false; return; }
    if (over) { rec.cancel(); return; }
    take = null; ok.disabled = listen.disabled = true; main.disabled = false;
    wave.replaceChildren(); wave.hidden = true; say('Stop'); status.textContent = `Recording from ${rec.label}`;
    const from = performance.now();
    timer = setInterval(() => {
      const t = (performance.now() - from) / 1000;
      time.textContent = formatTime(t);
      bar.style.width = `${Math.min(100, Math.sqrt(rec.level()) * 100)}%`;
      if (t >= LONGEST) finish();
    }, 50);
  }
  async function finish() {
    const r = rec;
    clearInterval(timer); bar.style.width = '0'; main.disabled = true;
    try {
      take = await r.stop();
      const top = Math.max(...computePeaks(take, 1));
      if (top < 0.004) { take = null; status.textContent = 'Nothing was heard. Check that the right microphone is chosen in Settings, Microphone.'; }
      else {
        time.textContent = formatTime(take.duration);
        status.textContent = top > 0.99 ? 'Got it, but it was loud enough to distort. Try again from further away if it sounds rough.' : 'Got it. You can trim it after adding.';
        wave.replaceChildren(...computePeaks(take, 64).map((p) => h('i', { style: { height: `${Math.max(4, (p / top) * 100)}%` } }))); wave.hidden = false;
      }
    } catch (e) { take = null; status.textContent = reason(e); }
    rec = null; main.disabled = false; say(take ? 'Record again' : 'Record'); ok.disabled = listen.disabled = !take;
  }
  wave.hidden = true;
  const body = h('div', { class: 'stack' }, h('div', { class: 'rec' }, time, h('div', { class: 'meter grow', 'aria-hidden': 'true' }, bar)), wave, status, h('div', { class: 'row' }, main, listen),
    store.settings.micFx.some((e) => e.enabled) && field('Use your voice effects', 'The ones set for your voice on the Effects page', toggle('Use your voice effects', false, (v) => { filters = v; })), field('Name', '', name));
  const yes = await dialog('Record a sound', body, 'Add to board', false, 'Cancel', { ready: (b) => { ok = b; b.disabled = true; main.focus(); }, atRisk: () => (rec || take) && 'Discard this recording?' });
  over = true; clearInterval(timer); rec?.cancel(); listen.stop();
  if (yes && take) await addAndEdit(take, name.value.trim() || 'Recording', { icon: 'mic' });
}

/** With `take`, the result goes there instead of onto the board. */
export async function speakDialog(take) {
  let voices;
  try { voices = await desktop.speech.voices(); } catch { voices = []; }
  if (!voices.length) return toast('Windows has no voices installed. Add one in Windows Settings, Time & language, Speech.', { bad: true });
  let voice = (voices.find((v) => v.id === store.s.app.voice) ?? voices.find((v) => v.first) ?? voices[0]).id, rate = 1, made = { key: '' }, ok;
  const text = h('textarea', { rows: 3, maxlength: 1000, placeholder: 'What should it say?', 'aria-label': 'What should it say?', oninput: () => { listen.stop(); ok.disabled = listen.disabled = !text.value.trim(); }, onkeydown: (e) => { if (e.key === 'Enter' && e.ctrlKey && !ok.disabled) ok.click(); } });
  const key = () => JSON.stringify([text.value.trim(), voice, rate]);
  /** Windows makes the speech; the same words aren't made twice. */
  function make() {
    if (made.key !== key()) {
      const k = key(), job = desktop.speech.speak({ text: text.value.trim(), voice, rate }).then((bytes) => engine.ctx.decodeAudioData(new Uint8Array(bytes).buffer));
      made = { key: k, job };
      job.catch(() => { if (made.key === k) made = { key: '' }; });
    }
    return made.job;
  }
  const listen = listenButton(make);
  listen.disabled = true;
  const many = new Set(voices.map((v) => v.language)).size > 1;
  const body = h('div', { class: 'stack' }, text,
    field('Voice', '', select('Voice', voice, voices.map((v) => [v.id, `${v.name.replace(/^Microsoft /, '')}${many ? ` (${v.language})` : ''}`]), (v) => { voice = v; listen.stop(); })),
    field('Speed', '', slider({ label: 'Speed', min: 0.5, max: 2, def: 1, unit: 'x' }, rate, (v) => { rate = v; listen.stop(); })),
    h('div', { class: 'row' }, listen, h('small', { class: 'dim' }, 'Made on this computer. Nothing goes online.')));
  const yes = await dialog('Type something to say', body, take ? 'Add to track' : 'Add to board', false, 'Cancel', { ready: (b) => { ok = b; b.disabled = true; text.focus(); }, atRisk: () => text.value.trim() && 'Discard what you typed?' });
  listen.stop();
  if (!yes || !text.value.trim()) return;
  const words = text.value.trim().replace(/\s+/g, ' ');
  try {
    const buffer = await make(), [trimStart, trimEnd] = findSilence(buffer, -50);
    store.s.app.voice = voice;
    const name = words.length > 32 ? `${words.slice(0, 31).trimEnd()}…` : words;
    if (take) await take(buffer, name, trimStart, trimEnd ?? buffer.duration); else await addAndEdit(buffer, name, { icon: 'speech', trimStart, trimEnd });
  } catch (e) { toast(reason(e), { bad: true }); }
}
