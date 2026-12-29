// Hears hotkeys while other apps are in front, without taking the keys away from them.
// Windows sends this app a copy of each key press and release ("raw input"). Nothing is hooked, blocked or
// simulated, and only keys that match a hotkey go any further. It listens only while there are hotkeys.
const WM_INPUT = 0x00ff, INPUTSINK = 0x100, REMOVE = 0x1, RID_INPUT = 0x10000003, HEADER = 24;

// Keyboard scan codes, so a hotkey is the same physical key on every keyboard layout.
const PLAIN = {}, EXTENDED = { 0x1c: 'NumEnter', 0x35: 'NumSlash', 0x47: 'Home', 0x48: 'Up', 0x49: 'PageUp', 0x4b: 'Left', 0x4d: 'Right', 0x4f: 'End', 0x50: 'Down', 0x51: 'PageDown', 0x52: 'Insert', 0x53: 'Delete' };
const row = (from, keys) => keys.forEach((k, i) => { PLAIN[from + i] = k; });
row(0x02, [...'1234567890-=', 'Backspace', 'Tab', ...'QWERTYUIOP[]', 'Enter']);
row(0x1e, [..."ASDFGHJKL;'`"]);
row(0x2b, ['\\', ...'ZXCVBNM,./']);
row(0x3b, Array.from({ length: 10 }, (_, i) => `F${i + 1}`));
row(0x47, ['Num7', 'Num8', 'Num9', 'NumMinus', 'Num4', 'Num5', 'Num6', 'NumPlus', 'Num1', 'Num2', 'Num3', 'Num0', 'NumDot']);
row(0x57, ['F11', 'F12']);
row(0x64, Array.from({ length: 11 }, (_, i) => `F${i + 13}`));
Object.assign(PLAIN, { 0x37: 'NumTimes', 0x39: 'Space', 0x76: 'F24' });

/** Works out which hotkeys go down and up. Kept apart from Windows so it can be tested. */
function matcher(emit) {
  let wanted = new Set();
  const down = new Map(); // key -> { hotkey, at }
  return {
    set(list) { wanted = new Set(list); for (const [k, d] of down) if (d.hotkey && !wanted.has(d.hotkey)) { emit(d.hotkey, false); down.delete(k); } },
    key(key, pressed, mods, now, muted) {
      const was = down.get(key);
      if (!pressed) { down.delete(key); if (was?.hotkey) emit(was.hotkey, false); return; }
      // Holding a key repeats it. After a long gap it is a new press whose release was missed.
      if (was && now - was.at < 1500) { was.at = now; return; }
      const name = (shift) => [mods.ctrl && 'Ctrl', mods.alt && 'Alt', shift && 'Shift', key].filter(Boolean).join('+');
      // Shift is often held to run, so a hotkey without Shift still works then.
      const hotkey = muted || mods.win ? null : [name(mods.shift), name(false)].find((n) => wanted.has(n)) ?? null;
      down.set(key, { hotkey, at: now });
      if (hotkey) emit(hotkey, true);
    },
  };
}

/** Attaches to a window. `quiet()` is true while this app is in front and handles keys itself. */
function listen(win, emit, quiet) {
  const koffi = require('koffi'), user32 = koffi.load('user32.dll');
  const register = user32.func('int __stdcall RegisterRawInputDevices(void *devices, uint count, uint size)');
  const read = user32.func('uint __stdcall GetRawInputData(intptr_t input, uint command, void *data, void *size, uint header)');
  const keyState = user32.func('int16_t __stdcall GetAsyncKeyState(int key)'), toScan = user32.func('uint __stdcall MapVirtualKeyW(uint code, uint type)');
  const held = (vk) => (keyState(vk) & 0x8000) !== 0;
  const match = matcher(emit), data = Buffer.alloc(64), size = Buffer.alloc(4);
  let on = false;
  function apply(want) {
    if (want === on) return true;
    const d = Buffer.alloc(16);
    d.writeUInt16LE(1, 0); d.writeUInt16LE(6, 2); // keyboards
    d.writeUInt32LE(want ? INPUTSINK : REMOVE, 4);
    if (want) win.getNativeWindowHandle().copy(d, 8);
    if (!register(d, 1, 16)) return false;
    on = want;
    return true;
  }
  win.hookWindowMessage(WM_INPUT, (_w, l) => {
    size.writeUInt32LE(data.length, 0);
    const n = read(l.readBigInt64LE(0), RID_INPUT, data, size, HEADER);
    if (n < HEADER + 8 || n > data.length || data.readUInt32LE(0) !== 1) return;
    const flags = data.readUInt16LE(HEADER + 2), vk = data.readUInt16LE(HEADER + 6);
    if (vk === 0xff) return; // half of a fake sequence, not a key
    const code = data.readUInt16LE(HEADER) || toScan(vk, 0); // some macro keys send no scan code
    const key = (flags & 2 ? EXTENDED : PLAIN)[code];
    if (key) match.key(key, !(flags & 1), { ctrl: held(0x11), alt: held(0x12), shift: held(0x10), win: held(0x5b) || held(0x5c) }, Date.now(), quiet());
  });
  return { set(list) { const ok = apply(list.length > 0); match.set(ok ? list : []); return ok; }, stop() { apply(false); } };
}
module.exports = { listen, matcher, PLAIN, EXTENDED };
