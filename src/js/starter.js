// A few synthesized sounds so a new board isn't empty.
const TAU = Math.PI * 2, noise = () => Math.random() * 2 - 1;
const saw = (p) => 2 * (p - Math.floor(p + 0.5));
const RECIPES = [
  ['Air horn', 1.5, (t) => { const f = 466 * (1 - 0.06 * Math.exp(-t * 18)); return [1, 1.26, 1.5].reduce((a, r) => a + saw(t * f * r), 0) * 0.3 * Math.min(1, t * 90) * Math.min(1, (1.5 - t) * 9); }],
  ['Sad trombone', 2.9, (t) => { const i = Math.min(3, Math.floor(t / 0.5)), u = t - i * 0.5, f = [233, 220, 208, 196][i] * (i === 3 ? 1 - 0.05 * Math.min(1, u) + 0.018 * Math.sin(TAU * 6 * t) : 1); let v = 0; for (let h = 1; h < 9; h++) v += Math.sin(TAU * f * h * t) / h; return v * 0.42 * Math.min(1, u * 30) * (i === 3 ? Math.max(0, 1 - u / 1.4) : Math.min(1, Math.max(0, 0.46 - u) * 30)); }],
  ['Rimshot', 1.3, (t) => { const hit = (s, f, d) => (t < s ? 0 : Math.exp(-(t - s) * d) * (Math.sin(TAU * f * (t - s)) * 0.6 + noise() * 0.5)); return hit(0, 210, 26) + hit(0.17, 150, 22) + (t > 0.42 ? noise() * Math.exp(-(t - 0.42) * 6) * 0.55 : 0); }],
  ['Bass drop', 2.4, (t) => Math.tanh(Math.sin(TAU * (34 * t + (150 / 3.2) * (1 - Math.exp(-3.2 * t)))) * 2.4) * Math.min(1, t * 200) * Math.max(0, 1 - t / 2.4)],
  ['Laser', 0.5, (t) => Math.sign(Math.sin(TAU * (180 * t + (2300 / 9) * (1 - Math.exp(-9 * t))))) * 0.5 * Math.exp(-t * 6)],
  ['Bell', 2.2, (t) => [[1, 1], [2.76, 0.5], [5.4, 0.28], [8.9, 0.12]].reduce((a, [r, g]) => a + Math.sin(TAU * 880 * r * t) * g * Math.exp(-t * 2 * Math.sqrt(r)), 0) * 0.5],
  ['Wrong buzzer', 0.9, (t) => (saw(t * 110) + saw(t * 116.5)) * 0.45 * Math.min(1, t * 200, (0.9 - t) * 50)],
  ['Coin', 0.7, (t) => Math.sign(Math.sin(TAU * (t < 0.08 ? 988 : 1319) * t)) * 0.35 * (t < 0.08 ? 1 : Math.exp(-(t - 0.08) * 6))],
];
export function starterBuffers(ctx) {
  const icons = ['horn', 'sad', 'drum', 'bomb', 'target', 'bell', 'wrong', 'coin'];
  return RECIPES.map(([name, secs, fn], n) => {
    const buffer = ctx.createBuffer(1, Math.floor(secs * ctx.sampleRate), ctx.sampleRate), d = buffer.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.max(-1, Math.min(1, fn(i / ctx.sampleRate)));
    return { name, icon: icons[n], buffer };
  });
}
