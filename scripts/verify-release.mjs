// Checks finished release files the way the app does. Usage: node scripts/verify-release.mjs <folder> [tag]
import { createHash, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const [folder = 'release', tag] = process.argv.slice(2);
const { version, updateKey } = JSON.parse(readFileSync('package.json', 'utf8'));
const list = JSON.parse(readFileSync(path.join(folder, 'latest.json'), 'utf8')), problems = [];
const key = { key: Buffer.from(updateKey, 'base64'), format: 'der', type: 'spki' };
if (!verify(null, Buffer.from(JSON.stringify({ version: list.version, files: list.files })), key, Buffer.from(list.sig ?? '', 'base64'))) problems.push('latest.json is not signed with the key in package.json');
if (list.version !== version) problems.push(`latest.json says ${list.version}, package.json says ${version}`);
if (tag && tag !== `v${version}`) problems.push(`the tag is ${tag}, not v${version}`);
for (const [kind, name] of [['portable', 'Soundboard.exe'], ['setup', 'Soundboard-Setup.exe']]) {
  const file = readFileSync(path.join(folder, name)), said = list.files?.[kind];
  if (said?.name !== name || said.size !== file.length || said.sha256 !== createHash('sha256').update(file).digest('hex')) problems.push(`${name} is not the file that was signed`);
}
if (problems.length) { console.error(problems.map((p) => `Problem: ${p}.`).join('\n')); process.exit(1); }
console.log(`Version ${version}: the signature, sizes and hashes are right.`);
