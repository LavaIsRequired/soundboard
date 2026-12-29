// The Studio: projects made of tracks and clips, how they sound, and undo. No interface code lives here.
import { Rack, tailOf } from './effects.js';
import { compact, encodeWav, engine, guard, reversed, WORKLETS } from './engine.js';
import { commit, COLORS, files, getBuffer, LONGEST, normalizeClip, normalizeMix, normalizeTrack, store } from './state.js';
import { clamp, clone, dbToGain, uid, volToGain } from './util.js';

const DECLICK = 0.002, AHEAD = 0.08, STAGE = 8, // seconds of clips that are set up at a time
  LIMITER_DELAY = 0.006, MIN = 0.01;
export const MAX_TRACKS = 32;
export const TOP = 1.5; // the top of a volume curve

// ---------- clips ----------
export const endOf = (c) => c.start + c.length;
export const lengthOf = (mix) => Math.max(0, ...mix.tracks.flatMap((t) => t.clips.map(endOf)));
/** A moment in the clip (seconds from its left edge) to a moment in its audio, and back. */
export const toSource = (c, x) => c.offset + (c.reverse ? c.length - x : x) * c.speed;
export const fromSource = (c, s) => (c.reverse ? c.length - (s - c.offset) / c.speed : (s - c.offset) / c.speed);
/** Height of the volume curve at a moment in the audio. */
export function curveAt(points, s) {
  if (!points.length) return 1;
  let i = points.findIndex((p) => p.t >= s);
  if (i === 0) return points[0].v;
  if (i < 0) return points.at(-1).v;
  const a = points[i - 1], b = points[i];
  return b.t === a.t ? b.v : a.v + ((b.v - a.v) * (s - a.t)) / (b.t - a.t);
}
const shape = (x) => Math.sin(clamp(x, 0, 1) * Math.PI / 2); // two of these crossing keep the loudness even
/** Fades as heard: the clip's own, or the overlap with a neighbor when that is longer. */
export function fadesOf(track, c) {
  const end = endOf(c), near = 1.5 / engine.ctx.sampleRate;
  let into = c.fadeIn, out = c.fadeOut;
  // Audio that begins or ends here by itself needs no softening. Only a cut through the middle could click.
  const whole = (s) => s < near || s > c.duration - near;
  let joinedIn = whole(toSource(c, 0)), joinedOut = whole(toSource(c, c.length));
  for (const o of track.clips) {
    if (o === c) continue;
    const oe = endOf(o);
    if (o.start < c.start && oe > c.start + near && oe < end) into = Math.max(into, oe - c.start);
    if (o.start > c.start && o.start < end - near && oe > end) out = Math.max(out, end - o.start);
    if (o.fileId !== c.fileId || o.reverse !== c.reverse || o.speed !== c.speed) continue;
    // The other half of a cut runs straight on, so nothing may dip between them.
    if (Math.abs(oe - c.start) < near && Math.abs(toSource(o, o.length) - toSource(c, 0)) < near * 2) joinedIn = true;
    if (Math.abs(o.start - end) < near && Math.abs(toSource(o, 0) - toSource(c, c.length)) < near * 2) joinedOut = true;
  }
  return { into: Math.min(c.length, into || (joinedIn ? 0 : DECLICK)), out: Math.min(c.length, out || (joinedOut ? 0 : DECLICK)) };
}
/** Loudness of a clip at `x` seconds from its left edge. The picture and the sound both follow this. */
export const levelAt = (c, f, x) => dbToGain(c.gain) * curveAt(c.points, toSource(c, x)) * (f.into ? shape(x / f.into) : 1) * (f.out ? shape((c.length - x) / f.out) : 1);
export const audible = (mix, t) => !t.mute && (t.solo || !mix.tracks.some((o) => o.solo));

