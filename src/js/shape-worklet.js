import { VoiceShaper } from './voice-shape.js';

/** Crossfades between the untouched signal and the voice-shaped one. */
class Shape extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: 'amount', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' }]; }
  constructor() { super(); this.shaper = new VoiceShaper(sampleRate); this.mix = 1; this.alive = true; this.port.onmessage = () => { this.alive = false; }; }
  process([input], [out], params) {
    const goal = params.amount[0], l = input[0], r = input[1] ?? l;
    if (!l) return this.alive;
    for (let i = 0; i < l.length; i++) {
      this.mix += (goal - this.mix) * 0.002;
      const w = goal === 0 && this.mix < 0.001 ? 0 : this.mix, y = w ? this.shaper.process((l[i] + r[i]) / 2) : 0;
      out[0][i] = l[i] * (1 - w) + y * w;
      out[1][i] = r[i] * (1 - w) + y * w;
    }
    return this.alive;
  }
}
registerProcessor('sb-shape', Shape);
