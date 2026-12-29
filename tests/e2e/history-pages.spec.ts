import { appendFileSync, realpathSync, rmSync } from "node:fs";
import type { Route } from "@playwright/test";
import { appReady } from "../support/live.ts";
import {
	answerText,
	expectSamePlace,
	type LongConversation,
	promptText,
	readingPlace,
	readThrough,
	settleTranscript,
	showMore,
	turnLines,
	writeLongConversation,
} from "../support/long-history.ts";
import { expect, type Page, test } from "./fixtures.ts";

/**
 * The pages of a long conversation held by a page (#590) when things happen to them: the file grows under a reader who is
 * far from its end, "Go to the first message" is pressed while a page is on its way or twice, a page fails and the next
 * one comes, the figures of the whole file are late, the keyboard goes through the pages to the first message, and what is
 * held does not grow without end. No model call: the conversations are files.
 */

const TURNS = 300;
const LONG_TURNS = 700;
const NEEDLE = "quasar-needle";
const NEEDLE_TURN = 3;
const GROW = "01a00000-0000-7000-8000-00000000fe70";
const WALK = "01a00000-0000-7000-8000-00000000fe71";
const FAIL = "01a00000-0000-7000-8000-00000000fe72";
const LATE = "01a00000-0000-7000-8000-00000000fe73";
const KEYS = "01a00000-0000-7000-8000-00000000fe74";
const LONG = "01a00000-0000-7000-8000-00000000fe75";
const DELAYED = "01a00000-0000-7000-8000-00000000fe76";
const INTERRUPTED = "01a00000-0000-7000-8000-00000000fe77";

const made: LongConversation[] = [];
let grow: LongConversation;
let walk: LongConversation;
let fail: LongConversation;
let late: LongConversation;
let keys: LongConversation;
let long: LongConversation;
let delayed: LongConversation;