/** One clip, scheduled on a live or offline context. `skip` seconds of it have already gone by at time `at`. */
class Take {
  constructor(ctx, dest, clip, fades, buffer, at, skip, easeIn) { // easeIn: starts in the middle, so without a click
    const node = () => ctx.createGain(), { length, speed, points } = clip, left = length - skip;
    this.ctx = ctx;
    this.src = ctx.createBufferSource();
    this.src.buffer = clip.reverse ? reversed(ctx, buffer) : buffer;
    this.src.playbackRate.value = speed;
    const level = node(), base = dbToGain(clip.gain);
    this.kill = node();
    let last = this.src.connect(level);
    if (points.length) {
      const marks = points.map((p) => [fromSource(clip, p.t), p.v]).sort((a, b) => a[0] - b[0]);
      level.gain.setValueAtTime(base * curveAt(points, toSource(clip, skip)), at);
      for (const [x, v] of marks) if (x > skip) level.gain.linearRampToValueAtTime(base * v, at + x - skip);
    } else level.gain.value = base;
    const bend = (from, to, fn) => {
      const n = clamp(Math.ceil((to - from) * 400), 24, 2000), g = node();
      const curve = Float32Array.from({ length: n }, (_, i) => fn(from + ((to - from) * i) / (n - 1)));
      if (from > skip) g.gain.setValueAtTime(1, at);
      g.gain.setValueCurveAtTime(curve, at + from - skip, to - from);
      last = last.connect(g);
    };
    if (fades.into - skip > 1e-4) bend(skip, fades.into, (x) => shape(x / fades.into));
    if (fades.out > 1e-4 && left > 1e-4) bend(Math.max(skip, length - fades.out), length, (x) => shape((length - x) / fades.out));
    if (easeIn) { this.kill.gain.setValueAtTime(0, at); this.kill.gain.linearRampToValueAtTime(1, at + 0.005); }
    last.connect(this.kill).connect(dest);
    this.src.onended = () => this.kill.disconnect();
    const rate = buffer.sampleRate, whole = (v) => Math.round(v * rate) / rate;
    const first = clip.reverse ? buffer.duration - (clip.offset + length * speed) : clip.offset;
    this.src.start(at, Math.max(0, whole(first + skip * speed)), whole(left * speed));
  }
  stop(at = this.ctx.currentTime) {
    const g = this.kill.gain;
    g.cancelScheduledValues(at); g.setValueAtTime(1, at); g.linearRampToValueAtTime(0, at + 0.005);
    this.src.stop(at + 0.01);
    setTimeout(() => this.kill.disconnect(), 200);
  }
}
/** A track: its clips go through effects, balance and volume. */
class Strip {
  constructor(ctx, dest, track, on) {
    this.ctx = ctx;
    this.rack = new Rack(ctx, track.effects);
    this.pan = ctx.createStereoPanner(); this.vol = ctx.createGain();
    this.rack.output.connect(this.pan).connect(this.vol).connect(dest);
    this.set(track, on, true);
  }
  set(track, on, first) {
    const to = (p, v) => { if (first) p.value = v; else p.setTargetAtTime(v, this.ctx.currentTime, 0.015); };
    to(this.pan.pan, track.pan); to(this.vol.gain, on ? volToGain(track.volume) : 0);
    this.rack.sync(track.effects);
  }
  /** What the effect graphs show moving behind their curves. */
  get scope() {
    if (!this.ear) { this.ear = Object.assign(this.ctx.createAnalyser(), { fftSize: 4096, smoothingTimeConstant: 0.75 }); this.rack.output.connect(this.ear); }
    return this.ear;
  }
  dispose() { this.rack.dispose(); this.vol.disconnect(); }
}
const frames = (t, rate) => Math.round(t * rate) / rate;
const tail = (mix) => Math.min(15, Math.max(0, ...mix.tracks.filter((t) => audible(mix, t) && t.clips.length).map((t) => tailOf(t.effects))));

