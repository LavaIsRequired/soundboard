// Small pictures of what each effect does, drawn from the same math the audio uses.
// While sound plays, filters show the live spectrum and moving effects move.
import { shapeAt } from '../effects.js';
import { engine } from '../engine.js';
import { clamp, dbToGain } from '../util.js';
import { h } from './components.js';
import { still } from './motion.js';

const TAU = Math.PI * 2, LOW = 20, HIGH = 20000;
const freqAt = (x) => LOW * (HIGH / LOW) ** x, posOf = (f) => Math.log(f / LOW) / Math.log(HIGH / LOW);
/** The same "random" number every time, so pictures don't flicker. */
const noise = (i) => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };

// ---------- filter math, measured on real filter nodes ----------
let bench = null;
const spare = [];
/** specs: [type, frequency, q, gain, detune]. Returns the combined level and phase at each frequency. */
function measure(specs, freqs) {
  bench ??= new OfflineAudioContext(1, 1, 48000);
  const level = new Float32Array(freqs.length).fill(1), phase = new Float32Array(freqs.length), m = new Float32Array(freqs.length), p = new Float32Array(freqs.length);
  specs.forEach(([type, f, q = 0.7, gain = 0, detune = 0], i) => {
    const n = (spare[i] ??= bench.createBiquadFilter());
    n.type = type; n.frequency.value = f; n.Q.value = q; n.gain.value = gain; n.detune.value = detune;
    n.getFrequencyResponse(freqs, m, p);
    for (let j = 0; j < m.length; j++) { level[j] *= m[j]; phase[j] += p[j]; }
  });
  return { level, phase };
}
const toDb = (x) => 20 * Math.log10(Math.max(1e-6, x));

// ---------- drawing ----------
function line(p, n, y, { alpha = 1, color = p.mark, width = 2, fill = 0, base = p.h } = {}) {
  const { g, w } = p;
  g.beginPath();
  for (let i = 0; i <= n; i++) g.lineTo((i / n) * w, y(i / n, i));
  g.globalAlpha = alpha; g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round';
  g.stroke();
  if (fill) { g.lineTo(w, base); g.lineTo(0, base); g.closePath(); g.globalAlpha = fill; g.fillStyle = color; g.fill(); }
  g.globalAlpha = 1;
}
function rule(p, x0, y0, x1, y1, alpha = 0.7) {
  p.g.globalAlpha = alpha; p.g.strokeStyle = p.line; p.g.lineWidth = 1;
  p.g.beginPath(); p.g.moveTo(x0, y0); p.g.lineTo(x1, y1); p.g.stroke(); p.g.globalAlpha = 1;
}
function label(p, text, x, y, align = 'left') { p.g.fillStyle = p.dim; p.g.font = '11px "Segoe UI", sans-serif'; p.g.textAlign = align; p.g.textBaseline = 'alphabetic'; p.g.fillText(text, x, y); }

