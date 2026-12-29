import { realpathSync, rmSync } from "node:fs";
import { appReady } from "../support/live.ts";
import {
	type LongConversation,
	promptText,
	settleTranscript,
	writeLongConversation,
	writeLongTurns,
} from "../support/long-history.ts";
import { expect, type Page, test } from "./fixtures.ts";

/**
 * The direction gate of the transcript's edge loads (#590, `Transcript.tsx`, `hand-scroll.ts`): a hand that scrolls up brings
 * in what is above and not what is below, and the other way round.
 *
 * Other specs cannot see the gate: their windows mount more than a screen of messages, so only one end is ever near the view
 * and the direction never decides anything. Here the view is 6000 px tall and the window is a hit in the middle of a 300-turn
 * conversation, so both ends are inside the 600 px margin at once; whatever is brought in, and from which end, is the
 * direction's doing. Without the `heading() ===` line in `Transcript.tsx` the six directional tests fail (a wheel up brings in
 * the page below, a wheel down the page above).
 *
 * The last test is a reader who flicks down and then up within the time a hand is taken to be on the scroll, on a short page
 * whose top edge stays near the whole time: the observer reports an edge only when it enters or leaves the margin, so the
 * report that the gate threw away has to be made again when the hand reverses.
 */

const TURNS = 300;
const NEEDLE = "heading-needle";
const NEEDLE_TURN = 150;
const MIDDLE = "01a00000-0000-7000-8000-00000000fe81";
const SHORT = "01a00000-0000-7000-8000-00000000fe82";

let middle: LongConversation;
let short: LongConversation;

test.beforeAll(() => {
	const dir = process.env.OMPW_E2E_AGENT_DIR as string;
	middle = writeLongConversation(dir, {
		id: MIDDLE,
		turns: TURNS,
		title: "Heading middle",
		prompt: (t) => (t === NEEDLE_TURN ? `Where is the ${NEEDLE} in turn ${t}?` : promptText(t)),
	});
	// Turns of hundreds of steps: the window the conversation opens on is a few blocks, a short page with more above it.
	short = writeLongTurns(dir, { id: SHORT, steps: Array.from({ length: 8 }, () => 350), title: "Heading short" });
});
test.afterAll(() => {
	rmSync(middle.file, { force: true });
	rmSync(short.file, { force: true });
});

const urlOf = (c: LongConversation) => `/#/s/${encodeURIComponent(realpathSync(c.file))}`;

function watchFamily(page: Page) {
	const views: string[] = [];
	page.on("request", (r) => {
		const u = new URL(r.url());
		if (u.pathname === "/api/family") views.push(u.searchParams.get("view") ?? "whole");
	});
	return { views, count: (view: string) => views.filter((v) => v === view).length };
}

/** Both ends are near at once, so only the reader's direction can decide which to reveal. */
async function openMiddle(page: Page) {
	await page.setViewportSize({ width: 1400, height: 7600 });
	await page.goto("/");
	await appReady(page);
	await page.keyboard.press("ControlOrMeta+k");
	await page.getByTestId("palette-input").fill(NEEDLE);
	const hit = page.getByTestId("search-hit").filter({ hasText: "Heading middle" }).first();
	// The palette truncates the text.
	await expect(hit).toContainText("heading-ne");
	await hit.click();
	await expect(page.locator(`[data-entry-id="u${NEEDLE_TURN}"]`)).toHaveAttribute("data-focused", "true");
	await settleTranscript(page.getByTestId("transcript"));
	await expect(page.locator(`[data-entry-id="u${NEEDLE_TURN}"]`)).toBeInViewport();
	await expect(page.getByTestId("show-earlier")).toBeInViewport();
	await expect(page.getByTestId("show-later")).toBeInViewport();
}

/** A key with the focus on the page, as after a search: not a pointer press, which is "the scrollbar" and has no way. */
async function key(page: Page, name: string) {
	await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
	await page.keyboard.press(name);
}

