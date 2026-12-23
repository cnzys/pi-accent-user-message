import { UserMessageComponent, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import {
	getLifecycleState,
	installStickyUserMessage,
	isRenderingAltScreen,
	markUserMessageLines,
	uninstallStickyUserMessage,
} from "./sticky-user-message.ts";

const THEME_KEY = Symbol.for("@earendil-works/pi-coding-agent:theme");

const THEME_NAME = "pi-accent-user-message-light";
const PATCH_STATE = Symbol.for("pi-accent-user-message:user-message-render-patch");
// pi-tidy's wrapBoundaryRender skips functions carrying this marker.
const GROUP_BOUNDARY_WRAPPER = Symbol.for("pi-toolbox:group-boundary");
const OSC133_PREFIX_RE = /^(?:\x1b\]133;[ABC]\x07)+/;
const OSC133_SUFFIX_RE = /(?:\x1b\]133;[ABC]\x07)+$/;
const BG_FILL_RE = /\x1b\[48;[0-9;]*m|\x1b\[(?:4[0-7]|10[0-7])m/g;
const BG_RESET_RE = /\x1b\[49m/g;

interface ThemeBackground {
	bg(color: "userMessageBg", text: string): string;
}

interface PatchState {
	originalRender: UserMessageComponent["render"];
	wrappedRender: UserMessageComponent["render"];
}

type PatchedPrototype = UserMessageComponent & {
	[PATCH_STATE]?: PatchState;
};

function isTerminalImage(line: string): boolean {
	return line.includes("\x1b_G") || line.includes("\x1b]1337;File=");
}

function getCurrentTheme(): Theme | undefined {
	return (globalThis as typeof globalThis & Record<symbol, Theme | undefined>)[THEME_KEY];
}

/** Reapply one uniform background after pi-tidy strips Pi's original fills. */
export function restoreUserMessageBackground(
	lines: readonly string[],
	currentTheme: ThemeBackground,
): string[] {
	return lines.map((line) => {
		if (!line || isTerminalImage(line)) return line;

		const prefix = line.match(OSC133_PREFIX_RE)?.[0] ?? "";
		const afterPrefix = line.slice(prefix.length);
		const suffix = afterPrefix.match(OSC133_SUFFIX_RE)?.[0] ?? "";
		const contentEnd = suffix ? afterPrefix.length - suffix.length : afterPrefix.length;
		const content = afterPrefix.slice(0, contentEnd);
		if (!content) return line;
		const withoutBackground = content.replace(BG_FILL_RE, "").replace(BG_RESET_RE, "");
		return prefix + currentTheme.bg("userMessageBg", withoutBackground) + suffix;
	});
}

export function uninstallUserMessageBackground(): void {
	const proto = UserMessageComponent.prototype as PatchedPrototype;
	const patch = proto[PATCH_STATE];
	if (!patch) return;
	// Leave a third-party outer wrapper untouched; our inner wrapper is inert
	// because session_shutdown deactivated the shared lifecycle box.
	if (proto.render !== patch.wrappedRender) return;
	proto.render = patch.originalRender;
	delete proto[PATCH_STATE];
}

/**
 * Wrap the current renderer, which may already be pi-tidy's frame renderer.
 * Reload replaces our previous wrapper instead of stacking another copy.
 */
export function installUserMessageBackground(): void {
	const state = getLifecycleState();
	state.active = true;
	state.renderGeneration += 1;
	const generation = state.renderGeneration;

	const proto = UserMessageComponent.prototype as PatchedPrototype;
	const previousPatch = proto[PATCH_STATE];
	const currentRender = proto.render;
	// Reload unwraps our own topmost wrapper. If pi-tidy wrapped us later,
	// wrap its renderer instead of bypassing it with our old originalRender.
	const originalRender =
		previousPatch?.wrappedRender === currentRender ? previousPatch.originalRender : currentRender;

	const wrappedRender = function (this: UserMessageComponent, width: number): readonly string[] {
		if (!state.active || state.renderGeneration !== generation) {
			return originalRender.call(this, width);
		}
		const lines = originalRender.call(this, width);
		const currentTheme = getCurrentTheme();
		const restored =
			currentTheme?.name === THEME_NAME ? restoreUserMessageBackground(lines, currentTheme) : lines;
		// Private role markers are only needed inside fullscreen compositing;
		// regular mode and exit restoration must never receive them.
		return isRenderingAltScreen() ? markUserMessageLines(restored) : restored;
	};
	if ((originalRender as unknown as Record<symbol, unknown>)[GROUP_BOUNDARY_WRAPPER]) {
		Object.assign(wrappedRender, { [GROUP_BOUNDARY_WRAPPER]: true });
	}

	proto.render = wrappedRender;
	Object.defineProperty(proto, PATCH_STATE, {
		value: { originalRender, wrappedRender } satisfies PatchState,
		configurable: true,
		writable: true,
	});
}

export default function (pi: ExtensionAPI): void {
	// All extension factories have run when session_start fires, so pi-tidy's
	// renderer is already installed regardless of package configuration order.
	pi.on("session_start", () => {
		installUserMessageBackground();
		installStickyUserMessage();
	});
	pi.on("session_shutdown", () => {
		getLifecycleState().active = false;
		uninstallUserMessageBackground();
		uninstallStickyUserMessage();
	});
}
