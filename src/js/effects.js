import { clamp, dbToGain, uid } from './util.js';

const p = (key, label, min, max, def, unit = '', extra = {}) => ({ key, label, min, max, def, unit, ...extra });
const LOG = { log: true };
const MIX = p('mix', 'Mix', 0, 1, 0.5, '%');
const mix = (def) => ({ ...MIX, def });

// ---------- node helpers ----------
const gain = (ctx, v = 1) => { const g = ctx.createGain(); g.gain.value = v; return g; };
/** Set immediately when building, glide when a user is moving a slider. */
function put(ctx, param, v, first) {
  if (first) param.value = v;
  else param.setTargetAtTime(v, ctx.currentTime, 0.015);
}
function chain(...nodes) { for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]); return nodes.at(-1); }
function biquad(ctx, type, freq, q = 0.7) {
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  return f;
}
function osc(ctx, freq, type = 'sine') {
  const o = ctx.createOscillator();
  o.type = type; o.frequency.value = freq; o.start();
  return o;
}
function worklet(ctx, name) {
  return new AudioWorkletNode(ctx, name, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
}
/** Dry/wet frame around a wet path. */
function wetDry(ctx) {
  const input = gain(ctx), output = gain(ctx), dry = gain(ctx), wet = gain(ctx);
  input.connect(dry).connect(output);
  wet.connect(output);
  return { input, output, wet, setMix(m, first) { put(ctx, dry.gain, 1 - m, first); put(ctx, wet.gain, m, first); } };
}

/** What each kind of distortion does to one sample. Also used to draw it. */
export function shapeAt(kind, x) {
  if (kind === 'hard') return clamp(x, -1, 1);
  if (kind === 'fuzz') return x >= 0 ? Math.tanh(x * 1.6) : Math.tanh(x * 0.6) * 0.8;
  return kind === 'fold' ? Math.sin(x * 1.2) : Math.tanh(x);
}
const SHAPE_RANGE = 40;
const curves = {};
function shaperCurve(kind) {
  if (curves[kind]) return curves[kind];
  const n = 16385, c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    c[i] = shapeAt(kind, ((i / (n - 1)) * 2 - 1) * SHAPE_RANGE);
  }
  return (curves[kind] = c);
}
function shaper(ctx, kind = 'soft') {
  const pre = gain(ctx, 1 / SHAPE_RANGE), ws = ctx.createWaveShaper(), dc = biquad(ctx, 'highpass', 12);
  ws.curve = shaperCurve(kind);
  ws.oversample = '4x';
  chain(pre, ws, dc);
  return { input: pre, output: dc, drive(d, first) { put(ctx, pre.gain, d / SHAPE_RANGE, first); } };
}

const impulses = new Map();
function impulse(ctx, decay, tone) {
  const key = `${ctx.sampleRate}|${decay.toFixed(2)}|${tone.toFixed(2)}`;
  if (impulses.has(key)) return impulses.get(key);
  const len = Math.max(1, Math.floor(ctx.sampleRate * decay));
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const a = clamp(tone * (1 - t * 0.75), 0.03, 1); // highs die away first
      lp += ((Math.random() * 2 - 1) - lp) * a;
      d[i] = lp * (1 - t) ** 3 * Math.min(1, i / (ctx.sampleRate * 0.004));
    }
  }
  if (impulses.size > 12) impulses.delete(impulses.keys().next().value);
  impulses.set(key, buf);
  return buf;
}

