// Finds sounds on meme soundboard sites, to hear and add to the board.
import { asOne } from '../history.js';
import { engine } from '../engine.js';
import { addSound, commit, store } from '../state.js';
import { count, formatTime, reason } from '../util.js';
import { button, dialog, h, icon, iconButton, select } from './components.js';


/** Adds to the board, or hands the sound to `take`, which returns where it went. */
export async function memeDialog(take) {
  const sites = await desktop.memes.sites(), names = Object.fromEntries(sites), saved = store.s.app.memeSite, got = new Map(), added = new Set();
  let site = names[saved] ? saved : sites[0][0], run = 0, timer = 0, playing = null, over = false;
  const status = h('p', { class: 'dim meme-status', role: 'status' }), list = h('ul', { class: 'pick-list meme-list', 'aria-label': 'Sounds' });
  const find = h('input', {
    type: 'search', maxlength: 80, placeholder: 'Search for a meme', 'aria-label': 'Search for a meme',
    oninput: () => { clearTimeout(timer); timer = setTimeout(look, 700); },
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); if (!e.isComposing) look(); } },
  });
  const say = (text, bad) => { status.textContent = text; status.classList.toggle('warn', !!bad); status.classList.toggle('dim', !bad); };
  /** The file and the sound in it, downloaded once. */
  function fetchSound(r) {
    if (!got.has(r.id)) {
      const job = desktop.memes.get(r.id).then(async ({ bytes, type }) => {
        const blob = new Blob([bytes], { type });
        return { blob, buffer: await engine.ctx.decodeAudioData(await blob.arrayBuffer()) };
      });
      got.set(r.id, job);
      job.catch(() => got.delete(r.id));
      if (got.size > 12) got.delete(got.keys().next().value);
    }
    return got.get(r.id);
  }
  function hush() { const p = playing; playing = null; p?.stop?.(); p?.show(false); }
  function row(r) {
    const time = h('span', { class: 'count' });
    const show = (on) => { play.replaceChildren(icon(on ? 'stop' : 'play')); play.setAttribute('aria-label', `${on ? 'Stop' : 'Play'} ${r.title}`); play.title = on ? 'Stop' : 'Play'; };
    const play = iconButton('play', `Play ${r.title}`, async () => {
      if (playing?.id === r.id) return hush();
      hush();
      const me = playing = { id: r.id, show };
      show(true);
      try {
        const { buffer } = await fetchSound(r);
        time.textContent = formatTime(buffer.duration);
        if (playing !== me || over) return;
        me.stop = engine.preview(buffer, () => { if (playing === me) { playing = null; show(false); } }, true);
      } catch (e) { if (playing === me) { hush(); say(reason(e), true); } }
    }, { title: 'Play' });
    const add = button(added.has(r.id) ? 'Added' : 'Add', async () => {
      if (added.has(r.id) || add.getAttribute('aria-busy')) return;
      add.setAttribute('aria-busy', 'true'); add.textContent = 'Adding…';
      try {
        const { blob } = await fetchSound(r);
        const where = take ? await take(blob, r.title) : store.profile.name;
        if (!take) { await asOne(() => addSound(blob, r.title)); commit('board'); }
        added.add(r.id); add.textContent = 'Added'; add.setAttribute('aria-disabled', 'true');
        say(`Added “${r.title}” to ${where}.`);
      } catch (e) { add.textContent = 'Add'; say(reason(e), true); }
      add.removeAttribute('aria-busy');
    }, { kind: 'small', 'aria-label': `Add ${r.title}` });
    if (added.has(r.id)) add.setAttribute('aria-disabled', 'true');
    return h('li', { class: 'meme' }, play, h('div', { class: 'grow' }, h('span', { class: 'label', title: r.title }, r.title), r.by && h('small', { class: 'dim', title: r.by }, r.by)), time,
      iconButton('link', `Open ${r.title} on ${names[site]}`, () => desktop.memes.open(r.id).catch((e) => say(reason(e), true)), { title: 'Open its page in your browser' }), add);
  }
  async function look() {
    clearTimeout(timer);
    const me = ++run, words = find.value.trim(), name = names[site];
    list.setAttribute('aria-busy', 'true'); say(`Searching ${name}…`);
    try {
      const all = await desktop.memes.search(site, words);
      if (me !== run || over) return;
      hush();
      list.replaceChildren(...all.map(row)); list.scrollTop = 0;
      say(all.length ? (words ? `${count(all.length, 'sound')} from ${name}` : `Popular on ${name}`) : `${name} has nothing for “${words}”. Try other words, or another site.`);
    } catch (e) { if (me !== run || over) return; hush(); list.replaceChildren(); say(reason(e), true); }
    list.removeAttribute('aria-busy');
  }
  const body = h('div', { class: 'stack memes' },
    h('div', { class: 'row pick-top' }, h('div', { class: 'search' }, icon('search'), find), select('Site', site, sites, (v) => { site = v; store.s.app.memeSite = v; look(); })),
    status, list, h('small', { class: 'dim' }, 'These sounds were shared by other people. Check who owns one before you earn money from it.'));
  await dialog('Search memes', body, 'Done', false, null, { ready: () => { find.focus(); look(); } });
  over = true; clearTimeout(timer); hush();
}
