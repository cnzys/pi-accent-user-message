import assert from "node:assert/strict";
import test from "node:test";
import { UserMessageComponent, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import registerUserMessageBackground, {
	installUserMessageBackground,
	restoreUserMessageBackground,
} from "../extensions/index.ts";
import { installStickyUserMessage } from "../extensions/sticky-user-message.ts";

const THEME_KEY = Symbol.for("@earendil-works/pi-coding-agent:theme");
const OSC133_ZONE_START = "\x1b]133;A\x07";
const OSC133_SUFFIX = "\x1b]133;B\x07\x1b]133;C\x07";

const testTheme = {
	name: "pi-accent-user-message-light",
	bg(color: string, text: string): string {
		return `<${color}>${text}</>`;
	},
};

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

test("defers installation until all extension factories have run", () => {
	let eventName = "";
	let handler: unknown;
	const pi = {
		on(event: string, callback: unknown): void {
			eventName = event;
			handler = callback;
		},
	};
	registerUserMessageBackground(pi as unknown as ExtensionAPI);
	assert.equal(eventName, "session_start");
	assert.equal(typeof handler, "function");
});

test("wraps pi-tidy once across reloads and only paints the target theme", () => {
	const proto = UserMessageComponent.prototype;
	const originalRender = proto.render;
	const globals = globalThis as typeof globalThis & Record<symbol, unknown>;
	const originalTheme = globals[THEME_KEY];
	let renderCalls = 0;

	try {
		proto.render = function (): readonly string[] {
			renderCalls += 1;
			return ["\x1b[48;2;248;246;237m─ user message ─\x1b[49m"];
		};
		globals[THEME_KEY] = testTheme;

		installUserMessageBackground();
		installUserMessageBackground();
		assert.deepEqual(proto.render(80), ["<userMessageBg>─ user message ─</>"]);
		assert.equal(renderCalls, 1, "reload must not stack render wrappers");

		globals[THEME_KEY] = { ...testTheme, name: "light" };
		assert.deepEqual(proto.render(80), ["\x1b[48;2;248;246;237m─ user message ─\x1b[49m"]);
	} finally {
		proto.render = originalRender;
		if (originalTheme === undefined) delete globals[THEME_KEY];
		else globals[THEME_KEY] = originalTheme;
	}
});

test("keeps one renderer call and one role marker across alternating reload installations", () => {
	const proto = UserMessageComponent.prototype;
	const originalRender = proto.render;
	const globals = globalThis as typeof globalThis & Record<symbol, unknown>;
	const originalTheme = globals[THEME_KEY];
	const marker = "\x1b_pi-accent-user-message:user\x07";
	let renderCalls = 0;

	try {
		proto.render = function (): readonly string[] {
			renderCalls += 1;
			return [`${OSC133_ZONE_START}\x1b[48;2;1;2;3muser\x1b[49m`];
		};
		globals[THEME_KEY] = testTheme;

		installUserMessageBackground();
		installStickyUserMessage();
		installUserMessageBackground();
		installStickyUserMessage();
		const lines = proto.render(80);
		assert.equal(renderCalls, 1, "alternating reload installers must not stack user renderers");
		assert.deepEqual(lines, [`${OSC133_ZONE_START}${marker}<userMessageBg>user</>`]);
	} finally {
		proto.render = originalRender;
		if (originalTheme === undefined) delete globals[THEME_KEY];
		else globals[THEME_KEY] = originalTheme;
	}
});
