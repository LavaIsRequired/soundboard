// Everything between "the changes are pushed" and "the files are ready to attach". See docs/releasing.md.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const step = (...args) => { const r = spawnSync(process.execPath, args, { stdio: 'inherit' }); if (r.status) process.exit(r.status); };
const stop = (why) => { console.error(why); process.exit(1); };
const { version, updateFeed } = JSON.parse(readFileSync('package.json', 'utf8')), tag = `v${version}`;

if (git('branch', '--show-current') !== 'main') stop('Releases are made from main.');
if (git('status', '--porcelain')) stop('Commit your changes first, so the release matches the code.');
git('fetch', '--quiet', 'origin');
if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main')) stop('main and GitHub differ. Push or pull first.');
if (git('tag', '--list', tag)) stop(`${tag} already exists. Raise the version first.`);

step('--test');
step('scripts/build.mjs', ...process.argv.slice(2));
step('scripts/verify-release.mjs', 'release', tag);
git('tag', '--annotate', tag, '--message', `Soundboard ${version}`);
console.log(`\nReady. Now run: git push origin ${tag}\nThen attach the three files in "release" here:\n${updateFeed.replace(/releases\/.*/, '')}releases/new?tag=${tag}&title=Soundboard%20${version}`);
