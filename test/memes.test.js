// Reading each site's answers, against made-up pages.
const test = require('node:test');
const assert = require('node:assert/strict');
const { main } = require('./helpers.js');

let pages = {}, asked = [];
const answer = (body, { status = 200, type = 'text/html', url } = {}) => Object.defineProperty(new Response(body, { status, headers: { 'content-type': type } }), 'url', { value: url ?? '' });
const memes = main('memes.js', { app: { getVersion: () => '1.0.0' }, shell: {}, net: { fetch: async (url) => { asked.push(url); const p = pages[url]; if (!p) throw new Error('offline'); return p(); } } });
const button = (n) => `<div class="sb-root sb-card" data-sb="${n}" data-src="sounds/${n}.mp3" data-href="/bruh/${n}" data-name="Bruh &amp; ${n}"><span></span></div>`;
test.beforeEach(() => { pages = {}; asked = []; });

test('a search gives names, and never addresses', async () => {
  pages['https://soundbuttons.com/search/vine-boom'] = () => answer(button(1) + button(2) + button(1));
  const list = await memes.search('soundbuttons', '  Vine   Boom ');
  assert.deepEqual(list.map((r) => r.title), ['Bruh & 1', 'Bruh & 2']);
  assert.deepEqual(Object.keys(list[0]), ['id', 'title', 'by']);
  await memes.search('soundbuttons', 'vine boom');
  assert.equal(asked.length, 1, 'the same search isn’t sent twice');
});

test('suggestions shown instead of results are left out', async () => {
  pages['https://soundbuttons.com/search/none'] = () => answer(`<p>No exact match for None.</p>${button(1)}`);
  assert.deepEqual(await memes.search('soundbuttons', 'none'), []);
});

test('names, licenses and addresses stay together', async () => {
  const effect = (n, by) => `<div data-source="mp3/${n} x.mp3"></div><h4>${by}</h4><h3><a href='${n}.html'>${n}</a></h3>`;
  pages['https://soundbible.com/search.php?q=laugh'] = () => answer(effect('One', 'Public Domain') + effect('Two', 'Attribution 3.0'));
  assert.deepEqual((await memes.search('soundbible', 'laugh')).map((r) => [r.title, r.by]), [['One', 'Public Domain'], ['Two', 'Creative Commons Attribution 3.0']]);
  const [, two] = await memes.search('soundbible', 'laugh');
  pages['https://soundbible.com/mp3/Two%20x.mp3'] = () => answer('2', { type: 'audio/mpeg' });
  assert.equal((await memes.get(two.id)).bytes.toString(), '2');
});

test('a sound is downloaded only as sound, and only from its own site', async () => {
  pages['https://soundbuttons.com/search/get'] = () => answer(button(5));
  const [r] = await memes.search('soundbuttons', 'get'), file = 'https://api-v6.soundbuttons.com/media/sounds/5.mp3';
  pages[file] = () => answer('abc', { type: 'audio/mpeg' });
  assert.equal((await memes.get(r.id)).bytes.toString(), 'abc');
  pages[file] = () => answer('<html>', {});
  await assert.rejects(memes.get(r.id), /no longer has/);
  pages[file] = () => answer('abc', { type: 'audio/mpeg', url: 'https://example.com/a.mp3' });
  await assert.rejects(memes.get(r.id), /unexpected/);
  pages[file] = () => answer(Buffer.alloc(26e6), { type: 'audio/mpeg' });
  await assert.rejects(memes.get(r.id), /too big/);
  await assert.rejects(memes.get('https://example.com/a.mp3'), /Search again/);
});

test('a result that points somewhere else is dropped', async () => {
  const post = (link) => ({ title: { rendered: 'Bruh &#8217;' }, link });
  pages['https://instantsfun.es/wp-json/wp/v2/posts?per_page=40&_fields=title,link&search=x'] = () => answer(JSON.stringify([post('https://instantsfun.es/bruh/'), post('https://example.com/'), post('file:///C:/x')]));
  const list = await memes.search('instantsfun', 'x');
  assert.deepEqual(list.map((r) => r.title), ['Bruh ’']);
  pages['https://instantsfun.es/bruh/'] = () => answer('<a href="https://instantsfun.es/wp-content/uploads/2020/06/Bruh.mp3">');
  pages['https://instantsfun.es/wp-content/uploads/2020/06/Bruh.mp3'] = () => answer('abc', { type: 'audio/mpeg' });
  assert.equal((await memes.get(list[0].id)).type, 'audio/mpeg');
});

test('only punctuation counts as no words', async () => {
  pages['https://soundbuttons.com/trends'] = () => answer(button(3));
  assert.equal((await memes.search('soundbuttons', ' ?! ')).length, 1);
});

test('a busy site is asked once more', async () => {
  const url = 'https://soundbuttons.com/search/later';
  let n = 0;
  pages[url] = () => (n++ ? answer(button(9)) : answer('', { status: 429 }));
  assert.equal((await memes.search('soundbuttons', 'later')).length, 1);
  assert.equal(n, 2);
});

test('trouble is explained in words', async () => {
  await assert.rejects(memes.search('soundbuttons', 'offline'), /can’t be reached/);
  pages['https://soundbuttons.com/search/busy'] = () => answer('', { status: 403 });
  await assert.rejects(memes.search('soundbuttons', 'busy'), /isn’t answering/);
  await assert.rejects(memes.search('constructor', 'x'), /Unknown site/);
});

test('a missing search page isn’t blamed on a sound', async () => {
  pages['https://soundbuttons.com/search/nowhere'] = () => answer('', { status: 404 });
  await assert.rejects(memes.search('soundbuttons', 'nowhere'), (e) => !/that sound/.test(e.message));
});
