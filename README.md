# Soundboard

There are two versions with the same features, and they share the same sounds and settings:

- `Soundboard-Setup.exe` installs it for you (no administrator needed), adds shortcuts and opens fastest.
- `Soundboard.exe` runs by itself with nothing to install.

Press F1 in the app for keyboard shortcuts. The Studio page has its own list.

Your sounds and settings live in `%APPDATA%\Soundboard`, not in this folder. Automatic backups are in its `Backups` folder. Use Settings, Data, Save backup to move everything to another computer.

## Working on the code

- `npm install`, then `npm start` runs the app from source
- `npm run web` serves the interface at http://localhost:5178 (no Game mic or global hotkeys)
- `npm run icon` redraws the icon from `build/icon.svg`
- `npm run build` makes both versions and a signed `latest.json`, and puts them in `release`

## Releasing an update

1. Raise `version` in `package.json` and run `npm run build`.
2. Upload the three files in `release`, with those exact names, to the address in `updateFeed` in `package.json`.

Every copy checks that address every few hours, downloads the new version and installs it when it closes. People need no account. For GitHub Releases the address is `https://github.com/OWNER/REPO/releases/latest/download/`. The address is built into each copy, so set it before sharing the first one.

Updates are signed with the key in `.soundboard/update-key.pem` in your user folder. Never share it, and keep a spare: without it, copies already out there can't be updated.

| Where | What |
| --- | --- |
| `src/js/engine.js` | Playback, routing, rendering to WAV |
| `src/js/effects.js`, `worklets.js`, `presets.js` | Effects and presets |
| `src/js/state.js`, `io.js` | Storage, profiles, configs, import and export |
| `src/js/studio.js`, `ui/studio.js` | The Studio: tracks, clips, live playback, mixing down, and its page |
| `src/js/history.js` | Undo and redo, by comparing snapshots |
| `src/js/ui/fxview.js`, `look.js` | Live effect graphs, pad symbols and pictures |
| `src/js/ui/` | Board, editor, effect rack, pages |
| `src/js/ui/components.js`, `motion.js` | Drop-downs, sliders, dialogs, tooltips and animations |
| `electron/updater.js`, `src/js/update.js` | Finds, checks and installs new versions |
| `electron/keys.js` | Hears hotkeys in other apps without taking the keys |
| `electron/backups.js`, `src/js/backup.js` | Automatic backups |
| `electron/speech.js`, `src/js/ui/add.js` | Typing something to say, and recording |
| `src/js/hearing.js` | The “Will they hear me?” check |
| `electron/game-mic.js`, `audio-devices.ps1` | Switches the Windows default microphone and back, and keeps it there while Game mic is on |
| `src/js/voice-shape.js`, `shape-worklet.js` | Optional voice shaping for games with strict noise filters |