/** Level against frequency, with the live spectrum behind it. */
function response(p, [lo, hi], levels, heat = 0) {
  if (p.report) return p.report([...levels]);
  const { w, h: ht } = p, y = (db) => ht - ((clamp(db, lo, hi) - lo) / (hi - lo)) * (ht - 4) - 2;
  for (const [f, t] of [[100, '100'], [1000, '1k'], [10000, '10k']]) { const x = posOf(f) * w; rule(p, x, 0, x, ht, 0.4); label(p, t, x + 4, ht - 5); }
  rule(p, 0, y(0), w, y(0));
  if (p.spectrum) spectrum(p);
  line(p, levels.length - 1, (_x, i) => y(toDb(levels[i])), { fill: 0.16 + heat * 0.3, base: y(0) });
}
/** Faint line showing how far a moving effect swings. */
const reach = (p, [lo, hi], levels) => line(p, levels.length - 1, (_x, i) => p.h - ((clamp(toDb(levels[i]), lo, hi) - lo) / (hi - lo)) * (p.h - 4) - 2, { color: p.dim, alpha: 0.35, width: 1 });
let bins = null;
function spectrum(p) {
  const n = p.spectrum.frequencyBinCount, step = p.spectrum.context.sampleRate / p.spectrum.fftSize, cols = Math.floor(p.w / 5);
  if (bins?.length !== n) bins = new Float32Array(n);
  p.spectrum.getFloatFrequencyData(bins);
  p.g.fillStyle = p.text; p.g.globalAlpha = 0.16;
  for (let i = 0; i < cols; i++) {
    const a = freqAt(i / cols) / step, b = freqAt((i + 1) / cols) / step;
    let v = -200;
    if (b - a < 1) { const j = Math.floor(a), f = a - j; v = bins[j] * (1 - f) + bins[Math.min(n - 1, j + 1)] * f; } // between two bins
    else for (let j = Math.floor(a); j < Math.min(n, b); j++) v = Math.max(v, bins[j]);
    const tall = clamp((v + 95) / 80, 0, 1) * p.h;
    if (tall > 0) p.g.fillRect(i * 5, p.h - tall, 4, tall);
  }
  p.g.globalAlpha = 1;
}
const curve = (p) => { if (p.freqs?.length !== p.points + 1) p.freqs = Float32Array.from({ length: p.points + 1 }, (_, i) => freqAt(i / p.points)); return p.freqs; };
/** A wave before (faint) and after (bright). */
function before(p, n, from, to) {
  const mid = p.h / 2, size = p.h * 0.42;
  rule(p, 0, mid, p.w, mid);
  line(p, n, (x) => mid - from(x) * size, { color: p.dim, alpha: 0.55, width: 1.5 });
  line(p, n, (x, i) => mid - clamp(to(x, i), -1.15, 1.15) * size);
}
/** Volume over time, mirrored like a waveform. */
function envelope(p, amp, alpha = 0.75) {
  const cols = Math.floor(p.w / 4);
  p.g.fillStyle = p.mark;
  for (let i = 0; i < cols; i++) { const [a, k = 1] = [amp(i / cols, i)].flat(), tall = Math.max(1, a * p.h * 0.45); p.g.globalAlpha = alpha * k; p.g.fillRect(i * 4, p.h / 2 - tall, 2.6, tall * 2); }
  p.g.globalAlpha = 1;
}
const wobble = (t) => (Math.sin(1.7 * t) + Math.sin(2.9 * t + 1) + Math.sin(4.3 * t + 2)) / 3;

