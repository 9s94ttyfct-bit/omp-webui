export const EDGE_SWIPE_WIDTH_PX = 36;
export const SWIPE_SLOP_PX = 8;
export const SWIPE_DIRECTION_RATIO = 1.25;
export const OPEN_COMMIT_PROGRESS = 0.4;
export const CLOSE_COMMIT_PROGRESS = 0.6;
export const SWIPE_VELOCITY_PX_MS = 0.35;
export const DEFAULT_DRAWER_WIDTH_PX = 300;

export type SwipeAxis = "x" | "y" | null;

export interface SwipeSession {
	touchId: number;
	startX: number;
	startY: number;
	prevX: number;
	prevT: number;
	lastX: number;
	lastT: number;
	axis: SwipeAxis;
	initialProgress: 0 | 1;
	width: number;
	progress: number;
}

const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));

export function createSwipeSession(opts: {
	touchId: number;
	x: number;
	y: number;
	time: number;
	initialProgress: 0 | 1;
	width?: number;
}): SwipeSession {
	const width = Math.max(120, opts.width || DEFAULT_DRAWER_WIDTH_PX);
	return {
		touchId: opts.touchId,
		startX: opts.x,
		startY: opts.y,
		prevX: opts.x,
		prevT: opts.time,
		lastX: opts.x,
		lastT: opts.time,
		axis: null,
		initialProgress: opts.initialProgress,
		width,
		progress: opts.initialProgress,
	};
}

/**
 * Advance a swipe session on touchmove.
 * Returns `"cancel"` when vertical scroll or wrong initial direction wins before axis lock,
 * `"pending"` while within the slop dead-zone, or the updated horizontal progress `[0..1]`.
 */
export function stepSwipeSession(
	session: SwipeSession,
	x: number,
	y: number,
	time: number,
): { status: "pending" | "cancel" } | { status: "drag"; progress: number } {
	const dx = x - session.startX;
	const dy = y - session.startY;
	if (session.axis === null) {
		if (Math.hypot(dx, dy) < SWIPE_SLOP_PX) return { status: "pending" };
		const mostlyHorizontal = Math.abs(dx) > Math.abs(dy) * SWIPE_DIRECTION_RATIO;
		if (!mostlyHorizontal) {
			session.axis = "y";
			return { status: "cancel" };
		}
		if ((session.initialProgress === 0 && dx <= 0) || (session.initialProgress === 1 && dx >= 0)) {
			session.axis = "y";
			return { status: "cancel" };
		}
		session.axis = "x";
	}
	if (session.axis !== "x") return { status: "cancel" };

	if (time > session.lastT) {
		session.prevX = session.lastX;
		session.prevT = session.lastT;
		session.lastX = x;
		session.lastT = time;
	} else {
		session.lastX = x;
	}

	const progress = clamp01(session.initialProgress + dx / session.width);
	session.progress = progress;
	return { status: "drag", progress };
}

/** Decide whether releasing the drag should leave the drawer open or closed. */
export function finishSwipeSession(
	session: SwipeSession,
	x: number,
	time: number,
): { wasDrag: boolean; open: boolean } {
	if (session.axis !== "x") return { wasDrag: false, open: session.initialProgress === 1 };
	const dt = Math.max(1, time - session.prevT);
	const vx = (x - session.prevX) / dt;
	const finalProgress = clamp01(session.initialProgress + (x - session.startX) / session.width);

	if (session.initialProgress === 0) {
		const open = vx >= SWIPE_VELOCITY_PX_MS || (vx > -SWIPE_VELOCITY_PX_MS && finalProgress >= OPEN_COMMIT_PROGRESS);
		return { wasDrag: true, open };
	}
	const close = vx <= -SWIPE_VELOCITY_PX_MS || (vx < SWIPE_VELOCITY_PX_MS && finalProgress <= CLOSE_COMMIT_PROGRESS);
	return { wasDrag: true, open: !close };
}

const SKIP_SWIPE_SELECTOR =
	'button, a, [role="button"], input, textarea, select, [role="slider"], [contenteditable="true"], .cm-editor, .xterm, [data-no-swipe]';

export interface NodeLike {
	scrollWidth: number;
	clientWidth: number;
	parentElement: NodeLike | null;
	closest?: (selector: string) => unknown;
	overflowX?: string;
}