// ---------- playing ----------
class Player extends EventTarget {
  at = 0; // where the playhead rests while stopped
  playing = false;
  recording = null;
  buffers = new Map();
  lost = new Set(); // files that can't be read
  strips = new Map();
  takes = new Map();
  emit(type) { this.dispatchEvent(new Event(type)); }
  open() {
    if (this.bus) return;
    const ctx = engine.ctx, [into, out] = guard(ctx);
    this.bus = into; this.out = ctx.createGain();
    out.connect(this.out).connect(ctx.destination); // your own speakers only: nobody in a game hears you work
    const split = ctx.createChannelSplitter(2);
    this.meters = [ctx.createAnalyser(), ctx.createAnalyser()];
    out.channelCount = 2; out.channelCountMode = 'explicit';
    out.connect(split);
    this.meters.forEach((m, i) => { m.fftSize = 1024; split.connect(m, i); });
    this.volume();
  }
  volume() {
    const s = store.settings;
    this.out?.gain.setTargetAtTime(s.muted ? 0 : volToGain(s.masterVolume) * volToGain(s.monitorVolume), engine.ctx.currentTime, 0.02);
  }
  scopeOf(trackId) { return this.strips.get(trackId)?.scope ?? engine.scope; }
  levels() { return this.meters?.map((m) => engine.peak(m)) ?? [0, 0]; }
  /** Reads the audio of every clip that isn't in memory yet. */
  async load(mix = studio.mix) {
    await Promise.all([...new Set(mix.tracks.flatMap((t) => t.clips.map((c) => c.fileId)))].filter((id) => !this.buffers.has(id)).map(async (id) => {
      try { const b = await getBuffer(id); this.buffers.set(id, b); this.lost.delete(id); } catch { this.lost.add(id); }
      this.emit('loaded'); this.sync();
    }));
  }
  /** Where the sound is being made, and where it is heard: speakers run slightly behind. */
  get raw() { return this.playing ? Math.max(this.from, this.from + engine.ctx.currentTime - this.t0) : this.at; }
  get lag() { const c = engine.ctx; return (c.outputLatency || 0) + (c.baseLatency || 0) + LIMITER_DELAY; }
  get position() { return this.playing ? clamp(this.raw - this.lag, this.from, this.recording ? LONGEST : Math.max(this.from, lengthOf(studio.mix))) : this.at; }
  play(from = this.at) {
    const end = lengthOf(studio.mix);
    this.open(); engine.resume(); this.volume();
    if (this.playing) this.halt();
    if (!this.recording && (!end || from >= end - MIN)) { if (!end) return; from = 0; }
    const rate = engine.ctx.sampleRate;
    this.from = this.at = frames(clamp(from, 0, LONGEST), rate);
    this.t0 = frames(engine.ctx.currentTime + AHEAD, rate);
    this.playing = true;
    this.sync();
    this.emit('state');
  }
  halt() {
    for (const { take } of this.takes.values()) take.stop();
    this.takes.clear();
    const old = [...this.strips.values()];
    this.strips.clear();
    setTimeout(() => old.forEach((s) => s.dispose()), 60);
  }
  stop(at = this.position) {
    clearTimeout(this.timer); clearTimeout(this.next);
    if (!this.playing) return;
    this.at = at;
    this.halt();
    this.playing = false;
    this.emit('state');
  }
  toggle() { if (this.recording) finishTake(); else if (this.playing) this.stop(); else this.play(); }
  seek(t) { t = clamp(t, 0, LONGEST); if (this.playing && !this.recording) this.play(t); else if (!this.playing) this.at = t; }
  /** Brings what is sounding in line with the project. Untouched clips play on without a seam. */
  sync() {
    if (!this.playing) return;
    const ctx = engine.ctx, mix = studio.mix, rate = ctx.sampleRate, now = Math.max(this.t0, frames(ctx.currentTime + AHEAD, rate)), pos = this.from + now - this.t0, alive = new Set();
    for (const t of mix.tracks) {
      const on = audible(mix, t);
      if (this.strips.has(t.id)) this.strips.get(t.id).set(t, on); else this.strips.set(t.id, new Strip(ctx, this.bus, t, on));
      for (const c of t.clips) {
        const buffer = this.buffers.get(c.fileId);
        if (!buffer) continue;
        const fades = fadesOf(t, c), key = JSON.stringify([t.id, c.fileId, c.start, c.offset, c.length, c.speed, c.reverse, c.gain, c.points, fades]), was = this.takes.get(c.id);
        alive.add(c.id);
        if (was?.key === key) continue;
        was?.take.stop(now);
        this.takes.delete(c.id);
        if (c.start > pos + STAGE * 2) continue; // its turn comes
        const start = frames(c.start, rate), skip = Math.max(0, pos - start);
        if (skip >= c.length - 0.001) continue;
        this.takes.set(c.id, { key, take: new Take(ctx, this.strips.get(t.id).rack.input, c, fades, buffer, now + Math.max(0, start - pos), skip, skip > 0) });
      }
    }
    for (const [id, { take }] of this.takes) if (!alive.has(id)) { take.stop(now); this.takes.delete(id); }
    for (const [id, s] of this.strips) if (!mix.tracks.some((t) => t.id === id)) { this.strips.delete(id); setTimeout(() => s.dispose(), 60); }
    clearTimeout(this.next);
    this.next = setTimeout(() => this.sync(), STAGE * 1000);
    clearTimeout(this.timer);
    if (!this.recording) this.timer = setTimeout(() => this.stop(lengthOf(studio.mix)), Math.max(0, lengthOf(mix) + tail(mix) + this.lag - this.raw) * 1000 + 40);
  }
  syncSoon() { this.pending ??= setTimeout(() => { this.pending = null; this.sync(); }, 70); }
}
export const player = new Player();

