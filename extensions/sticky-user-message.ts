import {
	compositeTuiLine,
	stripTerminalSequences,
	TuiAltScreen,
	truncateToWidth,
	visibleWidth,
} from "@earendil-works/pi-tui";

const THEME_KEY = Symbol.for("@earendil-works/pi-coding-agent:theme");
const PATCH_STATE = Symbol.for("pi-accent-user-message:sticky-user-message-patch");
const LIFECYCLE_KEY = Symbol.for("pi-accent-user-message:lifecycle-state");
const OSC133_START_RE = /^\x1b\]133;A(?:\x07|\x1b\\)/;
const OSC133_RE = /\x1b\]133;[ABC](?:\x07|\x1b\\)/g;
// AssistantMessageComponent uses the same OSC 133 A marker as user messages.
// This private APC tag carries the missing role information through pi-tidy.
const USER_MESSAGE_MARKER = "\x1b_pi-accent-user-message:user\x07";
const USER_MESSAGE_MARKER_RE = /\x1b_pi-accent-user-message:user\x07/g;
const BG_FILL_RE = /\x1b\[48;[0-9;]*m|\x1b\[(?:4[0-7]|10[0-7])m/g;
const BG_RESET_RE = /\x1b\[49m/g;

interface ThemeBackground {
	bg(color: "userMessageBg", text: string): string;
}

interface ScrollViewLike {
	readonly scrollTop: number;
	readonly isScrollbarVisible: boolean;
	scrollTo(scrollTop: number): void;
}

interface LayoutRectangle {
	x: number;
	y: number;
	width: number;
	height: number;
}

interface LayoutBox {
	rect: LayoutRectangle;
	clip: LayoutRectangle;
	children: LayoutBox[];
	scrollView?: ScrollViewLike;
	scrollContentLines?: readonly string[];
}

interface LayoutFrame {
	root: LayoutBox;
	primaryScrollView?: ScrollViewLike;
}

interface StickyRectangle {
	row: number;
	column: number;
	width: number;
	targetRow: number;
	scrollView: ScrollViewLike;
}

interface RawMouseEvent {
	button: number;
	x: number;
	y: number;
	release: boolean;
}

export interface LifecycleState {
	active: boolean;
	renderGeneration: number;
	stickyGeneration: number;
}

/** Survives module re-evaluation on /reload so stale closures share one switch. */
export function getLifecycleState(): LifecycleState {
	const globals = globalThis as typeof globalThis & Record<symbol, LifecycleState | undefined>;
	let state = globals[LIFECYCLE_KEY];
	if (!state) {
		state = { active: false, renderGeneration: 0, stickyGeneration: 0 };
		globals[LIFECYCLE_KEY] = state;
	}
	return state;
}

let altScreenRenderDepth = 0;

export function isRenderingAltScreen(): boolean {
	return altScreenRenderDepth > 0;
}

type CompositeScrollIndicator = (
	this: TuiAltScreen,
	screen: string[],
	layout: LayoutFrame,
	width: number,
) => string[];

type HandleScrollIndicatorMouse = (this: TuiAltScreen, event: RawMouseEvent) => boolean;
type DoRender = (this: TuiAltScreen) => void;

interface StickyTui {
	hasOverlay(): boolean;
	requestViewRender(): void;
}

interface PatchState {
	originalComposite: CompositeScrollIndicator;
	wrappedComposite: CompositeScrollIndicator;
	originalMouse: HandleScrollIndicatorMouse;
	wrappedMouse: HandleScrollIndicatorMouse;
	originalDoRender: DoRender;
	wrappedDoRender: DoRender;
}

type PatchedPrototype = {
	compositeScrollToEndIndicator: CompositeScrollIndicator;
	handleScrollToEndIndicatorMouseEvent: HandleScrollIndicatorMouse;
	doRender: DoRender;
	[PATCH_STATE]?: PatchState;
};

const stickyRectangles = new WeakMap<TuiAltScreen, StickyRectangle>();

function getCurrentTheme(): ThemeBackground | undefined {
	return (globalThis as typeof globalThis & Record<symbol, ThemeBackground | undefined>)[THEME_KEY];
}

function isTerminalImage(line: string): boolean {
	return line.includes("\x1b_G") || line.includes("\x1b]1337;File=");
}

/** Add role metadata without changing visible text or Pi's OSC 133 navigation. */
export function markUserMessageLines(lines: readonly string[]): readonly string[] {
	const first = lines[0];
	if (first === undefined || first.includes(USER_MESSAGE_MARKER) || !OSC133_START_RE.test(first)) {
		return lines;
	}
	const marked = [...lines];
	marked[0] = first.replace(OSC133_START_RE, (marker) => marker + USER_MESSAGE_MARKER);
	return marked;
}

function isUserMessageStart(line: string): boolean {
	return OSC133_START_RE.test(line) && line.includes(USER_MESSAGE_MARKER);
}

function getUserMessageContentRow(lines: readonly string[], startRow: number): number {
	const first = lines[startRow] ?? "";
	const second = lines[startRow + 1];
	if (second === undefined) return startRow;

	const firstText = stripTerminalSequences(first).trim();
	if (firstText === "") return startRow + 1;
	const framedHeader =
		firstText.startsWith("╭") && stripTerminalSequences(second).trimStart().startsWith("│");
	let railHeader = false;
	if (firstText.startsWith("─")) {
		for (let row = startRow + 1; row < lines.length; row += 1) {
			const line = lines[row]!;
			if (!line.includes("\x1b]133;B")) continue;
			railHeader = /^─+$/.test(stripTerminalSequences(line).trim());
			break;
		}
	}
	return framedHeader || railHeader ? startRow + 1 : startRow;
}

/** Find the newest user message whose content row has scrolled above the viewport. */
export function findScrolledUserMessage(
	lines: readonly string[],
	scrollTop: number,
): { startRow: number; sourceLine: string } | undefined {
	if (!Number.isFinite(scrollTop) || scrollTop <= 0) return undefined;
	const top = Math.trunc(scrollTop);

	for (let row = Math.min(top, lines.length - 1); row >= 0; row -= 1) {
		const line = lines[row];
		if (line === undefined || !isUserMessageStart(line)) continue;
		const contentRow = getUserMessageContentRow(lines, row);
		// Covering the viewport top is only useful once the content itself scrolled away.
		if (top <= contentRow) return undefined;
		const candidate = lines[contentRow] ?? lines[row];
		if (candidate === undefined || stripTerminalSequences(candidate).trim() === "") return undefined;
		return { startRow: row, sourceLine: candidate };
	}
	return undefined;
}

function findScrollViewBox(box: LayoutBox, scrollView: ScrollViewLike): LayoutBox | undefined {
	if (box.scrollView === scrollView) return box;
	for (const child of box.children) {
		const match = findScrollViewBox(child, scrollView);
		if (match) return match;
	}
	return undefined;
}

function createStickyLine(sourceLine: string, width: number): string | undefined {
	if (width <= 0) return undefined;
	const withoutMarkers = sourceLine.replace(USER_MESSAGE_MARKER_RE, "").replace(OSC133_RE, "");
	if (isTerminalImage(withoutMarkers)) return undefined;

	// Reapply one background after fitting the line so the pinned copy remains
	// opaque, including the padding that covers the row underneath it.
	const withoutBackground = withoutMarkers.replace(BG_FILL_RE, "").replace(BG_RESET_RE, "");
	const fitted = truncateToWidth(withoutBackground, width, "", false);
	const padded = fitted + " ".repeat(Math.max(0, width - visibleWidth(fitted)));
	return getCurrentTheme()?.bg("userMessageBg", padded) ?? padded;
}

function stripUserMessageMarkers(screen: string[]): string[] {
	let result: string[] | undefined;
	for (let index = 0; index < screen.length; index += 1) {
		const line = screen[index]!;
		if (!line.includes(USER_MESSAGE_MARKER)) continue;
		result ??= [...screen];
		result[index] = line.replace(USER_MESSAGE_MARKER_RE, "");
	}
	return result ?? screen;
}

function isPrimaryButtonPress(event: RawMouseEvent): boolean {
	return !event.release && (event.button & 32) === 0 && (event.button & 3) === 0;
}

/**
 * Composite the pinned message into fullscreen frames and handle its clicks.
 * These are Pi 1.10.0 internal methods; keeping the patch here avoids a
 * permanent overlay that would steal focus or block fullscreen mode switches.
 */
export function uninstallStickyUserMessage(): void {
	const proto = TuiAltScreen.prototype as unknown as PatchedPrototype;
	const patch = proto[PATCH_STATE];
	if (!patch) return;
	let allRestored = true;
	if (proto.compositeScrollToEndIndicator === patch.wrappedComposite) {
		proto.compositeScrollToEndIndicator = patch.originalComposite;
	} else allRestored = false;
	if (proto.handleScrollToEndIndicatorMouseEvent === patch.wrappedMouse) {
		proto.handleScrollToEndIndicatorMouseEvent = patch.originalMouse;
	} else allRestored = false;
	if (proto.doRender === patch.wrappedDoRender) {
		proto.doRender = patch.originalDoRender;
	} else allRestored = false;
	if (allRestored) delete proto[PATCH_STATE];
}

export function installStickyUserMessage(): void {
	const state = getLifecycleState();
	state.active = true;
	state.stickyGeneration += 1;
	const generation = state.stickyGeneration;

	const proto = TuiAltScreen.prototype as unknown as PatchedPrototype;
	const currentComposite = proto.compositeScrollToEndIndicator;
	const currentMouse = proto.handleScrollToEndIndicatorMouseEvent;
	const currentDoRender = proto.doRender;
	if (
		typeof currentComposite !== "function" ||
		typeof currentMouse !== "function" ||
		typeof currentDoRender !== "function"
	) {
		return;
	}

	const previousPatch = proto[PATCH_STATE];
	const originalComposite =
		previousPatch?.wrappedComposite === currentComposite
			? previousPatch.originalComposite
			: currentComposite;
	const originalMouse =
		previousPatch?.wrappedMouse === currentMouse ? previousPatch.originalMouse : currentMouse;
	const originalDoRender =
		previousPatch?.wrappedDoRender === currentDoRender
			? previousPatch.originalDoRender
			: currentDoRender;

	const wrappedComposite: CompositeScrollIndicator = function (screen, layout, width) {
		stickyRectangles.delete(this);
		const originalScreen = stripUserMessageMarkers(originalComposite.call(this, screen, layout, width));
		if (!state.active || state.stickyGeneration !== generation) return originalScreen;

		const tui = this as unknown as StickyTui;
		if (tui.hasOverlay()) return originalScreen;

		const scrollView = layout.primaryScrollView;
		if (!scrollView) return originalScreen;
		const box = findScrollViewBox(layout.root, scrollView);
		const lines = box?.scrollContentLines;
		if (!box || !lines || box.clip.height <= 0) return originalScreen;

		const message = findScrolledUserMessage(lines, scrollView.scrollTop);
		if (!message) return originalScreen;
		const row = box.clip.y;
		const column = box.clip.x;
		const clipRight = box.clip.x + box.clip.width;
		const scrollbarColumn = box.rect.x + box.rect.width - 1;
		const rightEdge = scrollView.isScrollbarVisible
			? Math.min(clipRight, scrollbarColumn)
			: clipRight;
		const availableWidth = Math.min(rightEdge - column, width - column);
		if (row < 0 || row >= originalScreen.length || column < 0 || availableWidth <= 0) {
			return originalScreen;
		}
		if (isTerminalImage(originalScreen[row] ?? "")) return originalScreen;

		const stickyLine = createStickyLine(message.sourceLine, availableWidth);
		if (!stickyLine) return originalScreen;
		const result = [...originalScreen];
		result[row] = compositeTuiLine(result[row] ?? "", stickyLine, column, availableWidth, width);
		stickyRectangles.set(this, {
			row,
			column,
			width: availableWidth,
			targetRow: message.startRow,
			scrollView,
		});
		return result;
	};

	const wrappedMouse: HandleScrollIndicatorMouse = function (event) {
		if (!state.active || state.stickyGeneration !== generation) {
			return originalMouse.call(this, event);
		}
		const rect = stickyRectangles.get(this);
		if (
			rect &&
			isPrimaryButtonPress(event) &&
			event.y === rect.row &&
			event.x >= rect.column &&
			event.x < rect.column + rect.width
		) {
			rect.scrollView.scrollTo(rect.targetRow);
			(this as unknown as StickyTui).requestViewRender();
			return true;
		}
		return originalMouse.call(this, event);
	};

	const wrappedDoRender: DoRender = function (this: TuiAltScreen): void {
		altScreenRenderDepth += 1;
		try {
			originalDoRender.call(this);
		} finally {
			altScreenRenderDepth -= 1;
		}
	};

	proto.compositeScrollToEndIndicator = wrappedComposite;
	proto.handleScrollToEndIndicatorMouseEvent = wrappedMouse;
	proto.doRender = wrappedDoRender;
	Object.defineProperty(proto, PATCH_STATE, {
		value: {
			originalComposite,
			wrappedComposite,
			originalMouse,
			wrappedMouse,
			originalDoRender,
			wrappedDoRender,
		} satisfies PatchState,
		configurable: true,
		writable: true,
	});
}
