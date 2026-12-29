import { makeEffect } from './effects.js';

// Each preset is a full recipe: speed plus an effect chain.
const P = (id, name, speed, ...fx) => ({ id, name, builtin: true, speed, effects: () => fx.map(([t, v]) => makeEffect(t, v)) });

export const PRESETS = [
  P('clean', 'Clean (no effects)', 1),
  P('bassboost', 'Bass boosted', 1, ['bass', { amount: 18, freq: 110, punch: 5, grit: 0.25, trim: -7 }], ['comp', { threshold: -14, ratio: 4 }]),
  P('subquake', 'Subwoofer quake', 1, ['sub', { level: 1.4, freq: 180 }], ['bass', { amount: 14, freq: 80, punch: 6, grit: 0.35, trim: -8 }]),
  P('blown', 'Blown speaker', 1, ['bass', { amount: 24, freq: 140, punch: 8, grit: 0.6, trim: -6 }], ['distort', { type: 'hard', drive: 26, tone: 6000, level: -7 }]),
  P('fried', 'Deep fried', 1, ['distort', { type: 'fuzz', drive: 28, tone: 9000, level: -8 }], ['crush', { bits: 5, down: 5 }], ['eq', { b0: 6, b3: 8 }]),
  P('slowed', 'Slowed and reverb', 0.8, ['bass', { amount: 6, freq: 120, grit: 0, trim: -3 }], ['reverb', { decay: 3.6, tone: 0.4, mix: 0.38 }]),
  P('nightcore', 'Nightcore', 1.28, ['eq', { b0: 2, b4: 4 }]),
  P('melt', 'Melting tape', 0.94, ['warp', { rate: 0.6, depth: 0.7, flutter: 0.35, drift: 0.7 }], ['filter', { type: 'lowpass', freq: 5200, q: 0.7 }]),
  P('dizzy', 'Seasick warp', 1, ['warp', { rate: 2.6, depth: 0.45, flutter: 0, drift: 0.2 }], ['phaser', { rate: 0.3, depth: 0.9 }]),
  P('demon', 'Demon', 1, ['pitch', { semis: -8, grain: 90 }], ['sub', { level: 0.7 }], ['distort', { type: 'soft', drive: 10, tone: 5000, level: -4 }], ['reverb', { decay: 2.4, tone: 0.25, mix: 0.25 }]),
  P('chipmunk', 'Chipmunk', 1, ['pitch', { semis: 9, grain: 50 }]),
  P('robot', 'Robot', 1, ['ring', { freq: 55, mix: 0.9 }], ['flanger', { rate: 0.12, depth: 0.4, feedback: 0.7 }]),
  P('radio', 'Walkie-talkie', 1, ['radio', { low: 500, high: 2800, drive: 18, level: -5 }], ['crush', { bits: 9, down: 3, mix: 0.4 }]),
  P('underwater', 'Underwater', 1, ['filter', { type: 'lowpass', freq: 480, q: 1.4 }], ['warp', { rate: 0.4, depth: 0.35, drift: 0.4, flutter: 0 }], ['reverb', { decay: 1.8, tone: 0.2, mix: 0.3 }]),
  P('cave', 'Cave', 1, ['echo', { time: 280, feedback: 0.5, tone: 3000, mix: 0.35 }], ['reverb', { decay: 5, tone: 0.35, mix: 0.45 }]),
  P('8bit', '8-bit', 1, ['crush', { bits: 4, down: 12 }], ['filter', { type: 'lowpass', freq: 7000, q: 0.7 }]),
  P('glitch', 'Glitch', 1, ['stutter', { slice: 70, repeats: 4 }], ['crush', { bits: 7, down: 4, mix: 0.4 }]),
];

// Made for speech: most of a voice sits above 150 Hz, so these reach higher and push harder than the sound presets.
export const VOICE_PRESETS = [
  P('v-none', 'My normal voice', 1),
  P('v-deep', 'Deep', 1, ['pitch', { semis: -5, grain: 70 }], ['eq', { b0: 4 }]),
  P('v-demon', 'Demon', 1, ['pitch', { semis: -9, grain: 90 }], ['distort', { type: 'soft', drive: 16, tone: 4500, level: -6 }], ['reverb', { decay: 1.6, mix: 0.2 }]),
  P('v-chipmunk', 'Chipmunk', 1, ['pitch', { semis: 8, grain: 45 }]),
  P('v-robot', 'Robot', 1, ['ring', { freq: 60, mix: 1 }], ['flanger', { rate: 0.12, depth: 0.4, feedback: 0.7 }]),
  P('v-radio', 'Walkie-talkie', 1, ['radio', { low: 500, high: 2800, drive: 20, level: -6 }]),
  P('v-bass', 'Bass boosted', 1, ['bass', { amount: 18, freq: 240, punch: 6, grit: 0.4, trim: -9 }]),
  P('v-blown', 'Blown mic', 1, ['bass', { amount: 14, freq: 230, punch: 6, grit: 0.5, trim: -4 }], ['distort', { type: 'hard', drive: 34, tone: 6500, level: -9 }]),
  P('v-cave', 'Cave', 1, ['echo', { time: 260, feedback: 0.45, tone: 3000, mix: 0.35 }], ['reverb', { decay: 3.5, tone: 0.4, mix: 0.35 }]),
  P('v-8bit', '8-bit', 1, ['crush', { bits: 4, down: 10 }]),
];
/** Starting points when a filter is added to the voice by hand. */
export const VOICE_START = { bass: { amount: 18, freq: 240, punch: 6, grit: 0.35, trim: -9 }, sub: { level: 1.4, freq: 220 }, distort: { drive: 30, level: -8 }, ring: { mix: 1 } };