/** The finished sound: every audible track, with effects ringing out, as one stereo buffer. */
export async function render(mix) {
  await player.load(mix);
  const end = lengthOf(mix);
  if (!end) throw new Error('There is nothing to save yet.');
  if (mix.tracks.some((t) => audible(mix, t) && t.clips.some((c) => player.lost.has(c.fileId)))) throw new Error('The audio of one clip is missing. Delete that clip and try again.');
  const full = engine.ctx.sampleRate, secs = end + tail(mix), rate = secs * full > 1e8 ? 48000 : full;
  const ctx = new OfflineAudioContext(2, Math.ceil(secs * rate), rate);
  await ctx.audioWorklet.addModule(WORKLETS);
  const wait = [];
  for (const t of mix.tracks) {
    if (!audible(mix, t)) continue;
    const strip = new Strip(ctx, ctx.destination, t, true);
    for (const c of t.clips) wait.push([c.start, () => new Take(ctx, strip.rack.input, c, fadesOf(t, c), player.buffers.get(c.fileId), frames(c.start, rate), 0)]);
  }
  wait.sort((a, b) => b[0] - a[0]);
  const setUp = (until) => { while (wait.length && wait.at(-1)[0] <= until) wait.pop()[1](); };
  setUp(STAGE * 2);
  for (let s = STAGE; s < end; s += STAGE) ctx.suspend(s).then(() => { setUp(s + STAGE * 2); ctx.resume(); });
  return finish(await ctx.startRendering(), end);
}
/** Cuts the silence after the last echo, and turns the whole mix down if it would clip. Its balance never changes. */
function finish(buffer, end) {
  const chans = [0, 1].map((c) => buffer.getChannelData(c)), least = Math.min(buffer.length, Math.ceil(end * buffer.sampleRate));
  let n = buffer.length, peak = 0;
  while (n > least && Math.abs(chans[0][n - 1]) < 2e-4 && Math.abs(chans[1][n - 1]) < 2e-4) n--;
  for (const d of chans) for (let i = 0; i < n; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; }
  if (peak < 1e-5) throw new Error('This would be silent. Check for muted tracks.');
  const out = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: buffer.sampleRate }), k = peak > 0.99 ? 0.97 / peak : 1;
  chans.forEach((d, c) => { const o = out.getChannelData(c); for (let i = 0; i < n; i++) o[i] = d[i] * k; });
  return out;
}

// ---------- recording ----------
/** Records onto a track from the playhead while everything else plays. */
export async function startTake(trackId) {
  if (player.recording) return;
  const rec = (player.recording = { trackId, blocks: [], peaks: [], frame: null, frames: 0 });
  try {
    rec.mic = await engine.capture((b) => {
      if (rec.frame === null) rec.frame = b.frame;
      rec.blocks.push(b);
      rec.frames = b.frame - rec.frame + b.data[0].length;
      let top = 0;
      for (const v of b.data[0]) if (Math.abs(v) > top) top = Math.abs(v);
      rec.peaks.push(top);
    }, () => { // unplugged in the middle
      const tell = (detail) => player.dispatchEvent(new CustomEvent('trouble', { detail }));
      finishTake().then((r) => r && tell('The microphone was disconnected. What it recorded until then is on the track.'), (e) => tell(e.message));
    });
  } catch (e) { player.recording = null; throw e; }
  if (player.recording !== rec) return rec.mic.stop(); // stopped before the microphone was ready
  player.play(player.at);
  // What you hear is already a little old, and what you say arrives a little late. Both are taken off.
  rec.start = () => player.from + rec.frame / engine.ctx.sampleRate - player.t0 - player.lag - rec.mic.latency;
  player.emit('state');
}
export async function finishTake() {
  const rec = player.recording;
  if (!rec || rec.ending) return null;
  rec.ending = true;
  if (!rec.mic) { player.recording = null; player.emit('state'); return null; }
  const from = player.from, start = rec.frame === null ? 0 : rec.start(), at = player.position;
  await rec.mic.stop();
  player.recording = null;
  player.stop(at);
  player.emit('state');
  if (rec.frame === null) throw new Error('Nothing was heard. Check that the right microphone is chosen in Settings, Microphone.');
  const rate = engine.ctx.sampleRate, buffer = new AudioBuffer({ numberOfChannels: Math.min(2, rec.blocks[0].data.length), length: rec.frames, sampleRate: rate });
  for (const b of rec.blocks) b.data.slice(0, buffer.numberOfChannels).forEach((d, c) => buffer.copyToChannel(d, c, b.frame - rec.frame));
  if (Math.max(...rec.peaks) < 0.002) throw new Error('Nothing was heard. Check that the right microphone is chosen in Settings, Microphone.');
  const skip = frames(Math.max(0, from - start), rate), length = Math.min(buffer.duration - skip, LONGEST - Math.max(from, start));
  if (length < 0.05) return null;
  const made = await storeBuffer(buffer, 'Take');
  return addClip({ ...made, offset: skip, length, start: Math.max(from, start), name: nextName('Take') }, rec.trackId, 'recording');
}
/** Keeps audio exactly as it is. Packing it smaller would shift it by a few hundredths of a second. */
export async function storeBuffer(buffer, name) {
  const blob = encodeWav(await compact(buffer)), fileId = uid();
  await files.put({ id: fileId, name, type: blob.type, blob });
  player.buffers.set(fileId, buffer);
  return { fileId, duration: buffer.duration };
}
function nextName(word) {
  const taken = new Set(studio.mix.tracks.flatMap((t) => t.clips.map((c) => c.name)));
  let n = 1;
  while (taken.has(`${word} ${n}`)) n++;
  return `${word} ${n}`;
}

