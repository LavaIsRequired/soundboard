# Contributing

Bug reports, ideas and code are all welcome. For a large change, [open an issue](https://github.com/LavaIsRequired/soundboard/issues/new/choose) first so nobody does work that can’t be merged.

## Set up

You need Windows and Node.js 24 or newer.

| Command | What it does |
| --- | --- |
| `npm install` | Gets everything the project needs |
| `npm start` | Runs the app from source |
| `npm test` | Runs the automatic tests |
| `npm run web` | Serves the interface at http://localhost:5178, without Game mic or hotkeys in other apps |
| `npm run icon` | Redraws the icon from `build/icon.svg` |

A copy run from source uses the same data folder as an installed one. To keep your own sounds safe, set `SOUNDBOARD_DATA` to an empty folder first.

## Where things are

| Where | What |
| --- | --- |
| `src/js/engine.js` | Playback, routing, rendering to WAV |
| `src/js/effects.js`, `worklets.js`, `presets.js` | Effects and presets |
| `src/js/state.js`, `io.js` | Storage, profiles, configs, import and export |
| `src/js/studio.js`, `ui/studio.js` | The Studio: tracks, clips, live playback, mixing down, and its page |
| `src/js/history.js` | Undo and redo, by comparing snapshots |
| `src/js/ui/` | Board, editor, effect rack, pages |
| `src/js/ui/components.js`, `motion.js` | Drop-downs, sliders, dialogs, tooltips and animations |
| `src/js/ui/fxview.js`, `look.js` | Live effect graphs, pad symbols and pictures |
| `src/js/ui/add.js`, `electron/speech.js` | Recording, and typing something to say |
| `src/js/ui/memes.js`, `electron/memes.js` | Searching meme sites, and what each site needs |
| `src/js/hearing.js` | The “Will they hear me?” check |
| `src/js/voice-shape.js`, `shape-worklet.js` | Optional voice shaping for games with strict noise filters |
| `src/js/backup.js`, `electron/backups.js` | Automatic backups |
| `src/js/update.js`, `electron/updater.js` | Finds, checks and installs new versions |
| `electron/game-mic.js`, `audio-devices.ps1` | Switches the Windows default microphone and back |
| `electron/keys.js` | Hears hotkeys in other apps without taking the keys |

## What fits

- **No frameworks.** The interface is plain JavaScript modules, CSS and Web Audio.
- **Settings are a last resort.** If one choice is right for nearly everyone, make it the only one.
- **Everything works from the keyboard** and reads well in all six themes, including high contrast.
- **Animations are short and quiet**, and stop when motion is turned off.
- **Words are plain.** Say what a control does, in as few words as you can.
- **Nothing is behind a payment**, and nothing about the user is collected.

## Pull requests

1. Branch from `main` and keep each pull request to one change.
2. Add a test in `test/` when the change can be tested without a window.
3. Run `npm test`, and try the change in the app.
4. Add a line under **Unreleased** in `CHANGELOG.md` if people will notice it.

Contributions are shared under the project’s license, GPL-3.0. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).
