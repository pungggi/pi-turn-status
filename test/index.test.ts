import type { ExtensionContext, ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorkingTimer, type StatusLine, type StatusTheme } from "../src/index.js";

type WidgetFactory = (tui: TUI, theme: StatusTheme) => Component;

/**
 * A theme that returns every text unchanged and records the color it was asked for.
 * Plain text keeps `Text`'s padding honest, so `statusText` can still cut the spinner off.
 */
function recordingTheme(options: { thinkingColor?: boolean; style?: boolean } = {}) {
	const painted: { color: string; text: string }[] = [];
	const theme: StatusTheme = {
		fg(color, text) {
			painted.push({ color, text });
			return text;
		},
	};
	// Themes without a method stand in for an older pi.
	if (options.thinkingColor !== false) {
		theme.getThinkingBorderColor = (level) => (text) => {
			painted.push({ color: `thinking:${level}`, text });
			return text;
		};
	}
	if (options.style !== false) {
		theme.style = (text, { dim }) => {
			painted.push({ color: dim ? "faint" : "plain", text });
			return text;
		};
	}
	return { theme, painted };
}

/** Records what the extension tells pi's UI, and hands out the widget component when asked. */
function fakeContext(mode: "tui" | "rpc" = "tui", theme: StatusTheme = recordingTheme().theme) {
	const calls: { method: string; args: unknown[] }[] = [];
	let widget: Component | undefined;
	const ui = {
		setWorkingVisible: (visible: boolean) => void calls.push({ method: "setWorkingVisible", args: [visible] }),
		setWidget: (key: string, content: WidgetFactory | undefined) => {
			calls.push({ method: "setWidget", args: [key, content] });
			widget = content ? content({ requestRender: () => {} } as unknown as TUI, theme) : undefined;
		},
	} as unknown as ExtensionUIContext;
	const ctx = { mode, ui } as unknown as ExtensionContext;
	return { calls, ctx, widget: () => widget };
}

/**
 * The status text without the spinner frame. `Text` pads its line to the given width and the
 * braille frame is two UTF-16 units, so the cut is made at the first space, not by character count.
 */
function statusText(line: StatusLine): string {
	const row = line.render(80)[0];
	if (row === undefined) return "";
	return row.trimEnd().replace(/^\s*\S+\s+/, "");
}

afterEach(() => {
	vi.useRealTimers();
});

/**
 * A timer whose clock is the fake timer's clock, its widget and a render spy, after the turn has started.
 * `painted` is the color log of the default recording theme.
 */
function startedTimer(options: { theme?: StatusTheme; thinkingLevel?: () => string } = {}) {
	vi.useFakeTimers();
	const clock = { now: 0 };
	const timer = createWorkingTimer(() => clock.now, options.thinkingLevel);
	const recorded = recordingTheme();
	const { ctx, widget } = fakeContext("tui", options.theme ?? recorded.theme);
	timer.sessionStart(ctx);
	timer.turnStart(ctx);
	const line = widget() as StatusLine;
	const renders = vi.fn();
	Object.defineProperty(line, "requestRender", { value: renders });
	/** Move both the fake timer and the extension's clock; one tick re-renders the line. */
	const elapse = (ms: number) => {
		clock.now += ms;
		vi.advanceTimersByTime(ms);
	};
	return { clock, timer, line, renders, elapse, status: () => statusText(line), painted: recorded.painted };
}

