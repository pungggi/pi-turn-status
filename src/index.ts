/**
 * pi-turn-status: replaces pi's "Working" spinner with a status line that shows the
 * current phase and the time elapsed in the run and in the current phase, for example:
 *
 *   ⠸ Thinking 2.1s (turn 2.1s)
 *   ⠸ Streaming 14s (turn 1m 3s)
 *   ⠸ Running bash 31s (turn 2m 10s)
 *   ⠸ Compacting 5s (turn 1m 2s)
 *   ⠸ Retrying 1.0s (turn 45s)
 *   ⠸ Finishing 0.3s (turn 12s)
 *
 * The line is a widget above the editor, driven by a pure state machine (src/status.ts)
 * and a 100 ms timer that only asks the TUI to re-render. Pi's own loader row is hidden.
 * The line lives from the first turn of a run until pi settles, so retries, compactions and
 * slow extension hooks at the end stay visible instead of looking like idle time.
 *
 * While the model works, spinner and text take the color of the editor border, which pi picks
 * by thinking level. `Thinking` shows it at full strength, `Streaming` faint, because the
 * answer is already on screen. The rest is pi's own work and keeps the neutral look; only
 * `Retrying` warns.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type Component, type TUI, Text } from "@earendil-works/pi-tui";
import { formatStatus } from "./format.js";
import { createTurnStatus, type Phase, type TurnSnapshot } from "./status.js";

const WIDGET_KEY = "pi-turn-status";
const TICK_MS = 100;
const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/** How a phase is painted. `color` and `faint` use the thinking color of the editor border. */
const LOOK: Record<Phase, "color" | "faint" | "neutral" | "warning"> = {
	thinking: "color",
	streaming: "faint",
	tool: "neutral",
	compacting: "neutral",
	settling: "neutral",
	retrying: "warning",
};

/** The `Theme` methods this extension uses; keeps tests free of pi's theme. */
export interface StatusTheme {
	fg(color: "accent" | "muted" | "warning", text: string): string;
	/**
	 * The color of the editor border for a thinking level. Optional: a theme without it
	 * (older pi) gets the previous look, an accent spinner and muted text.
	 */
	getThinkingBorderColor?(level: string): (text: string) => string;
	/** Wraps text in a text attribute, here `dim` (faint). Optional, like the thinking color. */
	style?(text: string, options: { dim: boolean }): string;
}

/** The status line as a TUI component; re-rendered on every tick while a turn runs. */
export class StatusLine implements Component {
	private frame = 0;
	private theme: StatusTheme | undefined;

	constructor(
		private readonly getStatus: () => TurnSnapshot | undefined,
		private readonly requestRender: () => void,
		private readonly getThinkingLevel: () => string,
	) {}

	setTheme(theme: StatusTheme): void {
		this.theme = theme;
	}

	/** Called by the timer: next spinner frame, re-render. */
	tick(): void {
		this.frame = (this.frame + 1) % SPINNER_FRAMES.length;
		this.requestRender();
	}

	invalidate(): void {
		this.requestRender();
	}

	// The snapshot and the thinking level are read on every render, never cached: after `agent_end`
	// the state machine is idle and the line must go blank at once, even if no further tick follows.
	// The level changes between ticks too, and the line has to match the editor border again then.
	render(width: number): string[] {
		const snapshot = this.getStatus();
		const theme = this.theme;
		if (!snapshot || !theme) return [];
		// Only the phases that wait on the model take the thinking color, with the same call pi makes
		// for the editor border, so the line and the border never disagree. The other phases are
		// pi's own work and keep the neutral look, except for a retry, which warns.
		const look = LOOK[snapshot.phase];
		const thinking =
			look === "neutral" || look === "warning" ? undefined : theme.getThinkingBorderColor?.(this.getThinkingLevel());
		/** The neutral look is an accent spinner and muted text. */
		const paint = (text: string, neutral: "accent" | "muted"): string => {
			if (look === "warning") return theme.fg("warning", text);
			if (!thinking) return theme.fg(neutral, text);
			const colored = thinking(text);
			// Streaming shows the thinking color made faint: the answer is already on screen, so the
			// line steps back. A theme without `style` shows it at full strength.
			return look === "faint" ? (theme.style?.(colored, { dim: true }) ?? colored) : colored;
		};
		const spinner = paint(SPINNER_FRAMES[this.frame], "accent");
		const text = paint(formatStatus(snapshot), "muted");
		return [...new Text(`${spinner} ${text}`, 1, 0).render(width)];
	}
}

/** Event handlers as plain functions over a shared state; `createWorkingTimer` binds them to pi. */
export interface WorkingTimer {
	readonly line: StatusLine;
	sessionStart(ctx: ExtensionContext): void;
	turnStart(ctx: ExtensionContext): void;
	messageUpdate(message: unknown): void;
	messageEnd(message: unknown): void;
	toolStart(toolCallId: string, toolName: string, parentToolCallId: string | undefined): void;
	toolEnd(toolCallId: string, parentToolCallId: string | undefined): void;
	compactionStart(): void;
	compactionEnd(): void;
	/** The agent run ended. pi may still retry, compact or settle; the line stays until then. */
	agentEnd(): void;
	/** pi has settled: nothing else runs on its own. The line goes away. */
	agentSettled(ctx: ExtensionContext): void;
	shutdown(): void;
}

/** What this extension reads off an assistant `message_update`; an `unknown` from the pi API. */
interface AssistantUpdate {
	role: string;
	content: readonly { type: string }[];
}

