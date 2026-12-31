# Changelog

What people using the app will notice. Versions follow [Semantic Versioning](https://semver.org).

## [Unreleased]

## [1.6.3] - 2026-12-31

### Added

- **Search memes in the Studio**, from its Add sound menu.
- Import presets from the Effects page.

### Changed

- With more than three other profiles, Copy to and Move to open a list of all of them.
- Escape ends Arrange, and so does leaving the board.
- The interface makes better use of small windows with large text.

### Fixed

- Undo on a message works after you switch to another profile.
- A click outside no longer throws away a recording or typed speech, and Escape asks first.
- Sounds can be dragged to the last place.
- Hear original always plays the original, and is lit only while you hear it.
- Deleting a config also unlinks it from the profiles that used it.
- Settings search finds backups, reset and erase.
- The arrow keys move straight up and down in the symbol picker.
- Two sounds no longer show the same number key.
- A category can be removed from several sounds at once.
- Damaged files are explained in plain words, and change nothing.
- In Arrange, the arrow keys move a sound past the next one you can see, even while you search.
- Lengths over an hour show the hours.
- Opening a sound in the Studio again gives the new project its own name.

## [1.6.2] - 2026-12-29

### Added

- **Search memes:** find sounds on SoundButtons, Instantsfun and SoundBible, hear them, and add them without leaving the app.

### Removed

- **Load starter sounds.** Ones already on a board stay there.

## [1.6.1] - 2026-12-29

First public release.

### Added

- Updates now come from GitHub, so every copy keeps itself up to date.

## [1.6.0] - 2026-12-29

### Added

- **The Studio:** a page for building sounds on several tracks. Move, trim, split and crossfade clips, draw volume curves, add effects to each track, snap to a beat, and record straight onto a track.
- Save a Studio project as a pad, update that pad later, or export it as a WAV file.
- **Open in Studio** in the menu of every pad.
- Studio projects are part of backups.

## [1.5.0] - 2026-12-29

### Added

- An installer, beside the version that runs by itself.
- Signed updates that install themselves.
- Automatic backups.
- Add sounds from videos, by recording, or by typing something to say.
- A “Will they hear me?” check for Game mic.
- Hotkeys that work in other apps without taking the keys away from them.

### Changed

- Fewer settings: 23 choices that had one good answer now simply use it.

## [1.4.1] - 2026-12-29

The oldest version whose source was kept: boards, profiles and configs, the sound editor and its effects, Game mic, the voice changer, themes and undo.

[Unreleased]: https://github.com/LavaIsRequired/soundboard/compare/v1.6.3...HEAD
[1.6.3]: https://github.com/LavaIsRequired/soundboard/compare/v1.6.2...v1.6.3
[1.6.2]: https://github.com/LavaIsRequired/soundboard/compare/v1.6.1...v1.6.2
[1.6.1]: https://github.com/LavaIsRequired/soundboard/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/LavaIsRequired/soundboard/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/LavaIsRequired/soundboard/compare/v1.4.1...v1.5.0
[1.4.1]: https://github.com/LavaIsRequired/soundboard/tree/v1.4.1
