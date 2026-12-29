import { EFFECTS, Rack, tailOf, worklet } from './effects.js';
import { clamp, dbToGain, volToGain } from './util.js';

export const WORKLETS = new URL('./worklets.js', import.meta.url).href;
const SHAPER = new URL('./shape-worklet.js', import.meta.url).href;
/** Virtual cables. Never usable as the real microphone: that would feed back. */
export const CABLE = /CABLE (In|Out)put|Steam Streaming Microphone/i;

const MAX_VOICES = 24; // sounds at once; the oldest makes room
const CEILING = -1; // dB. The limiter keeps boosted sounds from clipping.
/** Leaves everything up to 85% untouched, then bends peaks the limiter was too late for, so they never reach full scale. */
function softCeiling(ctx) {
  const into = ctx.createGain(), bend = ctx.createWaveShaper(), n = 8193, knee = 0.85, room = 0.99 - knee;
  into.gain.value = 0.25; // the curve covers peaks up to four times full scale
  bend.curve = Float32Array.from({ length: n }, (_, i) => { const x = (i / (n - 1) * 2 - 1) * 4, a = Math.abs(x); return a <= knee ? x : Math.sign(x) * (knee + room * Math.tanh((a - knee) / room)); });
  into.connect(bend);
  return [into, bend];
}
const MIX_TRIM = dbToGain(-2 * 0.57); // undoes the second output limiter's built-in makeup gain

/** Limiter and soft ceiling. Quiet and normal levels pass through unchanged. */
export function guard(ctx) {
  const limiter = ctx.createDynamicsCompressor(), trim = ctx.createGain(), [into, out] = softCeiling(ctx);
  for (const [k, v] of Object.entries({ knee: 0, attack: 0.001, release: 0.08, ratio: 20, threshold: CEILING })) limiter[k].value = v;
  trim.gain.value = dbToGain(CEILING * 0.57); // undoes the limiter's built-in makeup gain
  limiter.connect(trim).connect(into);
  return [limiter, out];
}

const reversedCache = new WeakMap(), peakCache = new WeakMap();
export function reversed(ctx, buffer) {
  if (!reversedCache.has(buffer)) {
    const r = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
    for (let c = 0; c < buffer.numberOfChannels; c++) r.copyToChannel(buffer.getChannelData(c).slice().reverse(), c);
    reversedCache.set(buffer, r);
  }
  return reversedCache.get(buffer);
}
export function trimRange(pad, buffer) {
  const start = clamp(pad.trimStart, 0, Math.max(0, buffer.duration - 0.01));
  const end = clamp(pad.trimEnd ?? buffer.duration, start + 0.01, buffer.duration);
  return [start, end];
}
/** Gain that brings the trimmed part of a sound to a peak of -1 dB. */
export function normalizeGain(pad, buffer) {
  const [s, e] = trimRange(pad, buffer), key = `${s}|${e}`;
  const hit = peakCache.get(buffer);
  if (hit?.key === key) return hit.gain;
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c), to = Math.floor(e * buffer.sampleRate);
    for (let i = Math.floor(s * buffer.sampleRate); i < to; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; }
  }
  const gain = peak > 0.0005 ? Math.min(dbToGain(24), 0.89 / peak) : 1;
  peakCache.set(buffer, { key, gain });
  return gain;
}
/** Length in seconds of one pass, after trim and speed. */
export function playLength(pad, buffer) {
  const [s, e] = trimRange(pad, buffer);
  return pad.loop || pad.speedEnd == null ? (e - s) / pad.speed : (2 * (e - s)) / (pad.speed + pad.speedEnd);
}

