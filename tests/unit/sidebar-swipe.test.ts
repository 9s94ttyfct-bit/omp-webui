import { describe, expect, test } from "bun:test";
import {
	createSwipeSession,
	finishSwipeSession,
	type NodeLike,
	stepSwipeSession,
	targetBlocksEdgeSwipe,
} from "../../web/src/lib/sidebar-swipe.ts";

describe("sidebar swipe state machine", () => {
	test("stays pending inside slop zone and cancels when vertical scrolling dominates", () => {
		const s1 = createSwipeSession({ touchId: 1, x: 12, y: 100, time: 0, initialProgress: 0, width: 300 });
		expect(stepSwipeSession(s1, 15, 102, 10)).toEqual({ status: "pending" });
		expect(stepSwipeSession(s1, 14, 130, 20)).toEqual({ status: "cancel" });
		expect(finishSwipeSession(s1, 200, 30)).toEqual({ wasDrag: false, open: false });
	});

	test("cancels wrong-direction initial drags", () => {
		const openAttempt = createSwipeSession({ touchId: 1, x: 20, y: 100, time: 0, initialProgress: 0, width: 300 });
		expect(stepSwipeSession(openAttempt, 5, 100, 10)).toEqual({ status: "cancel" });

		const closeAttempt = createSwipeSession({ touchId: 1, x: 200, y: 100, time: 0, initialProgress: 1, width: 300 });
		expect(stepSwipeSession(closeAttempt, 240, 100, 10)).toEqual({ status: "cancel" });
	});

	test("tracks horizontal open drag and commits by 40% distance or flick velocity", () => {
		const byDist = createSwipeSession({ touchId: 1, x: 10, y: 100, time: 0, initialProgress: 0, width: 300 });
		expect(stepSwipeSession(byDist, 130, 102, 200)).toEqual({ status: "drag", progress: 0.4 });
		expect(finishSwipeSession(byDist, 130, 200)).toEqual({ wasDrag: true, open: true });

		const tooShort = createSwipeSession({ touchId: 1, x: 10, y: 100, time: 0, initialProgress: 0, width: 300 });
		expect(stepSwipeSession(tooShort, 100, 100, 500)).toEqual({ status: "drag", progress: 0.3 });
		expect(finishSwipeSession(tooShort, 100, 500)).toEqual({ wasDrag: true, open: false });

		const byFlick = createSwipeSession({ touchId: 1, x: 10, y: 100, time: 0, initialProgress: 0, width: 300 });
		stepSwipeSession(byFlick, 50, 100, 20);
		expect(finishSwipeSession(byFlick, 80, 30)).toEqual({ wasDrag: true, open: true });
	});

	test("tracks horizontal close drag and commits below 60% progress or fast left flick", () => {
		const byDist = createSwipeSession({ touchId: 2, x: 250, y: 120, time: 0, initialProgress: 1, width: 300 });
		const step = stepSwipeSession(byDist, 120, 122, 300);
		expect(step.status).toBe("drag");
		expect(finishSwipeSession(byDist, 120, 300)).toEqual({ wasDrag: true, open: false });

		const cancelClose = createSwipeSession({ touchId: 2, x: 250, y: 120, time: 0, initialProgress: 1, width: 300 });
		stepSwipeSession(cancelClose, 200, 120, 400);
		expect(finishSwipeSession(cancelClose, 200, 400)).toEqual({ wasDrag: true, open: true });
	});
});

describe("edge swipe conflict guards", () => {
	test("blocks active text selection, editors/inputs, and horizontally scrollable containers", () => {
		expect(targetBlocksEdgeSwipe(null, { hasSelection: true })).toBe(true);

		const interactive: NodeLike = {
			scrollWidth: 20,
			clientWidth: 20,
			parentElement: null,
			closest: (sel) => (sel.includes(".cm-editor") ? {} : null),
		};
		expect(targetBlocksEdgeSwipe(interactive)).toBe(true);

		const scrollableParent: NodeLike = {
			scrollWidth: 600,
			clientWidth: 300,
			overflowX: "auto",
			parentElement: null,
		};
		const child: NodeLike = {
			scrollWidth: 100,
			clientWidth: 100,
			parentElement: scrollableParent,
			closest: () => null,
		};
		expect(targetBlocksEdgeSwipe(child)).toBe(true);

		const verticalOnlyParent: NodeLike = {
			scrollWidth: 300,
			clientWidth: 300,
			overflowX: "hidden",
			parentElement: null,
		};
		const normalText: NodeLike = {
			scrollWidth: 100,
			clientWidth: 100,
			parentElement: verticalOnlyParent,
			closest: () => null,
		};
		expect(targetBlocksEdgeSwipe(normalText)).toBe(false);
	});
});
