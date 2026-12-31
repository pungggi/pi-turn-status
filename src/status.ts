/**
 * Phase state of one agent turn, as a pure state machine over pi's agent events.
 *
 * The extension translates pi events into calls on `TurnStatus`; this file knows
 * nothing about pi, terminals or timers, so every transition can be unit-tested.
 */

/** What pi is doing right now. */
export type Phase = "thinking" | "streaming" | "tool";

/**
 * A snapshot of the turn, taken at `now`. `phaseMs` is the time spent in the current
 * phase, `turnMs` the time since the turn started.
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
	/** Begin a turn. Restarts the turn clock and enters `"thinking"`. */
	start(now: number): void;
	/** The provider is sending content: switch `"thinking"` to `"streaming"`. */
	streaming(now: number): void;
	/** A top-level tool started running. */
	toolStarted(toolCallId: string, toolName: string, now: number): void;
	/** A top-level tool finished. Back to `"thinking"` once none are left. */
	toolEnded(toolCallId: string, now: number): void;
	/** The turn is over; `snapshot` returns undefined until the next `start`. */
	end(): void;
	snapshot(now: number): TurnSnapshot | undefined;
}

class RunningTurn {
	private readonly turnStartedAt: number;
	private phaseStartedAt: number;
	private phase: Phase = "thinking";
	private toolName: string | undefined;
	private readonly runningTools = new Map<string, string>();

	constructor(now: number) {
		this.turnStartedAt = now;
		this.phaseStartedAt = now;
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

	snapshot(now: number): TurnSnapshot {
		return {
			phase: this.phase,
			toolName: this.toolName,
			toolCount: this.runningTools.size,
			turnMs: Math.max(0, now - this.turnStartedAt),
			phaseMs: Math.max(0, now - this.phaseStartedAt),
		};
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
		start(now) {
			current = new RunningTurn(now);
		},
		streaming(now) {
			current?.streaming(now);
		},
		toolStarted(toolCallId, toolName, now) {
			current?.toolStarted(toolCallId, toolName, now);
		},
		toolEnded(toolCallId, now) {
			current?.toolEnded(toolCallId, now);
		},
		end() {
			current = undefined;
		},
		snapshot(now) {
			return current?.snapshot(now);
		},
	};
}