test.beforeAll(() => {
	const dir = process.env.OMPW_E2E_AGENT_DIR as string;
	const write = (id: string, title: string, turns = TURNS, prompt?: (t: number) => string) => {
		const c = writeLongConversation(dir, { id, turns, title, prompt });
		made.push(c);
		return c;
	};
	const withHit = (t: number) => (t === NEEDLE_TURN ? `Where is the ${NEEDLE} in turn ${t}?` : promptText(t));
	grow = write(GROW, "Pages grow", TURNS, withHit);
	walk = write(WALK, "Pages walk");
	fail = write(FAIL, "Pages fail");
	late = write(LATE, "Pages late");
	keys = write(KEYS, "Pages keys");
	long = write(LONG, "Pages long", LONG_TURNS);
	delayed = write(DELAYED, "Pages delayed", TURNS, withHit);
	write(INTERRUPTED, "Pages interrupted", TURNS, withHit);
});
test.afterAll(() => {
	for (const c of made) rmSync(c.file, { force: true });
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

/** The reader goes up with the wheel until `enough()` is true. */
async function wheelUp(page: Page, enough: () => boolean) {
	await page.getByTestId("transcript").hover();
	await expect
		.poll(
			async () => {
				if (!enough()) await page.mouse.wheel(0, -100_000);
				return enough();
			},
			{ intervals: [100, 150], timeout: 15_000 },
		)
		.toBe(true);
}

async function openHit(page: Page, title: string) {
	await page.goto("/");
	await appReady(page);
	await page.keyboard.press("ControlOrMeta+k");
	await page.getByTestId("palette-input").fill(NEEDLE);
	const hit = page.getByTestId("search-hit").filter({ hasText: title }).first();
	await expect(hit).toContainText(NEEDLE);
	await hit.click();
	const target = page.locator(`[data-entry-id="u${NEEDLE_TURN}"]`);
	await expect(target).toHaveAttribute("data-focused", "true");
	await expect(target).toBeInViewport();
	return target;
}

function appendTurn(conversation: LongConversation) {
	const added = turnLines(TURNS, `a${TURNS - 1}y`);
	appendFileSync(conversation.file, added.lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
}

test("a reader at a search hit far from the end stays there when the file grows (a terminal's omp writes to it)", async ({
	page,
}) => {
	const target = await openHit(page, "Pages grow");
	const transcript = page.getByTestId("transcript");
	const place = await readingPlace(transcript, `[data-entry-id="u${NEEDLE_TURN}"]`);
	const refresh = page.waitForResponse(/\/api\/family\?.*view=tail/, { timeout: 30_000 });
	appendTurn(grow);
	await (await refresh).finished();
	await expectSamePlace(transcript, place);
	// The reader was not taken from the hit to the end of the conversation.
	await expect(target).toHaveCount(1);
	await expect(target).toBeInViewport();
	await expect(transcript.getByText(answerText(TURNS))).toHaveCount(0);
	await expect(page.getByTestId("show-later")).toBeVisible();
	// The new turn is where it belongs: the end, one click away.
	await expect(page.getByRole("button", { name: "Scroll to bottom" })).toContainText("New messages");
	await page.getByRole("button", { name: "Scroll to bottom" }).click();
	await expect(transcript.getByText(answerText(TURNS))).toBeInViewport();
});

test("a failed return keeps the hit readable and a retry reaches the newest answer", async ({ page }) => {
	const target = await openHit(page, "Pages delayed");
	const jump = page.getByRole("button", { name: "Scroll to bottom" });
	await page.route(
		/\/api\/family\?.*view=tail/,
		(route) => route.fulfill({ status: 500, json: { error: "unavailable" } }),
		{ times: 1 },
	);
	await jump.click();
	await expect(jump).toContainText("Retry loading latest messages");
	await expect(target).toBeInViewport();
	await jump.click();
	await expect(page.getByTestId("transcript").getByText(answerText(TURNS - 1))).toBeInViewport();
	await expect(jump).toHaveCount(0);
});

test("one click waits for the delayed latest page and keeps following the next answer", async ({ page }) => {
	const target = await openHit(page, "Pages delayed");
	const view = page.getByTestId("transcript");
	const pending = Promise.withResolvers<Route>();
	await page.route(/\/api\/family\?.*view=tail/, (r) => pending.resolve(r), { times: 1 });
	await page.getByRole("button", { name: "Scroll to bottom" }).click();
	const route = await pending.promise;
	await settleTranscript(view);
	await expect(target).toBeInViewport();
	await route.continue();
	await expect(view.getByText(answerText(TURNS - 1))).toBeInViewport();
	await expect(view).toHaveAttribute("data-following", "true");
	await expect(page.getByTestId("show-later")).toHaveCount(0);
	appendTurn(delayed);
	await expect(view.getByText(answerText(TURNS))).toBeInViewport({ timeout: 30_000 });
	await expect(view).toHaveAttribute("data-following", "true");
	await expect(page.getByRole("button", { name: "Scroll to bottom" })).toHaveCount(0);
});

test("scrolling while the latest page is delayed cancels the jump back to the tail", async ({ page }) => {
	await openHit(page, "Pages interrupted");
	const view = page.getByTestId("transcript");
	const pending = Promise.withResolvers<Route>();
	await page.route(/\/api\/family\?.*view=tail/, (r) => pending.resolve(r), { times: 1 });
	await page.getByRole("button", { name: "Scroll to bottom" }).click();
	const route = await pending.promise;
	const before = await view.evaluate((el) => el.scrollTop);
	await view.hover();
	await page.mouse.wheel(0, 500);
	await expect.poll(() => view.evaluate((el) => el.scrollTop)).toBeGreaterThan(before + 100);
	const place = await readingPlace(view);
	await route.continue();
	await (await route.request().response())?.finished();
	await expectSamePlace(view, place);
	await expect(view).toHaveAttribute("data-following", "false");
	await expect(page.getByRole("button", { name: "Scroll to bottom" })).toBeInViewport();
});

test("Go to the first message pressed while an earlier page is on its way goes on to the first message", async ({
	page,
}) => {
	const family = watchFamily(page);
	const pending = Promise.withResolvers<Route>();
	await page.route(/\/api\/family\?.*view=before/, (r) => pending.resolve(r), { times: 1 });
	await page.goto(urlOf(walk));
	const transcript = page.getByTestId("transcript");
	await expect(transcript.getByText(answerText(TURNS - 1))).toBeInViewport();
	await wheelUp(page, () => family.count("before") >= 1);
	const route = await pending.promise;
	expect(family.count("before")).toBe(1);
	await page.getByTestId("show-first").click();
	await route.continue();
	await expect(transcript.getByText(promptText(0))).toBeInViewport({ timeout: 30_000 });
	await expect(page.getByTestId("show-earlier")).toHaveCount(0);
});

test("Go to the first message pressed twice while the walk goes on is one walk, and it shows that it is going", async ({
	page,
}) => {
	const pending = Promise.withResolvers<Route>();
	const family = watchFamily(page);
	await page.route(/\/api\/family\?.*view=before/, (r) => pending.resolve(r), { times: 1 });
	await page.goto(urlOf(walk));
	const transcript = page.getByTestId("transcript");
	await expect(transcript.getByText(answerText(TURNS - 1))).toBeInViewport();
	const first = page.getByTestId("show-first");
	await first.click();
	const route = await pending.promise;
	await expect(first).toHaveAttribute("aria-busy", "true");
	await first.click({ timeout: 2000 });
	expect(family.count("before")).toBe(1);
	await route.continue();
	await expect(transcript.getByText(promptText(0))).toBeInViewport({ timeout: 30_000 });
	await expect(page.getByTestId("show-earlier")).toHaveCount(0);
	await expect(page.getByTestId("show-first")).toHaveCount(0);
});

test("a page that failed does not leave the could-not-load banner up when the next one comes", async ({ page }) => {
	const family = watchFamily(page);
	let seen = 0;
	await page.route(/\/api\/family\?.*view=before/, async (route) => {
		if (seen++ === 0) return route.abort();
		return route.continue();
	});
	await page.goto(urlOf(fail));
	const transcript = page.getByTestId("transcript");
	await expect(transcript.getByText(answerText(TURNS - 1))).toBeInViewport();
	await wheelUp(page, () => family.count("before") >= 1);
	await expect(page.getByTestId("load-error")).toBeVisible();
	await wheelUp(page, () => family.count("before") >= 3);
	expect(family.count("before")).toBeGreaterThanOrEqual(3);
	await expect(page.getByTestId("load-error")).toHaveCount(0);
});

test("the header's cost says that it is only the part held until the figures of the whole file come, and when they do not", async ({
	page,
}) => {
	const pending = Promise.withResolvers<Route>();
	await page.route(/\/api\/family\?.*view=stats/, (r) => pending.resolve(r));
	await page.goto(urlOf(late));
	const view = page.getByTestId("transcript");
	await expect(view.getByText(answerText(TURNS - 1))).toBeInViewport();
	const cost = page.getByTestId("session-cost");
	await expect(cost).toHaveAttribute("data-partial", "");
	await expect(cost).toContainText("≥");
	const route = await pending.promise;
	await route.fulfill({ status: 500, json: { error: "boom" } });
	await (await route.request().response())?.finished();
	await settleTranscript(view);
	// The figures did not come: it is still the part held, and says so.
	await expect(cost).toHaveAttribute("data-partial", "");
	await expect(cost).toContainText("≥");
});

test("the keyboard goes through the pages to the first message and the focus stays in the conversation", async ({
	page,
}) => {
	await page.goto(urlOf(keys));
	const transcript = page.getByTestId("transcript");
	await expect(transcript.getByText(answerText(TURNS - 1))).toBeInViewport();
	const earlier = page.getByTestId("show-earlier");
	await earlier.focus();
	for (let presses = 0; presses < 40 && (await earlier.count()); presses++) {
		await showMore(page, "earlier", true);
	}
	await expect(transcript.getByText(promptText(0))).toBeInViewport();
	await expect(page.getByTestId("show-earlier")).toHaveCount(0);
	// Not on the page: on the message that is now first, where the next key goes on from.
	const where = await page.evaluate(() => {
		const el = document.activeElement;
		return { body: el === document.body, entry: el?.getAttribute("data-entry-id") ?? null };
	});
	expect(where).toEqual({ body: false, entry: "u0" });
});

test("reading past the retained history fetches later pages in order without mounting every message", async ({
	page,
}) => {
	const family = watchFamily(page);
	await page.goto(urlOf(long));
	const transcript = page.getByTestId("transcript");
	await expect(transcript.getByText(answerText(LONG_TURNS - 1))).toBeInViewport();
	await page.getByTestId("show-first").click();
	await expect(page.getByTestId("show-earlier")).toHaveCount(0, { timeout: 60_000 });
	await expect(transcript.getByText(promptText(0))).toBeInViewport();
	const later = page.getByTestId("show-later");
	await expect(later).toBeVisible();
	// 2,800 entries are 1,400 messages; at most 1,200 entries are held, with just the nearby rows mounted.
	const held = Number(/\((\d+)\)/.exec((await later.textContent()) ?? "")?.[1]);
	expect(held).toBeGreaterThan(400);
	expect(held).toBeLessThan(650);
	expect(family.count("after")).toBe(0);
	await readThrough(page, 0, 320);
	await expect(transcript.getByText(answerText(320))).toBeInViewport();
	await expect(transcript.getByText(promptText(0))).toHaveCount(0);
	expect(family.count("after")).toBeGreaterThan(0);
	expect(family.count("whole")).toBe(0);
});