/** One playing instance of a sound, on a live or an offline context. */
class Voice {
  constructor(ctx, dest, pad, buffer, { dry = false } = {}) {
    Object.assign(this, { ctx, pad, buffer, dry });
    const [s, e] = trimRange(pad, buffer);
    this.region = e - s;
    this.offset = pad.reverse ? buffer.duration - e : s;
    this.src = ctx.createBufferSource();
    this.src.buffer = pad.reverse ? reversed(ctx, buffer) : buffer;
    this.fade = ctx.createGain();
    this.pan = ctx.createStereoPanner();
    this.vol = ctx.createGain();
    this.kill = ctx.createGain();
    this.rack = new Rack(ctx, dry ? [] : pad.effects);
    if (pad.keepPitch && !dry) {
      this.keep = worklet(ctx, 'sb-pitch');
      this.src.connect(this.keep).connect(this.fade);
    } else this.src.connect(this.fade);
    this.fade.connect(this.rack.input);
    this.rack.output.connect(this.pan).connect(this.vol).connect(this.kill).connect(dest);
    if (ctx instanceof AudioContext) { this.meter = ctx.createAnalyser(); this.meter.fftSize = 512; this.kill.connect(this.meter); }
    this.loop = pad.loop;
    if (this.loop) Object.assign(this.src, { loop: true, loopStart: this.offset, loopEnd: this.offset + this.region });
    this.base = 0; // seconds of source material already played
  }
  start() {
    this.startedAt = this.baseTime = this.ctx.currentTime;
    this.applyMix(true);
    this.schedule(true);
    if (this.loop) this.src.start(0, this.offset); else this.src.start(0, this.offset, this.region);
  }
  applyMix(first = false) {
    const { pad, ctx } = this;
    const g = volToGain(pad.volume) * (pad.normalize ? normalizeGain(pad, this.buffer) : 1);
    if (first) { this.vol.gain.value = g; this.pan.pan.value = pad.pan; }
    else { this.vol.gain.setTargetAtTime(g, ctx.currentTime, 0.015); this.pan.pan.setTargetAtTime(pad.pan, ctx.currentTime, 0.015); }
  }
  /** (Re)plans the speed curve and fades from the current position to the end. */
  schedule(first = false) {
    const { pad, ctx, loop } = this, now = ctx.currentTime;
    if (!first) { this.base = this.position(); this.baseTime = now; }
    const s0 = this.dry ? 1 : pad.speed, s1 = this.dry || loop || pad.speedEnd == null ? s0 : pad.speedEnd;
    const left = Math.max(0.001, this.region - this.base);
    this.r0 = s0 + (s1 - s0) * (loop ? 0 : this.base / this.region);
    this.r1 = s1;
    this.left = loop ? Infinity : (2 * left) / (this.r0 + this.r1);
    const curve = (param, from, to) => {
      param.cancelScheduledValues(now);
      param.setValueAtTime(from, now);
      if (from !== to && !loop) param.linearRampToValueAtTime(to, now + this.left);
    };
    curve(this.src.playbackRate, this.r0, this.r1);
    if (this.keep) curve(this.keep.parameters.get('ratio'), 1 / this.r0, 1 / this.r1);
    const f = this.fade.gain, elapsed = now - this.startedAt, total = elapsed + this.left;
    const fadeIn = Math.min(pad.fadeIn, loop ? pad.fadeIn : total / 2), fadeOut = loop ? 0 : Math.min(pad.fadeOut, total / 2);
    f.cancelScheduledValues(now);
    if (elapsed < fadeIn) { f.setValueAtTime(elapsed / fadeIn, now); f.linearRampToValueAtTime(1, now + fadeIn - elapsed); }
    else f.setValueAtTime(1, now);
    if (fadeOut > 0) {
      const at = now + this.left - fadeOut;
      if (at > now) { f.setValueAtTime(1, Math.max(at, this.startedAt + fadeIn)); f.linearRampToValueAtTime(0, now + this.left); }
      else f.linearRampToValueAtTime(0, now + this.left);
    }
  }
  position() {
    const t = Math.min(this.ctx.currentTime - this.baseTime, this.left);
    const ramp = Number.isFinite(this.left) && this.r0 !== this.r1 ? ((this.r1 - this.r0) * t * t) / (2 * this.left) : 0;
    const p = this.base + this.r0 * t + ramp;
    return this.loop ? p % this.region : Math.min(p, this.region);
  }
  /** Seconds left to hear, or null for a loop. */
  get remaining() { return this.loop ? null : Math.max(0, this.left - (this.ctx.currentTime - this.baseTime)); }
  get progress() { return clamp(this.position() / this.region, 0, 1); }
  dispose() {
    if (this.dead) return;
    this.dead = true;
    this.src.onended = null;
    try { this.src.stop(); } catch { /* already stopped */ }
    this.src.disconnect();
    if (this.keep) { this.keep.port.postMessage('stop'); this.keep.disconnect(); }
    this.rack.dispose();
    this.kill.disconnect();
  }
}

class Engine extends EventTarget {
  voices = [];
  ringing = new Set(); // source finished, effect tail still sounding
  settings = null;
  game = null;
  comp = 1;

