import assert from "node:assert/strict";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";
import { getMarkdownTheme, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import { ScrollView, TuiAltScreen, stripTerminalSequences } from "@earendil-works/pi-tui";
import { patchContainerBoxes } from "pi-tidy";
import registerUserMessageBackground from "../extensions/index.ts";
import {
	findScrolledUserMessage,
	getLifecycleState,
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

const USER_MESSAGE_TIME = Symbol.for("pi-tidy:user-message-time");
const OSC133_ZONE_START = "\x1b]133;A\x07";
const OSC133_SUFFIX = "\x1b]133;B\x07\x1b]133;C\x07";

function mountDocument(component: UserMessageComponent, extraLines = 20) {
	return {
		render(width: number): string[] {
			return [...component.render(width), ...Array.from({ length: extraLines }, (_, i) => `reply ${i}`)];
		},
		invalidate(): void {},
	};
}

function createAltScreen(document: { render(width: number): readonly string[]; invalidate(): void }, rows = 8) {
	const { terminal, writes } = createMockTerminal(40, rows);
	const tui = new TuiAltScreen(terminal, undefined, undefined, {});
	const scrollView = new ScrollView(document, { primary: true, follow: "none" });
	tui.setLayoutRoot(scrollView);
	(tui as unknown as { altScreenActive: boolean }).altScreenActive = true;
	return { tui, scrollView, writes };
}

test("restores userMessageBg and selects content after the real pi-tidy rail renderer", () => {
	const snapshot = snapshotPrototypes();
	const { restore: restoreTheme } = useAccentTheme();
	try {
		patchContainerBoxes(
			{ user: "borderMuted", custom: "borderMuted" },
			{ icons: true, includeUser: true, enabled: true, userTime: true, userOpen: true },
		);
		const timestamp = new Date();
		timestamp.setHours(3, 26, 0, 0);
		const component = new UserMessageComponent(
			"hello",
			getMarkdownTheme(),
			0,
			[],
			"message-id",
			timestamp.toISOString(),
		);
		(component as UserMessageComponent & Record<symbol, unknown>)[USER_MESSAGE_TIME] = timestamp.getTime();
		const tidyLines = component.render(30);
		const tidyVisible = tidyLines.map(stripVTControlCharacters);
		assert(tidyLines.every((line) => !line.includes(EXPECTED_BACKGROUND)), JSON.stringify(tidyLines));
		assert(tidyVisible.some((line) => line.includes("hello")));
		assert(tidyVisible.some((line) => line.includes("03:26")));
		assert(tidyLines[0]?.startsWith(OSC133_ZONE_START));
		assert(tidyLines.at(-1)?.startsWith(OSC133_SUFFIX));

		const fake = createFakePi();
		registerUserMessageBackground(fake.pi);
		fake.emitSessionStart();

		const directLines = component.render(30);
		assert(directLines.length > 0);
		assert(directLines.every((line) => line.includes(EXPECTED_BACKGROUND)));
		assert.deepEqual(directLines.map(stripTerminalSequences), tidyVisible);
		assert(directLines[0]?.startsWith(OSC133_ZONE_START));
		assert(!directLines.some((line) => line.includes(USER_MESSAGE_MARKER)), "direct render omits APC");
		assert(directLines.at(-1)?.startsWith(OSC133_SUFFIX));

		const { tui } = createAltScreen(mountDocument(component), 6);
		tui.renderNow();
		const layoutLines = getScrollContentLines(tui);
		assert(layoutLines);
		assert(layoutLines[0]?.includes(USER_MESSAGE_MARKER));
		assert(tui.getScreenLines().every((line) => !line.includes(USER_MESSAGE_MARKER)));
		assert.deepEqual(findScrolledUserMessage(layoutLines, layoutLines.length), {
			startRow: 0,
			sourceLine: layoutLines[1],
		});
	} finally {
		snapshot.restore();
		restoreTheme();
	}
});

test("real patchContainerBoxes with three shutdown(reload) -> session_start cycles neither stacks nor drifts", () => {
	const snapshot = snapshotPrototypes();
	const { restore: restoreTheme } = useAccentTheme();
	try {
		patchContainerBoxes(
			{ user: "borderMuted", custom: "borderMuted" },
			{ icons: false, includeUser: true, enabled: true },
		);
		const tidyRender = UserMessageComponent.prototype.render;
		const component = new UserMessageComponent("cycle user text", getMarkdownTheme(), 0);
		const baseline = component.render(36).map(stripVTControlCharacters);

		const fake = createFakePi();
		registerUserMessageBackground(fake.pi);
		for (let cycle = 0; cycle < 3; cycle += 1) {
			fake.emitSessionStart();
			assert(getLifecycleState().active);
			const lines = component.render(36);
			assert.deepEqual(lines.map(stripTerminalSequences), baseline);
			for (const line of lines) {
				assert(line.includes(EXPECTED_BACKGROUND));
			}
			assert.equal(
				lines[0]?.split("\x1b[48;2;235;231;228m").length,
				2,
				"background applied exactly once",
			);
			assert(!lines.some((line) => line.includes(USER_MESSAGE_MARKER)));

			const { tui, scrollView } = createAltScreen(mountDocument(component), 6);
			tui.renderNow();
			scrollView.scrollTo(5);
			tui.renderNow();
			assert(tui.getScreenLines()[0] && stripVTControlCharacters(tui.getScreenLines()[0]!).includes("cycle user text"));
			assert(tui.getScreenLines().every((line) => !line.includes(USER_MESSAGE_MARKER)));

			fake.emitSessionShutdown("reload");
			assert(!getLifecycleState().active);
			assert.equal(UserMessageComponent.prototype.render, tidyRender, "restored to pi-tidy render");
		}
	} finally {
		snapshot.restore();
		restoreTheme();
	}
});
