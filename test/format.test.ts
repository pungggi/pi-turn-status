import { describe, expect, it } from "vitest";
import { formatDuration, formatStatus } from "../src/format.js";
import type { TurnSnapshot } from "../src/status.js";

function snapshot(overrides: Partial<TurnSnapshot> = {}): TurnSnapshot {
	return { phase: "thinking", toolName: undefined, toolCount: 0, turnMs: 0, phaseMs: 0, ...overrides };
}

describe("formatDuration", () => {
	it("shows tenths below ten seconds", () => {
		expect(formatDuration(0)).toBe("0.0s");
		expect(formatDuration(750)).toBe("0.7s");
		expect(formatDuration(9_940)).toBe("9.9s");
	});

	it("shows whole seconds from ten seconds up to a minute", () => {
		expect(formatDuration(10_000)).toBe("10s");
		expect(formatDuration(59_400)).toBe("59s");
	});

	it("shows minutes and seconds up to an hour", () => {
		expect(formatDuration(61_000)).toBe("1m 1s");
		expect(formatDuration(120_000)).toBe("2m");
	});

	it("shows hours and minutes beyond", () => {
		expect(formatDuration(3_661_000)).toBe("1h 1m");
		expect(formatDuration(7_200_000)).toBe("2h");
	});
});

describe("formatStatus", () => {
	it("names the thinking phase with both durations", () => {
		expect(formatStatus(snapshot({ phaseMs: 700, turnMs: 700 }))).toBe("Thinking 0.7s (turn 0.7s)");
	});

	it("names the streaming phase", () => {
		expect(formatStatus(snapshot({ phase: "streaming", phaseMs: 14_000, turnMs: 63_000 }))).toBe(
			"Streaming 14s (turn 1m 3s)",
		);
	});

	it("names the running tool", () => {
		expect(
			formatStatus(snapshot({ phase: "tool", toolName: "bash", toolCount: 1, phaseMs: 31_000, turnMs: 130_000 })),
		).toBe("Running bash 31s (turn 2m 10s)");
	});

	it("adds the number of further parallel tools", () => {
		expect(formatStatus(snapshot({ phase: "tool", toolName: "read", toolCount: 3 }))).toBe(
			"Running read +2 0.0s (turn 0.0s)",
		);
	});

	it("falls back to the bare phase label without a tool name", () => {
		expect(formatStatus(snapshot({ phase: "tool", toolName: undefined }))).toBe("Running 0.0s (turn 0.0s)");
	});

	it("names the phases around the reply", () => {
		expect(formatStatus(snapshot({ phase: "compacting", phaseMs: 5_000, turnMs: 62_000 }))).toBe(
			"Compacting 5.0s (turn 1m 2s)",
		);
		expect(formatStatus(snapshot({ phase: "retrying", phaseMs: 1_000, turnMs: 45_000 }))).toBe(
			"Retrying 1.0s (turn 45s)",
		);
		expect(formatStatus(snapshot({ phase: "settling", phaseMs: 300, turnMs: 12_000 }))).toBe(
			"Finishing 0.3s (turn 12s)",
		);
	});
});