  async init(latency) {
    const ctx = (this.ctx = new AudioContext({ latencyHint: latency }));
    await ctx.audioWorklet.addModule(WORKLETS);
    const g = (v = 1) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    this.bus = g();
    this.rack = new Rack(ctx);
    this.master = g();
    const [limiter, limited] = guard(ctx);
    this.post = g();
    this.post.channelCount = 2; this.post.channelCountMode = 'explicit';
    this.monitor = g();
    this.bus.connect(this.rack.input);
    this.rack.output.connect(this.master).connect(limiter);
    limited.connect(this.post);
    this.post.connect(this.monitor).connect(ctx.destination);
    const split = ctx.createChannelSplitter(2);
    this.meters = [ctx.createAnalyser(), ctx.createAnalyser()];
    this.post.connect(split);
    this.meters.forEach((m, i) => { m.fftSize = 1024; split.connect(m, i); });
    this.meterData = new Float32Array(1024);

    // What the effect graphs show moving behind their curves.
    const scope = () => Object.assign(ctx.createAnalyser(), { fftSize: 4096, smoothingTimeConstant: 0.75 });
    this.scope = scope(); this.post.connect(this.scope);

    // Second output: sounds + microphone -> virtual cable, stream software, etc.
    this.second = g(0); this.duck = g(); this.secondMix = ctx.createDynamicsCompressor(); this.secondTrim = g();
    Object.assign(this.secondMix.threshold, { value: -2 }); this.secondMix.ratio.value = 20; this.secondMix.knee.value = 0; this.secondMix.attack.value = 0.001; this.secondMix.release.value = 0.08;
    this.secondMeter = ctx.createAnalyser(); this.secondMeter.fftSize = 1024; this.secondMix.connect(this.secondMeter);
    this.stream = ctx.createMediaStreamDestination();
    this.post.connect(this.duck).connect(this.second).connect(this.secondMix);
    this.secondMix.connect(this.secondTrim).connect(this.stream);
    this.player = new Audio();
    this.player.srcObject = this.stream.stream;
    // The output can stall or fail when a device drops out; reopen it.
    this.player.addEventListener('error', () => this.recover());
    // Microphone: raw -> (steady level, only while filters are on) -> filters -> volume -> mix
    this.micIn = g();
    this.micRack = new Rack(ctx);
    this.micGain = g(0);
    this.micScope = scope(); this.micRack.output.connect(this.micScope);
    this.micIn.connect(this.micRack.input);
    this.micRack.output.connect(this.micGain).connect(this.secondMix);
    this.micMeter = ctx.createAnalyser();
    this.micMeter.fftSize = 1024;
    this.micTap = g();
    this.micIn.connect(this.micTap).connect(this.micMeter);
  }

  emit(type, detail) { if (type === 'voices') this.aimShaper(); this.dispatchEvent(new CustomEvent(type, { detail })); }
  resume() { if (this.ctx?.state === 'suspended') this.ctx.resume(); }

  // ---------- playing ----------
  play(pad, buffer, { preview = false, dry = false } = {}) {
    this.resume();
    const s = this.settings;
    if (preview || pad.mode === 'restart') this.stopPad(pad.id, 0.01);
    if (s.soloMode && !preview) this.stopAll(s.stopFade);
    if (pad.choke) for (const v of [...this.voices]) if (v.pad.choke === pad.choke) this.stopVoice(v);
    while (this.voices.length >= MAX_VOICES) this.stopVoice(this.voices[0], 0.01);
    const v = new Voice(this.ctx, this.bus, pad, buffer, { dry });
    v.src.onended = () => this.finish(v);
    v.start();
    this.voices.push(v);
    this.emit('voices');
    return v;
  }
  finish(v) {
    this.voices = this.voices.filter((x) => x !== v);
    const tail = !v.dry ? tailOf(v.pad.effects) + 0.1 : 0.05;
    this.ringing.add(v);
    setTimeout(() => { this.ringing.delete(v); v.dispose(); }, tail * 1000);
    this.emit('voices');
  }
  stopVoice(v, fade = this.settings.stopFade) {
    this.voices = this.voices.filter((x) => x !== v);
    this.ringing.delete(v);
    const g = v.kill.gain, now = this.ctx.currentTime, len = Math.max(0.008, fade);
    g.cancelScheduledValues(now); g.setValueAtTime(1, now); g.linearRampToValueAtTime(0, now + len);
    v.src.onended = null;
    setTimeout(() => v.dispose(), len * 1000 + 60);
    this.emit('voices');
  }
  stopPad(id, fade) { for (const v of [...this.voices, ...this.ringing]) if (v.pad.id === id) this.stopVoice(v, fade); }
  stopAll(fade) { for (const v of [...this.voices, ...this.ringing]) this.stopVoice(v, fade); }
  isPlaying(id) { return this.voices.some((v) => v.pad.id === id); }
  /** Pushes edited pad settings into whatever is already sounding. */
  updatePad(pad, { speed = false } = {}) {
    for (const v of this.voices) {
      if (v.pad.id !== pad.id) continue;
      v.pad = pad;
      v.applyMix();
      if (!v.dry) v.rack.sync(pad.effects);
      if (speed) v.schedule();
    }
  }
  setDry(id, dry) { for (const v of this.voices) if (v.pad.id === id) v.rack.sync(dry ? [] : v.pad.effects); }