// ---------- projects and undo ----------
const STEPS = 200, SETTLE = 400;
let base = '', waiting = null, timer = 0, holding = false;
export const studio = {
  past: [], future: [],
  get mix() { return store.s.mixes.find((m) => m.id === store.s.activeMix); },
  track(id) { return this.mix.tracks.find((t) => t.id === id); },
  /** The clip and the track it is on. */
  find(id) { for (const track of this.mix.tracks) { const clip = track.clips.find((c) => c.id === id); if (clip) return { clip, track }; } return null; },
};
/** What undo looks after. How the page snaps and which pad was saved are not steps. */
const text = () => JSON.stringify({ ...studio.mix, snap: undefined, padId: undefined });
export function openMix(id) {
  player.stop(); player.at = 0;
  store.s.activeMix = id;
  Object.assign(studio, { past: [], future: [] });
  base = text(); waiting = null;
  player.buffers.clear(); player.lost.clear();
  commit();
  player.load();
}
/** Opens the last project, or makes the first one. */
export function startStudio() {
  if (!studio.mix) store.s.mixes.push(normalizeMix({ name: 'My mix' }));
  const id = studio.mix?.id ?? store.s.mixes[0].id;
  if (!base || JSON.parse(base).id !== id) openMix(id); else player.load();
}
/** Turns what changed since the last step into one that can be undone. */
export function mark() {
  clearTimeout(timer);
  const label = waiting, now = text();
  waiting = null;
  if (now === base) return;
  studio.past.push({ json: base, label });
  if (studio.past.length > STEPS) studio.past.shift();
  studio.future = [];
  base = now;
}
/** Makes an edit. Edits with the same label in quick succession, such as one slider drag, count as one step. */
export function change(label, fn = () => {}) {
  if (waiting && waiting !== label) mark();
  const made = fn();
  waiting = label;
  commit();
  player.syncSoon(); player.emit('change');
  clearTimeout(timer);
  const settle = () => { if (holding) timer = setTimeout(settle, SETTLE); else mark(); };
  timer = setTimeout(settle, SETTLE);
  return made;
}
/** Throws away a drag that is still going on. */
export function restore() { put(base); }
function put(json) {
  Object.assign(studio.mix, JSON.parse(json));
  base = json; waiting = null; clearTimeout(timer);
  commit(); player.load(); player.sync(); player.emit('change');
}
export const canStepBack = () => studio.past.length > 0 || !!waiting;
export const canStepForward = () => studio.future.length > 0 && !waiting;
export function stepBack() {
  mark();
  const step = studio.past.pop();
  if (!step) return null;
  studio.future.push({ json: base, label: step.label });
  put(step.json);
  return step;
}
export function stepForward() {
  mark();
  const step = studio.future.pop();
  if (!step) return null;
  studio.past.push({ json: base, label: step.label });
  put(step.json);
  return step;
}
addEventListener('pointerdown', () => { if (waiting) mark(); holding = true; }, true);
for (const t of ['pointerup', 'pointercancel', 'blur']) addEventListener(t, () => { holding = false; }, true);

