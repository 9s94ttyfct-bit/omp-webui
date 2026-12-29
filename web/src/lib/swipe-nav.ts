import { useApp } from "../store/app.ts";
import { fullViewOpen } from "./agent-full.ts";
import { DRAWER_QUERY, PANEL_SHEET_QUERY } from "./media.ts";
import { chooseSheetTab } from "./panel-panes.ts";
import { isApple } from "./platform.ts";

/**
 * Sideways swipes on a phone or a narrow window (#swipe): the sidebar and the side panel are pulled out with the finger
 * from anywhere on the page, pushed back the same way, and the panel's tabs are turned like pages. What moves follows the
 * finger; letting go past a third of the way, or with a flick, finishes the move, anywhere short of it springs back.
 *
 * - With nothing open, a swipe right pulls the sidebar out (where it is a drawer), a swipe left the side panel (where it
 *   is a sheet over a conversation).
 * - With the sidebar open, a swipe left anywhere pushes it back.
 * - With the panel open, a swipe on its backdrop to the right pushes it back; one inside it turns to the next or the
 *   previous tab, and one to the right on the first tab pushes the panel back.
 *
 * A swipe is not one when it starts on something that has sideways gestures of its own: what scrolls sideways (a code
 * block, a table, the tab strip), a text field, a terminal, an editor, a slider, or a part marked `data-no-swipe` (the
 * page the Browser tab shows). Nor while text is selected, another dialog or full screen is up, or a conversation's row is
 * being dragged. The page only says it is a swipe once the finger has gone further sideways than up or down, so scrolling
 * and taps are untouched, except for the narrow iOS navigation edges described below.
 *
 * The parts that move are found by their `data-swipe` mark, and moved by writing their transform once a frame, so a drag
 * renders nothing in React. The sidebar and the panel are not on the page while closed: `swipeMount` puts the one being
 * pulled out there for the length of the drag.
 */

/** How far a finger moves before the page decides whether it scrolls or swipes. */
export const SLOP_PX = 10;
/** Sideways must be this much more than up or down for a swipe (about 40° off the horizontal at most). */
export const AXIS_RATIO = 1.2;
/** The share of the way past which letting go finishes the move. */
export const COMMIT_SHARE = 1 / 3;
/** A finger leaving this fast (px/ms) finishes the move whatever the distance (or undoes it, moving back). */
export const FLICK_PX_MS = 0.4;
/** How long a move takes to finish once the finger has let go. */
export const SETTLE_MS = 220;
/** How much of a swipe past the last tab still moves it (it springs back). */
const EDGE_RESIST = 0.25;
/** iOS may take an edge swipe for history before the first cancelable move. Reserve only the outer strip. */
const HISTORY_EDGE = 20;

export type Axis = "x" | "y" | null;

/** Whether a finger that has moved `dx`, `dy` from where it started scrolls (`y`), swipes (`x`), or has not yet said. */
export function axisOf(dx: number, dy: number): Axis {
	if (Math.hypot(dx, dy) < SLOP_PX) return null;
	return Math.abs(dx) > Math.abs(dy) * AXIS_RATIO ? "x" : "y";
}

/**
 * Whether a drag over `travel` of `size` pixels toward its goal (negative: back past where it started) finishes, the
 * finger leaving at `velocity` px/ms toward the goal (negative: away from it).
 */
export function finishes(travel: number, size: number, velocity: number): boolean {
	if (velocity >= FLICK_PX_MS) return true;
	if (velocity <= -FLICK_PX_MS) return false;
	return travel >= size * COMMIT_SHARE;
}

/** The selector of what has sideways gestures of its own, or takes text. */
const OWN_GESTURES =
	'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="slider"], .xterm, .cm-editor, [data-no-swipe]';

/** Whether a swipe that starts on `target` is left to it. */
export function leftToTarget(target: Element | null): boolean {
	if (!target) return true;
	if (target.closest(OWN_GESTURES)) return true;
	for (let el: Element | null = target; el && el !== document.body; el = el.parentElement) {
		if (el.scrollWidth <= el.clientWidth + 1) continue;
		const overflow = getComputedStyle(el).overflowX;
		if (overflow === "auto" || overflow === "scroll") return true;
	}
	return false;
}

