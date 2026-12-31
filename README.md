# pi-working-timer

A pi extension that replaces the built-in `Working` spinner with a status line. The line shows **what pi is doing** and **how long it has been doing it**.

```
⠸ Thinking 2.1s (turn 2.1s)
⠸ Streaming 14s (turn 1m 3s)
⠸ Running bash 31s (turn 2m 10s)
```

## Why

The default spinner shows the same `Working` text whether the model is thinking, streaming, or a tool is running. That makes it hard to tell a slow provider from a long `npm install`.

This extension splits the status into phases and adds a clock. You see at a glance whether waiting is worth it, and which step takes the time.

## What it shows

- **Phase**: `Thinking` (waiting for the model), `Streaming` (text or reasoning arrives), or `Running <tool>` (a tool executes).
- **Phase time**: how long the current phase has lasted. Restarts on every phase change.
- **Turn time**: how long the whole turn has lasted, across all phases and tool calls.
- **Parallel tools**: `Running grep +1` means two tools run at once.

Times are truncated, never rounded up. Below ten seconds the line shows tenths, so `0.7s` never appears at `0.75s`.

## Install

```bash
pi install npm:pi-working-timer
```

Or from a local checkout, in `~/.pi/agent/settings.json`:

```json
{
  "packages": ["C:/Users/Alessandro/source/pi/packages/pi-working-timer"]
}
```

Then restart pi or run `/reload`.

## How it works

- **Pi's loader row is hidden** with `setWorkingVisible(false)`.
- **A widget above the editor** replaces it. The widget is a single `Text` line.
- **A pure state machine** (`src/status.ts`) maps pi's agent events to phases. It has no dependency on pi or the terminal, so it is fully unit-tested.
- **A 100 ms timer** only asks the TUI to re-render. The durations are computed at render time from an injectable clock.

Nested tool calls (for example from a `codemode` script) are ignored. They are shown inside their parent's row by pi itself.

## Limits

- **`Thinking` means "pi waits for the model"**, not "the model is computing". A hung request and a long deliberation look the same. The extension cannot see network activity.
- **TUI mode only**. In RPC, JSON and print mode the extension does nothing.

## Development

```bash
npm install --ignore-scripts
npm run check     # typecheck + tests
```

## Release

Tag-driven via GitHub Actions. See [docs/PUBLISHING.md](docs/PUBLISHING.md) and the release recipe in the repository root `AGENTS.md`.

## License

MIT
