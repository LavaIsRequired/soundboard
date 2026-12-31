export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const uid = () => crypto.randomUUID();
export const clone = (o) => structuredClone(o);
export const dbToGain = (db) => 10 ** (db / 20);
/** Slider position (1 = unity) to linear gain, with a curve that feels even to the ear. */
export const volToGain = (v) => v * v;

export function debounce(fn, ms) {
  let t;
  const wrapped = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  wrapped.flush = () => { clearTimeout(t); return fn(); };
  return wrapped;
}

/** "1 sound", "3 sounds" */
export const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function formatTime(s) {
  if (!Number.isFinite(s)) return '0.0s';
  if (s < 59.95) return `${s.toFixed(1)}s`; // from there it would read "60.0s"
  s = Math.max(60, s);
  const two = (n) => String(Math.floor(n)).padStart(2, '0');
  return s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two((s / 60) % 60)}:${two(s % 60)}`;
}

/** "Bruh" becomes "Bruh copy", however long the name is. */
export const copyName = (name, most = 40) => `${name.slice(0, most - 5).trimEnd()} copy`;
/** What went wrong, without the wording browsers and Electron put around it. */
export const reason = (e) => (e.name === 'EncodingError' ? 'That sound can’t be played.' : e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));

export function formatBytes(n) {
  if (n < 1023.5 * 1024) return `${Math.max(0, Math.round(n / 1024))} KB`;
  if (n < 1023.95 * 1024 ** 2) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function formatValue(v, unit = '') {
  if (unit === '%') return `${Math.round(v * 100)}%`;
  if (unit === 'Hz') return v >= 999.5 ? `${(v / 1000).toFixed(1)} kHz` : `${v < 1 ? v.toFixed(2) : v < 10 ? v.toFixed(1) : Math.round(v)} Hz`;
  if (unit === 'dB') return `${v > 0 ? '+' : ''}${Number(v.toFixed(1))} dB`;
  if (unit === 'dB less') return `${Number(v.toFixed(1))} dB`; // an amount, not a level: no plus sign
  if (unit === 'clock') { const n = Math.round(v * 1000); return `${Math.floor(n / 60000)}:${String(Math.floor(n / 1000) % 60).padStart(2, '0')}.${String(n % 1000).padStart(3, '0')}`; }
  if (unit === 'st') return `${v > 0 ? '+' : ''}${Number(v.toFixed(1))} st`;
  if (unit === 'x') return `${v.toFixed(2)}×`;
  if (unit === 's') return `${v.toFixed(2)} s`;
  if (unit === 's.') return `${v.toFixed(3)} s`; // for exact trimming
  if (unit === 'ms') return `${Math.round(v)} ms`;
  if (unit === ':1') return `${v.toFixed(1)}:1`;
  if (unit === 'px') return `${Math.round(v)} px`;
  if (unit === 'pan') return Math.abs(v) < 0.01 ? 'Center' : `${Math.round(Math.abs(v) * 100)}% ${v < 0 ? 'L' : 'R'}`;
  if (unit === '°') return `${Math.round(v)}°`;
  return `${Number(v.toFixed(1))}${unit}`;
}

/** Reads what a person types into a readout, such as "50%", "2.5k", "-3 dB" or "20 L". Null if it isn't a number. */
export function parseValue(text, unit = '') {
  const t = text.trim().toLowerCase().replace(',', '.'), m = /^([+-]?\d*\.?\d+)\s*(k)?/.exec(t);
  if (unit === 'pan' && /^c/.test(t)) return 0;
  if (unit === 'clock' && /^\d+:/.test(t)) { const [min, sec] = t.split(':').map(parseFloat); return Number.isFinite(sec) ? min * 60 + sec : null; }
  if (!m) return null;
  const v = parseFloat(m[1]) * (m[2] ? 1000 : 1);
  if (unit === '%') return v / 100;
  if (unit === 'pan') return (/l/.test(t) ? -1 : 1) * v / 100;
  if (unit[0] === 's' && unit !== 'st' && /ms/.test(t)) return v / 1000;
  return v;
}

export function safeFileName(name) {
  return (name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || 'sound').slice(0, 80);
}

export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
