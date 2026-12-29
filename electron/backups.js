// Automatic backups. Each one is a small list of everything on the boards; the sounds themselves are
// stored once and shared between backups, so keeping many costs little space.
const { app, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

const ROOT = () => path.join(app.getPath('userData'), 'Backups'), FILES = () => path.join(ROOT(), 'sounds');
const ID = /^[\w-]{8,64}$/, NAME = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d$/;
const RECENT = 5, DAYS = 14;

const check = (id, rule = ID) => { if (typeof id !== 'string' || !rule.test(id)) throw new Error('That backup name is not valid.'); return id; };
const names = async (dir) => fs.readdir(dir).catch(() => []);
/** Written beside its final place and then renamed, so a power cut can't leave half a file. */
async function write(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(`${file}.part`, data);
  await fs.rename(`${file}.part`, file);
}
const read = async (name) => JSON.parse(await fs.readFile(path.join(ROOT(), `${check(name, NAME)}.json`), 'utf8'));
const all = async () => (await names(ROOT())).filter((n) => n.endsWith('.json') && NAME.test(n.slice(0, -5))).map((n) => n.slice(0, -5)).sort().reverse();

async function list() {
  const out = [];
  for (const name of await all()) { try { const { made, reason, sounds, profiles } = await read(name); out.push({ name, made, reason, sounds, profiles }); } catch { /* unreadable: leave it out */ } }
  return out;
}
/** Which of these sounds aren't stored yet. */
async function missing(ids) { const have = new Set(await names(FILES())); return ids.filter((id) => !have.has(check(id))); }
const putSound = (id, bytes) => write(path.join(FILES(), check(id)), Buffer.from(bytes));
const getSound = (id) => fs.readFile(path.join(FILES(), check(id)));

/** Keeps the newest few, plus the newest of each recent day, and drops sounds no backup uses. */
async function tidy() {
  const keep = new Set(), days = new Set(), list = await all();
  list.forEach((n, i) => { const day = n.slice(0, 10); if (i < RECENT || (!days.has(day) && days.size < DAYS)) keep.add(n); days.add(day); });
  for (const n of list) if (!keep.has(n)) await fs.rm(path.join(ROOT(), `${n}.json`), { force: true });
  const used = new Set();
  try { for (const n of keep) for (const f of (await read(n)).files) used.add(f.id); } catch { return; } // if one can't be read, delete nothing
  for (const id of await names(FILES())) if (!used.has(id)) await fs.rm(path.join(FILES(), id), { force: true });
}
async function save(data) {
  const lost = await missing(data.files.map((f) => f.id));
  if (lost.length) throw new Error('Some sounds could not be copied into the backup.');
  const two = (n) => String(n).padStart(2, '0'), have = new Set(await all());
  const nameOf = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`;
  const d = new Date();
  while (have.has(nameOf(d))) d.setSeconds(d.getSeconds() + 1); // two in the same second both count
  const name = nameOf(d);
  await write(path.join(ROOT(), `${name}.json`), JSON.stringify({ ...data, made: d.getTime() }));
  await tidy();
  return name;
}
const erase = () => fs.rm(ROOT(), { recursive: true, force: true });
async function open() { await fs.mkdir(ROOT(), { recursive: true }); return shell.openPath(ROOT()); }

module.exports = { list, read, missing, putSound, getSound, save, erase, open };
