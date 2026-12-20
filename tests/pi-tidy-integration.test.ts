import assert from "node:assert/strict";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";
import {
	getMarkdownTheme,
	Theme,
	UserMessageComponent,
} from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { patchContainerBoxes } from "pi-tidy";
import { installUserMessageBackground } from "../extensions/index.ts";
import {
	findScrolledUserMessage,
	installStickyUserMessage,
} from "../extensions/sticky-user-message.ts";

const THEME_KEY = Symbol.for("@earendil-works/pi-coding-agent:theme");
const EXPECTED_BACKGROUND = "\x1b[48;2;235;231;228m";
const USER_MESSAGE_TIME = Symbol.for("pi-tidy:user-message-time");
const OSC133_ZONE_START = "\x1b]133;A\x07";
const OSC133_SUFFIX = "\x1b]133;B\x07\x1b]133;C\x07";

test("restores userMessageBg and selects content after the real pi-tidy rail renderer", () => {
	const currentTheme = new Theme(
		{
			userMessageText: "#3b3f41",
			borderMuted: "#538caf",
			muted: "#697175",
			dim: "#697175",
			text: "#303030",
			thinkingXhigh: "#705aae",
		} as ConstructorParameters<typeof Theme>[0],
		{ userMessageBg: "#EBE7E4", selectedBg: "#EBE7E4" } as ConstructorParameters<typeof Theme>[1],
		"truecolor",
		{ name: "pi-accent-user-message-light", appearance: "light" },
	);
	(globalThis as typeof globalThis & Record<symbol, unknown>)[THEME_KEY] = currentTheme;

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

	installUserMessageBackground();
	installStickyUserMessage();
	const restoredLines = component.render(30);
	assert(restoredLines.length > 0);
	assert(restoredLines.every((line) => line.includes(EXPECTED_BACKGROUND)));
	assert.deepEqual(restoredLines.map(stripTerminalSequences), tidyVisible);
	assert(restoredLines[0]?.startsWith(OSC133_ZONE_START));
	assert(restoredLines[0]?.includes("\x1b_pi-accent-user-message:user\x07"));
	assert(restoredLines.at(-1)?.startsWith(OSC133_SUFFIX));
	assert.deepEqual(findScrolledUserMessage([...restoredLines, "reply"], restoredLines.length), {
		startRow: 0,
		sourceLine: restoredLines[1],
	});
});