  /** Reopens the second output and the microphone from scratch. Safe to call at any time. */
  recover() {
    if (!this.settings || this.recovering) return;
    this.recovering = true;
    setTimeout(async () => {
      this.secondSink = null;
      this.micKey = 'stale';
      await this.applySettings(this.settings);
      this.recovering = false;
    }, 600);
  }
  /** Cheap check, run every few seconds, that sound can still reach the second output. */
  heal(slept) {
    this.resume();
    if (slept) return this.recover();
    if (!this.secondOn) return;
    const track = this.micStream?.getAudioTracks()[0];
    if (this.player.paused || this.player.error || (track && track.readyState === 'ended')) this.recover();
  }
  /** Optional voice shaping sits between the sounds and the second output. Off means the direct path. */
  async routeShaper(on) {
    if (on === !!this.shaper) return;
    if (on) {
      if (!this.shaperReady) { await this.ctx.audioWorklet.addModule(SHAPER); this.shaperReady = true; }
      this.shaper = new AudioWorkletNode(this.ctx, 'sb-shape', { outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
      this.post.connect(this.shaper).connect(this.duck);
      this.post.disconnect(this.duck);
    } else {
      this.post.connect(this.duck);
      this.post.disconnect(this.shaper);
      this.shaper.port.postMessage('stop');
      this.shaper.disconnect();
      this.shaper = null;
    }
    this.aimShaper();
  }
  /** Filters depend on loudness, so the voice is leveled first. With no filters it stays untouched. */
  levelVoice(on) {
    if (on === !!this.leveler) return;
    this.micIn.disconnect(this.leveler ?? this.micRack.input);
    if (on) {
      this.leveler = worklet(this.ctx, 'sb-level');
      this.micIn.connect(this.leveler).connect(this.micRack.input);
    } else {
      this.leveler.port.postMessage('stop');
      this.leveler.disconnect();
      this.leveler = null;
      this.micIn.connect(this.micRack.input);
    }
  }
  chooseMic(inputs) {
    const s = this.settings, game = this.game;
    return inputs.find((d) => d.deviceId === s.micDevice) ?? (game?.realMic && inputs.find((d) => d.label.startsWith(game.realMic))) ?? inputs[0];
  }
  /** Opens the real microphone, apart from everything games hear. */
  async openMic() {
    this.resume();
    const s = this.settings, mic = this.chooseMic((await this.devices()).inputs);
    if (!mic) throw new Error('No microphone was found. Plug one in, or check that Windows allows desktop apps to use it.');
    try { return { label: mic.label.replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/, ''), stream: await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: mic.deviceId }, noiseSuppression: s.micNoise, echoCancellation: s.micEcho, autoGainControl: s.micAgc } }) }; }
    catch { throw new Error('The microphone could not be opened. Check that Windows allows desktop apps to use it.'); }
  }
  /** Passes on every sample the microphone hears. `onblock` gets the frame it arrived at and its channels. */
  async capture(onblock, onlost) {
    const { stream, label } = await this.openMic(), ctx = this.ctx, src = ctx.createMediaStreamSource(stream), track = stream.getAudioTracks()[0];
    const node = new AudioWorkletNode(ctx, 'sb-capture', { numberOfOutputs: 0 });
    node.port.onmessage = (e) => onblock(e.data);
    track.onended = onlost;
    src.connect(node);
    return {
      label, latency: track.getSettings().latency || 0.01,
      async stop() {
        track.onended = null;
        node.port.postMessage('stop');
        await new Promise((r) => setTimeout(r, 60)); // the last block is still on its way
        stream.getTracks().forEach((t) => t.stop()); src.disconnect();
      },
    };
  }
  /** Records a new sound for the board. */
  async startRecording({ filters = false } = {}) {
    const { stream, label } = await this.openMic(), s = this.settings, ctx = this.ctx;
    const src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser(), dest = ctx.createMediaStreamDestination(), parts = [];
    an.fftSize = 1024;
    const rack = filters ? new Rack(ctx, s.micFx) : null, level = filters ? worklet(ctx, 'sb-level') : null;
    if (rack) src.connect(level).connect(rack.input); else src.connect(an);
    (rack ? rack.output : src).connect(dest);
    rack?.output.connect(an);
    const rec = new MediaRecorder(dest.stream, { audioBitsPerSecond: 256000 });
    rec.ondataavailable = (e) => parts.push(e.data);
    const ended = new Promise((r) => { rec.onstop = r; });
    rec.start();
    const close = () => { stream.getTracks().forEach((t) => t.stop()); src.disconnect(); level?.port.postMessage('stop'); level?.disconnect(); rack?.dispose(); };
    return {
      label,
      level: () => this.peak(an),
      cancel() { if (rec.state !== 'inactive') rec.stop(); close(); },
      async stop() {
        await new Promise((r) => setTimeout(r, rack ? 400 : 120)); // the last word is still on its way
        if (rec.state !== 'inactive') rec.stop();
        await ended;
        close();
        return ctx.decodeAudioData(await new Blob(parts).arrayBuffer());
      },
    };
  }
  /** Plays on your own speakers only, at an even loudness if asked. Returns a function that stops it. */
  preview(buffer, onend, level = false) {
    this.resume();
    const src = this.ctx.createBufferSource(), g = this.ctx.createGain();
    g.gain.value = volToGain(this.settings.monitorVolume) * (level ? normalizeGain({ trimStart: 0, trimEnd: null }, buffer) : 1);
    src.buffer = buffer;
    src.connect(g).connect(this.ctx.destination);
    src.onended = () => { g.disconnect(); onend?.(); };
    src.start();
    return () => src.stop();
  }
  /** Listens where games listen: on the microphone side of the virtual cable. */
  async openEar(inputName) {
    const dev = (await this.devices()).cables.find((d) => d.label.startsWith(inputName));
    if (!dev) throw new Error('the virtual microphone can’t be found.');
    this.resume();
    const ctx = this.ctx, stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: dev.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const src = ctx.createMediaStreamSource(stream), band = ctx.createBiquadFilter(), all = ctx.createAnalyser(), one = ctx.createAnalyser();
    band.type = 'bandpass'; band.frequency.value = 1000; band.Q.value = 8;
    all.fftSize = one.fftSize = 1024;
    src.connect(all); src.connect(band).connect(one);
    return {
      level: () => this.peak(all),
      /** Sends a short beep down the same path as your sounds. Returns how loud it arrived, 0 if it didn't. */
      chime: async () => {
        const tone = ctx.createOscillator(), g = ctx.createGain(), loudest = async (ms) => { let m = 0; for (let t = 0; t < ms; t += 25) { await new Promise((r) => setTimeout(r, 25)); m = Math.max(m, this.peak(one)); } return m; };
        await loudest(200);
        const before = await loudest(500), at = ctx.currentTime + 0.02;
        tone.frequency.value = 1000;
        g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.2, at + 0.03); g.gain.setValueAtTime(0.2, at + 0.5); g.gain.linearRampToValueAtTime(0, at + 0.6);
        tone.connect(g).connect(this.master);
        tone.start(at); tone.stop(at + 0.65);
        const after = await loudest(1800);
        g.disconnect();
        return after > before * 2 ? after : 0;
      },
      close() { src.disconnect(); band.disconnect(); stream.getTracks().forEach((t) => t.stop()); },
    };
  }
  /** Records the filtered voice for a few seconds, then plays it back on your own speakers. */
  async testVoice(seconds, onstep) {
    if (this.testing) return;
    this.testing = true;
    const ctx = this.ctx, dest = ctx.createMediaStreamDestination();
    try {
      this.resume();
      await this.applySettings(this.settings);
      if (!this.micStream) throw new Error(this.settings.micMuted ? 'Your microphone is muted in Soundboard.' : 'No microphone could be opened.');
      this.micRack.output.connect(dest);
      const rec = new MediaRecorder(dest.stream, { audioBitsPerSecond: 192000 }), parts = [];
      rec.ondataavailable = (e) => parts.push(e.data);
      const ended = new Promise((r) => { rec.onstop = r; });
      let heard = 0;
      onstep('recording');
      rec.start();
      for (let i = 0; i < seconds * 20; i++) { await new Promise((r) => setTimeout(r, 50)); heard = Math.max(heard, this.peak(this.micMeter)); }
      rec.stop();
      await ended;
      if (heard < 0.002) throw new Error('Nothing was heard. Check that the right microphone is chosen.');
      const src = ctx.createBufferSource();
      src.buffer = await ctx.decodeAudioData(await new Blob(parts).arrayBuffer());
      src.connect(ctx.destination);
      onstep('playing');
      await new Promise((r) => { src.onended = r; src.start(); });
    } finally {
      try { this.micRack.output.disconnect(dest); } catch { /* never connected */ }
      this.testing = false;
      this.applySettings(this.settings);
    }
  }
  aimShaper() {
    if (this.shaper) this.shaper.parameters.get('amount').value = this.voices.length && this.voices.every((v) => v.pad.keepNatural) ? 0 : 1;
  }

  // ---------- settings and routing ----------
  async applySettings(s, game = this.game) {
    this.settings = s;
    this.game = game;
    const ctx = this.ctx, to = (p, v) => p.setTargetAtTime(v, ctx.currentTime, 0.02);
    this.rack.sync(s.masterFx);
    this.micRack.sync(s.micFx);
    this.levelVoice(s.micFx.some((e) => e.enabled));
    to(this.master.gain, s.muted ? 0 : volToGain(s.masterVolume));
    to(this.monitor.gain, s.monitorEnabled ? volToGain(s.monitorVolume) : 0);
    // Route changes are serialized: each reads the newest settings.
    if (this.routeQueued) return this.routing;
    this.routeQueued = true;
    this.routing = (this.routing ?? Promise.resolve()).then(() => { this.routeQueued = false; return this.route(); }).catch((e) => this.emit('problem', e.message));
    return this.routing;
  }
  async devices() {
    const all = navigator.mediaDevices ? await navigator.mediaDevices.enumerateDevices() : [];
    const real = all.filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
    return { outputs: real.filter((d) => d.kind === 'audiooutput'), inputs: real.filter((d) => d.kind === 'audioinput' && !CABLE.test(d.label)), cables: real.filter((d) => d.kind === 'audioinput' && CABLE.test(d.label)) };
  }
  async route() {
    await this.routeShaper(this.settings.voiceShape).catch(() => this.emit('problem', 'Voice shaping could not start, so sounds play normally.'));
    const s = this.settings, ctx = this.ctx, game = this.game, { outputs, inputs } = await this.devices();
    const has = (id) => outputs.some((d) => d.deviceId === id);
    const main = has(s.monitorDevice) ? s.monitorDevice : '';
    if (this.mainSink !== main && ctx.setSinkId) {
      await ctx.setSinkId(main).then(() => { this.mainSink = main; }, () => this.emit('problem', 'That output device could not be opened, so sound stays where it was.'));
    }
    const sink = game ? outputs.find((d) => d.label.startsWith(game.outputName))?.deviceId : s.secondEnabled && has(s.secondDevice) ? s.secondDevice : '';
    const on = !!sink;
    this.secondTrim.gain.value = (game ? this.comp : 1) * MIX_TRIM;
    this.second.gain.setTargetAtTime(on ? volToGain(s.secondVolume) : 0, ctx.currentTime, 0.02);
    if (on) {
      if (this.secondSink !== sink) {
        if (this.secondSink === null) { this.player.pause(); this.player.srcObject = this.stream.stream; }
        await this.player.setSinkId(sink);
        this.secondSink = sink;
      }
      if (this.player.paused) await this.player.play().catch(() => { /* needs a click first; retried on the next change */ });
    } else if (!this.player.paused) this.player.pause();
    this.secondOn = on;

    const wantMic = (this.testing || (on && (game || s.micEnabled))) && !s.micMuted;
    const mic = this.chooseMic(inputs);
    const key = wantMic && mic ? [mic.deviceId, s.micNoise, s.micEcho, s.micAgc].join() : '';
    if (key !== this.micKey) {
      this.micStream?.getTracks().forEach((t) => t.stop());
      this.micSrc?.disconnect();
      this.micStream = this.micSrc = null;
      this.micKey = '';
      if (key) {
        try {
          this.micStream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: mic.deviceId }, noiseSuppression: s.micNoise, echoCancellation: s.micEcho, autoGainControl: s.micAgc } });
          this.micSrc = ctx.createMediaStreamSource(this.micStream);
          this.micSrc.connect(this.micIn);
          this.micKey = key;
          this.micLabel = mic.label;
          this.micStream.getTracks()[0].onended = () => { this.micKey = 'lost'; this.applySettings(this.settings); };
        } catch { this.emit('problem', 'The microphone could not be opened. Check that Windows allows desktop apps to use it.'); }
      }
    }
    this.micGain.gain.setTargetAtTime(this.micStream ? volToGain(s.micVolume) : 0, ctx.currentTime, 0.02);
    this.micTap.gain.value = volToGain(s.micVolume);
    clearInterval(this.duckTimer);
    if (this.micStream && s.duckEnabled) this.duckTimer = setInterval(() => {
      const talking = 20 * Math.log10(this.peak(this.micMeter) + 1e-6) > s.duckThreshold;
      this.duck.gain.setTargetAtTime(talking ? dbToGain(-s.duckAmount) : 1, ctx.currentTime, talking ? 0.04 : 0.35);
    }, 40);
    else this.duck.gain.setTargetAtTime(1, ctx.currentTime, 0.05);
    this.emit('route');
  }

  /**
   * Plays a faint tone into the virtual cable and listens on its microphone side.
   * Confirms the path works, and cancels any gain the cable's driver adds.
   */
  calibrate(cable) {
    // Shares the routing queue, so a settings change can't move the output mid-test.
    const job = (this.routing ?? Promise.resolve()).then(() => this.measure(cable));
    this.routing = job.catch(() => {});
    return job;
  }
  async measure({ outputName, inputName }) {
    const { cables, outputs } = await this.devices();
    const dev = cables.find((d) => d.label.startsWith(inputName)), sink = outputs.find((d) => d.label.startsWith(outputName));
    if (!dev || !sink) throw new Error('The virtual microphone is not visible yet');
    this.resume();
    const ctx = this.ctx, level = 0.01;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: dev.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const src = ctx.createMediaStreamSource(stream), band = ctx.createBiquadFilter(), an = ctx.createAnalyser(), tone = ctx.createOscillator(), g = ctx.createGain();
    band.type = 'bandpass'; band.frequency.value = 1000; band.Q.value = 5;
    an.fftSize = 8192; tone.frequency.value = 1000; g.gain.value = level;
    const data = new Float32Array(an.fftSize);
    this.secondTrim.disconnect();
    try {
      await this.player.setSinkId(sink.deviceId);
      this.secondSink = sink.deviceId;
      await this.player.play();
      src.connect(band).connect(an);
      tone.connect(g).connect(this.stream);
      tone.start();
      let last = 0;
      for (let i = 0; i < 24; i++) {
        await new Promise((r) => setTimeout(r, 200));
        an.getFloatTimeDomainData(data);
        const gain = (Math.sqrt(data.reduce((a, x) => a + x * x, 0) / data.length) * Math.SQRT2) / level;
        if (gain > 0.02 && Math.abs(gain - last) / gain < 0.03) {
          this.comp = clamp(1 / gain, 0.005, 4);
          return { ok: true, gainDb: 20 * Math.log10(gain) };
        }
        last = gain;
      }
      return { ok: false };
    } finally {
      try { tone.stop(); } catch { /* never started */ }
      g.disconnect(); src.disconnect(); band.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      this.secondTrim.connect(this.stream);
      this.secondTrim.gain.value = (this.game ? this.comp : 1) * MIX_TRIM;
    }
  }

  peak(analyser) {
    analyser.getFloatTimeDomainData(this.meterData);
    let p = 0;
    for (const x of this.meterData) if (Math.abs(x) > p) p = Math.abs(x);
    return p;
  }
  levels() { return this.meters.map((m) => this.peak(m)); }
}
export const engine = new Engine();

