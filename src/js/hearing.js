// "Will they hear me?": follows sound along the whole path to the microphone that games listen to.
import { engine } from './engine.js';
import { gameMic, turnOn } from './gamemic.js';
import { setSetting, store } from './state.js';

export const hearing = { running: false, steps: [], verdict: '' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function checkHearing(show) {
  if (hearing.running) return;
  Object.assign(hearing, { running: true, steps: [], verdict: '' });
  const step = (title) => { const s = { title, state: 'busy', detail: '' }; hearing.steps.push(s); show(); return (state, detail, fix) => { Object.assign(s, { state, detail, fix }); show(); return state === 'good'; }; };
  let ear = null;
  try {
    // 1. Is it on, and is it what Windows hands to games?
    const on = step('Game mic');
    if (gameMic.state !== 'on') { on('bad', gameMic.state === 'needs-driver' ? 'The virtual microphone isn’t installed yet. Use “Download and install” on this page.' : 'It’s off, so games only hear your own microphone.', gameMic.state === 'needs-driver' ? null : ['Turn it on', turnOn]); return; }
    const kept = await desktop.gameMic.keep();
    if (!kept || kept.lost) { on('bad', 'The virtual microphone has disappeared from Windows.', ['Start it again', turnOn]); return; }
    if (kept.contested) on('bad', 'Another app keeps changing your Windows microphone. Close other voice changers or audio tools.');
    else on('good', kept.changed ? 'Something had changed your Windows microphone. It’s fixed now.' : 'It’s on, and it’s the microphone Windows gives to games.');

    ear = await engine.openEar(gameMic.cable.inputName);
    // 2. A real sound, through the real path, listened to at the far end.
    const sound = step('Your sounds'), s = store.settings;
    if (s.muted) sound('bad', 'Sounds are muted in Soundboard.', ['Unmute', () => setSetting('muted', false)]);
    else {
      const heard = await ear.chime();
      if (heard < 0.0008) sound('bad', s.secondVolume < 0.05 || s.masterVolume < 0.05 ? 'The volume is turned all the way down.' : 'A test beep didn’t reach the virtual microphone. Turn Game mic off and on, and check that nothing is muted in Windows sound settings.', s.secondVolume < 0.05 ? ['Turn it up', () => setSetting('secondVolume', 1)] : s.masterVolume < 0.05 ? ['Turn it up', () => setSetting('masterVolume', 0.85)] : null);
      else if (heard < 0.02) sound('warn', 'They arrive, but very quietly.', ['Set to full volume', () => { setSetting('secondVolume', 1); if (s.masterVolume < 0.85) setSetting('masterVolume', 0.85); }]);
      else sound('good', 'A test beep came out of the microphone games listen to.');
    }
    // 3. The same for the voice.
    const voice = step('Your voice');
    if (s.micMuted) voice('bad', 'Your microphone is muted in Soundboard.', ['Unmute', () => setSetting('micMuted', false)]);
    else if (!engine.micStream) voice('bad', 'No microphone could be opened. Check that Windows allows desktop apps to use it.');
    else {
      voice('busy', 'Say something out loud…');
      let mic = 0, out = 0;
      for (let i = 0, talked = 0; i < 160 && talked < 14; i++) { await wait(50); const m = engine.peak(engine.micMeter); mic = Math.max(mic, m); out = Math.max(out, ear.level()); if (m > 0.03) talked++; }
      const name = (engine.micLabel ?? 'Your microphone').replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/, '');
      if (mic < 0.004) voice('bad', `${name} is silent. Check its mute switch, or choose another one under “All microphone settings”.`);
      else if (mic < 0.03) voice('warn', `${name} works, but you didn’t speak or it’s very quiet.`);
      else if (out < mic * 0.05) voice('bad', 'You were heard, but it didn’t reach the virtual microphone. Turn Game mic off and on.');
      else voice('good', `${name} came through clearly.`);
    }
  } catch (e) {
    const s = hearing.steps.at(-1);
    if (s?.state === 'busy') Object.assign(s, { state: 'bad', detail: `The check stopped: ${e.message}` });
  } finally {
    ear?.close();
    const bad = hearing.steps.filter((s) => s.state === 'bad').length, warn = hearing.steps.some((s) => s.state === 'warn');
    hearing.verdict = bad ? 'Not yet. Fix what’s marked below, then check again.' : warn ? 'Yes, but it could be better.' : 'Yes. Everything on this computer works.';
    hearing.running = false;
    show();
  }
}
