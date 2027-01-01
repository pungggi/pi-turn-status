/**
 * pi-turn-status: replaces pi's "Working" spinner with a status line that shows the
 * current phase and the time elapsed in the turn and in the current phase, for example:
 *
 *   ⠸ Thinking 2.1s (turn 2.1s)
 *   ⠸ Streaming 14s (turn 1m 3s)
 *   ⠸ Running bash 31s (turn 2m 10s)
 *
 * The line is a widget above the editor, driven by a pure state machine (src/status.ts)
 * and a 100 ms timer that only asks the TUI to re-render. Pi's own loader row is hidden.
 *
 * Spinner and text take the color of the editor border, which pi picks by thinking level,
 * while the model works. `Thinking` shows it at full strength, `Streaming` faint, because the
 * answer is already on screen. A running tool keeps the neutral look: the thinking level says
 * nothing about it.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type Component, type TUI, Text } from "@earendil-works/pi-tui";
import { formatStatus } from "./format.js";
import { createTurnStatus, type TurnSnapshot } from "./status.js";

const WIDGET_KEY = "pi-turn-status";
const TICK_MS = 100;
const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/** The `Theme` methods this extension uses; keeps tests free of pi's theme. */
export interface StatusTheme {
	fg(color: "accent" | "muted", text: string): string;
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
		// for the editor border, so the line and the border never disagree. A running tool is pi's own
		// work and keeps the neutral look. So does a theme without the method.
		const thinking =
			snapshot.phase === "tool" ? undefined : theme.getThinkingBorderColor?.(this.getThinkingLevel());
		/** The neutral look is an accent spinner and muted text. */
		const paint = (text: string, neutral: "accent" | "muted"): string => {
			if (!thinking) return theme.fg(neutral, text);
			const colored = thinking(text);
			// Streaming shows the thinking color made faint: the answer is already on screen, so the
			// line steps back. A theme without `style` shows it at full strength.
			return snapshot.phase === "streaming" ? (theme.style?.(colored, { dim: true }) ?? colored) : colored;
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
	toolStart(toolCallId: string, toolName: string, parentToolCallId: string | undefined): void;
	toolEnd(toolCallId: string, parentToolCallId: string | undefined): void;
	agentEnd(ctx: ExtensionContext): void;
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
			status.start(now());
			show(ctx);
			startTimer();
		},
		messageUpdate(message) {
			if (!isAssistantUpdate(message) || !hasVisibleContent(message)) return;
			status.streaming(now());
			line.invalidate();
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
		agentEnd(ctx) {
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
	pi.on("tool_execution_start", (event) =>
		timer.toolStart(event.toolCallId, event.toolName, event.parentToolCallId),
	);
	pi.on("tool_execution_end", (event) => timer.toolEnd(event.toolCallId, event.parentToolCallId));
	pi.on("agent_end", (_event, ctx) => timer.agentEnd(ctx));
	pi.on("session_shutdown", () => timer.shutdown());
}
