// Builds the single-file Soundboard.exe. Usage: npm run build [-- output folder] [--offer]
// --offer always leaves the build as an update for the app to offer, even if the app is closed.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const offer = process.argv.includes('--offer'), out = process.argv.slice(2).find((a) => a !== '--offer') ?? 'out';
os.setPriority(os.constants.priority.PRIORITY_LOW); // compressing uses every core; stay out of the way
const run = spawnSync(process.execPath, ['node_modules/electron-builder/cli.js', '--win', 'portable', `-c.directories.output=${out}`], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_BUILDER_COMPRESSION_LEVEL: '5' }, // the default is several times slower for a slightly smaller file
});
if (run.status !== 0) process.exit(run.status ?? 1);

// If Soundboard is closed the new version goes straight in. If it is open, its file is locked:
// the build waits in "updates", where the open app finds it and offers to update itself.
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const feed = 'updates/latest.json', ready = 'updates/Soundboard.exe';
mkdirSync('updates', { recursive: true });
rmSync(feed, { force: true }); // never describes a half-copied file
copyFileSync(path.join(out, 'Soundboard.exe'), ready);
const sha256 = createHash('sha256').update(readFileSync(ready)).digest('hex');
try {
  if (offer) throw Object.assign(new Error('offered'), { code: 'EBUSY' });
  renameSync(ready, 'Soundboard.exe');
  console.log(`Soundboard.exe is now ${version}.`);
} catch (e) {
  if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
  writeFileSync(feed, JSON.stringify({ version, sha256 }));
  console.log(`Soundboard will offer to update to ${version}.`);
}
