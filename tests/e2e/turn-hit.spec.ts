import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURE_BUCKET, FIXTURE_CWD } from "../support/fixtures.ts";
import { appReady } from "../support/live.ts";
import { scrollToEntry, settleTranscript, showMore } from "../support/long-history.ts";
import { expect, type Page, test } from "./fixtures.ts";

/**
 * A search hit among the hidden rows of a long turn (a goal run is one turn of thousands of steps, and the page draws a
 * window of its rows): the rows around the hit are drawn, the page scrolls to it, and they stay drawn when the page lets go
 * of the hit a moment later. They went at once, which left the page at the end of the turn, thousands of pixels from the hit.
 */

const STEPS = 400;
const HIT = 100;
const SESSION_ID = "01a00000-0000-7000-8000-00000000fe03";
let file: string;
const stamp = "2026-01-08T00:00:00.000Z";
const id = (i: number) => `s${i.toString(16).padStart(7, "0")}`;

test.beforeAll(() => {
	file = join(
		process.env.OMPW_E2E_AGENT_DIR as string,
		"sessions",
		FIXTURE_BUCKET,
		`2026-01-08T00-00-00-000Z_${SESSION_ID}.jsonl`,
	);
	const lines: Record<string, unknown>[] = [
		{ type: "session", version: 3, id: SESSION_ID, timestamp: stamp, cwd: FIXTURE_CWD },
		{ type: "title_change", id: "t0000000", parentId: null, timestamp: stamp, title: "One long turn" },
		{
			type: "message",
			id: "u0000000",
			parentId: null,
			timestamp: stamp,
			message: { role: "user", content: [{ type: "text", text: "run the long goal" }], attribution: "user" },
		},
	];
	for (let i = 0; i < STEPS; i++) {
		lines.push({
			type: "message",
			id: id(i),
			parentId: i ? id(i - 1) : "u0000000",
			timestamp: stamp,
			message: {
				role: "assistant",
				content: [
					{ type: "text", text: `step ${i}: ${i === HIT ? "needleword-hit found here" : "working on the next thing"}` },
				],
				provider: "anthropic",
				model: "claude-haiku-5-5",
				usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, totalTokens: 10, cost: { total: 0.001 } },
				stopReason: "stop",
			},
		});
	}
	mkdirSync(join(file, ".."), { recursive: true });
	writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
});
test.afterAll(() => rmSync(file, { force: true }));

async function searchHit(page: Page): Promise<void> {
	await page.goto("/");
	await appReady(page);
	await page.keyboard.press("ControlOrMeta+k");
	await page.getByTestId("palette-input").fill("needleword-hit");
	await page.getByTestId("search-hit").first().click();
}

test("a search hit among the hidden rows of a long turn is shown, and stays shown", async ({ page }) => {
	await searchHit(page);
	const hit = page.locator(`[data-entry-id="${id(HIT)}"]`);
	await expect(hit).toHaveAttribute("data-focused", "true");
	await expect(hit).toBeInViewport();
	// When the highlight expires the hit must remain in view, not snap to the end of the turn.
	await expect(hit).not.toHaveAttribute("data-focused", "true");
	await settleTranscript(page.getByTestId("transcript"));
	await expect(hit).toBeInViewport();
	await expect(hit).toHaveCount(1);
	expect(await page.getByTestId("msg-assistant").count()).toBeLessThan(80);
	await expect(page.getByText(`step ${STEPS - 1}:`)).toHaveCount(0);
});

test("a long turn scrolls continuously both ways from a hit and reaches its last step", async ({ page }) => {
	await searchHit(page);
	const view = page.getByTestId("transcript");
	await expect(view.locator(`[data-entry-id="${id(HIT)}"]`)).toBeInViewport();
	await scrollToEntry(view, id(HIT - 20), "earlier");
	await scrollToEntry(view, id(HIT + 40), "later");
	// A history boundary, if any, is independent of the work in the turn.
	const more = page.getByTestId("show-later");
	for (let i = 0; i < 8 && (await more.count()); i++) await showMore(page, "later");
	await expect(more).toHaveCount(0);
	await view.evaluate((el) => {
		el.scrollTop = el.scrollHeight;
	});
	await expect(view.getByText(`step ${STEPS - 1}:`)).toBeInViewport();
	expect(await view.getByTestId("msg-assistant").count()).toBeLessThan(80);
	await expect(view.locator(`[data-entry-id="${id(HIT - 20)}"]`)).toHaveCount(0);
});

test("the arrow at the bottom brings the latest step back from a search hit", async ({ page }) => {
	await searchHit(page);
	const hit = page.locator(`[data-entry-id="${id(HIT)}"]`);
	await expect(hit).toBeInViewport();
	await page.getByRole("button", { name: /Scroll to bottom|滚动到底部/ }).click();
	const view = page.getByTestId("transcript");
	await settleTranscript(view);
	await expect
		.poll(() => view.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
		.toBeLessThanOrEqual(1);
	await expect(page.getByText(`step ${STEPS - 1}:`)).toBeInViewport();
	await expect(hit).not.toBeInViewport();
	await expect(page.getByTestId("transcript")).toHaveAttribute("data-following", "true");
});
