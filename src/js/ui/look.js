// Symbols and pictures for pads.
import { files } from '../state.js';
import { uid } from '../util.js';
import { button, float, h, icon, pickFiles, toast } from './components.js';

const ROUND = 'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0';
export const SYMBOLS = {
  mic: ['Microphone', 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3'],
  note: ['Note', 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
  horn: ['Megaphone', 'M4 10v4h3l9 5V5l-9 5zM19.5 9.500a4 4 0 0 1 0 5M8 14.500l1 5h3l-.8-3.6'],
  drum: ['Drum', 'M4 9a8 3 0 1 0 16 0 8 3 0 1 0-16 0M4 9v8c0 1.7 3.6 3 8 3s8-1.3 8-3V9M4 2.500l6.5 5M20 2.500l-6.5 5'],
  bell: ['Bell', 'M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4'],
  bolt: ['Lightning', 'M13 2L5 13h6l-1 9 9-12h-6z'],
  bomb: ['Bomb', 'M3 15a6 6 0 1 0 12 0 6 6 0 1 0-12 0M13.5 11l2-2M15.5 9c.5-3 3-3.5 4.5-1.500M20 3v1M22.5 6h-.5M17 4.500l.5.5'],
  target: ['Target', `${ROUND}M12 2v5M12 17v5M2 12h5M17 12h5`],
  fire: ['Fire', 'M12 3c1 4 6 6 6 11.500a6 6 0 0 1-12 0c0-2 1-3.7 2-4.5 0 2 1 3 2 3 1.5-2 0-6 2-10z'],
  laugh: ['Laugh', `${ROUND}M7.5 13h9a4.5 4.5 0 0 1-9 0zM9 9h.01M15 9h.01`],
  sad: ['Sad', `${ROUND}M8.5 16.500a4 4 0 0 1 7 0M9 10h.01M15 10h.01`],
  wrong: ['Wrong', `${ROUND}M9 9l6 6M15 9l-6 6`],
  right: ['Right', `${ROUND}M8.5 12.300l2.5 2.5 4.5-5`],
  alert: ['Warning', 'M12 4L3 19.500h18zM12 10v4M12 16.700h.01'],
  coin: ['Coin', `${ROUND}M12 7.500v9M14.5 9.500h-3.500a1.3 1.3 0 0 0 0 2.500h2a1.3 1.3 0 0 1 0 2.500H9.5`],
  star: ['Star', 'M12 3l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2-5.6-3.100L6.4 20l1.3-6.200L3 9.500l6.3-.7z'],
  heart: ['Heart', 'M12 20S4 15 4 9a4 4 0 0 1 8-1.500A4 4 0 0 1 20 9c0 6-8 11-8 11z'],
  skull: ['Skull', 'M5 11a7 7 0 0 1 14 0c0 2.5-1 4-2.5 5v4h-9v-4C6 15 5 13.5 5 11zM9 11h.01M15 11h.01M10.5 20v-2.500M13.5 20v-2.5'],
  ghost: ['Ghost', 'M5 20v-9a7 7 0 0 1 14 0v9l-2.3-2-2.4 2-2.3-2-2.3 2-2.4-2zM9.5 11h.01M14.5 11h.01'],
  trophy: ['Trophy', 'M7 4h10v6a5 5 0 0 1-10 0zM7 6H4c0 3 1 5 3.3 5M17 6h3c0 3-1 5-3.3 5M12 15v5M8 20h8'],
  game: ['Controller', 'M7 7h10a4 4 0 0 1 3.9 3.200l1 5a2.6 2.6 0 0 1-4.6 2L15.5 15h-7l-1.8 2.200a2.6 2.6 0 0 1-4.6-2l1-5A4 4 0 0 1 7 7zM8 9.500v3M6.5 11h3M16 11h.01'],
  phone: ['Phone', 'M6 3h3.500L11 8 8.5 9.500a11 11 0 0 0 6 6L16 13l5 1.500V18a3 3 0 0 1-3 3A15 15 0 0 1 3 6a3 3 0 0 1 3-3z'],
  speech: ['Speech', 'M4 5h16v11h-9l-4 4v-4H4zM8 9h8M8 12h5'],
  clock: ['Clock', `${ROUND}M12 7.500V12l3 2`],
  rain: ['Rain cloud', 'M7 15a4 4 0 0 1 0-8 5 5 0 0 1 9.6 1.200A3.5 3.5 0 0 1 17 15zM8 18.500l-1 2.500M12 18.500l-1 2.500M16 18.500l-1 2.5'],
};
export function symbol(name) {
  if (!Object.hasOwn(SYMBOLS, name)) return null;
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'icon symbol'); s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', SYMBOLS[name][1]); s.append(p);
  return s;
}

// ---------- pictures ----------
const urls = new Map();
/** Address of a stored picture, or '' if it is gone. */
export function pictureUrl(id) {
  if (!urls.has(id)) urls.set(id, files.get(id).then((f) => (f ? URL.createObjectURL(f.blob) : ''), () => ''));
  return urls.get(id);
}
/** Element that shows a stored picture once it has loaded. */
export function picture(id, cls) {
  const el = h('span', { class: cls, 'aria-hidden': 'true' });
  pictureUrl(id).then((url) => { if (url) el.style.setProperty('background-image', `url("${url}")`); });
  return el;
}
/** Shrinks a picture to pad size and stores it. Returns its id. */
async function storePicture(file) {
  const src = await createImageBitmap(file), k = Math.min(1, 560 / Math.max(src.width, src.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(src.width * k)), Math.max(1, Math.round(src.height * k))), g = canvas.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, canvas.width, canvas.height);
  src.close();
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 }), id = uid();
  await files.put({ id, name: file.name, type: blob.type, blob });
  return id;
}