// Each entry draws one effect. p: canvas and colors, v: settings, t: seconds.
const VIEWS = {
  bass(p, v) {
    const { level } = measure([['lowshelf', v.freq, 0.7, v.amount], ['peaking', v.freq * 0.65, 1.1, v.punch]], curve(p)), out = dbToGain(v.trim);
    response(p, [-26, 40], level.map((x) => x * out), v.grit);
  },
  eq(p, v) {
    response(p, [-24, 24], measure([['lowshelf', 80, 0.7, v.b0], ['peaking', 250, 0.9, v.b1], ['peaking', 1000, 0.9, v.b2], ['peaking', 4000, 0.9, v.b3], ['highshelf', 10000, 0.7, v.b4]], curve(p)).level);
  },
  filter(p, v) { response(p, [-42, 24], measure([[v.type, v.freq, v.q]], curve(p)).level); },
  radio(p, v) {
    const { level } = measure([['highpass', v.low], ['highpass', v.low], ['lowpass', v.high], ['lowpass', v.high]], curve(p)), out = dbToGain(v.level);
    response(p, [-54, 14], level.map((x) => x * out), v.drive / 30);
  },
  phaser: { moves: true, draw(p, v, t) {
    const at = (sweep) => measure(Array(6).fill(['allpass', v.freq, 0.6, 0, v.depth * 2400 * sweep]), curve(p)).phase.map((a) => Math.hypot(1 - v.mix + v.mix * Math.cos(a), v.mix * Math.sin(a)));
    if (!p.report) {
      const key = `${v.depth}|${v.freq}|${v.mix}|${p.points}`; // the limits only move with the settings
      if (p.limitsFor !== key) { p.limitsFor = key; p.limits = [at(-1), at(1)]; }
      for (const l of p.limits) reach(p, [-36, 8], l);
    }
    response(p, [-36, 8], at(Math.sin(TAU * v.rate * t)));
  } },
  flanger: { moves: true, draw(p, v, t) {
    const top = 1500, y = (db) => p.h - ((clamp(db, -30, 14) + 30) / 44) * (p.h - 4) - 2;
    for (const f of [500, 1000]) { rule(p, (f / top) * p.w, 0, (f / top) * p.w, p.h, 0.4); label(p, f === 500 ? '500' : '1k', (f / top) * p.w + 4, p.h - 5); }
    rule(p, 0, y(0), p.w, y(0));
    const sweep = (delay, look) => line(p, p.points * 2, (x) => {
      const a = TAU * x * top * delay, re = Math.cos(a), im = -Math.sin(a), dr = 1 - v.feedback * re, di = -v.feedback * im, d = dr * dr + di * di;
      return y(toDb(Math.hypot(1 - v.mix + (v.mix * (re * dr + im * di)) / d, (v.mix * (im * dr - re * di)) / d)));
    }, look);
    for (const end of [-1, 1]) sweep(0.0065 + v.depth * 0.0034 * end, { color: p.dim, alpha: 0.3, width: 1 }); // how far it swings
    sweep(0.0065 + v.depth * 0.0034 * Math.sin(TAU * v.rate * t), { fill: 0.16, base: y(0) });
  } },
  sub(p, v) {
    const cycles = 12 * posOf(v.freq), mid = p.h / 2;
    rule(p, 0, mid, p.w, mid);
    line(p, 200, (x) => mid - Math.sin(x * TAU * cycles) * p.h * 0.22, { color: p.dim, alpha: 0.7, width: 1.5 });
    line(p, 200, (x) => mid - Math.sin(x * Math.PI * cycles) * p.h * 0.23 * v.level, { fill: 0.14, base: mid });
  },
  width(p, v) {
    const { g, w, h: ht } = p, x = w / 2, y = ht - 8, r = Math.min(ht - 20, w / 2 - 24);
    const arc = (deg, alpha, color, fill) => {
      const a = (deg * Math.PI) / 180;
      g.beginPath(); g.moveTo(x, y); g.arc(x, y, r, -Math.PI / 2 - a, -Math.PI / 2 + a); g.closePath();
      if (fill) { g.globalAlpha = fill; g.fillStyle = color; g.fill(); }
      g.globalAlpha = alpha; g.strokeStyle = color; g.lineWidth = fill ? 2 : 1; g.stroke(); g.globalAlpha = 1;
    };
    arc(30, 0.6, p.dim, 0);
    arc(Math.max(0.6, (Math.atan(v.width * Math.tan(Math.PI / 6)) * 180) / Math.PI * (1 + Math.max(0, v.width - 1) * 0.2)), 1, p.mark, 0.22);
    label(p, 'L', x - r - 14, y); label(p, 'R', x + r + 6, y);
  },
  pitch(p, v) {
    const ratio = 2 ** ((v.semis + v.fine) / 12), gap = (v.grain / 200) * p.w * 0.5;
    for (let x = gap; x < p.w; x += gap) rule(p, x, p.h - 6, x, p.h, 0.9);
    before(p, 400, (x) => Math.sin(x * TAU * 4) * 0.7, (x) => (Math.sin(x * TAU * 4) * (1 - v.mix) + Math.sin(x * TAU * 4 * ratio) * v.mix) * 0.95);
  },
  warp: { moves: true, draw(p, v, t) {
    const mid = p.h / 2;
    rule(p, 0, mid, p.w, mid);
    line(p, 260, (x) => {
      const s = t + x * 3, bend = v.depth * 0.0125 * TAU * v.rate * Math.cos(TAU * v.rate * s) + v.flutter * 0.0008 * TAU * 9.3 * Math.cos(TAU * 9.3 * s) + v.drift * 0.06 * wobble(s);
      return mid - ((v.mix * bend) / (0.07 + Math.abs(bend))) * p.h * 0.46;
    });
    label(p, 'Higher', 6, 13); label(p, 'Lower', 6, p.h - 5);
  } },
  stutter(p, v) {
    const slice = v.slice / 1000, total = slice * v.repeats, span = clamp(total * 2.5, 0.25, 6), at = (s) => 0.25 + 0.75 * noise(Math.floor(s / Math.max(0.012, slice / 9)));
    envelope(p, (x) => { const s = x * span, group = Math.floor(s / total), into = s - group * total, first = into < slice, src = group * total + (into % slice); return [at(s) * (1 - v.mix) + at(src) * v.mix, first ? 1 : 0.55]; }, 0.95);
    for (let s = 0; s < span; s += slice) if ((slice / span) * p.w > 7) rule(p, (s / span) * p.w - 0.5, 0, (s / span) * p.w - 0.5, p.h, 0.6);
    p.g.clearRect(p.w - 40, p.h - 18, 40, 18); // keeps the time readable over the bars
    label(p, `${span.toFixed(span < 1 ? 2 : 1)}s`, p.w - 6, p.h - 5, 'right');
  },
  distort(p, v) {
    const n = 320, wet = [], drive = dbToGain(v.drive), out = dbToGain(v.level), smooth = 1 - Math.exp((-TAU * v.tone) / ((n / 2) * 220));
    let s = 0;
    for (let i = -n / 2; i <= n; i++) { s += (shapeAt(v.type, 0.8 * Math.sin((i / n) * TAU * 2) * drive) - s) * smooth; if (i >= 0) wet.push(s); }
    before(p, n, (x) => 0.8 * Math.sin(x * TAU * 2), (x, i) => 0.8 * Math.sin(x * TAU * 2) * (1 - v.mix) + wet[i] * out * v.mix);
  },
  crush(p, v) {
    const n = 436, steps = 2 ** (v.bits - 1), wave = (x) => 0.9 * Math.sin(x * TAU * 2);
    before(p, n, wave, (x, i) => { const held = (Math.floor(i / v.down) * v.down) / n; return wave(x) * (1 - v.mix) + (Math.round(wave(held) * steps) / steps) * v.mix; });
  },
  ring(p, v) {
    const span = 0.03, wave = (x) => 0.7 * Math.sin(x * span * TAU * 200);
    before(p, 700, wave, (x) => wave(x) * (1 - v.mix) + wave(x) * 1.4 * Math.sin(x * span * TAU * v.freq) * v.mix);
  },
  chorus: { moves: true, draw(p, v, t) {
    const mid = p.h / 2;
    line(p, 1, () => mid, { color: p.dim, alpha: 0.3 + 0.7 * (1 - v.mix) });
    for (const [side, rate] of [[-1, 1], [1, 1.13]]) line(p, 220, (x) => mid + side * p.h * 0.27 + side * Math.sin(TAU * v.rate * rate * (t + x * 3)) * v.depth * p.h * 0.17, { alpha: 0.15 + 0.85 * v.mix });
    label(p, 'L', 6, 13); label(p, 'R', 6, p.h - 5);
  } },
  tremolo: { moves: true, draw(p, v, t) {
    const swing = (x) => { const s = Math.sin(TAU * v.rate * (t + x * 1.5)); return v.type === 'chop' ? Math.sign(s) : s; };
    if (v.type !== 'pan') return envelope(p, (x) => 1 - v.depth / 2 + (v.depth / 2) * swing(x), 0.9);
    rule(p, 0, p.h / 2, p.w, p.h / 2);
    line(p, 400, (x) => p.h / 2 + swing(x) * v.depth * p.h * 0.42);
    label(p, 'L', 6, 13); label(p, 'R', 6, p.h - 5);
  } },
  echo(p, v) {
    const span = 2.4, mid = p.h / 2, bar = (s, up, down, color, alpha) => { p.g.globalAlpha = alpha; p.g.fillStyle = color; p.g.fillRect((s / span) * (p.w - 10) + 22, mid - up * (mid - 4), 4, (up + down) * (mid - 4)); p.g.globalAlpha = 1; };
    rule(p, 0, mid, p.w, mid);
    bar(0, 1 - v.mix, 1 - v.mix, p.dim, 0.9);
    for (let i = 1, a = v.mix * 1.3; i < 60 && (i * v.time) / 1000 < span && a > 0.01; i++, a *= v.feedback) { const s = i % 2 ? v.spread : -v.spread; bar((i * v.time) / 1000, Math.min(1, a * (1 + s)), Math.min(1, a * (1 - s)), p.mark, 0.45 + 0.55 * posOf(v.tone)); }
    label(p, 'L', 6, 13); label(p, 'R', 6, p.h - 5);
  },
  reverb(p, v) {
    const span = 5;
    envelope(p, (x, i) => (i < 2 ? 1 - v.mix : v.mix * 1.3 * (0.45 + 0.55 * noise(i)) * Math.max(0, 1 - (x * span) / v.decay) ** 1.5), 0.4 + 0.6 * v.tone);
    for (let s = 1; s < span; s++) label(p, `${s}s`, (s / span) * p.w, p.h - 5, 'center');
  },
  comp(p, v) {
    // Left: loudness in against loudness out. Right: how the volume reacts to a loud burst.
    const half = p.w * 0.46, knee = 8, { g } = p;
    const squash = (x) => { const over = x - v.threshold; return over <= 0 ? x : over < knee ? x + ((1 / v.ratio - 1) * over * over) / (2 * knee) : v.threshold + knee + ((1 / v.ratio - 1) * knee) / 2 + (over - knee) / v.ratio; };
    const lift = -squash(0) * 0.6 + v.makeup, y = (db) => p.h - ((clamp(db, -60, 12) + 60) / 72) * p.h;
    g.save(); g.beginPath(); g.rect(0, 0, half, p.h); g.clip();
    const q = { ...p, w: half };
    line(q, 1, (x) => y(-60 + x * 60), { color: p.dim, alpha: 0.6, width: 1.5 });
    line(q, 120, (x) => y(squash(-60 + x * 60) + lift), { fill: 0.14 });
    g.restore();
    rule(p, half + 8, 0, half + 8, p.h);
    const cut = Math.min(1, -squash(0) / 40), left = half + 16, wide = p.w - left, at = (s) => (s < 0.15 ? 0 : s < 0.65 ? 1 - Math.exp(-(s - 0.15) / Math.max(0.001, v.attack / 1000)) : (1 - Math.exp(-0.5 / Math.max(0.001, v.attack / 1000))) * Math.exp(-(s - 0.65) / (v.release / 1000)));
    g.globalAlpha = 0.25; g.fillStyle = p.dim; g.fillRect(left + (0.15 / 1.6) * wide, 0, (0.5 / 1.6) * wide, p.h); g.globalAlpha = 1;
    g.save(); g.translate(left, 0);
    line({ ...p, w: wide }, 200, (x) => p.h * 0.16 + at(x * 1.6) * cut * p.h * 0.74);
    g.restore();
  },
};

