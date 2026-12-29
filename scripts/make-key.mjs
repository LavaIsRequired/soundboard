// Makes the key that signs updates, once. The private half stays outside the project, in your user folder.
// Anyone who has it can publish updates to every copy; without it, nobody can. Keep a copy somewhere safe.
import { generateKeyPairSync, createPrivateKey, createPublicKey } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
export const KEY = process.env.SOUNDBOARD_KEY || path.join(os.homedir(), '.soundboard', 'update-key.pem');
if (!existsSync(KEY)) {
  mkdirSync(path.dirname(KEY), { recursive: true });
  writeFileSync(KEY, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  console.log(`Made a new signing key: ${KEY}`);
}
const publicKey = createPublicKey(createPrivateKey(readFileSync(KEY))).export({ type: 'spki', format: 'der' }).toString('base64');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
if (pkg.updateKey && pkg.updateKey !== publicKey) throw new Error('package.json has a different update key. Copies already out there only accept the old one, so find that key file.');
if (!pkg.updateKey) { pkg.updateKey = publicKey; writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`); console.log('Wrote its public half to package.json.'); }