/** Renders a pad with all its effects to a new buffer (one pass, no loop). */
export async function renderPad(pad, buffer) {
  const one = { ...pad, loop: false };
  const secs = playLength(one, buffer) + Math.min(15, tailOf(one.effects));
  const ctx = new OfflineAudioContext(2, Math.ceil(secs * buffer.sampleRate), buffer.sampleRate);
  await ctx.audioWorklet.addModule(WORKLETS);
  const v = new Voice(ctx, ctx.destination, one, buffer);
  v.start();
  return ctx.startRendering();
}

export function encodeWav(buffer) {
  const ch = buffer.numberOfChannels, n = buffer.length, out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVEfmt '); out.setUint32(16, 16, true);
  out.setUint16(20, 1, true); out.setUint16(22, ch, true); out.setUint32(24, buffer.sampleRate, true); out.setUint32(28, buffer.sampleRate * ch * 2, true);
  out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); str(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const data = Array.from({ length: ch }, (_, c) => buffer.getChannelData(c));
  for (let i = 0, o = 44; i < n; i++) for (let c = 0; c < ch; c++, o += 2) out.setInt16(o, clamp(data[c][i], -1, 1) * 32767, true);
  return new Blob([out.buffer], { type: 'audio/wav' });
}

const SPEAKERS = { 5: [[1, 0], [0, 1], [0.7, 0.7], [0.5, 0], [0, 0.5]], 6: [[1, 0], [0, 1], [0.7, 0.7], [0, 0], [0.5, 0], [0, 0.5]], 8: [[1, 0], [0, 1], [0.7, 0.7], [0, 0], [0.5, 0], [0, 0.5], [0.5, 0], [0, 0.5]] };
/**
 * Makes audio no bigger than it needs to be before it is stored: 48 kHz at most, since sound cards can run at
 * four times that, and stereo at most. Surround sound is mixed down so voices in the center channel aren't lost.
 */
