# Changelog

All notable changes to `pi-turn-status`. Versions are tag-driven: pushing `vX.Y.Z` triggers CI to publish with OIDC + provenance. Date format: YYYY-MM-DD.

This file ships in the npm tarball on purpose: pi ≥ 1.5.0 reads it after an update and shows entries newer than the last seen version under "Extension Updates" (one line per package when the user turns on `collapseChangelog`).

## [Unreleased]

### Added

- Nothing yet.

## 0.2.2 - 2027-01-01

### Changed

- `Streaming` shows the thinking color faint, `Thinking` keeps it at full strength. The answer is already on screen while streaming, so the line steps back. A terminal without faint text shows both alike.

## 0.2.1 - 2027-01-01

### Fixed

- Only `Thinking` and `Streaming` take the thinking-level color. `Running <tool>` keeps the neutral look from before 0.2.0 (accent spinner, muted text), because the thinking level says nothing about a tool.

## 0.2.0 - 2027-01-01

### Changed

- The spinner and the status text now use the thinking-level color of the editor border instead of accent and muted. The color alone shows the thinking mode, as the border does. The level is read on every render, so the line follows `/model` and the thinking keybinding.
- A theme without `getThinkingBorderColor` (older pi) keeps the previous look: an accent spinner and muted text.

## 0.1.1 - 2026-12-31

### Changed

- First release published through GitHub Actions with npm provenance. This validates the Trusted Publisher configured on npm, so later versions publish by pushing a `vX.Y.Z` tag. No code change.

## 0.1.0 - 2026-12-31

### Added

- Replace pi's `Working` spinner with a status line above the editor.
- Show the current phase: `Thinking`, `Streaming`, or `Running <tool>`.
- Show the time elapsed in the current phase and in the whole turn, per turn.
- Count parallel tools (`Running grep +1`).
