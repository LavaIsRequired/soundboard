# Security

Only the [latest release](https://github.com/LavaIsRequired/soundboard/releases/latest) gets fixes. The app updates itself, so most people already have it.

## Reporting a problem

Please don’t open a public issue. [Report it privately](https://github.com/LavaIsRequired/soundboard/security/advisories/new) and include the version, the steps, and what someone could do with it.

## How updates are protected

Every release has a `latest.json` with the size and SHA-256 of each download, signed with an Ed25519 key. The app holds the public half and refuses anything that doesn’t match. The private half is never in this repository or on its build servers, and each published release is checked again automatically.
