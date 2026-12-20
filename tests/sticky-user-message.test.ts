import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { getMarkdownTheme, Theme, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import {
	ScrollView,
	TuiAltScreen,
	type Component,
	type Terminal,
	visibleWidth,
} from "@earendil-works/pi-tui";
import {
	findScrolledUserMessage,
	installStickyUserMessage,
} from "../extensions/sticky-user-message.ts";
import { installUserMessageBackground } from "../extensions/index.ts";

const THEME_KEY = Symbol.for("@earendil-works/pi-coding-agent:theme");
const START = "\x1b]133;A\x07";
const USER_MESSAGE_MARKER = "\x1b_pi-accent-user-message:user\x07";
const USER_START = `${START}${USER_MESSAGE_MARKER}`;
const END = "\x1b]133;B\x07\x1b]133;C\x07";

interface RawMouseEvent {
	button: number;
	x: number;
	y: number;
	release: boolean;
}

type TestAltScreenPrototype = {
	compositeScrollToEndIndicator: unknown;
	handleScrollToEndIndicatorMouseEvent: (
		this: TuiAltScreen,
		event: RawMouseEvent,
	) => boolean;
	handleMouseEvent: (this: TuiAltScreen, event: RawMouseEvent) => void;
};

const proto = TuiAltScreen.prototype as unknown as TestAltScreenPrototype;
const originalComposite = proto.compositeScrollToEndIndicator;
const originalMouse = proto.handleScrollToEndIndicatorMouseEvent;
const originalUserRender = UserMessageComponent.prototype.render;
const globals = globalThis as typeof globalThis & Record<symbol, unknown>;
const originalTheme = globals[THEME_KEY];

before(() => {
	globals[THEME_KEY] = new Theme(
		{
			userMessageText: "#3b3f41",
			borderMuted: "#538caf",
			muted: "#697175",
			dim: "#697175",
			text: "#303030",
			thinkingXhigh: "#705aae",
		} as ConstructorParameters<typeof Theme>[0],
		{
			userMessageBg: "#EBE7E4",
			selectedBg: "#EBE7E4",
		} as ConstructorParameters<typeof Theme>[1],
		"truecolor",
		{ name: "pi-accent-user-message-light", appearance: "light" },
	);
	installUserMessageBackground();
	installStickyUserMessage();
	installUserMessageBackground();
	installStickyUserMessage();
});

after(() => {
	proto.compositeScrollToEndIndicator = originalComposite;
	proto.handleScrollToEndIndicatorMouseEvent = originalMouse;
	UserMessageComponent.prototype.render = originalUserRender;
	if (originalTheme === undefined) delete globals[THEME_KEY];
	else globals[THEME_KEY] = originalTheme;
});

function createTranscript(
	lines: readonly string[],
	height = 6,
	options: {
		follow?: "none" | "end";
		scrollbar?: "hidden" | "auto" | "always";
		scrollToEndIndicator?: () => string;
	} = {},
) {
	const terminal = {
		columns: 32,
		rows: height,
		write(_data: string): void {},
		hideCursor(): void {},
	} as unknown as Terminal;
	const tui = new TuiAltScreen(terminal, undefined, undefined, {
		scrollToEndIndicator: options.scrollToEndIndicator,
	});
	const document: Component = {
		render: () => lines,
		invalidate(): void {},
	};
	const scrollView = new ScrollView(document, {
		primary: true,
		follow: options.follow ?? "none",
		scrollbar: options.scrollbar ?? "hidden",
	});
	tui.setLayoutRoot(scrollView);
	(tui as unknown as { altScreenActive: boolean }).altScreenActive = true;
	tui.renderNow();
	return { tui, scrollView };
}

function click(tui: TuiAltScreen, x = 0, y = 0): boolean {
	return proto.handleScrollToEndIndicatorMouseEvent.call(tui, {
		button: 0,
		x,
		y,
		release: false,
	});
}

function visibleLine(line: string | undefined): string {
	return stripVTControlCharacters(line ?? "");
}

function dispatchClick(tui: TuiAltScreen, x: number, y: number): void {
	proto.handleMouseEvent.call(tui, { button: 0, x, y, release: false });
}

test("finds only the newest user message whose start is above the viewport", () => {
	const lines = [
		`${USER_START}first${END}`,
		"reply",
		`${USER_START}second${END}`,
		"reply",
		`${USER_START}third${END}`,
	];
	assert.deepEqual(findScrolledUserMessage(lines, 3), { startRow: 2, sourceLine: lines[2] });
	assert.equal(findScrolledUserMessage(lines, 2), undefined, "a message at the viewport top stays uncovered");
	assert.equal(findScrolledUserMessage(lines, 0), undefined);
	assert.deepEqual(findScrolledUserMessage(lines, 99), { startRow: 4, sourceLine: lines[4] });
	assert.equal(findScrolledUserMessage([`${START}assistant only${END}`], 1), undefined);
});

test("ignores assistant OSC 133 markers even when they are above or at the viewport top", () => {
	const lines = [
		`${USER_START}actual user request${END}`,
		`${START}model reply first line${END}`,
		"more model output",
	];
	assert.deepEqual(findScrolledUserMessage(lines, 1), {
		startRow: 0,
		sourceLine: lines[0],
	});
	assert.deepEqual(findScrolledUserMessage(lines, 2), {
		startRow: 0,
		sourceLine: lines[0],
	});
});

test("adds the private role marker to real user message renders", () => {
	const component = new UserMessageComponent("actual user", getMarkdownTheme(), 0);
	const lines = component.render(40);
	assert(lines[0]?.startsWith(USER_START));
});

test("pins the latest scrolled message, switches with scrolling, and clicks back to its start", () => {
	const lines = [
		`${USER_START}first user${END}`,
		`${START}first model reply${END}`,
		"first reply 2",
		`${USER_START}second user${END}`,
		`${START}second model reply${END}`,
		"second reply 2",
		"second reply 3",
		"second reply 4",
		"second reply 5",
		"second reply 6",
		"second reply 7",
		"second reply 8",
	];
	const { tui, scrollView } = createTranscript(lines);
	assert.equal(click(tui), false, "nothing is pinned at scrollTop 0");
	assert(!tui.getScreenLines()[0]?.includes(USER_MESSAGE_MARKER), "private markers never reach terminal output");
	assert.equal(scrollView.scrollTop, 0);

	scrollView.scrollTo(1);
	tui.renderNow();
	assert(visibleLine(tui.getScreenLines()[0]).includes("first user"));

	scrollView.scrollTo(5);
	tui.renderNow();
	const pinned = tui.getScreenLines()[0];
	assert(visibleLine(pinned).includes("second user"));
	assert(!visibleLine(pinned).includes("first user"));
	assert(!pinned?.includes("\x1b]133;"));
	assert(!pinned?.includes(USER_MESSAGE_MARKER));
	assert(visibleWidth(pinned ?? "") <= terminalWidth(tui));

	assert.equal(click(tui, 0, 1), false, "clicks outside the pinned row pass through");
	assert.equal(scrollView.scrollTop, 5);
	assert.equal(click(tui, 4, 0), true);
	assert.equal(scrollView.scrollTop, 3, "click jumps exactly to the original message start");

	tui.renderNow();
	assert(visibleLine(tui.getScreenLines()[0]).includes("second user"));
	assert.equal(click(tui, 4, 0), false, "the jumped-to message is not covered by another pinned bar");
	assert.equal(scrollView.scrollTop, 3);
});

test("pins pi-tidy's second content row while keeping the jump target at the message start", () => {
	const lines = [
		`${USER_START}╭─ 00:13 copy ─────╮`,
		"│actual user request│",
		`╰───────────────────╯${END}`,
		...Array.from({ length: 9 }, (_, index) => `reply ${index}`),
	];
	const { tui, scrollView } = createTranscript(lines);
	scrollView.scrollTo(5);
	tui.renderNow();
	const pinned = visibleLine(tui.getScreenLines()[0]);
	assert(pinned.includes("actual user request"));
	assert(!pinned.includes("00:13"));
	assert(!pinned.includes("copy"));

	assert.equal(click(tui), true);
	assert.equal(scrollView.scrollTop, 0);
});

test("pins the second row for pi-tidy rail headers as well", () => {
	const lines = [
		`${USER_START}── 00:01 copy ─────`,
		" actual rail user request ",
		`──────────────────${END}`,
		...Array.from({ length: 9 }, (_, index) => `reply ${index}`),
	];
	const { tui, scrollView } = createTranscript(lines);
	scrollView.scrollTo(5);
	tui.renderNow();
	const pinned = visibleLine(tui.getScreenLines()[0]);
	assert(pinned.includes("actual rail user request"));
	assert(!pinned.includes("00:01"));
	assert(!pinned.includes("copy"));

	assert.equal(click(tui), true);
	assert.equal(scrollView.scrollTop, 0);
});

test("hides the pinned row while another overlay is active and restores it afterwards", () => {
	const lines = [
		`${USER_START}pinned user${END}`,
		"reply 1",
		"reply 2",
		"reply 3",
		"reply 4",
		"reply 5",
		"reply 6",
		"reply 7",
	];
	const { tui, scrollView } = createTranscript(lines);
	scrollView.scrollTo(3);
	tui.renderNow();
	assert(visibleLine(tui.getScreenLines()[0]).includes("pinned user"));

	const overlay = tui.showOverlay(
		{ render: () => ["dialog"], invalidate(): void {} },
		{ nonCapturing: true },
	);
	tui.renderNow();
	assert(!visibleLine(tui.getScreenLines()[0]).includes("pinned user"));
	assert.equal(click(tui), false);
	assert.equal(scrollView.scrollTop, 2);

	overlay.hide();
	tui.renderNow();
	assert(visibleLine(tui.getScreenLines()[0]).includes("pinned user"));
	assert.equal(click(tui), true);
	assert.equal(scrollView.scrollTop, 0);
});

test("fits wide user messages to the terminal without exceeding the row width", () => {
	const lines = [
		`${USER_START}用户消息 user message 用户消息 user message${END}`,
		...Array.from({ length: 10 }, (_, index) => `reply ${index}`),
	];
	const { tui, scrollView } = createTranscript(lines);
	scrollView.scrollTo(4);
	tui.renderNow();
	const pinned = tui.getScreenLines()[0] ?? "";
	assert(visibleLine(pinned).includes("用户消息"));
	assert(visibleWidth(pinned) <= terminalWidth(tui));

	(tui.terminal as unknown as { columns: number }).columns = 20;
	tui.renderNow();
	const resized = tui.getScreenLines()[0] ?? "";
	assert(visibleLine(resized).includes("用户消息"));
	assert(visibleWidth(resized) <= 20);
});

test("preserves the automatic scrollbar above the pinned row and its mouse handling", () => {
	const lines = [
		"intro",
		`${USER_START}scrollbar user${END}`,
		...Array.from({ length: 12 }, (_, index) => `reply ${index}`),
	];
	const { tui, scrollView } = createTranscript(lines, 6, { follow: "end", scrollbar: "auto" });
	scrollView.scrollTo(5);
	tui.renderNow();
	const pinned = visibleLine(tui.getScreenLines()[0]);
	assert(pinned.includes("scrollbar user"));
	assert(/[│┃█]$/.test(pinned), `the scrollbar should remain visible: ${JSON.stringify(pinned)}`);

	dispatchClick(tui, terminalWidth(tui) - 1, 0);
	assert.equal(scrollView.scrollTop, 0, "the top scrollbar cell scrolls instead of jumping to the user message");
});

test("keeps Pi's jump-to-latest indicator working alongside the pinned row", () => {
	const lines = [
		`${USER_START}pinned user${END}`,
		...Array.from({ length: 12 }, (_, index) => `reply ${index}`),
	];
	const { tui, scrollView } = createTranscript(lines, 6, {
		follow: "end",
		scrollToEndIndicator: () => " ↓ Jump to latest ",
	});
	scrollView.scrollTo(3);
	tui.renderNow();
	assert(scrollView.scrollTop < lines.length - 6);

	dispatchClick(tui, Math.floor(terminalWidth(tui) / 2), 5);
	assert.equal(scrollView.scrollTop, lines.length - 6);
	assert.equal(scrollView.isFollowingEnd, true);
});

function terminalWidth(tui: TuiAltScreen): number {
	return tui.terminal.columns;
}
