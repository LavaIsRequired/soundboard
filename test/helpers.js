// The app's modules expect a browser or Electron. These stand-ins are just enough to load the parts under test.
const Module = require('node:module');
const path = require('node:path');

const root = path.join(__dirname, '..');
globalThis.addEventListener ??= () => {};

/** Loads an interface module, which uses import and export. */
const page = (name) => import(require('node:url').pathToFileURL(path.join(root, 'src/js', name)).href);

/** Loads a file from electron/ with a stand-in for Electron itself. */
function main(name, electron) {
  const load = Module._load;
  Module._load = (id, ...rest) => (id === 'electron' ? electron : load(id, ...rest));
  try { return require(path.join(root, 'electron', name)); } finally { Module._load = load; }
}
module.exports = { root, page, main };
