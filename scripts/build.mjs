// Builds Soundboard.exe (runs by itself) and Soundboard-Setup.exe (installs), plus the signed latest.json that
// tells every copy about them. Usage: npm run build [-- working folder] [--no-post]
// The three files land in "release". Upload them together to the address in package.json ("updateFeed").
import { spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KEY } from './make-key.mjs';

const args = process.argv.slice(2), post = !args.includes('--no-post'), out = args.find((a) => !a.startsWith('--')) ?? path.join(os.tmpdir(), 'soundboard-build');
if (!existsSync(KEY)) throw new Error('The signing key is missing.');
os.setPriority(os.constants.priority.PRIORITY_LOW); // compressing uses every core; stay out of the way
const run = spawnSync(process.execPath, ['node_modules/electron-builder/cli.js', '--win', 'portable', 'nsis', `-c.directories.output=${out}`], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_BUILDER_COMPRESSION_LEVEL: '5' }, // the default is several times slower for a slightly smaller file
});
if (run.status !== 0) process.exit(run.status ?? 1);

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const describe = (name) => { const b = readFileSync(path.join(out, name)); return { name, size: b.length, sha256: createHash('sha256').update(b).digest('hex') }; };
const files = { portable: describe('Soundboard.exe'), setup: describe('Soundboard-Setup.exe') };
const sig = sign(null, Buffer.from(JSON.stringify({ version, files })), createPrivateKey(readFileSync(KEY))).toString('base64');
// "sha256" is for versions before 1.5, which look no further.
writeFileSync(path.join(out, 'latest.json'), JSON.stringify({ version, sha256: files.portable.sha256, files, sig }, null, 2));
mkdirSync('release', { recursive: true });
for (const f of ['Soundboard.exe', 'Soundboard-Setup.exe', 'latest.json']) copyFileSync(path.join(out, f), path.join('release', f));
console.log(`Version ${version} is in "release".`);

// The copy of Soundboard.exe beside this project finds new builds in "updates" by itself.
if (post) {
  mkdirSync('updates', { recursive: true });
  rmSync('updates/latest.json', { force: true }); // never describes a half-copied file
  copyFileSync(path.join(out, 'Soundboard.exe'), 'updates/Soundboard.exe');
  copyFileSync(path.join(out, 'latest.json'), 'updates/latest.json.part');
  renameSync('updates/latest.json.part', 'updates/latest.json');
  console.log('Soundboard.exe in this folder will update itself.');
}
