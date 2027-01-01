import { describe, expect, it } from "vitest";
import { createTurnStatus, RETRY_GRACE_MS } from "../src/status.js";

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

	it("starts the clock with the first turn, in the thinking phase", () => {
		const status = createTurnStatus();
		status.turnStart(1_000);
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
		status.turnStart(1_000);
		status.streaming(4_000);
		expect(snapshotAt(status, 4_500)).toEqual({
			phase: "streaming",
			toolName: undefined,
			toolCount: 0,
			turnMs: 3_500,
			phaseMs: 500,
		});
	});

	it("keeps the clock across the turns of one run and returns to thinking", () => {
		const status = createTurnStatus();
		status.turnStart(0);
		status.streaming(500);
		// pi sends `turn_start` for every LLM response: the next step after a tool call.
		status.turnStart(5_000);
		const snapshot = snapshotAt(status, 5_500);
		expect(snapshot.phase).toBe("thinking");
		expect(snapshot.phaseMs).toBe(500);
		// The run did not start over, so its time does not either.
		expect(snapshot.turnMs).toBe(5_500);
	});

	it("restarts the clock only for the next run", () => {
		const status = createTurnStatus();
		status.turnStart(0);
		status.toolStarted("a", "bash", 0);
		status.runEnded(3_000);
		expect(status.snapshot(2_999)).toBeDefined();
		status.end();
		expect(status.snapshot(9_999)).toBeUndefined();
		status.turnStart(10_000);
		expect(snapshotAt(status, 10_500)).toEqual({
			phase: "thinking",
			toolName: undefined,
			toolCount: 0,
			turnMs: 500,
			phaseMs: 500,
		});
	});

	it("enters the tool phase with the tool name and counts parallel tools", () => {
		const status = createTurnStatus();
		status.turnStart(0);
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
		status.turnStart(0);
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
		status.turnStart(0);
		status.toolStarted("a", "bash", 0);
		status.toolStarted("b", "read", 0);
		status.toolEnded("b", 0);
		expect(snapshotAt(status, 0).toolName).toBe("bash");
	});

	it("ignores stream content that arrives while a tool runs", () => {
		const status = createTurnStatus();
		status.turnStart(0);
		status.toolStarted("a", "bash", 1_000);
		status.streaming(2_000);
		const snapshot = snapshotAt(status, 2_000);
		expect(snapshot.phase).toBe("tool");
		expect(snapshot.phaseMs).toBe(1_000);
	});

	it("ignores events that arrive while idle", () => {
		const status = createTurnStatus();
		status.streaming(0);
		status.responseEnded(true);
		status.toolStarted("a", "bash", 0);
		status.toolEnded("a", 0);
		status.compactionStarted(0);
		status.compactionEnded(0);
		status.runEnded(0);
		expect(status.snapshot(0)).toBeUndefined();
	});

	describe("the end of a run", () => {
		it("shows settling after the run ends and keeps the clock", () => {
			const status = createTurnStatus();
			status.turnStart(0);
			status.toolStarted("a", "bash", 1_000);
			status.runEnded(4_000);
			// Tools cannot outlive the run.
			expect(snapshotAt(status, 4_300)).toEqual({
				phase: "settling",
				toolName: undefined,
				toolCount: 0,
				turnMs: 4_300,
				phaseMs: 300,
			});
		});

		it("calls it a retry only after the grace period, and only for a failed run", () => {
			const status = createTurnStatus();
			status.turnStart(0);
			status.responseEnded(true);
			status.runEnded(4_000);
			// pi settles a run that will not retry within moments. Give it that time.
			expect(snapshotAt(status, 4_000 + RETRY_GRACE_MS - 1).phase).toBe("settling");
			const retry = snapshotAt(status, 4_000 + RETRY_GRACE_MS);
			expect(retry.phase).toBe("retrying");
			// The retry time counts from the end of the run, not from the label change.
			expect(retry.phaseMs).toBe(RETRY_GRACE_MS);
		});

		it("never calls a clean run a retry", () => {
			const status = createTurnStatus();
			status.turnStart(0);
			status.responseEnded(false);
			status.runEnded(4_000);
			expect(snapshotAt(status, 400_000).phase).toBe("settling");
		});

		it("forgets the error when the next turn starts", () => {
			const status = createTurnStatus();
			status.turnStart(0);
			status.responseEnded(true);
			status.runEnded(1_000);
			status.turnStart(2_000);
			status.responseEnded(false);
			status.runEnded(3_000);
			expect(snapshotAt(status, 300_000).phase).toBe("settling");
		});

		it("follows a retried run back into thinking with the same clock", () => {
			const status = createTurnStatus();
			status.turnStart(0);
			status.responseEnded(true);
			status.runEnded(1_000);
			status.turnStart(5_000);
			const snapshot = snapshotAt(status, 5_200);
			expect(snapshot.phase).toBe("thinking");
			expect(snapshot.phaseMs).toBe(200);
			expect(snapshot.turnMs).toBe(5_200);
		});
	});

	describe("compaction", () => {
		it("reports compacting between its two events and returns to the phase before", () => {
			const status = createTurnStatus();
			status.turnStart(0);
			status.streaming(1_000);
			status.compactionStarted(3_000);
			expect(snapshotAt(status, 3_500)).toMatchObject({ phase: "compacting", phaseMs: 500, turnMs: 3_500 });
			status.compactionEnded(6_000);
			// The streaming clock kept running under the compaction.
			expect(snapshotAt(status, 6_500)).toMatchObject({ phase: "streaming", phaseMs: 5_500, turnMs: 6_500 });
		});

		it("returns to the tool phase and its tools", () => {
			const status = createTurnStatus();
			status.turnStart(0);
			status.toolStarted("a", "bash", 500);
			status.compactionStarted(2_000);
			status.compactionEnded(4_000);
			expect(snapshotAt(status, 4_000)).toMatchObject({
				phase: "tool",
				toolName: "bash",
				toolCount: 1,
				phaseMs: 3_500,
			});
		});

		it("returns to settling after a compaction that followed the end of a run", () => {
			const status = createTurnStatus();
			status.turnStart(0);
			status.runEnded(2_000);
			status.compactionStarted(2_500);
			status.compactionEnded(7_000);
			expect(snapshotAt(status, 7_000)).toMatchObject({ phase: "settling", phaseMs: 5_000 });
		});

		it("keeps a failed run retryable through an overflow compaction", () => {
			const status = createTurnStatus();
			status.turnStart(0);
			status.responseEnded(true);
			status.runEnded(2_000);
			status.compactionStarted(2_100);
			expect(snapshotAt(status, 2_600).phase).toBe("compacting");
			status.compactionEnded(9_000);
			expect(snapshotAt(status, 9_000).phase).toBe("retrying");
		});

		it("ignores the end of a compaction that did not start while the run was active", () => {
			const status = createTurnStatus();
			status.turnStart(0);
			status.compactionEnded(1_000);
			expect(snapshotAt(status, 1_000)).toMatchObject({ phase: "thinking", phaseMs: 1_000 });
		});

		it("settles under a compaction that outlives the run", () => {
			const status = createTurnStatus();
			status.turnStart(0);
			status.compactionStarted(1_000);
			status.runEnded(2_000);
			expect(snapshotAt(status, 2_500).phase).toBe("compacting");
			status.compactionEnded(3_000);
			expect(snapshotAt(status, 3_000).phase).toBe("settling");
		});
	});
});