function isAssistantUpdate(message: unknown): message is AssistantUpdate {
	// Trust boundary: `message_update` carries any AgentMessage, including system messages whose
	// `content` is a string. Both are plain wire-shaped objects from pi's agent.
	if (typeof message !== "object" || message === null) return false;
	const candidate = message as { role?: unknown; content?: unknown };
	return (
		candidate.role === "assistant" &&
		Array.isArray(candidate.content) &&
		candidate.content.every((part) => typeof (part as { type?: unknown }).type === "string")
	);
}

/** True when the assistant message carries content the user can watch arrive. */
function hasVisibleContent(message: AssistantUpdate): boolean {
	return message.content.some((part) => part.type === "text" || part.type === "thinking");
}

/** What this extension reads off an assistant `message_end`; an `unknown` from the pi API. */
interface AssistantEnd {
	role: string;
	stopReason?: string;
}

function isAssistantEnd(message: unknown): message is AssistantEnd {
	// Trust boundary: like `message_update`, the message is any AgentMessage from pi's agent.
	if (typeof message !== "object" || message === null) return false;
	return (message as { role?: unknown }).role === "assistant";
}

/**
 * Builds the timer with an injectable clock and thinking-level source. Exported so tests
 * drive it with fake events; the default export below is what pi loads.
 */
export function createWorkingTimer(
	now: () => number = Date.now,
	getThinkingLevel: () => string = () => "off",
): WorkingTimer {
	const status = createTurnStatus();
	const line = new StatusLine(() => status.snapshot(now()), () => tui?.requestRender(), getThinkingLevel);
	let tui: TUI | undefined;
	let timer: ReturnType<typeof setInterval> | undefined;

	const startTimer = () => {
		if (timer) return;
		// First frame immediately, so the line never shows a stale duration after a phase change.
		line.tick();
		timer = setInterval(() => line.tick(), TICK_MS);
	};

	const stopTimer = () => {
		if (!timer) return;
		clearInterval(timer);
		timer = undefined;
	};

	const hideLoader = (ctx: ExtensionContext) => {
		if (ctx.mode !== "tui") return;
		ctx.ui.setWorkingVisible(false);
	};

	const show = (ctx: ExtensionContext) => {
		if (ctx.mode !== "tui") return;
		ctx.ui.setWidget(WIDGET_KEY, (t: TUI, theme: StatusTheme) => {
			tui = t;
			line.setTheme(theme);
			return line;
		});
	};

	return {
		line,
		sessionStart(ctx) {
			hideLoader(ctx);
		},
		turnStart(ctx) {
			status.turnStart(now());
			show(ctx);
			startTimer();
			// A later turn continues the run, for example after a retry: show its phase at once.
			line.invalidate();
		},
		messageUpdate(message) {
			if (!isAssistantUpdate(message) || !hasVisibleContent(message)) return;
			status.streaming(now());
			line.invalidate();
		},
		messageEnd(message) {
			if (!isAssistantEnd(message)) return;
			status.responseEnded(message.stopReason === "error");
		},
		toolStart(toolCallId, toolName, parentToolCallId) {
			if (parentToolCallId) return;
			status.toolStarted(toolCallId, toolName, now());
			line.invalidate();
		},
		toolEnd(toolCallId, parentToolCallId) {
			if (parentToolCallId) return;
			status.toolEnded(toolCallId, now());
			line.invalidate();
		},
		compactionStart() {
			status.compactionStarted(now());
			line.invalidate();
		},
		compactionEnd() {
			status.compactionEnded(now());
			line.invalidate();
		},
		agentEnd() {
			// No re-render on purpose. pi usually settles at once, and a "Finishing" flash for one
			// frame helps nobody. The timer keeps running until `agentSettled`, so the next tick,
			// 100 ms at most, shows the new phase if pi is still busy.
			status.runEnded(now());
		},
		agentSettled(ctx) {
			status.end();
			stopTimer();
			if (ctx.mode === "tui") ctx.ui.setWidget(WIDGET_KEY, undefined);
			tui = undefined;
		},
		shutdown() {
			status.end();
			stopTimer();
			tui = undefined;
		},
	};
}

export default function (pi: ExtensionAPI): void {
	// `pi.getThinkingLevel()` is the level pi paints the editor border with. Reading it on every
	// render keeps the line in step through `/model`, the thinking keybinding and other extensions.
	const timer = createWorkingTimer(Date.now, () => pi.getThinkingLevel());
	pi.on("session_start", (_event, ctx) => timer.sessionStart(ctx));
	pi.on("turn_start", (_event, ctx) => timer.turnStart(ctx));
	pi.on("message_update", (event) => timer.messageUpdate(event.message));
	pi.on("message_end", (event) => timer.messageEnd(event.message));
	pi.on("tool_execution_start", (event) =>
		timer.toolStart(event.toolCallId, event.toolName, event.parentToolCallId),
	);
	pi.on("tool_execution_end", (event) => timer.toolEnd(event.toolCallId, event.parentToolCallId));
	// Compaction has its own pair of events, around the summary request.
	pi.on("session_before_compact", () => timer.compactionStart());
	pi.on("session_compact", () => timer.compactionEnd());
	pi.on("session_compact_failed", () => timer.compactionEnd());
	pi.on("agent_end", () => timer.agentEnd());
	pi.on("agent_settled", (_event, ctx) => timer.agentSettled(ctx));
	pi.on("session_shutdown", () => timer.shutdown());
}
