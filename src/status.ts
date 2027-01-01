/**
 * Phase state of one agent run, as a pure state machine over pi's events.
 *
 * The extension translates pi events into calls on `TurnStatus`; this file knows
 * nothing about pi, terminals or timers, so every transition can be unit-tested.
 */

/**
 * What pi is doing right now. The first three phases are the reply itself. The others are what
 * pi does around a run: wait for the next attempt after an error, compact the context, settle
 * after the reply.
 */
export type Phase = "thinking" | "streaming" | "tool" | "retrying" | "compacting" | "settling";

/**
 * How long a run that stopped on an error must stay unfinished before the line calls it a retry.
 * pi sends no event for a retry. It waits and then starts the next attempt. Its retry delays
 * start at 2 s, while a run that will not retry settles in well under half a second.
 */
export const RETRY_GRACE_MS = 500;

/**
 * A snapshot of the run, taken at `now`. `phaseMs` is the time spent in the current phase,
 * `turnMs` the time since the run started, across all of its turns, retries and compactions.
 */
export interface TurnSnapshot {
	phase: Phase;
	/** Name of the most recently started running tool; only set while `phase` is `"tool"`. */
	toolName: string | undefined;
	/** Number of top-level tools running in parallel. */
	toolCount: number;
	turnMs: number;
	phaseMs: number;
}

export interface TurnStatus {
	/**
	 * A turn starts, which in pi means one LLM response. The first turn of a run starts the
	 * clock. A later one keeps it and returns to `"thinking"`.
	 */
	turnStart(now: number): void;
	/** The provider is sending content: switch `"thinking"` to `"streaming"`. */
	streaming(now: number): void;
	/** An assistant message was finalized. `errored` is whether it stopped on an error. */
	responseEnded(errored: boolean): void;
	/** A top-level tool started running. */
	toolStarted(toolCallId: string, toolName: string, now: number): void;
	/** A top-level tool finished. Back to `"thinking"` once none are left. */
	toolEnded(toolCallId: string, now: number): void;
	/** pi compacts the context. `snapshot` reports `"compacting"` until `compactionEnded`. */
	compactionStarted(now: number): void;
	compactionEnded(now: number): void;
	/**
	 * The agent run ended. pi decides now what follows: a retry, a compaction or settling.
	 * `snapshot` reports `"settling"`, and `"retrying"` when a failed run does not settle.
	 */
	runEnded(now: number): void;
	/** pi has settled or the session ends; `snapshot` returns undefined until the next `turnStart`. */
	end(): void;
	snapshot(now: number): TurnSnapshot | undefined;
}

class RunningTurn {
	private readonly turnStartedAt: number;
	private phaseStartedAt: number;
	private phase: Phase = "thinking";
	private toolName: string | undefined;
	private readonly runningTools = new Map<string, string>();
	/** The last assistant message stopped on an error. A retry may follow when the run ends. */
	private errored = false;
	/** The phase to return to when the compaction ends. */
	private beforeCompaction: { phase: Phase; startedAt: number } | undefined;

	constructor(now: number) {
		this.turnStartedAt = now;
		this.phaseStartedAt = now;
	}

	/** Another LLM response begins in the same run. Tools are done, the model is next. */
	nextTurn(now: number): void {
		this.errored = false;
		this.runningTools.clear();
		this.toolName = undefined;
		this.beforeCompaction = undefined;
		this.enter("thinking", now);
	}

	responseEnded(errored: boolean): void {
		this.errored = errored;
	}

	streaming(now: number): void {
		// Content that arrives while a tool runs (a late stream event) must not end the tool phase.
		if (this.phase !== "thinking") return;
		this.enter("streaming", now);
	}

	toolStarted(toolCallId: string, toolName: string, now: number): void {
		this.runningTools.set(toolCallId, toolName);
		// The first tool switches the phase; later ones run in parallel under the same phase.
		if (this.phase !== "tool") this.enter("tool", now);
		this.toolName = toolName;
	}

	toolEnded(toolCallId: string, now: number): void {
		this.runningTools.delete(toolCallId);
		if (this.runningTools.size === 0) {
			this.toolName = undefined;
			this.enter("thinking", now);
			return;
		}
		if (this.toolName === undefined || !this.isRunning(this.toolName)) {
			this.toolName = this.runningTools.values().next().value;
		}
	}

	compactionStarted(now: number): void {
		this.beforeCompaction = { phase: this.phase, startedAt: this.phaseStartedAt };
		this.enter("compacting", now);
	}

	compactionEnded(now: number): void {
		const before = this.beforeCompaction;
		this.beforeCompaction = undefined;
		if (this.phase !== "compacting" || !before) return;
		// The clock of that phase kept running, so its time does not restart after the compaction.
		this.phase = before.phase;
		this.phaseStartedAt = before.startedAt;
	}

	runEnded(now: number): void {
		if (this.phase === "compacting") {
			// pi does not compact past the end of a run. If it did, settle once it is done.
			this.beforeCompaction = { phase: "settling", startedAt: now };
			return;
		}
		this.runningTools.clear();
		this.toolName = undefined;
		this.enter("settling", now);
	}

	snapshot(now: number): TurnSnapshot {
		return {
			phase: this.phaseAt(now),
			toolName: this.toolName,
			toolCount: this.runningTools.size,
			turnMs: Math.max(0, now - this.turnStartedAt),
			phaseMs: Math.max(0, now - this.phaseStartedAt),
		};
	}

	/** pi does not say that it retries. A failed run that is still unfinished after the grace period waits for the next attempt. */
	private phaseAt(now: number): Phase {
		if (this.phase === "settling" && this.errored && now - this.phaseStartedAt >= RETRY_GRACE_MS) {
			return "retrying";
		}
		return this.phase;
	}

	private isRunning(name: string): boolean {
		for (const running of this.runningTools.values()) {
			if (running === name) return true;
		}
		return false;
	}

	private enter(phase: Phase, now: number): void {
		this.phase = phase;
		this.phaseStartedAt = now;
	}
}

export function createTurnStatus(): TurnStatus {
	let current: RunningTurn | undefined;
	return {
		turnStart(now) {
			// pi sends `turn_start` for every LLM response of a run. Only the first one starts the clock.
			if (current) current.nextTurn(now);
			else current = new RunningTurn(now);
		},
		streaming(now) {
			current?.streaming(now);
		},
		responseEnded(errored) {
			current?.responseEnded(errored);
		},
		toolStarted(toolCallId, toolName, now) {
			current?.toolStarted(toolCallId, toolName, now);
		},
		toolEnded(toolCallId, now) {
			current?.toolEnded(toolCallId, now);
		},
		compactionStarted(now) {
			current?.compactionStarted(now);
		},
		compactionEnded(now) {
			current?.compactionEnded(now);
		},
		runEnded(now) {
			current?.runEnded(now);
		},
		end() {
			current = undefined;
		},
		snapshot(now) {
			return current?.snapshot(now);
		},
	};
}