/** What a swipe moves, once it is one. */
interface Drag {
	/** The finger is `dx` pixels from where the swipe began (positive: to the right). */
	move(dx: number): void;
	/** The finger has let go, at `velocity` px/ms (positive: to the right). */
	release(dx: number, velocity: number): void;
	/** The touch was taken away (another gesture, a call): put back what moved. */
	cancel(): void;
}

const surface = (name: string) => document.querySelector<HTMLElement>(`[data-swipe="${name}"]`);

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Writes the transforms of a drag once a frame, whatever the number of touch moves in between. */
function frameWriter(write: () => void): { schedule(): void; stop(): void } {
	let frame: number | null = null;
	return {
		schedule() {
			if (frame !== null) return;
			frame = requestAnimationFrame(() => {
				frame = null;
				write();
			});
		},
		stop() {
			if (frame !== null) cancelAnimationFrame(frame);
			frame = null;
		},
	};
}

/** Move `el` to `x` (and its backdrop to `shade`) in `ms`, then call `done` (at once with no motion wanted). */
function settle(
	el: HTMLElement | null,
	x: string,
	backdrop: HTMLElement | null,
	shade: string,
	done: () => void,
): void {
	if (!el || reducedMotion()) {
		done();
		return;
	}
	const ease = `${SETTLE_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
	el.style.transition = `transform ${ease}`;
	el.style.transform = x;
	if (backdrop) {
		backdrop.style.transition = `opacity ${ease}`;
		backdrop.style.opacity = shade;
	}
	let over = false;
	const end = (e?: TransitionEvent) => {
		// Only its own move ends it: a transition of something inside it (a hover, a tab's highlight) bubbles up too.
		if (over || (e && (e.target !== el || e.propertyName !== "transform"))) return;
		over = true;
		el.removeEventListener("transitionend", end);
		done();
	};
	el.addEventListener("transitionend", end);
	// A transition that does not run (the element left the page, nothing to move) still ends.
	setTimeout(() => end(), SETTLE_MS + 80);
}

function clearStyles(...els: (HTMLElement | null)[]): void {
	for (const el of els) {
		if (!el) continue;
		el.style.transition = "";
		el.style.transform = "";
		el.style.opacity = "";
		el.style.willChange = "";
	}
}

/**
 * Pull a drawer out (`opening`) or push it back. `side` is where it lives; `name` its `data-swipe` mark (the backdrop's is
 * `<name>-backdrop`); `mount` puts it on the page for a drag that opens it; `setOpen` makes the result the page's state.
 */
function drawerDrag(
	side: "left" | "right",
	name: "sidebar" | "panel",
	opening: boolean,
	setOpen: (open: boolean) => void,
): Drag {
	// The way toward the drag's goal, in screen pixels: opening the left drawer is to the right.
	const toward = (side === "left") === opening ? 1 : -1;
	if (opening) useApp.getState().set({ swipeMount: name });
	let travel = 0;
	const width = () => surface(name)?.getBoundingClientRect().width || 300;
	/** 0: closed, 1: open. */
	const shown = () => {
		const share = Math.min(1, Math.max(0, travel / width()));
		return opening ? share : 1 - share;
	};
	const offset = (open: number) => `translate3d(${(side === "left" ? -1 : 1) * (1 - open) * 100}%, 0, 0)`;
	const writer = frameWriter(() => {
		const el = surface(name);
		const backdrop = surface(`${name}-backdrop`);
		if (!el) {
			writer.schedule();
			return;
		}
		el.style.transition = "none";
		el.style.willChange = "transform";
		el.style.transform = offset(shown());
		if (backdrop) {
			backdrop.style.transition = "none";
			backdrop.style.opacity = String(shown());
		}
	});
	if (!reducedMotion()) writer.schedule();
	const end = (open: boolean) => {
		writer.stop();
		const el = surface(name);
		const backdrop = surface(`${name}-backdrop`);
		settle(el, offset(open ? 1 : 0), backdrop, open ? "1" : "0", () => {
			setOpen(open);
			if (opening) useApp.getState().set({ swipeMount: null });
			// The next frame, once React has the drawer where the state says: no blink back before the state lands.
			requestAnimationFrame(() => clearStyles(surface(name), surface(`${name}-backdrop`)));
		});
	};
	return {
		move(dx) {
			travel = dx * toward;
			if (!reducedMotion()) writer.schedule();
		},
		release(dx, velocity) {
			const done = finishes(dx * toward, width(), velocity * toward);
			end(opening ? done : !done);
		},
		cancel() {
			end(!opening);
		},
	};
}

const openSidebar = (open: boolean) => useApp.getState().set({ sidebarOpen: open });
const openPanel = (open: boolean) => useApp.getState().set({ panelOpen: open });

/** The tabs the sheet lists, in their order, and the one it shows. */
function sheetTabs(): { tabs: string[]; at: number } {
	const panel = surface("panel");
	const tabs = [...(panel?.querySelectorAll<HTMLElement>("[data-pane-tab]") ?? [])].map(
		(el) => el.dataset.paneTab ?? "",
	);
	const shown = panel?.querySelector<HTMLElement>("[data-testid='panel-pane-top']")?.dataset.tab ?? "";
	return { tabs, at: tabs.indexOf(shown) };
}

/**
 * Turn the sheet's tabs with the finger: the body and, on either side of it, the name of the tab next to it move
 * together (`data-swipe="tabs"`); past the last tab the body only gives a little. A swipe to the right on the first tab
 * becomes the panel's own, pushing it back.
 */
function tabDrag(): Drag {
	const { tabs, at } = sheetTabs();
	let dx = 0;
	let close: Drag | null = null;
	const width = () => surface("tabs")?.getBoundingClientRect().width || 300;
	const target = (d: number) => (at < 0 ? -1 : d < 0 ? at + 1 : at - 1);
	const shift = (d: number) => (target(d) >= 0 && target(d) < tabs.length ? d : d * EDGE_RESIST);
	const writer = frameWriter(() => {
		const el = surface("tabs");
		if (!el) return;
		el.style.transition = "none";
		el.style.willChange = "transform";
		el.style.transform = `translate3d(${shift(dx)}px, 0, 0)`;
	});
	return {
		move(d) {
			if (close) return close.move(d);
			if (at === 0 && d > 0 && dx === 0) {
				close = drawerDrag("right", "panel", false, openPanel);
				return close.move(d);
			}
			dx = d;
			if (!reducedMotion()) writer.schedule();
		},
		release(d, velocity) {
			if (close) return close.release(d, velocity);
			writer.stop();
			const next = target(d);
			const turns = next >= 0 && next < tabs.length && finishes(Math.abs(d), width(), velocity * Math.sign(d));
			const el = surface("tabs");
			if (!turns) return settle(el, "translate3d(0, 0, 0)", null, "", () => clearStyles(el));
			settle(el, `translate3d(${d < 0 ? -100 : 100}%, 0, 0)`, null, "", () => {
				chooseSheetTab(tabs[next] as Parameters<typeof chooseSheetTab>[0]);
				// The new tab's body is where the old one was: put it there without a move.
				requestAnimationFrame(() => clearStyles(surface("tabs")));
			});
		},
		cancel() {
			if (close) return close.cancel();
			writer.stop();
			const el = surface("tabs");
			settle(el, "translate3d(0, 0, 0)", null, "", () => clearStyles(el));
		},
	};
}

/** Whether something else has the page: a dialog, a full screen, a menu, a row being dragged. */
function pageTaken(): boolean {
	if (fullViewOpen() || document.documentElement.hasAttribute("data-session-dragging")) return true;
	const s = useApp.getState();
	if (s.locked || s.swipeMount !== null) return true;
	for (const el of document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"]')) {
		if (!el.closest("[data-swipe]")) return true;
	}
	return false;
}

/** What a swipe that starts on `target` can do, by the way it goes (null: nothing). */
function candidates(target: Element): { right: (() => Drag) | null; left: (() => Drag) | null } | null {
	const s = useApp.getState();
	const drawer = matchMedia(DRAWER_QUERY).matches;
	const sheet = matchMedia(PANEL_SHEET_QUERY).matches;
	if (drawer && s.sidebarOpen) return { right: null, left: () => drawerDrag("left", "sidebar", false, openSidebar) };
	if (sheet && s.panelOpen && s.view.kind === "chat") {
		if (target.closest('[data-swipe="panel"]')) return { right: tabDrag, left: tabDrag };
		return { right: () => drawerDrag("right", "panel", false, openPanel), left: null };
	}
	return {
		right: drawer ? () => drawerDrag("left", "sidebar", true, openSidebar) : null,
		left: sheet && s.view.kind === "chat" ? () => drawerDrag("right", "panel", true, openPanel) : null,
	};
}

/** Listen for swipes on the whole page; the returned function stops. */
export function mountSwipeNav(): () => void {
	const appleTouch = isApple && navigator.maxTouchPoints > 0;
	let start: { id: number; x: number; y: number; target: Element } | null = null;
	let axis: Axis = null;
	let drag: Drag | null = null;
	let last = { x: 0, t: 0 };
	let velocity = 0;
	const reset = () => {
		start = null;
		axis = null;
		drag = null;
	};
	const find = (list: TouchList, id: number) => {
		for (const t of list) if (t.identifier === id) return t;
		return null;
	};
	const onStart = (e: TouchEvent) => {
		if (drag) return;
		reset();
		if (e.touches.length !== 1 || !(e.target instanceof Element)) return;
		const selection = getSelection();
		if (selection && !selection.isCollapsed) return;
		if (pageTaken() || leftToTarget(e.target)) return;
		const t = e.touches[0];
		// Waiting for axisOf here loses the touch to Safari. Keep controls tappable and let nested scrollers,
		// selections, editors and dialogs (checked above) own their gestures, even at the edge.
		if (
			appleTouch &&
			e.cancelable &&
			(t.clientX <= HISTORY_EDGE || t.clientX >= window.innerWidth - HISTORY_EDGE) &&
			!e.target.closest('button, a, label, summary, [role="button"], [role="tab"], [data-swipe$="-backdrop"]')
		) {
			const ways = candidates(e.target);
			if (t.clientX <= HISTORY_EDGE ? ways?.right : ways?.left) e.preventDefault();
		}
		start = { id: t.identifier, x: t.clientX, y: t.clientY, target: e.target };
		last = { x: t.clientX, t: e.timeStamp };
		velocity = 0;
	};
	const onMove = (e: TouchEvent) => {
		if (!start) return;
		const t = find(e.touches, start.id);
		if (!t || e.touches.length !== 1) {
			drag?.cancel();
			return reset();
		}
		const dx = t.clientX - start.x;
		if (!drag) {
			axis = axis ?? axisOf(dx, t.clientY - start.y);
			if (axis === null) return;
			const ways = axis === "x" ? candidates(start.target) : null;
			const begin = ways ? (dx > 0 ? ways.right : ways.left) : null;
			if (!begin) return reset();
			drag = begin();
		}
		// From here the page has it: no scroll, no click at the end.
		if (e.cancelable) e.preventDefault();
		const dt = e.timeStamp - last.t;
		if (dt > 0) velocity = 0.8 * ((t.clientX - last.x) / dt) + 0.2 * velocity;
		last = { x: t.clientX, t: e.timeStamp };
		drag.move(dx);
	};
	const onEnd = (e: TouchEvent) => {
		if (!start) return;
		const t = find(e.changedTouches, start.id);
		if (!t) return;
		// A finger that rested before letting go has no flick left.
		if (e.timeStamp - last.t > 80) velocity = 0;
		if (drag) drag.release(t.clientX - start.x, velocity);
		reset();
	};
	const onCancel = () => {
		drag?.cancel();
		reset();
	};
	const opts = { capture: true, passive: false } as const;
	document.addEventListener("touchstart", onStart, { capture: true, passive: !appleTouch });
	document.addEventListener("touchmove", onMove, opts);
	document.addEventListener("touchend", onEnd, { capture: true, passive: true });
	document.addEventListener("touchcancel", onCancel, { capture: true, passive: true });
	return () => {
		drag?.cancel();
		reset();
		document.removeEventListener("touchstart", onStart, { capture: true });
		document.removeEventListener("touchmove", onMove, { capture: true });
		document.removeEventListener("touchend", onEnd, { capture: true });
		document.removeEventListener("touchcancel", onCancel, { capture: true });
	};
}
