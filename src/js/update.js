// Tells people about new versions. Finding, checking and installing them happens in electron/updater.js.
import { commit, store } from './state.js';
import { button, h, toast } from './ui/components.js';
import { enter, leave } from './ui/motion.js';

export const update = { current: '', latest: null, problem: '', online: false, kind: '' };
let card = null;

export async function installUpdate(btn) {
  const was = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Updating…';
  try { await desktop.update.install(); }
  catch (e) {
    btn.disabled = false;
    btn.textContent = was;
    toast(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), { bad: true });
  }
}
function prompt() {
  if (card?.dataset.version === update.latest) return;
  card?.remove();
  const go = button('Restart now', () => { no.disabled = true; installUpdate(go).then(() => { no.disabled = false; }); }, { kind: 'primary' });
  const no = button('Later', () => { store.s.app.ignoredVersion = update.latest; commit('window'); leave(card, { x: 8 }); card = null; });
  card = h('section', { class: 'update-card', role: 'group', 'aria-label': 'Update available', 'data-version': update.latest },
    h('div', {}, h('strong', {}, `Version ${update.latest} is ready`),
      h('small', {}, 'It installs by itself when you close Soundboard. Restarting now takes a few seconds.')),
    h('div', { class: 'row' }, go, no));
  document.getElementById('toasts').append(card);
  enter(card, { y: 8 });
}
/** Looks for a newer version. Postponed versions stay quiet here but still show in Settings. */
export async function checkForUpdate(force = false) {
  if (!window.desktop) return update;
  const r = await desktop.update.check(force).catch(() => null);
  if (!r) return update;
  const changed = r.latest !== update.latest;
  Object.assign(update, { current: r.current, latest: r.latest, problem: r.problem, online: r.online, kind: r.kind });
  if (!r.latest) { card?.remove(); card = null; }
  if (r.latest && r.latest !== store.s.app.ignoredVersion) prompt();
  if (changed) commit('rebuild');
  return r;
}
export async function startUpdates() {
  const r = await checkForUpdate();
  if (r.updated) toast(`Soundboard is now version ${r.current}.`);
  if (r.failed) toast('The update could not be put in place, so this is still the old version.', { bad: true });
  setInterval(() => checkForUpdate(), 15000);
}