export function compact(buffer) {
  const ch = buffer.numberOfChannels, rate = Math.min(48000, buffer.sampleRate);
  if (ch <= 2 && rate === buffer.sampleRate) return buffer;
  const ctx = new OfflineAudioContext(Math.min(2, ch), Math.ceil(buffer.duration * rate), rate), src = ctx.createBufferSource();
  src.buffer = buffer;
  if (SPEAKERS[ch]) {
    const split = ctx.createChannelSplitter(ch), join = ctx.createChannelMerger(2);
    src.connect(split);
    SPEAKERS[ch].forEach((sides, c) => sides.forEach((v, side) => { if (v) { const g = ctx.createGain(); g.gain.value = v; split.connect(g, c); g.connect(join, 0, side); } }));
    join.connect(ctx.destination);
  } else src.connect(ctx.destination);
  src.start();
  return ctx.startRendering();
}
/** Packs long audio as AAC, about eight times smaller. Falls back to WAV if this computer can't. */
export async function encodeSmall(buffer) {
  const ch = buffer.numberOfChannels, rate = buffer.sampleRate, config = { codec: 'mp4a.40.2', sampleRate: rate, numberOfChannels: ch, bitrate: 96000 * ch, aac: { format: 'adts' } };
  if (buffer.duration < 20 || !globalThis.AudioEncoder || !(await AudioEncoder.isConfigSupported(config).catch(() => ({}))).supported) return encodeWav(buffer);
  const parts = [], step = 1024 * 16;
  let failed = null;
  const enc = new AudioEncoder({ output: (c) => { const b = new Uint8Array(c.byteLength); c.copyTo(b); parts.push(b); }, error: (e) => { failed = e; } });
  try {
    enc.configure(config);
    for (let i = 0; i < buffer.length && !failed; i += step) {
      const n = Math.min(step, buffer.length - i), data = new Float32Array(n * ch);
      for (let c = 0; c < ch; c++) data.set(buffer.getChannelData(c).subarray(i, i + n), c * n);
      const a = new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfFrames: n, numberOfChannels: ch, timestamp: Math.round((i / rate) * 1e6), data });
      enc.encode(a); a.close();
      if (enc.encodeQueueSize > 60) await new Promise((r) => setTimeout(r));
    }
    await enc.flush();
    enc.close();
  } catch (e) { failed ??= e; }
  return failed ? encodeWav(buffer) : new Blob(parts, { type: 'audio/aac' });
}

