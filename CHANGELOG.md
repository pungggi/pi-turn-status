# Changelog

All notable changes to `pi-turn-status`. Versions are tag-driven: pushing `vX.Y.Z` triggers CI to publish with OIDC + provenance. Date format: YYYY-MM-DD.

This file ships in the npm tarball on purpose: pi ≥ 1.5.0 reads it after an update and shows entries newer than the last seen version under "Extension Updates" (one line per package when the user turns on `collapseChangelog`).

## [Unreleased]

### Added

- Nothing yet.

## 0.1.1 - 2026-12-31

### Changed

- First release published through GitHub Actions with npm provenance. This validates the Trusted Publisher configured on npm, so later versions publish by pushing a `vX.Y.Z` tag. No code change.

## 0.1.0 - 2026-12-31

### Added

- Replace pi's `Working` spinner with a status line above the editor.
- Show the current phase: `Thinking`, `Streaming`, or `Running <tool>`.
- Show the time elapsed in the current phase and in the whole turn, per turn.
- Count parallel tools (`Running grep +1`).
