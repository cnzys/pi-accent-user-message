import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Theme, UserMessageComponent, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { TuiAltScreen, type Component, type Terminal } from "@earendil-works/pi-tui";
import { getLifecycleState } from "../extensions/sticky-user-message.ts";

export const THEME_KEY = Symbol.for("@earendil-works/pi-coding-agent:theme");
export const EXPECTED_BACKGROUND = "\x1b[48;2;235;231;228m";
export const USER_MESSAGE_MARKER = "\x1b_pi-accent-user-message:user\x07";
export const RENDER_PATCH_KEY = Symbol.for("pi-accent-user-message:user-message-render-patch");
export const STICKY_PATCH_KEY = Symbol.for("pi-accent-user-message:sticky-user-message-patch");

type Handler = (...args: any[]) => unknown;

export function createFakePi() {
	const handlers = new Map<string, Handler[]>();
	const fakePi = {
		on(event: string, callback: Handler) {
			const list = handlers.get(event) ?? [];
			list.push(callback);
			handlers.set(event, list);
			return () => {
				const index = list.indexOf(callback);
				if (index >= 0) list.splice(index, 1);
			};
		},
	};
	const emit = (event: string, arg: unknown) => {
		for (const callback of [...(handlers.get(event) ?? [])]) {
			callback(arg, {});
		}
	};
	return {
		pi: fakePi as unknown as ExtensionAPI,
		handlers,
		emitSessionStart() {
			emit("session_start", { type: "session_start" });
		},
		emitSessionShutdown(reason: string) {
			emit("session_shutdown", { type: "session_shutdown", reason });
		},
	};
}

export function loadAccentTheme(): Theme {
	const json = JSON.parse(
		readFileSync(new URL("../themes/pi-accent-user-message-light.json", import.meta.url), "utf8"),
	) as {
		name: string;
		appearance: "light" | "dark";
		vars: Record<string, string>;
		colors: Record<string, string>;
	};
	const resolve = (value: string): string => {
		if (value.startsWith("#") || value.startsWith("oklch(") || value.startsWith("okhsl(")) {
			return value;
		}
		const referenced = json.vars[value];
		assert(referenced !== undefined, `unknown theme var: ${value}`);
		return resolve(referenced);
	};
	const colors: Record<string, string> = {};
	for (const [token, value] of Object.entries(json.colors)) {
		colors[token] = resolve(value);
	}
	const theme = new Theme(
		colors as ConstructorParameters<typeof Theme>[0],
		{} as ConstructorParameters<typeof Theme>[1],
		"truecolor",
		{ name: json.name, appearance: json.appearance },
	);
	assert.equal(theme.name, "pi-accent-user-message-light");
	assert(theme.bg("userMessageBg", "x").includes(EXPECTED_BACKGROUND));
	assert.notEqual(theme.bg("selectedBg", "x"), theme.bg("userMessageBg", "x"));
	return theme;
}

export function useAccentTheme(): { theme: Theme; restore(): void } {
	const globals = globalThis as typeof globalThis & Record<symbol, unknown>;
	const previous = globals[THEME_KEY];
	const theme = loadAccentTheme();
	globals[THEME_KEY] = theme;
	return {
		theme,
		restore() {
			if (previous === undefined) delete globals[THEME_KEY];
			else globals[THEME_KEY] = previous;
		},
	};
}

export function snapshotPrototypes() {
	const targets: Array<{
		prototype: object;
		keys: Array<string | symbol>;
	}> = [
		{
			prototype: UserMessageComponent.prototype,
			keys: ["render", "handleMouse", "__toolboxFramed", RENDER_PATCH_KEY],
		},
		{
			prototype: TuiAltScreen.prototype,
			keys: [
				"compositeScrollToEndIndicator",
				"handleScrollToEndIndicatorMouseEvent",
				"doRender",
				STICKY_PATCH_KEY,
			],
		},
	];
	const saved = targets.flatMap(({ prototype, keys }) =>
		keys.map((key) => ({
			prototype,
			key,
			descriptor: Object.getOwnPropertyDescriptor(prototype, key),
		})),
	);
	const globals = globalThis as typeof globalThis & Record<symbol, unknown>;
	const previousTheme = globals[THEME_KEY];
	let restored = false;

	return {
		restore() {
			if (restored) return;
			restored = true;
			for (const { prototype, key, descriptor } of saved.reverse()) {
				if (descriptor) Object.defineProperty(prototype, key, descriptor);
				else delete (prototype as Record<string | symbol, unknown>)[key];
			}
			const state = getLifecycleState();
			state.active = false;
			state.renderGeneration += 1;
			state.stickyGeneration += 1;
			if (previousTheme === undefined) delete globals[THEME_KEY];
			else globals[THEME_KEY] = previousTheme;
		},
	};
}

export function createMockTerminal(columns = 40, rows = 10) {
	const writes: string[] = [];
	const terminal = {
		columns,
		rows,
		write(data: string): void {
			writes.push(data);
		},
		hideCursor(): void {},
		showCursor(): void {},
		stop(): void {},
	};
	return { terminal: terminal as unknown as Terminal, writes };
}

interface LayoutBoxLike {
	children?: LayoutBoxLike[];
	scrollContentLines?: readonly string[];
}

/** Read scrollContentLines from TuiAltScreen's private currentLayout frame. */
export function getScrollContentLines(tui: TuiAltScreen): readonly string[] | undefined {
	const layout = (tui as unknown as { currentLayout?: { root?: LayoutBoxLike } }).currentLayout;
	const visit = (box: LayoutBoxLike | undefined): readonly string[] | undefined => {
		if (!box) return undefined;
		if (box.scrollContentLines) return box.scrollContentLines;
		for (const child of box.children ?? []) {
			const found = visit(child);
			if (found) return found;
		}
		return undefined;
	};
	return visit(layout?.root);
}

export function mountStaticLines(lines: readonly string[]): Component {
	return {
		render: () => lines,
		invalidate(): void {},
	};
}