/** Check whether a touch target (or non-empty selection) should block an edge-open swipe. */
export function targetBlocksEdgeSwipe(
	target: NodeLike | null,
	opts: {
		getOverflowX?: (node: NodeLike) => string;
		hasSelection?: boolean;
	} = {},
): boolean {
	if (opts.hasSelection) return true;
	if (!target) return false;
	if (target.closest?.(SKIP_SWIPE_SELECTOR)) return true;
	let cur: NodeLike | null = target;
	while (cur) {
		if (cur.scrollWidth > cur.clientWidth + 1) {
			const ox = opts.getOverflowX ? opts.getOverflowX(cur) : (cur.overflowX ?? "");
			if (ox === "auto" || ox === "scroll" || ox === "overlay") return true;
		}
		cur = cur.parentElement;
	}
	return false;
}

function domTargetBlocksSwipe(target: EventTarget | null, checkInteractive: boolean): boolean {
	if (typeof Element === "undefined" || !(target instanceof Element)) return false;
	const sel = typeof window !== "undefined" ? window.getSelection?.() : null;
	const hasSelection = Boolean(sel && !sel.isCollapsed && sel.toString().length > 0);
	if (hasSelection) return true;
	if (checkInteractive && target.closest(SKIP_SWIPE_SELECTOR)) return true;
	if (
		!checkInteractive &&
		target.closest('.cm-editor, .xterm, input, textarea, select, [role="slider"], [data-no-swipe]')
	) {
		return true;
	}
	return targetBlocksEdgeSwipe(target, {
		getOverflowX: (node) => getComputedStyle(node as Element).overflowX,
	});
}

function findTouch(list: TouchList, id: number): Touch | null {
	for (let i = 0; i < list.length; i++) {
		if (list[i].identifier === id) return list[i];
	}
	return null;
}

function applyDragVisuals(progress: number | null): void {
	if (typeof document === "undefined") return;
	const content = document.querySelector<HTMLElement>('[data-testid="sidebar-drawer"]');
	const overlay = document.querySelector<HTMLElement>('[data-testid="sidebar-overlay"]');
	if (progress === null) {
		if (content) {
			content.style.transition = "transform 150ms ease-out";
			content.style.transform = "";
		}
		if (overlay) {
			overlay.style.transition = "opacity 150ms ease-out";
			overlay.style.opacity = "";
		}
		return;
	}
	if (content) {
		content.style.transition = "none";
		content.style.transform = `translate3d(${(progress - 1) * 100}%, 0, 0)`;
	}
	if (overlay) {
		overlay.style.transition = "none";
		overlay.style.opacity = String(progress);
	}
}

export function mountMobileDrawerSwipe(opts: {
	drawerQuery?: string;
	isLocked: () => boolean;
	isOpen: () => boolean;
	setOpen: (open: boolean) => void;
	setSwipingOpen: (swiping: boolean) => void;
	isBlocked: () => boolean;
	subscribeLocked: (cb: () => void) => () => void;
}): () => void {
	if (typeof window === "undefined") return () => {};
	const mql = window.matchMedia?.(opts.drawerQuery ?? "(max-width: 900px)");
	if (!mql) return () => {};
	let detach: (() => void) | null = null;
	const sync = () => {
		const active = mql.matches && !opts.isLocked();
		if (active && !detach) {
			detach = attachSidebarSwipe({
				isOpen: opts.isOpen,
				setOpen: opts.setOpen,
				setSwipingOpen: opts.setSwipingOpen,
				isBlocked: opts.isBlocked,
			});
		} else if (!active && detach) {
			detach();
			detach = null;
		}
	};
	sync();
	mql.addEventListener("change", sync);
	const unsub = opts.subscribeLocked(sync);
	return () => {
		mql.removeEventListener("change", sync);
		unsub();
		detach?.();
		detach = null;
	};
}