// Colors come from the theme; reading them is slow, so all pictures share one copy.
let colors = null, colorsFor = '';
function palette() {
  const root = document.documentElement, key = `${root.dataset.theme}|${root.style.getPropertyValue('--accent')}|${root.style.getPropertyValue('--mark')}`;
  if (key !== colorsFor) { const css = getComputedStyle(root); colorsFor = key; colors = Object.fromEntries(['mark', 'line', 'dim', 'text'].map((k) => [k, css.getPropertyValue(`--${k}`).trim()])); }
  return colors;
}
const seen = new WeakMap(), sight = new IntersectionObserver((list) => { for (const x of list) seen.set(x.target, x.isIntersecting); });

/** Picture for one effect. `voice` shows the microphone's spectrum instead of the sounds'. */
export function effectView(e, voice = false) { // or a node of its own: { scope, active() }
  const view = VIEWS[e.type], draw = view.draw ?? view, spectral = ['bass', 'eq', 'filter', 'radio', 'phaser'].includes(e.type);
  const canvas = h('canvas', { class: 'fx-view', 'aria-hidden': 'true' }), p = { g: canvas.getContext('2d') };
  let active = false, turn = 0, time = 0;
  canvas.draw = () => {
    const w = canvas.clientWidth, ht = canvas.clientHeight, dpr = Math.max(1, devicePixelRatio);
    if (!w || !ht) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(ht * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(ht * dpr); }
    Object.assign(p, palette(), { w, h: ht, points: Math.min(220, Math.round(w / 2)), spectrum: active && spectral ? (voice.active ? voice.scope() : voice ? engine.micScope : engine.scope) : null });
    p.g.setTransform(canvas.width / w, 0, 0, canvas.height / ht, 0, 0);
    p.g.clearRect(0, 0, w, ht);
    if (active) time = engine.ctx.currentTime; // stays where it was when the sound ends
    draw(p, e.params, time);
  };
  /** Called every frame; draws every other one, and only while there is something to see. */
  canvas.tick = () => {
    const on = !still() && e.enabled && (spectral || view.moves) && !!(voice.active ? voice.active() : voice ? engine.micStream : engine.voices.length || engine.ringing.size);
    if (on !== active) { active = on; if (!on) canvas.draw(); }
    if (active && ++turn % 2 === 0 && seen.get(canvas)) canvas.draw();
  };
  new ResizeObserver(canvas.draw).observe(canvas);
  sight.observe(canvas);
  return canvas;
}

/** The level, in dB, that an effect's graph shows at each frequency. Lets the tests compare it with real audio. */
export function levelsOf(e, at) {
  const out = [], view = VIEWS[e.type], freqs = Float32Array.from(at), noop = () => {};
  const g = new Proxy({}, { get: () => noop, set: () => true });
  (view.draw ?? view)({ g, w: 100, h: 100, points: freqs.length - 1, freqs, report: (levels) => out.push(...levels.map(toDb)) }, e.params, 0);
  return out;
}
