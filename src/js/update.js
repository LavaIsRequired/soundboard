// "This is not the latest version" prompt. The file work lives in electron/updater.js.
import { commit, store } from './state.js';
import { button, h, toast } from './ui/components.js';
import { enter, leave } from './ui/motion.js';

export const update = { current: '', latest: null };
let card = null;

export async function installUpdate(btn) {
  btn.disabled = true;
  btn.textContent = 'Updating…';
  try { await desktop.update.install(); }
  catch (e) {
    btn.disabled = false;
    btn.textContent = 'Update';
    toast(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), { bad: true });
  }
}
function prompt() {
  if (card?.dataset.version === update.latest) return;
  card?.remove();
  const go = button('Update', () => { ignore.disabled = true; installUpdate(go).then(() => { ignore.disabled = false; }); }, { kind: 'primary' });
  const ignore = button('Ignore', () => { store.s.app.ignoredVersion = update.latest; commit('window'); leave(card, { x: 8 }); card = null; });
  card = h('section', { class: 'update-card', role: 'group', 'aria-label': 'Update available', 'data-version': update.latest },
    h('div', {}, h('strong', {}, 'This is not the latest version. Update?'), h('small', {}, `You have ${update.current}. Version ${update.latest} is ready, and Soundboard reopens by itself.`)),
    h('div', { class: 'row' }, go, ignore));
  document.getElementById('toasts').append(card);
  enter(card, { y: 8 });
}
/** Looks for a newer version. Ignored versions stay quiet here but still show in Settings. */
export async function checkForUpdate() {
  if (!window.desktop) return update;
  const r = await desktop.update.check().catch(() => null);
  if (!r) return update;
  const changed = r.latest !== update.latest;
  Object.assign(update, { current: r.current, latest: r.latest });
  if (!r.latest) { card?.remove(); card = null; }
  if (r.latest && r.latest !== store.s.app.ignoredVersion) prompt();
  if (changed) commit('rebuild');
  return r;
}
export async function startUpdates() {
  const r = await checkForUpdate();
  if (r.updated) toast(`Soundboard is now version ${r.current}.`);
  if (r.failed) toast('The update could not be put in place, so this is still the old version.', { bad: true });
  setInterval(checkForUpdate, 15000);
}
