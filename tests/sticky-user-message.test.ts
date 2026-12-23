import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { getMarkdownTheme, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import {
	ScrollView,
	TuiAltScreen,
	type Component,
	type Terminal,
	visibleWidth,
} from "@earendil-works/pi-tui";
import {
	findScrolledUserMessage,
	getLifecycleState,
} from "../extensions/sticky-user-message.ts";
import registerUserMessageBackground from "../extensions/index.ts";
import {
	createFakePi,
	EXPECTED_BACKGROUND,
	getScrollContentLines,
	loadAccentTheme,
	USER_MESSAGE_MARKER,
} from "./test-helpers.ts";

const THEME_KEY = Symbol.for("@earendil-works/pi-coding-agent:theme");
const START = "\x1b]133;A\x07";
const USER_START = `${START}${USER_MESSAGE_MARKER}`;
const END = "\x1b]133;B\x07\x1b]133;C\x07";
const STICKY_PATCH_KEY = Symbol.for("pi-accent-user-message:sticky-user-message-patch");
const RENDER_PATCH_KEY = Symbol.for("pi-accent-user-message:user-message-render-patch");

type TuiAltScreenPrototype = {
	compositeScrollToEndIndicator: unknown;
	handleScrollToEndIndicatorMouseEvent: unknown;
	doRender: unknown;
};

const proto = TuiAltScreen.prototype as unknown as TuiAltScreenPrototype;
const savedDescriptors = [
	...(["compositeScrollToEndIndicator", "handleScrollToEndIndicatorMouseEvent", "doRender", STICKY_PATCH_KEY].map(
		(key) => ({ target: proto as object, key, descriptor: Object.getOwnPropertyDescriptor(proto, key) }),
	)),
	...(["render", RENDER_PATCH_KEY].map((key) => ({
		target: UserMessageComponent.prototype as object,
		key,
		descriptor: Object.getOwnPropertyDescriptor(UserMessageComponent.prototype, key),
	}))),
];
const globals = globalThis as typeof globalThis & Record<symbol, unknown>;
const originalTheme = globals[THEME_KEY];

before(() => {
	globals[THEME_KEY] = loadAccentTheme();
	const fake = createFakePi();
	registerUserMessageBackground(fake.pi);
	fake.emitSessionStart();
	// Re-install to exercise idempotent wrapping from the outset.
	fake.emitSessionStart();
});

after(() => {
	getLifecycleState().active = false;
	for (const { target, key, descriptor } of savedDescriptors.reverse()) {
		if (descriptor) Object.defineProperty(target, key, descriptor);
		else delete (target as Record<string | symbol, unknown>)[key];
	}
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
	const writes: string[] = [];
	const terminal = {
		columns: 32,
		rows: height,
		write(data: string): void {
			writes.push(data);
		},
		hideCursor(): void {},
		showCursor(): void {},
		stop(): void {},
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
	return { tui, scrollView, writes };
}

function viewportInput(tui: TuiAltScreen, data: string): { consume?: boolean } | undefined {
	return (tui as unknown as { handleViewportInput(input: string): { consume?: boolean } | undefined })
		.handleViewportInput(data);
}

function press(tui: TuiAltScreen, x = 0, y = 0): { consume?: boolean } | undefined {
	return viewportInput(tui, `\x1b[<0;${x + 1};${y + 1}M`);
}

function release(tui: TuiAltScreen, x = 0, y = 0): void {
	viewportInput(tui, `\x1b[<0;${x + 1};${y + 1}m`);
}

function clickAt(tui: TuiAltScreen, x: number, y: number): void {
	press(tui, x, y);
	release(tui, x, y);
}

function visibleLine(line: string | undefined): string {
	return stripVTControlCharacters(line ?? "");
}

function terminalWidth(tui: TuiAltScreen): number {
	return tui.terminal.columns;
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

test("handles native paddingY=1 leading blank row in findScrolledUserMessage", () => {
	const lines = [
		`${START}${USER_MESSAGE_MARKER}\x1b[48;2;235;231;228m          \x1b[49m`,
		"\x1b[48;2;235;231;228m native body text   \x1b[49m",
		`\x1b[48;2;235;231;228m          \x1b[49m${END}`,
		...Array.from({ length: 10 }, (_, i) => `reply ${i}`),
	];
	assert.equal(findScrolledUserMessage(lines, 0), undefined);
	assert.equal(findScrolledUserMessage(lines, 1), undefined, "viewport top on content row stays unpinned");
	assert.equal(findScrolledUserMessage(lines, 1.8), undefined, "fractional scrollTop truncates to 1");
	assert.deepEqual(findScrolledUserMessage(lines, 2), { startRow: 0, sourceLine: lines[1] });

	const blankDegenerate = [
		`${START}${USER_MESSAGE_MARKER}\x1b[48;2;235;231;228m   \x1b[49m`,
		"\x1b[48;2;235;231;228m    \x1b[49m",
		"reply",
	];
	assert.equal(findScrolledUserMessage(blankDegenerate, 2), undefined, "never pin an all-blank block");

	const singleTextRow = [`${USER_START}single line body${END}`, "reply"];
	assert.deepEqual(findScrolledUserMessage(singleTextRow, 1), {
		startRow: 0,
		sourceLine: singleTextRow[0],
	});
});

test("marks private role only in fullscreen layout, never in direct render", () => {
	const component = new UserMessageComponent("actual user", getMarkdownTheme(), 0);
	const direct = component.render(40);
	assert(direct[0]?.startsWith(START));
	assert(!direct.some((line) => line.includes(USER_MESSAGE_MARKER)));

	const { tui } = createTranscript([]);
	// Re-mount the real component so its render runs inside doRender.
	tui.setLayoutRoot(
		new ScrollView(
			{ render: (w: number) => component.render(w), invalidate() {} },
			{ primary: true, follow: "none" },
		),
	);
	tui.renderNow(true);
	assert(getScrollContentLines(tui)?.[0]?.startsWith(USER_START));
});

test("pins native paddingY=1 message only after its text row scrolls off and jumps to block start", () => {
	const component = new UserMessageComponent("native user text", getMarkdownTheme(), 1);
	const replies = Array.from({ length: 20 }, (_, index) => `reply line ${index}`);
	const { tui } = createTranscript([], 6);
	const document: Component = {
		render: (width: number) => [...component.render(width), ...replies],
		invalidate(): void {},
	};
	const scrollView = new ScrollView(document, { primary: true, follow: "none" });
	tui.setLayoutRoot(scrollView);
	tui.renderNow(true);
	const primary = scrollView;
	primary.scrollTo(1);
	tui.renderNow();
	// scrollTop=1 lands on the content row; no pinned bar covers it and clicking does not jump.
	assert(visibleLine(tui.getScreenLines()[0]).includes("native user text"));
	assert.deepEqual(press(tui, 4, 0), { consume: true });
	assert.equal(primary.scrollTop, 1, "no pinned rectangle exists at scrollTop 1");
	release(tui, 4, 0);

	primary.scrollTo(2);
	tui.renderNow();
	assert(visibleLine(tui.getScreenLines()[0]).includes("native user text"), "pinned bar shows text row");
	assert(tui.getScreenLines().every((line) => !line.includes(USER_MESSAGE_MARKER)));

	assert.deepEqual(press(tui, 4, 0), { consume: true });
	assert.equal(primary.scrollTop, 0, "press jumps to message block startRow 0");
	release(tui, 4, 0);
	assert.equal(primary.scrollTop, 0, "release does not move scroll again");
	tui.renderNow();
	assert.equal(visibleLine(tui.getScreenLines()[0]).trim(), "", "block start row is native blank line");
	press(tui, 4, 0);
	assert.equal(primary.scrollTop, 0, "pinned bar hidden after jumping back");
	release(tui, 4, 0);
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
	const { tui, scrollView, writes } = createTranscript(lines);
	press(tui, 0, 0);
	assert.equal(scrollView.scrollTop, 0, "nothing is pinned at scrollTop 0");
	release(tui, 0, 0);
	assert(!tui.getScreenLines()[0]?.includes(USER_MESSAGE_MARKER), "private markers never reach terminal output");
	assert(!writes.join("").includes(USER_MESSAGE_MARKER));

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

	// Non-pinned row click passes through without moving scroll.
	clickAt(tui, 0, 1);
	assert.equal(scrollView.scrollTop, 5);
	tui.renderNow();

	// Pinned row click jumps on press; release does not trigger underlying click/scroll.
	const result = press(tui, 4, 0);
	assert.deepEqual(result, { consume: true });
	assert.equal(scrollView.scrollTop, 3, "press immediately jumps to original message startRow");
	release(tui, 4, 0);
	tui.renderNow();
	assert.equal(scrollView.scrollTop, 3, "scrollTop does not change on release");

	assert(visibleLine(tui.getScreenLines()[0]).includes("second user"));
	press(tui, 4, 0);
	assert.equal(scrollView.scrollTop, 3, "the jumped-to message is not covered by another pinned bar");
	release(tui, 4, 0);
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

	press(tui);
	assert.equal(scrollView.scrollTop, 0);
	release(tui);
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

	press(tui);
	assert.equal(scrollView.scrollTop, 0);
	release(tui);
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
	scrollView.scrollTo(2);
	tui.renderNow();
	assert(visibleLine(tui.getScreenLines()[0]).includes("pinned user"));

	const overlay = tui.showOverlay(
		{ render: () => ["dialog"], invalidate(): void {} },
		{ nonCapturing: true },
	);
	tui.renderNow();
	assert(!visibleLine(tui.getScreenLines()[0]).startsWith("pinned user"));
	// Click at the former pinned bar position: overlay/pinned suppression prevents a jump to 0.
	const beforeOverlayClick = scrollView.scrollTop;
	clickAt(tui, 0, 0);
	tui.renderNow();
	assert.equal(scrollView.scrollTop, beforeOverlayClick, "clicking fixed bar position under overlay must not jump");

	overlay.hide();
	tui.renderNow();
	assert(visibleLine(tui.getScreenLines()[0]).includes("pinned user"));
	press(tui);
	assert.equal(scrollView.scrollTop, 0);
	release(tui);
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

	clickAt(tui, terminalWidth(tui) - 1, 0);
	tui.renderNow();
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

	clickAt(tui, Math.floor(terminalWidth(tui) / 2), 5);
	assert.equal(scrollView.scrollTop, lines.length - 6);
	assert.equal(scrollView.isFollowingEnd, true);
});

test("real accent theme fixture background matches expected sequence", () => {
	const theme = loadAccentTheme();
	assert.equal(theme.name, "pi-accent-user-message-light");
	assert(theme.bg("userMessageBg", "x").includes(EXPECTED_BACKGROUND));
});
