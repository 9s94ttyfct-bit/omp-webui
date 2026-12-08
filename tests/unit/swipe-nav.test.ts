import "./browser-globals.ts";
import { expect, test } from "bun:test";
import { axisOf, COMMIT_SHARE, FLICK_PX_MS, finishes } from "../../web/src/lib/swipe-nav.ts";

// When a finger on a phone scrolls the page and when it pulls a drawer or turns a tab (`lib/swipe-nav.ts`).

test("a finger that has barely moved has not said yet; a mostly sideways one swipes, anything steeper scrolls", () => {
	expect(axisOf(4, 3)).toBeNull();
	expect(axisOf(30, 5)).toBe("x");
	expect(axisOf(-30, 5)).toBe("x");
	// A diagonal scroll down the conversation is not taken for a swipe.
	expect(axisOf(20, 20)).toBe("y");
	expect(axisOf(5, 40)).toBe("y");
});

test("letting go finishes the move past a third of the way, or with a flick; a flick back undoes it", () => {
	const width = 300;
	expect(finishes(width * COMMIT_SHARE - 1, width, 0)).toBe(false);
	expect(finishes(width * COMMIT_SHARE, width, 0)).toBe(true);
	// A short quick flick toward the goal is enough.
	expect(finishes(20, width, FLICK_PX_MS)).toBe(true);
	// Most of the way, but the finger was flicked back: it springs back.
	expect(finishes(width * 0.8, width, -FLICK_PX_MS)).toBe(false);
});
