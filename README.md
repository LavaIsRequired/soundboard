<div align="center">

<img src="build/icon.png" width="96" alt="">

# Soundboard

A free, open-source soundboard for Windows, made entirely out of spite of "freemium" ones.

[![Checks](https://github.com/LavaIsRequired/soundboard/actions/workflows/checks.yml/badge.svg)](https://github.com/LavaIsRequired/soundboard/actions/workflows/checks.yml)
[![Latest release](https://img.shields.io/github/v/release/LavaIsRequired/soundboard)](https://github.com/LavaIsRequired/soundboard/releases/latest)
[![License: GPL v3](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)

**[Download](https://github.com/LavaIsRequired/soundboard/releases/latest)** · [What’s new](CHANGELOG.md) · [Report a problem](https://github.com/LavaIsRequired/soundboard/issues/new/choose) · [Contribute](CONTRIBUTING.md)

</div>

![The board, with eight sounds](docs/images/board.png)

No account, no ads, no paid tier and nothing locked.

## What it does

- **Plays through your microphone.** Turn on Game mic and leave your game’s input on Default. It uses a virtual microphone, and can install one for you if you have none.
- **Edits every sound.** Trim, fade, reverse, change speed, and stack 19 effects such as bass boost, echo, pitch shift, robot and warp, with graphs that show what each one does.
- **Changes your voice** live, from a deep voice to a walkie-talkie.
- **Builds new sounds in the Studio.** Layer, cut and crossfade clips on several tracks, draw volume curves, snap to a beat, record, and save the result as a pad.
- **Finds meme sounds.** Search three sound sites, listen, and add what you like, all inside the app.
- **Takes sound from anywhere.** Audio files, videos, your microphone, or typed text read aloud.
- **Stays out of the way.** Hotkeys work inside games, and profiles and configs switch everything at once.
- **Looks after your work.** Undo, automatic backups, and signed updates that install themselves.
- **Fits you.** Six themes including high contrast, full keyboard use, adjustable text size and motion.

| The editor | The Studio | Meme search |
| --- | --- | --- |
| ![Editing a sound](docs/images/effects.png) | ![Mixing clips on three tracks](docs/images/studio.png) | ![Search results from a sound site](docs/images/memes.png) |

## Install

Get one of these from the [latest release](https://github.com/LavaIsRequired/soundboard/releases/latest). They have the same features and share the same sounds and settings.

- **`Soundboard-Setup.exe`** installs it, adds shortcuts and opens fastest. No administrator rights needed.
- **`Soundboard.exe`** runs by itself with nothing to install.

It needs 64-bit Windows 10 or 11. Windows may warn you that the publisher is unknown, because the app has no paid code-signing certificate. Choose **More info**, then **Run anyway**, if you got it from this page.

Press F1 in the app for keyboard shortcuts. The Studio page has its own list.

## Your data

Sounds and settings live in `%APPDATA%\Soundboard` on your computer, and automatic backups are in its `Backups` folder. To move to another computer, use **Settings, Data, Save backup**.

There is no tracking. The app goes online for three things: checking this repository for updates, searching the sound site you pick when you open **Search memes**, and downloading the [VB-CABLE](https://vb-audio.com/Cable/) virtual microphone from its maker, only if you ask it to. VB-CABLE is a separate product with its own license.

## Build it yourself

You need [Node.js](https://nodejs.org) 24 or newer.

```
git clone https://github.com/LavaIsRequired/soundboard.git
cd soundboard
npm install
npm start
```

[CONTRIBUTING.md](CONTRIBUTING.md) covers the tests and the code, and [docs/releasing.md](docs/releasing.md) covers releases.

## License

[GNU General Public License v3.0](LICENSE). You may use, change and share it. If you share a changed version, share its source under the same license.