const ACROSS = 5; // symbols in a row, as in the style sheet
/** Shows a pad's symbol or picture and opens the chooser. `onchange` gets { icon, image }. */
export function lookPicker(pad, onchange) {
  const face = () => (pad.image ? [picture(pad.image, 'look-thumb'), 'Picture'] : symbol(pad.icon) ? [symbol(pad.icon), SYMBOLS[pad.icon][0]] : [h('span', { class: 'dim' }, 'None')]);
  const b = h('button', { type: 'button', class: 'btn look', 'aria-haspopup': 'dialog', onclick: () => open() });
  const show = () => { const f = face(); b.replaceChildren(...f, icon('down')); b.setAttribute('aria-label', `Symbol or picture: ${f.at(-1).textContent ?? f.at(-1)}`); };
  const set = (change) => { onchange({ icon: '', image: '', ...change }); show(); };
  function open() {
    const pick = (change) => { close(); set(change); b.focus({ preventScroll: true }); };
    const cells = Object.entries(SYMBOLS).map(([k, [name]]) => h('button', { type: 'button', class: 'icon-btn', 'aria-label': name, title: name, 'aria-pressed': String(!pad.image && pad.icon === k), onclick: () => pick({ icon: k }) }, symbol(k)));
    const panel = h('div', { class: 'look-panel', role: 'dialog', 'aria-label': 'Symbol or picture', onkeydown(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); b.focus(); return; }
      const i = cells.indexOf(document.activeElement), to = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + ACROSS, ArrowUp: i - ACROSS }[e.key];
      if (i >= 0 && to !== undefined) { e.preventDefault(); cells[to]?.focus(); }
    } }, h('div', { class: 'look-grid' }, cells), h('div', { class: 'row' },
      button('Choose picture', async () => {
        close();
        const [file] = await pickFiles('image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif');
        if (!file) return;
        try { set({ image: await storePicture(file) }); } catch { toast(`Couldn’t read ${file.name}. Use PNG, JPG, WebP or GIF.`, { bad: true }); }
      }, { kind: 'small', ico: 'image' }), button('None', () => pick({}), { kind: 'small' })));
    const close = float(b, panel);
    (cells.find((c) => c.getAttribute('aria-pressed') === 'true') ?? cells[0]).focus({ preventScroll: true });
  }
  show();
  return b;
}
