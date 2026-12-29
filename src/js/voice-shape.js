/**
 * Rebuilds any sound on a voice-like tone, so that voice chat noise filters (RNNoise and
 * similar) treat it as speech instead of deleting it. It is a vocoder: the sound's loudness
 * in each frequency band drives the same band of a synthetic voice that sings the sound's
 * own melody. Mono, sample by sample, no added delay. Shared by the audio worklet and tests.
 */
const TAU = Math.PI * 2;
const VOWELS = [[730, 1090, 2440], [300, 2290, 3010], [530, 1840, 2480], [570, 840, 2410], [320, 870, 2240], [660, 1720, 2410]];
// Tuned against RNNoise: 85% of test sounds come through on average, against 5% untouched.
export const SHAPE = { bands: 22, floor: 0.5, pulse: 0.7, rate: 4.2, vibrato: 0.02, sway: 1.4, follow: 1, mouth: 1.8, carUp: 0.01, carDown: 0.05 };

export class VoiceShaper {
  constructor(sampleRate, options = {}) {
    const o = (this.o = { ...SHAPE, ...options }), n = o.bands;
    this.sr = sampleRate;
    this.freq = Array.from({ length: n }, (_, b) => 110 * (7600 / 110) ** (b / (n - 1)));
    const q = (n / Math.log2(7600 / 110)) * 1.05;
    this.c = this.freq.map((f) => { const w = (TAU * f) / sampleRate, al = Math.sin(w) / 2 / q, a0 = 1 + al; return [al / a0, (-2 * Math.cos(w)) / a0, (1 - al) / a0]; });
    this.s = new Float64Array(n * 8); // two filters per band: x1 x2 y1 y2
    this.ein = new Float64Array(n); this.ecar = new Float64Array(n); this.weight = new Float64Array(n).fill(1); this.form = new Float64Array(n).fill(1);
    const k = (sec) => 1 - Math.exp(-1 / (sec * sampleRate));
    this.kUp = k(0.002); this.kDown = k(0.014); this.kCarUp = k(o.carUp); this.kCarDown = k(o.carDown); this.kLevel = k(0.03); this.pin = 0; this.pout = 0; this.kTot = k(0.02); this.kSlow = k(0.25);
    // pitch tracking at a reduced rate
    this.dec = Math.max(1, Math.round(sampleRate / 16000)); this.pr = sampleRate / this.dec;
    this.hist = new Float32Array(1024); this.hw = 0; this.acc = 0; this.dc = 0;
    this.f0 = 130; this.target = 130; this.tonal = 0; this.phase = 0; this.last = 0;
    this.t = 0; this.total = 0; this.slow = 0; this.held = 0; this.hop = Math.round(sampleRate * 0.01); this.seed = 1;
  }
  /** Finds the period between 90 and 280 Hz that best repeats the input. Higher notes fold down whole octaves or fifths, so the tune is kept. */
  track() {
    const h = this.hist, N = h.length, W = 420, lo = Math.floor(this.pr / 280), hi = Math.ceil(this.pr / 90), at = (i) => h[(this.hw - 1 - i + N * 2) % N];
    let e0 = 1e-9;
    for (let i = 0; i < W; i += 2) e0 += at(i) ** 2;
    if (e0 < 1e-7) return;
    const r = (this.r ??= new Float32Array(hi + 2));
    let best = 0;
    for (let l = lo - 1; l <= hi + 1; l++) {
      let x = 0, e = 1e-9;
      for (let i = 0; i < W; i += 2) { const b = at(i + l); x += at(i) * b; e += b * b; }
      r[l] = x / Math.sqrt(e0 * e);
      if (l >= lo && l <= hi && r[l] > best) best = r[l];
    }
    this.tonal += ((best > 0.6 ? 1 : 0) - this.tonal) * 0.3;
    if (best <= 0.6) return;
    // Among near-equal choices stay close to the current note.
    let pick = 0, cost = Infinity;
    for (let l = lo; l <= hi; l++) if (r[l] > best * 0.95 && r[l] >= r[l - 1] && r[l] >= r[l + 1]) { const c = Math.abs(Math.log2(this.pr / l / this.target)) + (best - r[l]) * 4; if (c < cost) { cost = c; pick = l; } }
    if (!pick) return;
    const a = r[pick - 1], b = r[pick], c = r[pick + 1], d = a - 2 * b + c;
    this.target = this.pr / (pick + (Math.abs(d) > 1e-6 ? (0.5 * (a - c)) / d : 0));
  }
  /** Every 10 ms: pitch, and a slowly moving mouth shape for bands the sound leaves empty. */
  control() {
    this.track();
    const t = this.t / this.sr, p = t * this.o.rate, j = Math.floor(p), m = Math.max(0, (p - j) * 2 - 1), A = VOWELS[(j * 5 + 1) % 6], B = VOWELS[((j + 1) * 5 + 1) % 6];
    for (let b = 0; b < this.o.bands; b++) {
      const f = this.freq[b];
      let w = 0.02 + 0.5 * Math.exp(-(((f - 180) / 170) ** 2));
      for (let k = 0; k < 3; k++) { const F = A[k] + (B[k] - A[k]) * m, d = Math.log2(f / F) / 0.28; w += [1, 0.5, 0.25][k] * Math.exp(-d * d); }
      this.weight[b] += (w - this.weight[b]) * 0.4;
      this.form[b] = this.weight[b] ** this.o.mouth;
    }
    const drift = 130 * (1 + 0.14 * Math.sin(TAU * 0.8 * t) + 0.06 * Math.sin(TAU * 2.1 * t));
    const hold = this.tonal * this.o.follow, goal = this.target * (1 + this.o.sway * (drift / 130 - 1)) * hold + drift * (1 - hold);
    this.f0 += (goal - this.f0) * 0.45;
  }
  process(x) {
    const o = this.o, n = o.bands, s = this.s;
    if (this.t % this.hop === 0) this.control();
    this.acc += x;
    if (this.t % this.dec === 0) { this.hist[this.hw] = this.acc / this.dec; this.hw = (this.hw + 1) % this.hist.length; this.acc = 0; }
    this.t++;
    // glottal pulse, differentiated
    const time = this.t / this.sr;
    this.phase += (this.f0 * (1 + o.vibrato * Math.sin(TAU * 5.3 * time))) / this.sr;
    if (this.phase >= 1) this.phase -= 1;
    const ph = this.phase, g = ph < 0.6 ? 3 * (ph / 0.6) ** 2 - 2 * (ph / 0.6) ** 3 : Math.max(0, 1 - (ph - 0.6) / 0.06);
    this.seed = (this.seed * 16807) % 2147483647;
    const car = (g - this.last) * 12 + (this.seed / 2147483647 - 0.5) * 0.03;
    this.last = g;

    const mag = Math.abs(x);
    this.total += (mag - this.total) * (mag > this.total ? this.kUp : this.kTot);
    this.slow += (this.total - this.slow) * this.kSlow;
    this.held += ((this.slow > this.total * 0.6 && this.total > 1e-4 ? 1 : 0) - this.held) * this.kSlow;
    let y = 0;
    for (let b = 0; b < n; b++) {
      const [b0, a1, a2] = this.c[b], i = b * 8;
      const u = b0 * (x - s[i + 1]) - a1 * s[i + 2] - a2 * s[i + 3];
      s[i + 1] = s[i]; s[i] = x; s[i + 3] = s[i + 2]; s[i + 2] = u;
      const v = b0 * (car - s[i + 5]) - a1 * s[i + 6] - a2 * s[i + 7];
      s[i + 5] = s[i + 4]; s[i + 4] = car; s[i + 7] = s[i + 6]; s[i + 6] = v;
      const au = Math.abs(u), av = Math.abs(v);
      this.ein[b] += (au - this.ein[b]) * (au > this.ein[b] ? this.kUp : this.kDown);
      this.ecar[b] += (av - this.ecar[b]) * (av > this.ecar[b] ? this.kCarUp : this.kCarDown);
      const want = this.ein[b] * this.form[b] + o.floor * this.weight[b] * this.total;
      y += (v * want) / (this.ecar[b] + 1e-4);
    }
    // Long steady sounds get gentle syllables; short ones keep their own shape.
    const syl = 1 - o.pulse * this.held * (0.5 + 0.5 * Math.cos(TAU * o.rate * time)) ** 2;
    // Match the input's loudness, then round off any remaining peaks.
    this.pin += (x * x - this.pin) * this.kLevel;
    this.pout += (y * y - this.pout) * this.kLevel;
    const out = y * syl * Math.min(4, Math.sqrt(this.pin / (this.pout + 1e-9)));
    return Math.abs(out) < 0.7 ? out : Math.sign(out) * (0.7 + 0.3 * Math.tanh((Math.abs(out) - 0.7) / 0.3));
  }
}