/** Loudest sample per column, 0..1. */
export const computePeaks = (buffer, count) => peaksBetween(buffer, 0, buffer.duration, count);
/** The same for part of a sound, in seconds. */
export function peaksBetween(buffer, from, to, count) {
  const out = new Array(count).fill(0), first = from * buffer.sampleRate, step = ((to - from) * buffer.sampleRate) / count;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < count; i++) {
      const at = Math.floor(first + i * step), end = Math.min(d.length, Math.max(at + 1, Math.floor(first + (i + 1) * step))), jump = Math.max(1, Math.floor(step / 400));
      for (let j = at; j < end; j += jump) out[i] = Math.max(out[i], Math.abs(d[j]));
    }
  }
  return out;
}
export function findSilence(buffer, thresholdDb) {
  const t = dbToGain(thresholdDb), chans = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const loud = (i) => chans.some((d) => Math.abs(d[i]) > t);
  let a = 0, b = buffer.length - 1;
  while (a < b && !loud(a)) a++;
  while (b > a && !loud(b)) b--;
  if (a >= b) return [0, null];
  const start = Math.max(0, a / buffer.sampleRate - 0.005), end = Math.min(buffer.duration, b / buffer.sampleRate + 0.03);
  return [start, end > buffer.duration - 0.01 ? null : end];
}
export { EFFECTS };