// ---------- effect definitions ----------
// create(ctx, params) -> { input, output, set(params, first), oscs?, worklets? }
export const EFFECTS = {
  bass: {
    name: 'Bass boost', group: 'Tone', about: 'Lifts the low end, with optional grit',
    params: [p('amount', 'Boost', 0, 30, 12, 'dB'), p('freq', 'Below', 40, 250, 110, 'Hz', LOG), p('punch', 'Punch', 0, 12, 3, 'dB'), p('grit', 'Grit', 0, 1, 0.15, '%'), p('trim', 'Output', -24, 6, -4, 'dB')],
    create(ctx) {
      const shelf = biquad(ctx, 'lowshelf', 110), peak = biquad(ctx, 'peaking', 70, 1.1), out = gain(ctx), clean = gain(ctx), dirty = gain(ctx), sh = shaper(ctx);
      shelf.connect(peak);
      peak.connect(clean).connect(out);
      peak.connect(sh.input); sh.output.connect(dirty).connect(out);
      return { input: shelf, output: out, set(v, f) {
        put(ctx, shelf.frequency, v.freq, f); put(ctx, shelf.gain, v.amount, f);
        put(ctx, peak.frequency, v.freq * 0.65, f); put(ctx, peak.gain, v.punch, f);
        sh.drive(1 + v.grit * 8, f); put(ctx, clean.gain, 1 - v.grit, f); put(ctx, dirty.gain, v.grit, f);
        put(ctx, out.gain, dbToGain(v.trim), f);
      } };
    },
  },
  sub: {
    name: 'Sub octave', group: 'Tone', about: 'Adds a layer one octave down',
    params: [p('level', 'Level', 0, 2, 0.8, '%'), p('freq', 'Below', 60, 400, 160, 'Hz', LOG)],
    create(ctx) {
      const input = gain(ctx), out = gain(ctx), lp = biquad(ctx, 'lowpass', 160), pitch = worklet(ctx, 'sb-pitch'), lvl = gain(ctx);
      pitch.parameters.get('ratio').value = 0.5; pitch.parameters.get('grain').value = 0.1;
      input.connect(out);
      chain(input, lp, pitch, lvl, out);
      return { input, output: out, worklets: [pitch], set(v, f) { put(ctx, lp.frequency, v.freq, f); put(ctx, lvl.gain, v.level, f); } };
    },
  },
  eq: {
    name: 'Equalizer', group: 'Tone', about: 'Five bands from lows to air',
    params: [p('b0', '80 Hz', -18, 18, 0, 'dB'), p('b1', '250 Hz', -18, 18, 0, 'dB'), p('b2', '1 kHz', -18, 18, 0, 'dB'), p('b3', '4 kHz', -18, 18, 0, 'dB'), p('b4', '10 kHz', -18, 18, 0, 'dB')],
    create(ctx) {
      const bands = [biquad(ctx, 'lowshelf', 80), biquad(ctx, 'peaking', 250, 0.9), biquad(ctx, 'peaking', 1000, 0.9), biquad(ctx, 'peaking', 4000, 0.9), biquad(ctx, 'highshelf', 10000)];
      chain(...bands);
      return { input: bands[0], output: bands[4], set(v, f) { bands.forEach((b, i) => put(ctx, b.gain, v[`b${i}`], f)); } };
    },
  },
  filter: {
    name: 'Filter', group: 'Tone', about: 'Muffle, thin out or isolate a range',
    params: [{ key: 'type', label: 'Type', def: 'lowpass', options: [['lowpass', 'Low-pass'], ['highpass', 'High-pass'], ['bandpass', 'Band-pass'], ['notch', 'Notch']] }, p('freq', 'Cutoff', 30, 18000, 1200, 'Hz', LOG), p('q', 'Resonance', 0.3, 18, 0.9, '', LOG)],
    create(ctx, v0) {
      const a = biquad(ctx, v0.type, 1000);
      return { input: a, output: a, set(v, f) { put(ctx, a.frequency, v.freq, f); put(ctx, a.Q, v.q, f); } };
    },
  },
  width: {
    name: 'Stereo width', group: 'Tone', about: 'Collapse to mono or spread wide',
    params: [p('width', 'Width', 0, 3, 1.6, '%')],
    create(ctx) {
      const input = gain(ctx), split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
      input.channelCount = 2; input.channelCountMode = 'explicit';
      const same = [gain(ctx), gain(ctx)], cross = [gain(ctx), gain(ctx)];
      input.connect(split);
      for (const c of [0, 1]) { split.connect(same[c], c); same[c].connect(merge, 0, c); split.connect(cross[c], c); cross[c].connect(merge, 0, 1 - c); }
      return { input, output: merge, set(v, f) { for (const c of [0, 1]) { put(ctx, same[c].gain, (1 + v.width) / 2, f); put(ctx, cross[c].gain, (1 - v.width) / 2, f); } } };
    },
  },
  pitch: {
    name: 'Pitch shift', group: 'Pitch and warp', about: 'Higher or lower, same length',
    params: [p('semis', 'Pitch', -24, 24, -5, 'st', { step: 1 }), p('fine', 'Fine', -1, 1, 0, 'st'), p('grain', 'Grain', 20, 200, 80, 'ms'), mix(1)],
    create(ctx) {
      const m = wetDry(ctx), n = worklet(ctx, 'sb-pitch');
      chain(m.input, n, m.wet);
      return { ...m, worklets: [n], set(v, f) { put(ctx, n.parameters.get('ratio'), 2 ** ((v.semis + v.fine) / 12), f); put(ctx, n.parameters.get('grain'), v.grain / 1000, f); m.setMix(v.mix, f); } };
    },
  },
  warp: {
    name: 'Warp', group: 'Pitch and warp', about: 'Bends pitch like a melting tape',
    params: [p('rate', 'Speed', 0.05, 10, 0.8, 'Hz', LOG), p('depth', 'Depth', 0, 1, 0.45, '%'), p('flutter', 'Flutter', 0, 1, 0.2, '%'), p('drift', 'Drift', 0, 1, 0.3, '%'), mix(1)],
    create(ctx) {
      const m = wetDry(ctx), n = worklet(ctx, 'sb-warp');
      chain(m.input, n, m.wet);
      return { ...m, worklets: [n], set(v, f) { for (const key of ['rate', 'depth', 'flutter', 'drift']) put(ctx, n.parameters.get(key), v[key], f); m.setMix(v.mix, f); } };
    },
  },
  stutter: {
    name: 'Stutter', group: 'Pitch and warp', about: 'Chops and repeats tiny slices',
    params: [p('slice', 'Slice', 15, 500, 110, 'ms', LOG), p('repeats', 'Repeats', 2, 12, 3, '×', { step: 1 }), mix(1)],
    create(ctx) {
      const m = wetDry(ctx), n = worklet(ctx, 'sb-stutter');
      chain(m.input, n, m.wet);
      return { ...m, worklets: [n], set(v, f) { put(ctx, n.parameters.get('slice'), v.slice / 1000, f); n.parameters.get('repeats').value = v.repeats; m.setMix(v.mix, f); } };
    },
  },
  distort: {
    name: 'Distortion', group: 'Grit', about: 'From warm drive to total destruction',
    params: [{ key: 'type', label: 'Type', def: 'soft', options: [['soft', 'Soft'], ['hard', 'Hard clip'], ['fuzz', 'Fuzz'], ['fold', 'Wavefold']] }, p('drive', 'Drive', 0, 40, 18, 'dB'), p('tone', 'Tone', 400, 16000, 7000, 'Hz', LOG), p('level', 'Output', -24, 6, -6, 'dB'), mix(1)],
    create(ctx, v0) {
      const m = wetDry(ctx), sh = shaper(ctx, v0.type), lp = biquad(ctx, 'lowpass', 7000), lvl = gain(ctx);
      m.input.connect(sh.input); chain(sh.output, lp, lvl, m.wet);
      return { ...m, set(v, f) { sh.drive(dbToGain(v.drive), f); put(ctx, lp.frequency, v.tone, f); put(ctx, lvl.gain, dbToGain(v.level), f); m.setMix(v.mix, f); } };
    },
  },
  crush: {
    name: 'Bitcrusher', group: 'Grit', about: 'Old-console crunch',
    params: [p('bits', 'Bits', 1, 16, 6, '', { step: 1 }), p('down', 'Downsample', 1, 50, 8, '×', LOG), mix(1)],
    create(ctx) {
      const m = wetDry(ctx), n = worklet(ctx, 'sb-crush');
      chain(m.input, n, m.wet);
      return { ...m, worklets: [n], set(v, f) { n.parameters.get('bits').value = v.bits; n.parameters.get('down').value = v.down; m.setMix(v.mix, f); } };
    },
  },
  ring: {
    name: 'Robot', group: 'Grit', about: 'Metallic ring modulation',
    params: [p('freq', 'Tone', 10, 2000, 60, 'Hz', LOG), mix(0.85)],
    create(ctx) {
      const m = wetDry(ctx), g = gain(ctx, 0), boost = gain(ctx, 1.4), o = osc(ctx, 60);
      o.connect(g.gain); chain(m.input, g, boost, m.wet);
      return { ...m, oscs: [o], set(v, f) { put(ctx, o.frequency, v.freq, f); m.setMix(v.mix, f); } };
    },
  },
  radio: {
    name: 'Radio', group: 'Grit', about: 'Squeezes sound through a tiny speaker',
    params: [p('low', 'Low cut', 100, 1500, 450, 'Hz', LOG), p('high', 'High cut', 1200, 8000, 3000, 'Hz', LOG), p('drive', 'Drive', 0, 30, 14, 'dB'), p('level', 'Output', -18, 6, -4, 'dB')],
    create(ctx) {
      const hp = [biquad(ctx, 'highpass', 450), biquad(ctx, 'highpass', 450)], lp = [biquad(ctx, 'lowpass', 3000), biquad(ctx, 'lowpass', 3000)], sh = shaper(ctx), out = gain(ctx);
      chain(...hp, sh.input); chain(sh.output, ...lp, out);
      return { input: hp[0], output: out, set(v, f) { hp.forEach((n) => put(ctx, n.frequency, v.low, f)); lp.forEach((n) => put(ctx, n.frequency, v.high, f)); sh.drive(dbToGain(v.drive), f); put(ctx, out.gain, dbToGain(v.level), f); } };
    },
  },
  chorus: {
    name: 'Chorus', group: 'Movement', about: 'Thickens with detuned copies',
    params: [p('rate', 'Speed', 0.05, 6, 0.9, 'Hz', LOG), p('depth', 'Depth', 0, 1, 0.5, '%'), mix(0.5)],
    create(ctx) {
      const m = wetDry(ctx), oscs = [], depths = [];
      [[-0.8, 0.017, 1], [0.8, 0.023, -1]].forEach(([pan, base, sign]) => {
        const d = ctx.createDelay(0.1), o = osc(ctx, 0.9), g = gain(ctx, 0), pn = ctx.createStereoPanner();
        d.delayTime.value = base; pn.pan.value = pan;
        o.connect(g).connect(d.delayTime); chain(m.input, d, pn, m.wet);
        oscs.push(o); depths.push([g, sign]);
      });
      return { ...m, oscs, set(v, f) { oscs.forEach((o, i) => put(ctx, o.frequency, v.rate * (i ? 1.13 : 1), f)); depths.forEach(([g, s]) => put(ctx, g.gain, s * v.depth * 0.008, f)); m.setMix(v.mix, f); } };
    },
  },
  flanger: {
    name: 'Flanger', group: 'Movement', about: 'Jet-plane sweep',
    params: [p('rate', 'Speed', 0.03, 5, 0.25, 'Hz', LOG), p('depth', 'Depth', 0, 1, 0.7, '%'), p('feedback', 'Feedback', 0, 0.9, 0.55, '%'), mix(0.5)],
    create(ctx) {
      const m = wetDry(ctx), d = ctx.createDelay(0.05), fb = gain(ctx, 0), o = osc(ctx, 0.25), g = gain(ctx, 0);
      d.delayTime.value = 0.0065; o.connect(g).connect(d.delayTime);
      chain(m.input, d, m.wet); d.connect(fb).connect(d);
      return { ...m, oscs: [o], set(v, f) { put(ctx, o.frequency, v.rate, f); put(ctx, g.gain, v.depth * 0.0034, f); put(ctx, fb.gain, v.feedback, f); m.setMix(v.mix, f); } };
    },
  },
  phaser: {
    name: 'Phaser', group: 'Movement', about: 'Slow swirling notches',
    params: [p('rate', 'Speed', 0.03, 8, 0.5, 'Hz', LOG), p('depth', 'Depth', 0, 1, 0.8, '%'), p('freq', 'Center', 200, 4000, 900, 'Hz', LOG), mix(0.5)],
    create(ctx) {
      const m = wetDry(ctx), o = osc(ctx, 0.5), g = gain(ctx, 0);
      const stages = Array.from({ length: 6 }, () => biquad(ctx, 'allpass', 900, 0.6));
      o.connect(g); stages.forEach((s) => g.connect(s.detune));
      chain(m.input, ...stages, m.wet);
      return { ...m, oscs: [o], set(v, f) { put(ctx, o.frequency, v.rate, f); put(ctx, g.gain, v.depth * 2400, f); stages.forEach((s) => put(ctx, s.frequency, v.freq, f)); m.setMix(v.mix, f); } };
    },
  },
  tremolo: {
    name: 'Tremolo', group: 'Movement', about: 'Pulses volume or swings side to side',
    params: [{ key: 'type', label: 'Type', def: 'volume', options: [['volume', 'Volume'], ['pan', 'Side to side'], ['chop', 'Hard chop']] }, p('rate', 'Speed', 0.1, 30, 5, 'Hz', LOG), p('depth', 'Depth', 0, 1, 0.7, '%')],
    create(ctx, v0) {
      const o = osc(ctx, 5, v0.type === 'chop' ? 'square' : 'sine'), g = gain(ctx, 0);
      const n = v0.type === 'pan' ? ctx.createStereoPanner() : gain(ctx);
      const target = v0.type === 'pan' ? n.pan : n.gain;
      if (v0.type === 'chop') chain(o, biquad(ctx, 'lowpass', 300), g); else o.connect(g); // soften edges to avoid clicks
      g.connect(target);
      return { input: n, output: n, oscs: [o], set(v, f) { put(ctx, o.frequency, v.rate, f); put(ctx, g.gain, v0.type === 'pan' ? v.depth : v.depth / 2, f); if (v0.type !== 'pan') put(ctx, n.gain, 1 - v.depth / 2, f); } };
    },
  },
  echo: {
    name: 'Echo', group: 'Space', about: 'Repeats that bounce left and right',
    params: [p('time', 'Time', 40, 1500, 320, 'ms', LOG), p('feedback', 'Repeats', 0, 0.92, 0.45, '%'), p('tone', 'Tone', 400, 12000, 4500, 'Hz', LOG), p('spread', 'Spread', 0, 1, 0.7, '%'), mix(0.35)],
    tail: (v) => (v.time / 1000) * Math.min(24, Math.log(0.002) / Math.log(Math.max(0.05, v.feedback)) + 1),
    create(ctx) {
      const m = wetDry(ctx), a = ctx.createDelay(2), b = ctx.createDelay(2), lp = biquad(ctx, 'lowpass', 4500), f1 = gain(ctx, 0), f2 = gain(ctx, 0), pa = ctx.createStereoPanner(), pb = ctx.createStereoPanner();
      chain(m.input, lp, a, f1, b, f2, lp);
      a.connect(pa).connect(m.wet); b.connect(pb).connect(m.wet);
      return { ...m, set(v, f) {
        for (const d of [a, b]) put(ctx, d.delayTime, v.time / 1000, f);
        put(ctx, f1.gain, v.feedback, f); put(ctx, f2.gain, v.feedback, f); put(ctx, lp.frequency, v.tone, f);
        put(ctx, pa.pan, -v.spread, f); put(ctx, pb.pan, v.spread, f); m.setMix(v.mix, f);
      } };
    },
  },
  reverb: {
    name: 'Reverb', group: 'Space', about: 'Small room to endless cathedral',
    params: [p('decay', 'Size', 0.2, 10, 2.2, 's', LOG), p('tone', 'Brightness', 0.05, 1, 0.5, '%'), mix(0.35)],
    tail: (v) => v.decay,
    create(ctx) {
      const m = wetDry(ctx), pre = gain(ctx), boost = gain(ctx, 1.8);
      m.input.connect(pre); boost.connect(m.wet);
      let conv = null, key = '', timer = 0;
      const load = (v) => {
        const next = ctx.createConvolver();
        next.buffer = impulse(ctx, v.decay, v.tone);
        pre.connect(next).connect(boost);
        if (conv) { pre.disconnect(conv); conv.disconnect(); }
        conv = next;
      };
      return { ...m, stop() { clearTimeout(timer); }, set(v, f) {
        m.setMix(v.mix, f);
        const k2 = `${v.decay}|${v.tone}`;
        if (k2 === key) return;
        key = k2;
        if (f) load(v); else { clearTimeout(timer); timer = setTimeout(load, 120, { ...v }); }
      } };
    },
  },
  comp: {
    name: 'Compressor', group: 'Dynamics', about: 'Evens out loud and quiet parts',
    params: [p('threshold', 'Threshold', -60, 0, -24, 'dB'), p('ratio', 'Ratio', 1, 20, 4, ':1'), p('attack', 'Attack', 0, 200, 5, 'ms'), p('release', 'Release', 20, 1000, 180, 'ms'), p('makeup', 'Output', -12, 18, 0, 'dB')],
    create(ctx) {
      const c = ctx.createDynamicsCompressor(), out = gain(ctx);
      c.knee.value = 8; c.connect(out);
      return { input: c, output: out, set(v, f) { put(ctx, c.threshold, v.threshold, f); put(ctx, c.ratio, v.ratio, f); put(ctx, c.attack, v.attack / 1000, f); put(ctx, c.release, v.release / 1000, f); put(ctx, out.gain, dbToGain(v.makeup), f); } };
    },
  },
};

