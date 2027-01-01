# pi-turn-status

A pi extension that replaces the built-in `Working` spinner with a status line. The line shows **what pi is doing** and **how long it has been doing it**.

```
⠸ Thinking 2.1s (turn 2.1s)
⠸ Streaming 14s (turn 1m 3s)
⠸ Running bash 31s (turn 2m 10s)
⠸ Compacting 5s (turn 1m 2s)
⠸ Retrying 1.0s (turn 45s)
⠸ Finishing 0.3s (turn 12s)
```

## Why

The default spinner shows the same `Working` text whether the model is thinking, streaming, or a tool is running. That makes it hard to tell a slow provider from a long `npm install`.

This extension splits the status into phases and adds a clock. You see at a glance whether waiting is worth it, and which step takes the time.

The line also stays up while pi retries, compacts or finishes extension work after the reply. Before, that time looked like idle time.

## What it shows

- **Phase**: `Thinking` (waiting for the model), `Streaming` (text or reasoning arrives), `Running <tool>` (a tool executes), `Compacting` (pi summarizes the context), `Retrying` (a failed request waits for the next attempt) or `Finishing` (the reply is done, pi settles).
- **Phase time**: how long the current phase has lasted. Restarts on every phase change.
- **Turn time**: how long the whole run has lasted since the prompt, across all of its LLM responses, tool calls, retries and compactions.
- **Parallel tools**: `Running grep +1` means two tools run at once.
- **Color**: while the model works, spinner and text take the color of the editor border, which pi picks by thinking level. For example gray for `off` and red for `max` in the dark theme.
- **Strength**: `Thinking` shows the color at full strength, `Streaming` faint, because the answer is already on screen. Tools, compaction and finishing keep the neutral look: accent spinner, muted text.
- **Warning**: `Retrying` shows spinner and text in the warning color of the theme.

Times are truncated, never rounded up. Below ten seconds the line shows tenths, so `0.7s` never appears at `0.75s`.

## Install

```bash
pi install npm:pi-turn-status
```

Or from a local checkout, in `~/.pi/agent/settings.json`:

```json
{
  "packages": ["C:/Users/Alessandro/source/pi/packages/pi-turn-status"]
}
```

Then restart pi or run `/reload`.

## How it works

- **Pi's loader row is hidden** with `setWorkingVisible(false)`.
- **A widget above the editor** replaces it. The widget is a single `Text` line.
- **A pure state machine** (`src/status.ts`) maps pi's agent events to phases. It has no dependency on pi or the terminal, so it is fully unit-tested.
- **A 100 ms timer** only asks the TUI to re-render. The durations are computed at render time from an injectable clock.
- **The thinking-level color** comes from the theme, with the same call pi makes for the editor border (`getThinkingBorderColor`). It is used in the two phases that wait on the model. The other phases keep the accent spinner and muted text, because the thinking level says nothing about them. The level is read on every render, so the line follows `/model`, the thinking keybinding and other extensions that change the level.
- **The line lives from the first turn to `agent_settled`**. After the reply, pi may retry, compact or run extension hooks. The line stays and names that state.
- **A retry is inferred**. pi sends no event for it. When a run ends on an error and pi has not settled half a second later, the line says `Retrying`. pi's retry delays start at 2 s.
- **Compaction** comes from `session_before_compact` and `session_compact` or `session_compact_failed`. Outside a run, for example after `/compact`, pi's own line shows it and this line stays hidden.
- **Pi's own lines stay**. This extension hides only the `Working` loader. While pi retries or compacts, its own line stands above this one, with the attempt, the countdown and the Esc hint.
- **Faint streaming** uses the terminal attribute `dim` (SGR 2), the same one pi uses for faint theme tokens. The terminal blends the color toward the background.
- **Older pi without those theme methods** gets the previous look: an accent spinner and muted text. Without `style`, streaming looks like thinking.

Nested tool calls (for example from a `codemode` script) are ignored. They are shown inside their parent's row by pi itself.

## Limits

- **`Thinking` means "pi waits for the model"**, not "the model is computing". A hung request and a long deliberation look the same. The extension cannot see network activity.
- **TUI mode only**. In RPC, JSON and print mode the extension does nothing.
- **Light themes show thinking `off` faintly**. The `off` color of the light theme is a light gray, made for a border, and the status text inherits it. In the dark theme the same level stays readable.
- **A terminal without faint text** shows `Streaming` like `Thinking`. Both then have the same color.
- **`Retrying` is an educated guess**. A failed run that is not settled after half a second counts as a retry. If extension hooks after a failed run take longer than that, the line says `Retrying` while pi only finishes. A retry delay below half a second shows `Finishing` instead.

## Development

```bash
npm install --ignore-scripts
npm run check     # typecheck + tests
```

## Release

Tag-driven via GitHub Actions. See [docs/PUBLISHING.md](docs/PUBLISHING.md) and the release recipe in the repository root `AGENTS.md`.

## License

MIT