/** One touch on the transcript that moves from `from` to `to` (client y) and lifts. */
async function finger(page: Page, from: number, to: number) {
	await page.getByTestId("transcript").evaluate(
		(el, [a, b]) => {
			const touch = (y: number) => new Touch({ identifier: 1, target: el, clientX: 400, clientY: y });
			const send = (type: string, y: number | null) =>
				el.dispatchEvent(
					new TouchEvent(type, {
						bubbles: true,
						cancelable: true,
						touches: y === null ? [] : [touch(y)],
						changedTouches: [touch(y ?? 0)],
					}),
				);
			send("touchstart", a as number);
			send("touchmove", ((a as number) + (b as number)) / 2);
			send("touchmove", b as number);
			send("touchend", null);
		},
		[from, to] as [number, number],
	);
}

const ways: { name: string; up: (page: Page) => Promise<void>; down: (page: Page) => Promise<void> }[] = [
	{
		name: "wheel",
		up: async (page) => {
			await page.getByTestId("transcript").hover();
			await page.mouse.wheel(0, -40);
		},
		down: async (page) => {
			await page.getByTestId("transcript").hover();
			await page.mouse.wheel(0, 40);
		},
	},
	{ name: "key", up: (page) => key(page, "PageUp"), down: (page) => key(page, "PageDown") },
	{
		name: "finger",
		// A finger that goes down the screen drags the content down: the reader goes toward the first messages.
		up: (page) => finger(page, 300, 420),
		down: (page) => finger(page, 420, 300),
	},
];

for (const way of ways) {
	for (const direction of ["up", "down"] as const) {
		const up = direction === "up";
		const side = up ? "earlier" : "later";
		const other = up ? "later" : "earlier";
		test(`a ${way.name} going ${direction} brings in only ${side} messages`, async ({ page }) => {
			const family = watchFamily(page);
			await openMiddle(page);
			const edge = page.getByTestId(`show-${side}`);
			const opposite = page.getByTestId(`show-${other}`);
			const start = await edge.textContent();
			const untouched = await opposite.textContent();
			expect(family.count("before") + family.count("after")).toBe(0);
			await way[direction](page);
			// Mounted first/last rows can change just from scrolling: compare unrevealed history instead.
			await expect
				.poll(async () => (await edge.textContent()) !== start || family.count(up ? "before" : "after") > 0)
				.toBe(true);
			await settleTranscript(page.getByTestId("transcript"));
			expect(await opposite.textContent()).toBe(untouched);
			expect(family.count(up ? "after" : "before")).toBe(0);
		});
	}
}

test("control: a wheel going up on the short page asks for the page above", async ({ page }) => {
	const family = watchFamily(page);
	await page.goto(urlOf(short));
	const transcript = page.getByTestId("transcript");
	await expect(transcript.locator("[data-segment]").first()).toBeVisible();
	await expect(page.getByTestId("show-earlier")).toBeVisible();
	await transcript.hover();
	await page.mouse.wheel(0, -120);
	await expect.poll(() => family.count("before"), { timeout: 2000 }).toBeGreaterThan(0);
});

test("a reader who flicks down on a short page and then goes up still gets what is above", async ({ page }) => {
	const family = watchFamily(page);
	await page.goto(urlOf(short));
	const transcript = page.getByTestId("transcript");
	await expect(transcript.locator("[data-segment]").first()).toBeVisible();
	await expect(page.getByTestId("show-earlier")).toBeVisible();
	await transcript.hover();
	// Down first (nothing to scroll to: the end is shown), then up, within the time a hand is taken to be on the scroll.
	await page.mouse.wheel(0, 120);
	await settleTranscript(transcript);
	expect(family.count("before")).toBe(0);
	await page.mouse.wheel(0, -120);
	await expect
		.poll(() => family.count("before"), {
			message: "the hand went up on a page whose top is near: the page above is asked for",
			timeout: 2000,
		})
		.toBeGreaterThan(0);
});
