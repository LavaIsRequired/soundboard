# Releases

## The release line

Versions follow [Semantic Versioning](https://semver.org):

| Part | When it goes up | Example |
| --- | --- | --- |
| Patch | Fixes and small improvements | 1.6.2 → 1.6.3 |
| Minor | New features. Old sounds, settings and backups still work | 1.6.3 → 1.7.0 |
| Major | Something people rely on is removed or changed | 1.7.0 → 2.0.0 |

`main` is always ready to release. Each release is a tag such as `v1.6.3` on `main`, and only the newest one gets fixes.

## Making one

1. In `CHANGELOG.md`, move the **Unreleased** lines under the new version and date.
2. Run `npm version 1.7.0 --no-git-tag-version`, commit both files and the changelog, and push.
3. Run `npm run release`. It checks everything, runs the tests, builds and signs the files, and makes the tag. It also copies them to `updates`, where a copy of the app run from this folder looks first. Add `-- --no-post` to skip that.
4. Push the tag, then open the address it prints and attach the three files from `release`, with their names unchanged.
5. Publish it as the **latest** release, never as a pre-release. Copies of the app look at the latest release only.

GitHub then downloads the published files and checks their signature, sizes and hashes. If **Release check** fails, fix the release straight away: copies of the app will refuse it, but new downloads may be affected.

## The signing key

Releases are signed with `.soundboard/update-key.pem` in the maintainer’s user folder. Never commit it or share it, and keep a spare: without it, copies already out there can’t be updated.

If you publish your own version of the app, change `updateFeed` in `package.json` to your address, empty `updateKey`, and run `npm run key` to make your own key.