describe("createWorkingTimer", () => {
	it("hides pi's loader row on session start, without a widget yet", () => {
		const timer = createWorkingTimer(() => 0);
		const { calls, ctx, widget } = fakeContext();
		timer.sessionStart(ctx);
		expect(calls).toEqual([{ method: "setWorkingVisible", args: [false] }]);
		expect(widget()).toBeUndefined();
	});

	it("does nothing outside the TUI", () => {
		const timer = createWorkingTimer(() => 0);
		const { calls, ctx } = fakeContext("rpc");
		timer.sessionStart(ctx);
		timer.turnStart(ctx);
		timer.compactionStart();
		timer.compactionEnd();
		timer.agentEnd();
		timer.agentSettled(ctx);
		expect(calls).toEqual([]);
	});

	it("registers the widget when the first turn starts", () => {
		const timer = createWorkingTimer(() => 0);
		const { calls, ctx, widget } = fakeContext();
		timer.sessionStart(ctx);
		timer.turnStart(ctx);
		expect(calls.map((call) => call.method)).toEqual(["setWorkingVisible", "setWidget"]);
		expect(widget()).toBe(timer.line);
		vi.useRealTimers();
	});

	it("moves through thinking, streaming, tool and back, with fresh times from the timer", () => {
		const { timer, elapse, status } = startedTimer();
		expect(status()).toBe("Thinking 0.0s (turn 0.0s)");

		// No event at all: the 100 ms tick alone keeps both durations current.
		elapse(2_100);
		expect(status()).toBe("Thinking 2.1s (turn 2.1s)");

		// The first visible content ends the thinking phase; its clock restarts.
		timer.messageUpdate({ role: "assistant", content: [{ type: "text" }] });
		expect(status()).toBe("Streaming 0.0s (turn 2.1s)");
		elapse(700);
		expect(status()).toBe("Streaming 0.7s (turn 2.8s)");

		timer.toolStart("call-1", "bash", undefined);
		expect(status()).toBe("Running bash 0.0s (turn 2.8s)");

		elapse(5_000);
		timer.toolEnd("call-1", undefined);
		expect(status()).toBe("Thinking 0.0s (turn 7.8s)");

		// Parallel tools within the same turn: the newest name, plus how many more run.
		timer.toolStart("a", "read", undefined);
		timer.toolStart("b", "grep", undefined);
		expect(status()).toBe("Running grep +1 0.0s (turn 7.8s)");
		timer.toolEnd("b", undefined);
		expect(status()).toBe("Running read 0.0s (turn 7.8s)");
	});

	it("stays in thinking while the model only emits tool-call arguments", () => {
		const { timer, elapse, status } = startedTimer();
		elapse(1_000);
		timer.messageUpdate({ role: "assistant", content: [{ type: "toolCall" }] });
		expect(status()).toBe("Thinking 1.0s (turn 1.0s)");
	});

	it("switches to streaming on thinking content too", () => {
		const { timer, status } = startedTimer();
		timer.messageUpdate({ role: "assistant", content: [{ type: "thinking" }] });
		expect(status()).toBe("Streaming 0.0s (turn 0.0s)");
	});

	it("ignores messages that are not assistant messages", () => {
		const { timer, status } = startedTimer();
		timer.messageUpdate({ role: "user", content: [{ type: "text" }] });
		timer.messageUpdate({ role: "system", content: "plain string" });
		timer.messageUpdate(undefined);
		expect(status()).toBe("Thinking 0.0s (turn 0.0s)");
	});

	it("ignores nested tool calls from codemode scripts", () => {
		const { timer, elapse, status } = startedTimer();
		timer.toolStart("parent", "codemode", undefined);
		elapse(1_000);
		timer.toolStart("child", "bash", "parent");
		expect(status()).toBe("Running codemode 1.0s (turn 1.0s)");
		timer.toolEnd("child", "parent");
		expect(status()).toBe("Running codemode 1.0s (turn 1.0s)");
		timer.toolEnd("parent", undefined);
		expect(status()).toBe("Thinking 0.0s (turn 1.0s)");
	});

	it("keeps the line and the timer after agent end, until pi settles", () => {
		const { timer, renders, line, elapse, status } = startedTimer();
		timer.agentEnd();
		// pi may still retry, compact or run extension hooks, so the clock keeps running.
		renders.mockClear();
		elapse(300);
		expect(renders).toHaveBeenCalled();
		expect(status()).toBe("Finishing 0.3s (turn 0.3s)");

		const { calls, ctx } = fakeContext();
		timer.agentSettled(ctx);
		expect(calls).toEqual([{ method: "setWidget", args: ["pi-turn-status", undefined] }]);
		renders.mockClear();
		vi.advanceTimersByTime(1_000);
		expect(renders).not.toHaveBeenCalled();
		expect(line.render(80)).toEqual([]);
	});

	it("does not ask for a re-render on agent end, to avoid a one-frame flash", () => {
		const { timer, renders } = startedTimer();
		renders.mockClear();
		timer.agentEnd();
		expect(renders).not.toHaveBeenCalled();
	});

	it("shows retrying after a failed run, then thinking again on the same clock", () => {
		const { timer, renders, elapse, status } = startedTimer();
		elapse(4_000);
		timer.messageEnd({ role: "assistant", content: [], stopReason: "error" });
		timer.agentEnd();
		// pi gets a moment to settle. A run that retries stays unfinished instead.
		elapse(100);
		expect(status()).toBe("Finishing 0.1s (turn 4.1s)");
		elapse(400);
		expect(status()).toBe("Retrying 0.5s (turn 4.5s)");

		// pi starts the next attempt. The time since the prompt is not lost.
		const { ctx } = fakeContext();
		renders.mockClear();
		timer.turnStart(ctx);
		expect(renders).toHaveBeenCalled();
		expect(status()).toBe("Thinking 0.0s (turn 4.5s)");
	});

	it("never shows retrying after a clean run", () => {
		const { timer, elapse, status } = startedTimer();
		timer.messageEnd({ role: "assistant", content: [], stopReason: "stop" });
		timer.agentEnd();
		elapse(5_000);
		expect(status()).toBe("Finishing 5.0s (turn 5.0s)");
	});

	it("ignores the end of messages that are not assistant messages", () => {
		const { timer, elapse, status } = startedTimer();
		timer.messageEnd({ role: "user", content: [], stopReason: "error" });
		timer.messageEnd(undefined);
		timer.agentEnd();
		elapse(5_000);
		expect(status()).toBe("Finishing 5.0s (turn 5.0s)");
	});

	it("shows compacting between its events and returns to the phase before", () => {
		const { timer, elapse, status } = startedTimer();
		elapse(2_000);
		timer.compactionStart();
		expect(status()).toBe("Compacting 0.0s (turn 2.0s)");
		elapse(1_000);
		expect(status()).toBe("Compacting 1.0s (turn 3.0s)");
		timer.compactionEnd();
		// The thinking clock ran on under the compaction.
		expect(status()).toBe("Thinking 3.0s (turn 3.0s)");
	});

	it("shows a failed run as retrying again after an overflow compaction", () => {
		const { timer, elapse, status } = startedTimer();
		timer.messageEnd({ role: "assistant", content: [], stopReason: "error" });
		timer.agentEnd();
		timer.compactionStart();
		elapse(3_000);
		expect(status()).toBe("Compacting 3.0s (turn 3.0s)");
		timer.compactionEnd();
		expect(status()).toBe("Retrying 3.0s (turn 3.0s)");
	});

	it("ignores compaction while no run is active", () => {
		const timer = createWorkingTimer(() => 0);
		const { calls, ctx, widget } = fakeContext();
		timer.sessionStart(ctx);
		timer.compactionStart();
		timer.compactionEnd();
		vi.useFakeTimers();
		vi.advanceTimersByTime(1_000);
		expect(widget()).toBeUndefined();
		expect(timer.line.render(80)).toEqual([]);
		expect(calls).toEqual([{ method: "setWorkingVisible", args: [false] }]);
	});

	it("keeps the turn clock across the steps of one run", () => {
		const { timer, elapse, status } = startedTimer();
		elapse(5_000);
		timer.toolStart("call-1", "bash", undefined);
		timer.toolEnd("call-1", undefined);
		// pi sends `turn_start` for every LLM response, here for the step after the tool call.
		const { ctx } = fakeContext();
		timer.turnStart(ctx);
		expect(status()).toBe("Thinking 0.0s (turn 5.0s)");
	});

	it("does not touch the UI on shutdown; it only stops the timer", () => {
		const { timer, renders, line } = startedTimer();
		timer.shutdown();
		renders.mockClear();
		vi.advanceTimersByTime(1_000);
		expect(renders).not.toHaveBeenCalled();
		expect(line.render(80)).toEqual([]);
	});

	it("starts a fresh turn clock after pi settles", () => {
		const { clock, timer, line, elapse } = startedTimer();
		const { ctx } = fakeContext();
		elapse(5_000);
		timer.agentEnd();
		timer.agentSettled(ctx);
		// Fifteen idle seconds pass before the next prompt; they must not count towards it.
		clock.now += 15_000;
		timer.turnStart(ctx);
		expect(statusText(line)).toBe("Thinking 0.0s (turn 0.0s)");
	});

	it("colors spinner and text like the editor border of the thinking level", () => {
		const { line, painted } = startedTimer({ thinkingLevel: () => "max" });
		line.render(80);
		expect(painted).toEqual([
			{ color: "thinking:max", text: expect.stringMatching(/^[\u2800-\u28FF]$/u) },
			{ color: "thinking:max", text: "Thinking 0.0s (turn 0.0s)" },
		]);
	});

	it("follows a thinking level change on the next render", () => {
		let level = "low";
		const { line, painted } = startedTimer({ thinkingLevel: () => level });
		line.render(80);
		painted.length = 0;
		level = "xhigh";
		line.render(80);
		expect(painted.map((entry) => entry.color)).toEqual(["thinking:xhigh", "thinking:xhigh"]);
	});

	it("shows the streaming phase in the thinking color, made faint", () => {
		const { timer, line, painted } = startedTimer({ thinkingLevel: () => "high" });
		timer.messageUpdate({ role: "assistant", content: [{ type: "text" }] });
		line.render(80);
		expect(painted.map((entry) => entry.color)).toEqual([
			"thinking:high",
			"faint",
			"thinking:high",
			"faint",
		]);
		expect(painted[3].text).toBe("Streaming 0.0s (turn 0.0s)");
	});

	it("shows streaming at full strength on a theme without style", () => {
		const bare = recordingTheme({ style: false });
		const { timer, line } = startedTimer({ theme: bare.theme, thinkingLevel: () => "high" });
		timer.messageUpdate({ role: "assistant", content: [{ type: "text" }] });
		line.render(80);
		expect(bare.painted.map((entry) => entry.color)).toEqual(["thinking:high", "thinking:high"]);
		expect(statusText(line)).toBe("Streaming 0.0s (turn 0.0s)");
	});

	it("keeps the neutral look while a tool runs, with the thinking color before and after", () => {
		const { timer, line, painted } = startedTimer({ thinkingLevel: () => "max" });
		line.render(80);
		expect(painted.map((entry) => entry.color)).toEqual(["thinking:max", "thinking:max"]);

		timer.toolStart("call-1", "bash", undefined);
		painted.length = 0;
		line.render(80);
		expect(painted).toEqual([
			{ color: "accent", text: expect.stringMatching(/^[\u2800-\u28FF]$/u) },
			{ color: "muted", text: "Running bash 0.0s (turn 0.0s)" },
		]);

		timer.toolEnd("call-1", undefined);
		painted.length = 0;
		line.render(80);
		expect(painted.map((entry) => entry.color)).toEqual(["thinking:max", "thinking:max"]);
	});

	it("keeps the previous look on a theme without thinking colors", () => {
		const bare = recordingTheme({ thinkingColor: false });
		const { line } = startedTimer({ theme: bare.theme, thinkingLevel: () => "high" });
		line.render(80);
		expect(bare.painted.map((entry) => entry.color)).toEqual(["accent", "muted"]);
	});

	it("defaults to thinking level off without a level source, like pi does", () => {
		vi.useFakeTimers();
		const recorded = recordingTheme();
		const timer = createWorkingTimer(() => 0);
		const { ctx, widget } = fakeContext("tui", recorded.theme);
		timer.turnStart(ctx);
		(widget() as StatusLine).render(80);
		expect(recorded.painted.map((entry) => entry.color)).toEqual(["thinking:off", "thinking:off"]);
		vi.useRealTimers();
	});

	it("shows retrying in the warning color", () => {
		const { timer, line, painted, elapse } = startedTimer({ thinkingLevel: () => "max" });
		timer.messageEnd({ role: "assistant", content: [], stopReason: "error" });
		timer.agentEnd();
		elapse(600);
		painted.length = 0;
		line.render(80);
		expect(painted).toEqual([
			{ color: "warning", text: expect.stringMatching(/^[\u2800-\u28FF]$/u) },
			{ color: "warning", text: "Retrying 0.6s (turn 0.6s)" },
		]);
	});

	it("keeps the neutral look for compacting and finishing", () => {
		const { timer, line, painted } = startedTimer({ thinkingLevel: () => "max" });
		timer.compactionStart();
		painted.length = 0;
		line.render(80);
		expect(painted.map((entry) => entry.color)).toEqual(["accent", "muted"]);

		timer.compactionEnd();
		timer.agentEnd();
		painted.length = 0;
		line.render(80);
		expect(painted.map((entry) => entry.color)).toEqual(["accent", "muted"]);
		expect(painted[1].text).toBe("Finishing 0.0s (turn 0.0s)");
	});
});
