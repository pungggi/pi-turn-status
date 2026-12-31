import { describe, expect, it } from "vitest";
import { createTurnStatus } from "../src/status.js";

function snapshotAt(status: ReturnType<typeof createTurnStatus>, now: number) {
	const snapshot = status.snapshot(now);
	if (!snapshot) throw new Error("expected a running turn");
	return snapshot;
}

describe("createTurnStatus", () => {
	it("is idle before the first turn and reports nothing", () => {
		const status = createTurnStatus();
		expect(status.snapshot(0)).toBeUndefined();
	});

	it("starts a turn in the thinking phase with both clocks at zero", () => {
		const status = createTurnStatus();
		status.start(1_000);
		expect(snapshotAt(status, 1_000)).toEqual({
			phase: "thinking",
			toolName: undefined,
			toolCount: 0,
			turnMs: 0,
			phaseMs: 0,
		});
	});

	it("measures thinking time until the provider streams and restarts the phase clock", () => {
		const status = createTurnStatus();
		status.start(1_000);
		status.streaming(4_000);
		expect(snapshotAt(status, 4_500)).toEqual({
			phase: "streaming",
			toolName: undefined,
			toolCount: 0,
			turnMs: 3_500,
			phaseMs: 500,
		});
	});

	it("enters the tool phase with the tool name and counts parallel tools", () => {
		const status = createTurnStatus();
		status.start(0);
		status.toolStarted("a", "bash", 2_000);
		status.toolStarted("b", "read", 3_000);
		const snapshot = snapshotAt(status, 4_000);
		expect(snapshot.phase).toBe("tool");
		expect(snapshot.toolName).toBe("read");
		expect(snapshot.toolCount).toBe(2);
		// The phase began with the first tool, not the second.
		expect(snapshot.phaseMs).toBe(2_000);
	});

	it("returns to thinking only after the last parallel tool ends", () => {
		const status = createTurnStatus();
		status.start(0);
		status.toolStarted("a", "bash", 0);
		status.toolStarted("b", "read", 0);
		status.toolEnded("a", 5_000);
		expect(snapshotAt(status, 5_000).phase).toBe("tool");
		status.toolEnded("b", 6_000);
		const snapshot = snapshotAt(status, 7_000);
		expect(snapshot.phase).toBe("thinking");
		expect(snapshot.toolName).toBeUndefined();
		expect(snapshot.toolCount).toBe(0);
		expect(snapshot.phaseMs).toBe(1_000);
	});

	it("keeps the name of a tool that still runs when the shown one ends", () => {
		const status = createTurnStatus();
		status.start(0);
		status.toolStarted("a", "bash", 0);
		status.toolStarted("b", "read", 0);
		status.toolEnded("b", 0);
		expect(snapshotAt(status, 0).toolName).toBe("bash");
	});

	it("ignores stream content that arrives while a tool runs", () => {
		const status = createTurnStatus();
		status.start(0);
		status.toolStarted("a", "bash", 1_000);
		status.streaming(2_000);
		const snapshot = snapshotAt(status, 2_000);
		expect(snapshot.phase).toBe("tool");
		expect(snapshot.phaseMs).toBe(1_000);
	});

	it("restarts the turn clock when a new turn starts", () => {
		const status = createTurnStatus();
		status.start(0);
		status.toolStarted("a", "bash", 0);
		status.end();
		expect(status.snapshot(999)).toBeUndefined();
		status.start(10_000);
		expect(snapshotAt(status, 10_500)).toEqual({
			phase: "thinking",
			toolName: undefined,
			toolCount: 0,
			turnMs: 500,
			phaseMs: 500,
		});
	});

	it("ignores events that arrive while idle", () => {
		const status = createTurnStatus();
		status.streaming(0);
		status.toolStarted("a", "bash", 0);
		status.toolEnded("a", 0);
		expect(status.snapshot(0)).toBeUndefined();
	});
});
