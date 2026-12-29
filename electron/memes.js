// Searches sound sites for the interface, which never goes online itself. It only ever gets an id for each result, not an address.
const { app, net, shell } = require('electron');

const PAUSE = 300, BIGGEST = 25e6, MOST = 40;
const CODES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };
const letter = (n) => { try { return String.fromCodePoint(n); } catch { return ''; } };
/** Turns a piece of a web page into plain words. */
const plain = (s) => String(s ?? '').replace(/<[^>]*>/g, '').replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex ? letter(parseInt(hex, 16)) : dec ? letter(+dec) : CODES[name.toLowerCase()] ?? all)).replace(/\s+/g, ' ').trim();
const attr = (tag, name) => plain(new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]);

// Each site has: hosts it may be reached at, the address of a search, and how to read the answer. With no words, a site shows what's popular.
// "find" is for a site that keeps the audio's address on the sound's own page.
const SITES = {
  soundbuttons: {
    name: 'SoundButtons', hosts: ['soundbuttons.com', 'api-v6.soundbuttons.com'],
    search: (q) => (q ? `https://soundbuttons.com/search/${encodeURIComponent(q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 40).trim().replaceAll(' ', '-'))}` : 'https://soundbuttons.com/trends'),
    read: (html) => (/No exact match for/.test(html) ? [] : [...html.matchAll(/<div class="sb-root[^>]*>/g)].map(([tag]) => ({
      title: attr(tag, 'data-name'), audio: `https://api-v6.soundbuttons.com/media/${attr(tag, 'data-src')}`, page: `https://soundbuttons.com${attr(tag, 'data-href')}`,
    }))),
  },
  instantsfun: {
    name: 'Instantsfun', hosts: ['instantsfun.es'],
    search: (q) => `https://instantsfun.es/wp-json/wp/v2/posts?per_page=${MOST}&_fields=title,link${q ? `&search=${encodeURIComponent(q)}` : ''}`,
    read: (text) => JSON.parse(text).map((p) => ({ title: plain(p.title.rendered), page: p.link })),
    find: (html) => /https:\/\/instantsfun\.es\/wp-content\/uploads\/[^"' ]+\.(?:mp3|ogg|wav)/i.exec(html)?.[0],
  },
  soundbible: {
    name: 'SoundBible', hosts: ['soundbible.com'], pause: 2000, // the site asks for two seconds between requests
    search: (q) => (q ? `https://soundbible.com/search.php?q=${encodeURIComponent(q)}` : 'https://soundbible.com/'),
    read: (html) => html.split(/data-source="/).slice(1).map((part) => {
      const [, page, title] = /<h3><a href='([^']*)'>([^<]*)/.exec(part) ?? [], licence = plain(/<h4>([^<]*)<\/h4>/.exec(part)?.[1]);
      return { title: plain(title), audio: new URL(plain(part.slice(0, part.indexOf('"'))), 'https://soundbible.com/').href, page: page ? `https://soundbible.com/${encodeURI(page)}` : '', by: /^\D+\d\.\d$/.test(licence) ? `Creative Commons ${licence}` : licence };
    }),
  },
};

const allowed = (site, address) => { try { const u = new URL(address); return u.protocol === 'https:' && !u.port && !u.username && site.hosts.includes(u.hostname); } catch { return false; } };
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** One request at a time to each site, with a pause between them, so nobody's search is a burden or gets turned away. */
function load(site, address, most) {
  const job = (site.last ?? Promise.resolve()).then(() => loadNow(site, address, most));
  const rest = () => wait(site.pause ?? PAUSE);
  site.last = job.then(rest, rest);
  return job;
}
async function loadNow(site, address, most, again = true) {
  if (!allowed(site, address)) throw new Error(`${site.name} sent something unexpected.`);
  let res;
  try { res = await net.fetch(address, { credentials: 'omit', signal: AbortSignal.timeout(15000), headers: { 'User-Agent': `Soundboard/${app.getVersion()}` } }); } catch { throw new Error(`${site.name} can’t be reached. Check your connection, or try another site.`); }
  if ([429, 503].includes(res.status) && again) {
    const s = Number(res.headers.get('retry-after') ?? 2);
    if (s <= 5) { res.body?.cancel().catch(() => {}); await wait(Math.max(1, s) * 1000); return loadNow(site, address, most, false); }
  }
  if (!res.ok) { res.body?.cancel().catch(() => {}); throw new Error(res.status === 404 ? `${site.name} no longer has that sound.` : `${site.name} isn’t answering right now. Try another site.`); }
  if (!allowed(site, res.url || address)) { res.body?.cancel().catch(() => {}); throw new Error(`${site.name} sent something unexpected.`); }
  const parts = [];
  let size = 0;
  try {
    for await (const part of res.body) {
      size += part.length;
      if (size > most) throw new RangeError();
      parts.push(part);
    }
  } catch (e) { throw new Error(e instanceof RangeError ? 'That sound is too big.' : `The connection to ${site.name} was lost. Try again.`); }
  return { bytes: Buffer.concat(parts), type: (res.headers.get('content-type') ?? '').split(';')[0].trim() };
}

const found = new Map(), answers = new Map();
/** Keeps the newest entries of a map, so a long session doesn't grow forever. */
const trim = (map, most) => { for (const k of map.keys()) { if (map.size <= most) return; map.delete(k); } };
const siteOf = (id) => { if (!Object.hasOwn(SITES, id)) throw new Error('Unknown site'); return SITES[id]; };
const itemOf = (id) => { const it = found.get(id); if (!it) throw new Error('Search again to use that sound.'); return it; };

const sites = () => Object.entries(SITES).map(([id, s]) => [id, s.name]);
async function search(siteId, words) {
  if (!/[\p{L}\p{N}]/u.test(words ?? '')) words = '';
  const site = siteOf(siteId), q = String(words ?? '').normalize('NFC').replace(/[\p{C}/\\?#%]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80), key = `${siteId} ${q.toLowerCase()}`;
  const before = answers.get(key);
  if (before && Date.now() - before.at < 10 * 60e3 && before.list.every((r) => found.has(r.id))) return before.list;
  const { bytes } = await load(site, site.search(q), 8e6);
  let items;
  try { items = site.read(bytes.toString('utf8')); } catch { throw new Error(`${site.name} has changed how it works. Try another site.`); }
  const seen = new Set();
  const list = items.filter((r) => r.title && allowed(site, r.page) && (site.find || allowed(site, r.audio)) && !seen.has(r.page) && seen.add(r.page)).slice(0, MOST).map((r) => {
    const id = `${siteId}:${r.page}`;
    found.delete(id); found.set(id, { site, ...r });
    return { id, title: r.title.slice(0, 80), by: r.by ?? '' };
  });
  trim(found, 2000);
  answers.delete(key); answers.set(key, { at: Date.now(), list }); trim(answers, 100);
  return list;
}
async function get(id) {
  const it = itemOf(id), { site } = it;
  if (!it.audio) it.audio = site.find((await load(site, it.page, 8e6)).bytes.toString('utf8'));
  if (!it.audio) throw new Error(`${site.name} no longer has that sound.`);
  const { bytes, type } = await load(site, it.audio, BIGGEST);
  if (/^(text|image|video)\/|json|xml/.test(type)) throw new Error(`${site.name} no longer has that sound.`);
  return { bytes, type: type.startsWith('audio/') || type === 'application/ogg' ? type : 'audio/mpeg' };
}
const open = (id) => shell.openExternal(itemOf(id).page);
module.exports = { SITES, sites, search, get, open };
