import assert from "node:assert/strict";
import test from "node:test";
import { getMarkdownTheme, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import { ScrollView, TuiAltScreen, TuiMainScreen, stripTerminalSequences } from "@earendil-works/pi-tui";
import registerUserMessageBackground, {
	installUserMessageBackground,
	restoreUserMessageBackground,
} from "../extensions/index.ts";
import {
	getLifecycleState,
	installStickyUserMessage,
	isRenderingAltScreen,
	uninstallStickyUserMessage,
} from "../extensions/sticky-user-message.ts";
import {
	createFakePi,
	createMockTerminal,
	EXPECTED_BACKGROUND,
	USER_MESSAGE_MARKER,
	getScrollContentLines,
	snapshotPrototypes,
	useAccentTheme,
} from "./test-helpers.ts";

const OSC133_ZONE_START = "\x1b]133;A\x07";
const OSC133_SUFFIX = "\x1b]133;B\x07\x1b]133;C\x07";
const GROUP_BOUNDARY_WRAPPER = Symbol.for("pi-toolbox:group-boundary");

const testTheme = {
	name: "pi-accent-user-message-light",
	bg(color: string, text: string): string {
		return `<${color}>${text}</>`;
	},
};

interface AltScreenInternals {
	altScreenActive: boolean;
	afterTerminalStop(options: { preserveScreen?: boolean }): void;
}

function createAltScreen(document: { render(width: number): readonly string[]; invalidate(): void }, rows = 8) {
	const { terminal, writes } = createMockTerminal(40, rows);
	const tui = new TuiAltScreen(terminal, undefined, undefined, {});
	const scrollView = new ScrollView(document, { primary: true, follow: "none" });
	tui.setLayoutRoot(scrollView);
	const internals = tui as unknown as AltScreenInternals;
	internals.altScreenActive = true;
	return { tui, internals, scrollView, writes };
}

function countOccurrences(text: string, needle: string): number {
	return text.split(needle).length - 1;
}

test("restores a uniform background after pi-tidy strips fills", () => {
	const lines = [
		"\x1b[48;2;248;246;237m text \x1b[39m \x1b[49m",
		"\x1b[48;5;189mframed\x1b[49m",
		"\x1b[44mstandard color\x1b[49m",
	];
	assert.deepEqual(restoreUserMessageBackground(lines, testTheme), [
		"<userMessageBg> text \x1b[39m </>",
		"<userMessageBg>framed</>",
		"<userMessageBg>standard color</>",
	]);
});

test("keeps leading and trailing OSC 133 markers outside the background wrapper", () => {
	const first = `${OSC133_ZONE_START}\x1b[48;2;1;2;3m── first ──\x1b[49m`;
	const last = `${OSC133_SUFFIX}\x1b[48;2;1;2;3m── last ──\x1b[49m`;
	const trailing = `\x1b[48;2;1;2;3m── legacy ──\x1b[49m${OSC133_SUFFIX}`;
	assert.deepEqual(restoreUserMessageBackground([first, last, trailing], testTheme), [
		`${OSC133_ZONE_START}<userMessageBg>── first ──</>`,
		`${OSC133_SUFFIX}<userMessageBg>── last ──</>`,
		`<userMessageBg>── legacy ──</>${OSC133_SUFFIX}`,
	]);
});

test("leaves terminal image rows and empty rows unchanged", () => {
	const lines = ["", "\x1b_Gimage-data", "\x1b]1337;File=image-data"];
	assert.deepEqual(restoreUserMessageBackground(lines, testTheme), lines);
});

test("defers installation until session_start and restores prototypes on session_shutdown", () => {
	const snapshot = snapshotPrototypes();
	const { theme, restore: restoreTheme } = useAccentTheme();
	try {
		const proto = UserMessageComponent.prototype;
		const tuiProto = TuiAltScreen.prototype as unknown as Record<string, unknown>;
		const initialRender = proto.render;
		const initialComposite = tuiProto.compositeScrollToEndIndicator;
		const initialMouse = tuiProto.handleScrollToEndIndicatorMouseEvent;
		const initialDoRender = tuiProto.doRender;

		const fake = createFakePi();
		registerUserMessageBackground(fake.pi);
		assert.equal(proto.render, initialRender, "registration alone must not patch render");
		assert.equal(tuiProto.compositeScrollToEndIndicator, initialComposite);
		assert.equal(tuiProto.handleScrollToEndIndicatorMouseEvent, initialMouse);
		assert.equal(tuiProto.doRender, initialDoRender);

		fake.emitSessionStart();
		assert.notEqual(proto.render, initialRender);
		assert.notEqual(tuiProto.compositeScrollToEndIndicator, initialComposite);
		assert.notEqual(tuiProto.handleScrollToEndIndicatorMouseEvent, initialMouse);
		assert.notEqual(tuiProto.doRender, initialDoRender);
		assert.equal(getLifecycleState().active, true);

		// A repeated session_start replaces our wrappers rather than stacking them.
		fake.emitSessionStart();
		const component = new UserMessageComponent("deferred install", getMarkdownTheme(), 0);
		const lines = component.render(40);
		assert(lines.every((line) => line.includes(EXPECTED_BACKGROUND)));
		assert.equal(countOccurrences(lines.join(""), theme.getBgAnsi("userMessageBg")), lines.length);

		fake.emitSessionShutdown("reload");
		assert.equal(getLifecycleState().active, false);
		assert.equal(proto.render, initialRender);
		assert.equal(tuiProto.compositeScrollToEndIndicator, initialComposite);
		assert.equal(tuiProto.handleScrollToEndIndicatorMouseEvent, initialMouse);
		assert.equal(tuiProto.doRender, initialDoRender);
	} finally {
		snapshot.restore();
		restoreTheme();
	}
});

test("uninstall leaves third-party outer wrappers inert and stale generations pass through", () => {
	const snapshot = snapshotPrototypes();
	const { restore: restoreTheme } = useAccentTheme();
	try {
		const proto = UserMessageComponent.prototype as unknown as Record<symbol | string, unknown>;
		const tuiProto = TuiAltScreen.prototype as unknown as Record<string, unknown>;
		const baseRender = proto.render as UserMessageComponent["render"];
		const originalComposite = tuiProto.compositeScrollToEndIndicator;
		const originalMouse = tuiProto.handleScrollToEndIndicatorMouseEvent;

		const fake = createFakePi();
		registerUserMessageBackground(fake.pi);
		fake.emitSessionStart();
		const firstWrappedRender = proto.render as UserMessageComponent["render"];

		// Advancing generation makes the older closure a pure pass-through even while active.
		fake.emitSessionStart();
		const component = new UserMessageComponent("generation check", getMarkdownTheme(), 0);
		assert.deepEqual(
			firstWrappedRender.call(component, 40),
			baseRender.call(component, 40),
			"stale generation closure must not repaint or mark lines",
		);

		// Wrap current render and composite in third-party functions that uninstall cannot peel.
		const currentRender = proto.render as UserMessageComponent["render"];
		const currentComposite = tuiProto.compositeScrollToEndIndicator as (
			this: TuiAltScreen,
			screen: string[],
			layout: unknown,
			width: number,
		) => string[];
		const currentMouse = tuiProto.handleScrollToEndIndicatorMouseEvent as (
			this: TuiAltScreen,
			event: unknown,
		) => boolean;
		const thirdPartyRender = function (this: UserMessageComponent, width: number) {
			return currentRender.call(this, width);
		};
		const thirdPartyComposite = function (
			this: TuiAltScreen,
			screen: string[],
			layout: unknown,
			width: number,
		) {
			return currentComposite.call(this, screen, layout, width);
		};
		const thirdPartyMouse = function (this: TuiAltScreen, event: unknown) {
			return currentMouse.call(this, event);
		};
		proto.render = thirdPartyRender;
		tuiProto.compositeScrollToEndIndicator = thirdPartyComposite;
		tuiProto.handleScrollToEndIndicatorMouseEvent = thirdPartyMouse;

		fake.emitSessionShutdown("reload");
		assert.equal(getLifecycleState().active, false);
		assert.equal(proto.render, thirdPartyRender, "third-party top wrapper is left in place");
		assert.equal(tuiProto.compositeScrollToEndIndicator, thirdPartyComposite);
		assert.equal(tuiProto.handleScrollToEndIndicatorMouseEvent, thirdPartyMouse);

		const unpatchedLines = baseRender.call(component, 40);
		assert.deepEqual(
			proto.render.call(component, 40),
			unpatchedLines,
			"residual inner render wrapper is inert after shutdown",
		);

		// Residual composite/mouse closures must neither draw a pinned bar nor steal clicks.
		const longLines = [
			`${OSC133_ZONE_START}${USER_MESSAGE_MARKER}pinned target${OSC133_SUFFIX}`,
			...Array.from({ length: 20 }, (_, index) => `reply ${index}`),
		];
		const { tui, scrollView } = createAltScreen({ render: () => longLines, invalidate() {} }, 6);
		tui.renderNow();
		scrollView.scrollTo(5);
		tui.renderNow();
		assert.equal(scrollView.scrollTop, 5);
		assert(!stripTerminalSequences(tui.getScreenLines()[0] ?? "").includes("pinned target"));
		assert(tui.getScreenLines().every((line) => !line.includes(USER_MESSAGE_MARKER)));

		const routeMouse = (tui as unknown as { handleViewportInput(data: string): { consume?: boolean } | undefined })
			.handleViewportInput.bind(tui);
		routeMouse("\x1b[<0;1;1M");
		routeMouse("\x1b[<0;1;1m");
		assert.equal(scrollView.scrollTop, 5, "inactive mouse closure must not hijack clicks");

		// New session_start recovers, and session_shutdown("new") also restores.
		fake.emitSessionStart();
		assert.equal(getLifecycleState().active, true);
		assert.notEqual(proto.render, thirdPartyRender);
		fake.emitSessionShutdown("new");
		assert.equal(getLifecycleState().active, false);
		assert.notEqual(tuiProto.handleScrollToEndIndicatorMouseEvent, originalMouse);
		// composite and mouse were wrapped by third parties and never peeled by our uninstall.
		tuiProto.compositeScrollToEndIndicator = originalComposite;
		tuiProto.handleScrollToEndIndicatorMouseEvent = originalMouse;

		fake.emitSessionStart();
		const componentAfter = new UserMessageComponent("after new", getMarkdownTheme(), 0);
		assert(componentAfter.render(40).every((line) => line.includes(EXPECTED_BACKGROUND)));
		fake.emitSessionShutdown("reload");
		assert.deepEqual(component.render(40), unpatchedLines);
	} finally {
		snapshot.restore();
		restoreTheme();
	}
});

test("wraps pi-tidy once across reloads and only paints the target theme", () => {
	const snapshot = snapshotPrototypes();
	const { restore: restoreTheme } = useAccentTheme();
	let renderCalls = 0;
	const proto = UserMessageComponent.prototype;
	const originalRender = proto.render;
	proto.render = function (): readonly string[] {
		renderCalls += 1;
		return ["\x1b[48;2;248;246;237m─ user message ─\x1b[49m"];
	};
	try {
		const globals = globalThis as typeof globalThis & Record<symbol, unknown>;
		globals[Symbol.for("@earendil-works/pi-coding-agent:theme")] = testTheme;

		installUserMessageBackground();
		installUserMessageBackground();
		assert.deepEqual(proto.render(80), ["<userMessageBg>─ user message ─</>"]);
		assert.equal(renderCalls, 1, "reload must not stack render wrappers");

		globals[Symbol.for("@earendil-works/pi-coding-agent:theme")] = { ...testTheme, name: "light" };
		assert.deepEqual(proto.render(80), ["\x1b[48;2;248;246;237m─ user message ─\x1b[49m"]);
	} finally {
		snapshot.restore();
		restoreTheme();
		void originalRender;
	}
});

test("keeps one renderer call and fullscreen-only single role marker across alternating installs", () => {
	const snapshot = snapshotPrototypes();
	const { restore: restoreTheme } = useAccentTheme();
	const proto = UserMessageComponent.prototype;
	let renderCalls = 0;
	proto.render = function (): readonly string[] {
		renderCalls += 1;
		return [`${OSC133_ZONE_START}\x1b[48;2;1;2;3muser\x1b[49m`];
	};
	try {
		const globals = globalThis as typeof globalThis & Record<symbol, unknown>;
		globals[Symbol.for("@earendil-works/pi-coding-agent:theme")] = testTheme;

		installUserMessageBackground();
		installStickyUserMessage();
		installUserMessageBackground();
		installStickyUserMessage();

		const direct = proto.render(80);
		assert.equal(renderCalls, 1, "alternating reload installers must not stack user renderers");
		assert.deepEqual(direct, [`${OSC133_ZONE_START}<userMessageBg>user</>`]);
		assert(!isRenderingAltScreen());

		globals[Symbol.for("@earendil-works/pi-coding-agent:theme")] = {
			...testTheme,
			bg: (_color: string, text: string) => `\x1b[48;2;235;231;228m${text}\x1b[49m`,
		};
		const { tui } = createAltScreen({ render: (width) => proto.render(width), invalidate() {} }, 4);
		tui.renderNow();
		const contentLines = getScrollContentLines(tui);
		assert(contentLines);
		assert(contentLines[0]?.includes(USER_MESSAGE_MARKER), "fullscreen layout gets one marker");
		assert.equal(countOccurrences(contentLines[0] ?? "", USER_MESSAGE_MARKER), 1);
		assert(tui.getScreenLines().every((line) => !line.includes(USER_MESSAGE_MARKER)));
	} finally {
		snapshot.restore();
		restoreTheme();
	}
});

function simulateBoundaryInstall(): void {
	const proto = UserMessageComponent.prototype as unknown as {
		render: ((this: unknown, width: number) => readonly string[]) & Record<symbol, unknown>;
	};
	const render = proto.render;
	if (render[GROUP_BOUNDARY_WRAPPER]) return;
	const wrapped = function (this: unknown, width: number): readonly string[] {
		return render.call(this, width);
	} as typeof render;
	wrapped[GROUP_BOUNDARY_WRAPPER] = true;
	proto.render = wrapped;
}

test("boundary wrapper marker prevents pi-tidy boundary stacking across repeated installs", () => {
	const snapshot = snapshotPrototypes();
	const { restore: restoreTheme } = useAccentTheme();
	const proto = UserMessageComponent.prototype;
	let t0Calls = 0;
	let baseCalls = 0;
	try {
		const baseRender = function (this: unknown, _width: number): readonly string[] {
			baseCalls += 1;
			return [`${OSC133_ZONE_START}\x1b[48;2;248;246;237mboundary user\x1b[49m`];
		};
		const t0 = Object.assign(
			function (this: unknown, width: number): readonly string[] {
				t0Calls += 1;
				return baseRender.call(this, width);
			},
			{ [GROUP_BOUNDARY_WRAPPER]: true },
		);
		proto.render = t0 as typeof proto.render;

		const fake = createFakePi();
		registerUserMessageBackground(fake.pi);
		for (let round = 0; round < 3; round += 1) {
			fake.emitSessionStart();
			const beforeSimulate = proto.render;
			simulateBoundaryInstall();
			assert.equal(proto.render, beforeSimulate, "boundary install must not wrap outside us");
		}

		const component = new UserMessageComponent("ignored", getMarkdownTheme(), 0);
		const direct = proto.render.call(component, 40);
		assert.equal(t0Calls, 1);
		assert.equal(baseCalls, 1);
		assert(direct.every((line) => line.includes(EXPECTED_BACKGROUND)));
		assert.equal(countOccurrences(direct[0] ?? "", EXPECTED_BACKGROUND), 1);
		assert(!direct.some((line) => line.includes(USER_MESSAGE_MARKER)));

		// Inside fullscreen rendering one boundary + base call yields one marker.
		const { tui } = createAltScreen({ render: (w) => proto.render.call(component, w), invalidate() {} }, 4);
		tui.renderNow();
		const contentLines = getScrollContentLines(tui);
		assert.equal(countOccurrences(contentLines?.[0] ?? "", USER_MESSAGE_MARKER), 1);
		assert.equal(t0Calls, 2);
		assert.equal(baseCalls, 2);
	} finally {
		snapshot.restore();
		restoreTheme();
	}
});

test("marks private APC only during TuiAltScreen doRender and never writes it to terminals", () => {
	const snapshot = snapshotPrototypes();
	const { restore: restoreTheme } = useAccentTheme();
	try {
		const component = new UserMessageComponent("native fullscreen text", getMarkdownTheme(), 1);
		const fake = createFakePi();
		registerUserMessageBackground(fake.pi);
		fake.emitSessionStart();

		const direct = component.render(40);
		assert(direct.some((line) => line.includes("native fullscreen text")));
		assert(direct.every((line) => line.includes(EXPECTED_BACKGROUND) || line.includes("\x1b]133;")));
		assert(direct.every((line) => !line.includes(USER_MESSAGE_MARKER)));

		// Fullscreen renderNow: layout keeps APC, composited terminal output strips it.
		const doc = {
			render: (width: number) => component.render(width),
			invalidate() {},
		};
		const { tui, internals, writes } = createAltScreen(doc, 6);
		tui.renderNow();
		const contentLines = getScrollContentLines(tui);
		assert(contentLines?.some((line) => line.includes(USER_MESSAGE_MARKER)));
		assert(!writes.join("").includes(USER_MESSAGE_MARKER), "terminal writes must not contain APC");
		assert(!isRenderingAltScreen(), "depth returns to zero after doRender");

		// Exit writeback path never leaks APC either.
		const beforeStopWrites = writes.length;
		internals.afterTerminalStop({ preserveScreen: false });
		assert(!writes.slice(beforeStopWrites).join("").includes(USER_MESSAGE_MARKER));

		// Same component tree under TuiMainScreen stays marker-free.
		const mainMock = createMockTerminal(40, 10);
		const main = new TuiMainScreen(mainMock.terminal);
		main.addChild(component);
		main.renderNow();
		assert(!mainMock.writes.join("").includes(USER_MESSAGE_MARKER));
		assert(component.render(40).every((line) => !line.includes(USER_MESSAGE_MARKER)));

		// Fullscreen -> regular -> fullscreen round trip leaves no leaked depth.
		internals.altScreenActive = true;
		tui.renderNow();
		assert(getScrollContentLines(tui)?.some((line) => line.includes(USER_MESSAGE_MARKER)));
		assert(!isRenderingAltScreen());
		main.renderNow();
		assert(!mainMock.writes.join("").includes(USER_MESSAGE_MARKER));
		assert(component.render(40).every((line) => !line.includes(USER_MESSAGE_MARKER)));
	} finally {
		snapshot.restore();
		restoreTheme();
	}
});