export function attachSidebarSwipe(opts: {
	isOpen: () => boolean;
	setOpen: (open: boolean) => void;
	setSwipingOpen: (swiping: boolean) => void;
	isBlocked: () => boolean;
}): () => void {
	if (typeof window === "undefined") return () => {};
	const { isOpen, setOpen, setSwipingOpen, isBlocked } = opts;
	let session: SwipeSession | null = null;
	let mountRaf: number | null = null;

	const drawerWidth = () =>
		document.querySelector<HTMLElement>('[data-testid="sidebar-drawer"]')?.getBoundingClientRect().width ||
		DEFAULT_DRAWER_WIDTH_PX;

	const cancelMountRaf = () => {
		if (mountRaf !== null) {
			cancelAnimationFrame(mountRaf);
			mountRaf = null;
		}
	};

	const onTouchStart = (e: TouchEvent) => {
		if (
			e.touches.length !== 1 ||
			isBlocked() ||
			document.querySelector('[role="dialog"]:not([data-testid="sidebar-drawer"])')
		) {
			session = null;
			return;
		}
		const touch = e.touches[0];
		const openNow = isOpen();
		if (!openNow) {
			if (touch.clientX > EDGE_SWIPE_WIDTH_PX) return;
			if (domTargetBlocksSwipe(e.target, true)) return;
			// Prevent iOS Safari's system edge-swipe-back navigation without breaking interactive buttons/inputs.
			e.preventDefault();
			session = createSwipeSession({
				touchId: touch.identifier,
				x: touch.clientX,
				y: touch.clientY,
				time: e.timeStamp || Date.now(),
				initialProgress: 0,
				width: drawerWidth(),
			});
			return;
		}

		// When drawer is open, allow swiping left inside the drawer or on its backdrop.
		if (domTargetBlocksSwipe(e.target, false)) return;
		const targetEl = e.target instanceof Element ? e.target : null;
		const inDrawerOrOverlay = Boolean(
			targetEl?.closest('[data-testid="sidebar-drawer"], [data-testid="sidebar-overlay"]'),
		);
		if (!inDrawerOrOverlay) return;
		session = createSwipeSession({
			touchId: touch.identifier,
			x: touch.clientX,
			y: touch.clientY,
			time: e.timeStamp || Date.now(),
			initialProgress: 1,
			width: drawerWidth(),
		});
	};

	const onTouchMove = (e: TouchEvent) => {
		if (!session) return;
		const touch = findTouch(e.touches, session.touchId);
		if (!touch) return;
		const wasAxisNull = session.axis === null;
		if (session.width === DEFAULT_DRAWER_WIDTH_PX) {
			session.width = drawerWidth();
		}
		const res = stepSwipeSession(session, touch.clientX, touch.clientY, e.timeStamp || Date.now());
		if (res.status === "cancel") {
			cancelMountRaf();
			applyDragVisuals(null);
			setSwipingOpen(false);
			session = null;
			return;
		}
		if (res.status === "drag") {
			e.preventDefault();
			if (wasAxisNull && session.initialProgress === 0) {
				setSwipingOpen(true);
				const active = session;
				cancelMountRaf();
				mountRaf = requestAnimationFrame(() => {
					mountRaf = null;
					if (session === active) applyDragVisuals(active.progress);
				});
			}
			applyDragVisuals(res.progress);
		}
	};

	const endTouch = (e: TouchEvent) => {
		if (!session) return;
		const active = session;
		const touch = findTouch(e.changedTouches, active.touchId);
		session = null;
		cancelMountRaf();
		applyDragVisuals(null);
		setSwipingOpen(false);
		if (!touch) return;
		const decision = finishSwipeSession(active, touch.clientX, e.timeStamp || Date.now());
		if (decision.wasDrag && decision.open !== isOpen()) {
			setOpen(decision.open);
		}
	};

	window.addEventListener("touchstart", onTouchStart, { passive: false, capture: true });
	window.addEventListener("touchmove", onTouchMove, { passive: false, capture: true });
	window.addEventListener("touchend", endTouch, { passive: true, capture: true });
	window.addEventListener("touchcancel", endTouch, { passive: true, capture: true });
	return () => {
		session = null;
		cancelMountRaf();
		applyDragVisuals(null);
		setSwipingOpen(false);
		window.removeEventListener("touchstart", onTouchStart, { capture: true });
		window.removeEventListener("touchmove", onTouchMove, { capture: true });
		window.removeEventListener("touchend", endTouch, { capture: true });
		window.removeEventListener("touchcancel", endTouch, { capture: true });
	};
}
