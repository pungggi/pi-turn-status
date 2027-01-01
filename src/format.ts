/**
 * Turns a `TurnSnapshot` into the text of the status line.
 *
 * Kept apart from the state machine so the wording and the duration format can be
 * checked without a terminal.
 */

import type { TurnSnapshot } from "./status.ts";

const PHASE_LABEL: Record<TurnSnapshot["phase"], string> = {
	thinking: "Thinking",
	streaming: "Streaming",
	tool: "Running",
	retrying: "Retrying",
	compacting: "Compacting",
	settling: "Finishing",
};

/** `750` -> `"0.7s"`, `59_400` -> `"59s"`, `61_000` -> `"1m 1s"`, `3_661_000` -> `"1h 1m"`. Truncates, never rounds up. */
export function formatDuration(ms: number): string {
	const totalSeconds = Math.floor(ms / 1000);
	if (totalSeconds < 10) {
		// Floor to tenths, then print exactly one decimal: a timer that shows 0.8s at 0.75s jumps ahead of the real time.
		return `${(Math.floor(ms / 100) / 10).toFixed(1)}s`;
	}
	if (totalSeconds < 60) return `${totalSeconds}s`;
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	if (minutes < 60) return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
	const hours = Math.floor(minutes / 60);
	const restMinutes = minutes % 60;
	return restMinutes === 0 ? `${hours}h` : `${hours}h ${restMinutes}m`;
}

/**
 * The status text for a running turn, for example
 * `"Running bash 12s (turn 1m 3s)"` or `"Thinking 0.7s (turn 0.7s)"`.
 */
export function formatStatus(snapshot: TurnSnapshot): string {
	const label =
		snapshot.phase === "tool" && snapshot.toolName !== undefined
			? `${PHASE_LABEL.tool} ${snapshot.toolName}`
			: PHASE_LABEL[snapshot.phase];
	const parallel = snapshot.toolCount > 1 ? ` +${snapshot.toolCount - 1}` : "";
	return `${label}${parallel} ${formatDuration(snapshot.phaseMs)} (turn ${formatDuration(snapshot.turnMs)})`;
}
