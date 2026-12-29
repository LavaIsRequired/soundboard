# Soundboard

Double-click `Soundboard.exe` to run it. Nothing needs installing.

Press F1 in the app for keyboard shortcuts.

Your sounds and settings live in `%APPDATA%\Soundboard`, not in this folder. Use Settings, Data, Save backup to move them.

## Working on the code

- `npm install`, then `npm start` runs the app from source
- `npm run web` serves the interface at http://localhost:5178 (no Game mic or global hotkeys)
- `npm run icon` redraws the icon from `build/icon.svg`
- `npm run build` makes a new `Soundboard.exe`

| Where | What |
| --- | --- |
| `src/js/engine.js` | Playback, routing, rendering to WAV |
| `src/js/effects.js`, `worklets.js`, `presets.js` | Effects and presets |
| `src/js/state.js`, `io.js` | Storage, profiles, configs, import and export |
| `src/js/history.js` | Undo and redo, by comparing snapshots |
| `src/js/ui/fxview.js`, `look.js` | Live effect graphs, pad symbols and pictures |
| `src/js/ui/` | Board, editor, effect rack, pages |
| `src/js/ui/components.js`, `motion.js` | Drop-downs, sliders, dialogs, tooltips and animations |
| `electron/updater.js`, `src/js/update.js` | Offers a newer build from `updates/`, swaps it in and reopens |
| `electron/game-mic.js`, `audio-devices.ps1` | Switches the Windows default microphone and back, and keeps it there while Game mic is on |
| `src/js/voice-shape.js`, `shape-worklet.js` | Optional voice shaping for games with strict noise filters |
