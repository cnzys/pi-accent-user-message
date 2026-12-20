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

const THEME_KEY = Symbol.for("@earendil-works/pi-coding-agent:theme");
const EXPECTED_BACKGROUND = "\x1b[48;2;235;231;228m";

test("session_start reinstall stays outermost when pi-tidy loaded later", () => {
	const currentTheme = new Theme(
		{
			userMessageText: "#3b3f41",
			borderMuted: "#538caf",
			muted: "#697175",
			text: "#303030",
			thinkingXhigh: "#705aae",
		} as ConstructorParameters<typeof Theme>[0],
		{ userMessageBg: "#EBE7E4", selectedBg: "#EBE7E4" } as ConstructorParameters<typeof Theme>[1],
		"truecolor",
		{ name: "pi-accent-user-message-light", appearance: "light" },
	);
	(globalThis as typeof globalThis & Record<symbol, unknown>)[THEME_KEY] = currentTheme;

	// Simulate an early install, then pi-tidy wrapping our renderer. The later
	// session_start install must wrap pi-tidy rather than bypassing it.
	installUserMessageBackground();
	patchContainerBoxes(
		{ user: "borderMuted", custom: "borderMuted" },
		{ icons: false, includeUser: true, enabled: true },
	);
	const component = new UserMessageComponent("load order", getMarkdownTheme(), 0);
	const tidyLines = component.render(30);
	assert(tidyLines.every((line) => !line.includes(EXPECTED_BACKGROUND)));

	installUserMessageBackground();
	const restoredLines = component.render(30);
	assert(restoredLines.every((line) => line.includes(EXPECTED_BACKGROUND)));
	assert.deepEqual(restoredLines.map(stripTerminalSequences), tidyLines.map(stripVTControlCharacters));
});
