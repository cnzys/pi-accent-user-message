import assert from "node:assert/strict";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";
import { getMarkdownTheme, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import { ScrollView, TuiAltScreen } from "@earendil-works/pi-tui";
import { patchContainerBoxes } from "pi-tidy";
import registerUserMessageBackground from "../extensions/index.ts";
import {
	createFakePi,
	createMockTerminal,
	EXPECTED_BACKGROUND,
	USER_MESSAGE_MARKER,
	snapshotPrototypes,
	useAccentTheme,
} from "./test-helpers.ts";

function installPiTidyBoxes(): void {
	patchContainerBoxes(
		{ user: "borderMuted", custom: "borderMuted" },
		{ icons: false, includeUser: true, enabled: true },
	);
}

function createScrolledAltScreen(component: UserMessageComponent) {
	const document = {
		render: (width: number) => [
			...component.render(width),
			...Array.from({ length: 20 }, (_, i) => `reply ${i}`),
		],
		invalidate(): void {},
	};
	const { terminal, writes } = createMockTerminal(40, 6);
	const tui = new TuiAltScreen(terminal, undefined, undefined, {});
	const scrollView = new ScrollView(document, { primary: true, follow: "none" });
	tui.setLayoutRoot(scrollView);
	(tui as unknown as { altScreenActive: boolean }).altScreenActive = true;
	tui.renderNow();
	scrollView.scrollTo(5);
	tui.renderNow();
	return { tui, scrollView, writes };
}

function assertFullyInstalled(component: UserMessageComponent): void {
	const direct = component.render(30);
	assert(direct.every((line) => line.includes(EXPECTED_BACKGROUND)), JSON.stringify(direct));
	assert(direct.some((line) => stripVTControlCharacters(line).includes("load order")));
	assert(!direct.some((line) => line.includes(USER_MESSAGE_MARKER)));

	const { tui, writes } = createScrolledAltScreen(component);
	const pinned = stripVTControlCharacters(tui.getScreenLines()[0] ?? "");
	assert(pinned.includes("load order"), `expected pinned bar, got ${JSON.stringify(tui.getScreenLines())}`);
	assert(tui.getScreenLines().every((line) => !line.includes(USER_MESSAGE_MARKER)));
	assert(!writes.join("").includes(USER_MESSAGE_MARKER));
}

test("pi-tidy patches first and session_start installs outermost via default entry", () => {
	const snapshot = snapshotPrototypes();
	const { restore: restoreTheme } = useAccentTheme();
	try {
		installPiTidyBoxes();
		const component = new UserMessageComponent("load order", getMarkdownTheme(), 0);
		const tidyLines = component.render(30);
		assert(tidyLines.every((line) => !line.includes(EXPECTED_BACKGROUND)));

		const tuiProto = TuiAltScreen.prototype as unknown as Record<string, unknown>;
		const initialComposite = tuiProto.compositeScrollToEndIndicator;

		const fake = createFakePi();
		registerUserMessageBackground(fake.pi);
		fake.emitSessionStart();

		const restoredLines = component.render(30);
		assert(restoredLines.every((line) => line.includes(EXPECTED_BACKGROUND)));
		assert.deepEqual(
			restoredLines.map(stripVTControlCharacters),
			tidyLines.map(stripVTControlCharacters),
		);
		assert.notEqual(tuiProto.compositeScrollToEndIndicator, initialComposite);
		assertFullyInstalled(component);
	} finally {
		snapshot.restore();
		restoreTheme();
	}
});

test("session_start runs first, pi-tidy patches after, and later session_start wraps pi-tidy", () => {
	const snapshot = snapshotPrototypes();
	const { restore: restoreTheme } = useAccentTheme();
	try {
		const fake = createFakePi();
		registerUserMessageBackground(fake.pi);
		fake.emitSessionStart();

		// pi-tidy wraps our already-installed renderer; the next session_start must
		// re-wrap pi-tidy rather than leaving tidy outside or bypassing it.
		installPiTidyBoxes();
		const beforeSecondStart = UserMessageComponent.prototype.render;
		fake.emitSessionStart();
		assert.notEqual(UserMessageComponent.prototype.render, beforeSecondStart);

		const component = new UserMessageComponent("load order", getMarkdownTheme(), 0);
		assertFullyInstalled(component);
	} finally {
		snapshot.restore();
		restoreTheme();
	}
});