// ---------- edits ----------
export const named = (clips) => (clips.length === 1 ? `“${clips[0].name}”` : `${clips.length} clips`);
const free = (track, start, length) => track.clips.every((c) => start >= endOf(c) - 1e-6 || start + length <= c.start + 1e-6);
export function newTrack(mix = studio.mix) {
  const names = new Set(mix.tracks.map((t) => t.name)), used = mix.tracks.map((t) => t.color), least = (c) => used.filter((x) => x === c).length;
  let n = mix.tracks.length + 1;
  while (names.has(`Track ${n}`)) n++;
  const order = [4, 7, 2, 5, 0, 3, 6, 1].map((i) => COLORS[i]), t = normalizeTrack({ name: `Track ${n}`, color: order.reduce((a, b) => (least(b) < least(a) ? b : a)) });
  mix.tracks.push(t);
  return t;
}
/** Adds a clip. With no exact place to go, it never lands on top of another: a free track is found or made. */
export function addClip(raw, trackId, why = 'adding', exact = why === 'recording') {
  const mix = studio.mix, clip = normalizeClip({ ...raw, id: '' });
  return change(`${why} “${clip.name}”`, () => {
    const at = Math.max(0, mix.tracks.findIndex((t) => t.id === trackId)), order = [...mix.tracks.slice(at), ...mix.tracks.slice(0, at)];
    const track = exact ? order[0] : order.find((t) => free(t, clip.start, clip.length)) ?? (mix.tracks.length < MAX_TRACKS ? newTrack(mix) : order[0]);
    track.clips.push(clip);
    player.load();
    return { clip, track };
  });
}
export function removeClips(ids) {
  const gone = [...ids].map((id) => studio.find(id)?.clip).filter(Boolean);
  if (gone.length) change(`deleting ${named(gone)}`, () => { for (const t of studio.mix.tracks) t.clips = t.clips.filter((c) => !ids.has(c.id)); });
}
const canCut = (c, t) => t > c.start + MIN / 2 && t < endOf(c) - MIN / 2;
/** Clips the playhead can cut: the chosen ones under it, or else every clip under it. */
export function cuttable(t, chosen) {
  const under = studio.mix.tracks.flatMap((tr) => tr.clips.filter((c) => canCut(c, t)));
  const mine = under.filter((c) => chosen.has(c.id));
  return mine.length ? mine : under;
}
/** Cuts clips in two at `t`. Returns the right halves. */
export function splitClips(clips, t) {
  const rate = engine.ctx.sampleRate;
  return change(`splitting ${named(clips)}`, () => clips.map((c) => {
    const { track } = studio.find(c.id), x = Math.round((t - c.start) * rate) / rate, right = { ...clone(c), id: uid(), start: c.start + x, length: c.length - x, fadeIn: 0, fadeOut: Math.min(c.fadeOut, c.length - x) };
    if (c.reverse) c.offset += (c.length - x) * c.speed; else right.offset = c.offset + x * c.speed;
    c.length = x; c.fadeIn = Math.min(c.fadeIn, x); c.fadeOut = 0;
    track.clips.push(right);
    return right;
  }));
}
/** Moves one edge of a clip to `t`, uncovering or hiding audio. */
export function trimClip(c, side, t) {
  const end = endOf(c), spare = (c.duration - c.offset) / c.speed - c.length, before = c.offset / c.speed; // hidden audio after and before
  if (side === 'left') {
    const s = clamp(t, Math.max(0, c.start - (c.reverse ? spare : before)), end - MIN), d = s - c.start;
    c.start = s; c.length = end - s;
    if (!c.reverse) c.offset = Math.max(0, c.offset + d * c.speed);
  } else {
    const e = clamp(t, c.start + MIN, end + (c.reverse ? before : spare)), d = e - end;
    c.length = e - c.start;
    if (c.reverse) c.offset = Math.max(0, c.offset - d * c.speed);
  }
  c.fadeIn = Math.min(c.fadeIn, c.length); c.fadeOut = Math.min(c.fadeOut, c.length);
}
/** Changes the speed and keeps the same stretch of audio, so the clip gets longer or shorter. */
export function setSpeed(c, v) { const k = c.speed / v; c.speed = v; c.length = Math.min(c.length * k, (c.duration - c.offset) / v); c.fadeIn = Math.min(c.fadeIn, c.length); c.fadeOut = Math.min(c.fadeOut, c.length); }
/** Seconds between snapping lines, or 0 when there is no grid. */
export const gridOf = (mix) => (60 / mix.bpm) * ({ bar: 4, beat: 1, half: 0.5, quarter: 0.25 }[mix.snap] ?? 0);
