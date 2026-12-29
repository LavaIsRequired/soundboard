// Turns the "Game mic" on and off. The Windows side lives in electron/game-mic.js.
import { engine } from './engine.js';
import { commit, store } from './state.js';
import { debounce } from './util.js';
import { toast } from './ui/components.js';

export const gameMic = { state: window.desktop ? 'off' : 'unsupported', cable: null, realMic: null, message: '' };
function set(patch) { Object.assign(gameMic, patch); commit('gamemic'); }
const reason = (e) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export async function turnOn() {
  if (!window.desktop || gameMic.state === 'starting') return;
  set({ state: 'starting', message: 'Checking the virtual microphone…' });
  try {
    const { cable } = await desktop.gameMic.status();
    if (!cable) return set({ state: 'needs-driver', cable: null, message: '' });
    // Prove that audio gets through before touching any Windows setting.
    const test = await engine.calibrate(cable);
    if (!test.ok) { engine.applySettings(store.settings, null); return set({ state: 'error', cable, message: `${cable.label} is installed, but a test sound didn’t come through it. Restart Windows and try again.` }); }
    const info = await desktop.gameMic.enable();
    await engine.applySettings(store.settings, { outputName: info.cable.outputName, realMic: info.realMic });
    store.s.app.gameMic = true;
    set({ state: 'on', cable: info.cable, realMic: info.realMic, message: '' });
  } catch (e) {
    engine.applySettings(store.settings, null);
    await desktop.gameMic.disable().catch(() => {});
    set({ state: 'error', message: reason(e) });
  }
}
let stopping = false, warnedAt = -Infinity;
export async function turnOff() {
  stopping = true;
  try { await stop(); } finally { stopping = false; }
}
async function stop() {
  store.s.app.gameMic = false;
  await engine.applySettings(store.settings, null);
  try { await desktop.gameMic.disable(); set({ state: 'off', message: '' }); }
  catch (e) { set({ state: 'error', message: `Windows didn’t switch back to your microphone: ${reason(e)}. Choose it in Windows Settings, System, Sound.` }); }
}
export async function installDriver() {
  set({ state: 'installing', message: 'Downloading, then waiting for the installer to finish…' });
  try {
    const { cable } = await desktop.gameMic.install();
    if (!cable) return set({ state: 'needs-driver', message: 'The virtual microphone hasn’t appeared yet. If the installer finished, restart Windows, then turn on Game mic.' });
    gameMic.state = 'off';
    await turnOn();
  } catch (e) { set({ state: 'needs-driver', message: `The install didn’t finish: ${reason(e)}` }); }
}
/** Keeps games on Soundboard when headsets come and go. */
const guard = debounce(async () => {
  if (gameMic.state !== 'on' || stopping) return;
  const r = await desktop.gameMic.keep().catch(() => null);
  if (!r || gameMic.state !== 'on' || stopping) return;
  if (r.lost) { await engine.applySettings(store.settings, null); return set({ state: 'error', message: 'The virtual microphone was disconnected. Turn Game mic on again.' }); }
  if (r.contested && performance.now() - warnedAt < 600000) return; // once is enough
  if (r.contested) { warnedAt = performance.now(); return toast('Another app keeps changing your Windows microphone, so games may not hear Soundboard.', { bad: true }); }
  if (r.changed) { await engine.applySettings(store.settings, { outputName: r.cable.outputName, realMic: r.realMic }); set({ cable: r.cable, realMic: r.realMic }); }
}, 1200);
/** Catches what Windows doesn't announce: a changed default, a stalled output, waking from sleep. */
function watch() {
  let last = Date.now();
  setInterval(async () => {
    const slept = Date.now() - last > 20000;
    last = Date.now();
    if (gameMic.state !== 'on') return;
    engine.heal(slept);
    // The browser lists the current defaults by name, so this needs no Windows call.
    const list = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    const now = list.filter((d) => d.kind === 'audioinput' && (d.deviceId === 'default' || d.deviceId === 'communications'));
    if (now.some((d) => d.label && !d.label.includes(gameMic.cable.inputName))) guard();
  }, 4000);
}
export async function startGameMic() {
  if (!window.desktop) return;
  watch();
  navigator.mediaDevices.addEventListener('devicechange', guard);
  if (store.s.app.gameMic) return turnOn();
  await desktop.gameMic.disable().catch(() => {}); // recovers the old microphone after a crash
}
