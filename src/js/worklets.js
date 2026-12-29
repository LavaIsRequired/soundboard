/* Audio-thread processors. All are stereo in, stereo out. */
class Base extends AudioWorkletProcessor {
  constructor() {
    super();
    this.alive = true;
    this.port.onmessage = () => { this.alive = false; };
  }
}
const k = (name, defaultValue, minValue, maxValue) => ({ name, defaultValue, minValue, maxValue, automationRate: 'k-rate' });

/** Reads a ring buffer `d` samples behind the write head, with linear interpolation. */
function tap(buf, w, d, mask) {
  const p = w - d;
  const i = Math.floor(p);
  const f = p - i;
  return buf[i & mask] * (1 - f) + buf[(i + 1) & mask] * f;
}

/** Pitch shift without changing length: two crossfaded sweeping taps. */
class Pitch extends Base {
  static get parameterDescriptors() { return [k('ratio', 1, 0.1, 8), k('grain', 0.08, 0.01, 0.25)]; }
  constructor() {
    super();
    this.size = 65536;
    this.bufs = [new Float32Array(this.size), new Float32Array(this.size)];
    this.w = 0;
    this.phase = 0;
  }
  process(inputs, outputs, params) {
    const input = inputs[0], out = outputs[0], mask = this.size - 1;
    const ratio = params.ratio[0];
    const win = Math.max(64, params.grain[0] * sampleRate);
    const steady = Math.abs(ratio - 1) < 0.0005;
    const inc = (1 - ratio) / win;
    for (let n = 0; n < out[0].length; n++) {
      // At unity, park on a single tap; two fixed taps would comb-filter.
      if (steady) this.phase = 0;
      else { this.phase += inc; this.phase -= Math.floor(this.phase); }
      const p2 = (this.phase + 0.5) % 1;
      const g1 = Math.sin(Math.PI * this.phase) ** 2;
      for (let c = 0; c < out.length; c++) {
        const buf = this.bufs[c];
        buf[this.w & mask] = input[c] ? input[c][n] : 0;
        out[c][n] = tap(buf, this.w, 1 + this.phase * win, mask) * g1 + tap(buf, this.w, 1 + p2 * win, mask) * (1 - g1);
      }
      this.w++;
    }
    return this.alive;
  }
}

/** Tape-style warp: slow wow, fast flutter and random drift on a delay line. */
class Warp extends Base {
  static get parameterDescriptors() {
    return [k('rate', 0.8, 0.05, 10), k('depth', 0.4, 0, 1), k('flutter', 0.2, 0, 1), k('drift', 0.2, 0, 1)];
  }
  constructor() {
    super();
    this.size = 32768;
    this.bufs = [new Float32Array(this.size), new Float32Array(this.size)];
    this.w = 0; this.a = 0; this.b = 0;
    this.target = 0; this.d = 0; this.count = 0;
    this.sm = { depth: 0, flutter: 0, drift: 0 };
  }
  process(inputs, outputs, params) {
    const input = inputs[0], out = outputs[0], mask = this.size - 1;
    const sm = this.sm, tau = Math.PI * 2;
    for (let n = 0; n < out[0].length; n++) {
      for (const key in sm) sm[key] += (params[key][0] - sm[key]) * 0.0005;
      this.a = (this.a + (tau * params.rate[0]) / sampleRate) % tau;
      this.b = (this.b + (tau * 9.3) / sampleRate) % tau;
      if (--this.count <= 0) { this.target = Math.random(); this.count = sampleRate * (0.15 + Math.random() * 0.4); }
      this.d += (this.target - this.d) * 0.00008;
      const ms = 1 + sm.depth * 25 * (0.5 + 0.5 * Math.sin(this.a)) + sm.flutter * 1.6 * (0.5 + 0.5 * Math.sin(this.b)) + sm.drift * 30 * this.d;
      const delay = (ms / 1000) * sampleRate;
      for (let c = 0; c < out.length; c++) {
        this.bufs[c][this.w & mask] = input[c] ? input[c][n] : 0;
        out[c][n] = tap(this.bufs[c], this.w, delay, mask);
      }
      this.w++;
    }
    return this.alive;
  }
}

class Crush extends Base {
  static get parameterDescriptors() { return [k('bits', 8, 1, 16), k('down', 4, 1, 64)]; }
  constructor() { super(); this.hold = [0, 0]; this.count = 0; }
  process(inputs, outputs, params) {
    const input = inputs[0], out = outputs[0];
    const steps = 2 ** (params.bits[0] - 1), down = params.down[0];
    for (let n = 0; n < out[0].length; n++) {
      this.count++;
      const fresh = this.count >= down;
      if (fresh) this.count -= down;
      for (let c = 0; c < out.length; c++) {
        if (fresh) this.hold[c] = Math.round((input[c] ? input[c][n] : 0) * steps) / steps;
        out[c][n] = this.hold[c];
      }
    }
    return this.alive;
  }
}

