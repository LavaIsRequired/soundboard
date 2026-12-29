// Hotkeys are stored as text such as "Ctrl+Shift+K" or "Num5".
const NAMED = { Space: 'Space', Enter: 'Enter', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Tab: 'Tab', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`', NumpadAdd: 'NumPlus', NumpadSubtract: 'NumMinus', NumpadMultiply: 'NumTimes', NumpadDivide: 'NumSlash', NumpadDecimal: 'NumDot', NumpadEnter: 'NumEnter' };
const NUM_ACC = { NumPlus: 'numadd', NumMinus: 'numsub', NumTimes: 'nummult', NumSlash: 'numdiv', NumDot: 'numdec' };

export function fromEvent(e) {
  const c = e.code;
  let key = null, m;
  if ((m = /^Key([A-Z])$/.exec(c)) || (m = /^Digit(\d)$/.exec(c))) key = m[1];
  else if ((m = /^Numpad(\d)$/.exec(c))) key = `Num${m[1]}`;
  else if (/^F([1-9]|1\d|2[0-4])$/.test(c)) key = c;
  else key = NAMED[c] ?? null;
  if (!key) return null;
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
}
/** Keys that are safe to capture system-wide without breaking normal typing. */
export const isGlobalSafe = (hk) => /^(Ctrl|Alt)\+/.test(hk) || /^(Shift\+)?F\d+$/.test(hk);
export function toAccelerator(hk) {
  const parts = hk.split('+'), key = parts.pop();
  if (key === 'NumEnter') return null; // Windows can't tell it from Enter
  return [...parts, NUM_ACC[key] ?? key.replace(/^Num(\d)$/, 'num$1')].join('+');
}