export function makeEffect(type, params = {}) {
  return normalizeEffect({ type, params });
}

/** Fills gaps and rejects bad values, so imported files can't break the audio graph. */
export function normalizeEffect(raw) {
  const def = Object.hasOwn(EFFECTS, raw?.type) ? EFFECTS[raw.type] : null;
  if (!def) return null;
  const params = {};
  for (const q of def.params) {
    const v = raw.params?.[q.key];
    if (q.options) params[q.key] = q.options.some(([o]) => o === v) ? v : q.def;
    else params[q.key] = Number.isFinite(v) ? clamp(v, q.min, q.max) : q.def;
  }
  return { id: typeof raw.id === 'string' ? raw.id : uid(), type: raw.type, enabled: raw.enabled !== false, params };
}
export const normalizeEffects = (list) => (Array.isArray(list) ? list.map(normalizeEffect).filter(Boolean).slice(0, 24) : []);

export const tailOf = (effects) => effects.filter((e) => e.enabled).reduce((t, e) => t + (EFFECTS[e.type].tail?.(e.params) ?? 0.05), 0);

/** A live, re-orderable effect chain between two fixed nodes. */
export class Rack {
  constructor(ctx, effects = []) {
    this.ctx = ctx;
    this.input = gain(ctx);
    this.output = gain(ctx);
    this.units = [];
    this.sig = null;
    this.sync(effects);
  }
  sync(effects) {
    const on = effects.filter((e) => e.enabled);
    const sig = on.map((e) => `${e.id}:${e.type}:${EFFECTS[e.type].params.filter((q) => q.options).map((q) => e.params[q.key])}`).join('|');
    if (sig === this.sig) { on.forEach((e, i) => this.units[i].set(e.params, false)); return; }
    this.sig = sig;
    this.clear();
    let prev = this.input;
    for (const e of on) {
      const u = EFFECTS[e.type].create(this.ctx, e.params);
      u.set(e.params, true);
      prev.connect(u.input);
      prev = u.output;
      this.units.push(u);
    }
    prev.connect(this.output);
  }
  clear() {
    this.input.disconnect();
    for (const u of this.units) {
      u.output.disconnect();
      u.oscs?.forEach((o) => { o.stop(); o.disconnect(); });
      u.worklets?.forEach((w) => w.port.postMessage('stop'));
      u.stop?.();
    }
    this.units = [];
  }
  dispose() { this.clear(); this.output.disconnect(); }
}
export { worklet };