/** Captures a slice, then repeats it over the audio that follows. */
class Stutter extends Base {
  static get parameterDescriptors() { return [k('slice', 0.12, 0.01, 0.5), k('repeats', 3, 1, 12)]; }
  constructor() {
    super();
    this.bufs = [new Float32Array(sampleRate), new Float32Array(sampleRate)];
    this.pos = 0; this.len = 0; this.total = 0;
  }
  process(inputs, outputs, params) {
    const input = inputs[0], out = outputs[0];
    const edge = Math.max(8, Math.floor(sampleRate * 0.002));
    for (let n = 0; n < out[0].length; n++) {
      if (this.pos >= this.total) {
        this.pos = 0;
        this.len = Math.floor(params.slice[0] * sampleRate);
        this.total = this.len * Math.round(params.repeats[0]);
      }
      const i = this.pos % this.len;
      const env = Math.min(1, i / edge, (this.len - i) / edge);
      for (let c = 0; c < out.length; c++) {
        if (this.pos < this.len) this.bufs[c][i] = input[c] ? input[c][n] : 0;
        out[c][n] = this.bufs[c][i] * env;
      }
      this.pos++;
    }
    return this.alive;
  }
}

/**
 * Brings a voice to a steady level before the filters, so distortion, compression and the like
 * work the same on a quiet webcam as on a studio microphone. Learns only from speech, and turns
 * the gaps down so background noise isn't raised with it.
 */
class Level extends Base {
  constructor() { super(); this.env = 0; this.floor = 0.002; this.peak = 0; this.gain = 1; this.gate = 1; this.hold = 0; }
  process(inputs, outputs) {
    const input = inputs[0], out = outputs[0], k = (s) => 1 - Math.exp(-1 / (s * sampleRate));
    const down = k(0.06), rise = k(8), fall = k(0.3), forget = k(6), glide = k(0.12), open = k(0.004), close = k(0.12);
    if (!input[0]) return this.alive;
    for (let n = 0; n < out[0].length; n++) {
      const a = Math.max(Math.abs(input[0][n]), input[1] ? Math.abs(input[1][n]) : 0);
      this.env = a > this.env ? a : this.env + (a - this.env) * down;
      this.floor = Math.min(0.03, Math.max(0.0002, this.floor + (this.env - this.floor) * (this.env < this.floor ? fall : rise)));
      if (this.env > this.floor * 3 && this.env > 0.002) this.hold = sampleRate * 0.25;
      const speaking = this.hold > 0;
      if (speaking) {
        this.hold--;
        this.peak = this.env > this.peak ? this.env : this.peak + (this.env - this.peak) * forget;
        this.gain += (Math.min(40, Math.max(0.7, 0.5 / this.peak)) - this.gain) * glide;
      }
      this.gate += ((speaking ? 1 : 0.1) - this.gate) * (speaking ? open : close);
      const g = Math.min(this.gain, 0.9 / Math.max(this.env, 1e-4)) * this.gate;
      for (let c = 0; c < out.length; c++) out[c][n] = (input[c] ?? input[0])[n] * g;
    }
    return this.alive;
  }
}

/** Hands over exactly what comes in, with the frame it arrived at, so a take can be lined up to the sample. */
class Capture extends Base {
  constructor() {
    super();
    this.n = 0;
    this.port.onmessage = () => { this.send(); this.alive = false; };
  }
  send() {
    if (this.n) this.port.postMessage({ frame: this.frame, data: this.data.map((d) => d.slice(0, this.n)) });
    this.n = 0;
  }
  process([input]) {
    if (!this.alive) return false;
    if (!input.length) { this.send(); return true; }
    if (this.n && input.length !== this.data.length) this.send();
    if (!this.n) { this.frame = currentFrame; this.data = input.map(() => new Float32Array(2048)); }
    input.forEach((d, c) => this.data[c].set(d, this.n));
    this.n += input[0].length;
    if (this.n >= 2048) this.send();
    return true;
  }
}

registerProcessor('sb-capture', Capture);
registerProcessor('sb-level', Level);
registerProcessor('sb-pitch', Pitch);
registerProcessor('sb-warp', Warp);
registerProcessor('sb-crush', Crush);
registerProcessor('sb-stutter', Stutter);
