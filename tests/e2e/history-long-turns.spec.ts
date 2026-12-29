import { realpathSync, rmSync } from "node:fs";
import {
	delayPrepends,
	expectSamePlace,
	type LongTurns,
	longAnswer,
	longPrompt,
	readingPlace,
	writeLongTurns,
} from "../support/long-history.ts";
import { expect, test } from "./fixtures.ts";

/**
 * A turn that runs long (a goal run, an autonomous task: hundreds of steps after one prompt) is longer than the window the
 * server answers, so a window cuts it, and the page above it joins the turn at its head: the turn the page held from its
 * middle is the same turn, longer. The page must not take that for a conversation that changed under it — it was once put
 * back on its latest messages, far from the reader — and the reader keeps their place through every page.
 */

const LONG_STEPS = 350;
const SHORT_TURNS = 80;
let conversation: LongTurns;
let single: LongTurns;

test.beforeAll(() => {
	single = writeLongTurns(process.env.OMPW_E2E_AGENT_DIR as string, {
		id: "01a00000-0000-7000-8000-00000000fe31",
		// A cut through one turn leaves no unrevealed local prompts above the reader: every fetch extends the open work.
		steps: [550],
		title: "History open head",
	});
	conversation = writeLongTurns(process.env.OMPW_E2E_AGENT_DIR as string, {
		id: "01a00000-0000-7000-8000-00000000fe30",
		// The long turn first, then short ones: opening shows short turns, and going up arrives at the long one.
		steps: [LONG_STEPS, ...Array.from({ length: SHORT_TURNS }, () => 1)],
		title: "History long turns",
	});
});
test.afterAll(() => {
	rmSync(single.file, { force: true });
	rmSync(conversation.file, { force: true });
});

const address = () => `/#/s/${encodeURIComponent(realpathSync(conversation.file))}`;

test("delayed pages joining an open long turn preserve the visible step, not the latest messages", async ({ page }) => {
	const asked: string[] = [];
	page.on("request", (r) => {
		const u = new URL(r.url());
		if (u.pathname === "/api/family") asked.push(u.searchParams.get("view") ?? "whole");
	});
	const nextPage = await delayPrepends(page);
	await page.goto(`/#/s/${encodeURIComponent(realpathSync(single.file))}`);
	const view = page.getByTestId("transcript");
	await expect(view.getByText(longAnswer(0))).toBeInViewport();
	await view.getByTestId("work-summary").click();
	await expect(view.locator('[data-entry-id^="s0_"]').first()).toBeAttached();
	await view.hover();
	let previous = single.path.length;
	for (let i = 0; i < 4; i++) {
		const pending = await nextPage(() => page.mouse.wheel(0, -100_000));
		expect(pending.at).toMatch(/^[sr]0_/);
		await view.evaluate((el) => {
			el.scrollTop = 0;
		});
		const place = await readingPlace(view, '[data-entry-id^="s0_"]');
		const index = single.path.indexOf(place.id);
		expect(index, place.id).toBeGreaterThanOrEqual(0);
		expect(index, "an upward scroll went back toward the tail").toBeLessThan(previous);
		previous = index;
		await pending.release();
		// Unlike a prefetch with local pages still above, this response visibly prepends steps at the edge.
		await expect.poll(() => view.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
		await expectSamePlace(view, place);
		expect(await view.locator("[data-segment]").count()).toBeLessThan(80);
	}
	expect(asked.filter((v) => v === "before").length).toBeGreaterThan(3);
	expect(asked).not.toContain("after");
	expect(asked).not.toContain("whole");
});

test("Go to the first message walks the whole way through a long turn to the conversation's first prompt", async ({
	page,
}) => {
	await page.goto(address());
	const transcript = page.getByTestId("transcript");
	await expect(transcript.getByText(longAnswer(SHORT_TURNS))).toBeInViewport();
	await page.getByTestId("show-first").click();
	await expect(transcript.getByText(longPrompt(0))).toBeInViewport({ timeout: 30_000 });
	await expect(page.getByTestId("show-earlier")).toHaveCount(0);
});
