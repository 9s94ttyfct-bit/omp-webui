import { realpathSync, rmSync } from "node:fs";
import {
	answerText,
	type LongConversation,
	promptText,
	settleTranscript,
	showMore,
	writeLongConversation,
} from "../support/long-history.ts";
import { expect, test } from "./fixtures.ts";

/**
 * "Show later messages" is a button like any other (#590): whoever brings it into the view, by scrolling to it, by
 * the keyboard, or by a pointer that clicked something else a moment before, finds it where it was and can press it.
 * Messages are brought in by themselves only for a reader whose hand is scrolling toward them (the wheel, the keys
 * that scroll, the scrollbar), and a click on "Go to the first message" is not that: it used to leave the page ready to
 * bring the next messages in the moment the button came near, which put them above it and the button a page further
 * down, so a click on the place it had been landed on a message.
 */

const TURNS = 300;
let conversation: LongConversation;

test.beforeAll(() => {
	conversation = writeLongConversation(process.env.OMPW_E2E_AGENT_DIR as string, {
		id: "01a00000-0000-7000-8000-00000000fe60",
		turns: TURNS,
		title: "History edge click",
	});
});
test.afterAll(() => {
	rmSync(conversation.file, { force: true });
});

const address = () => `/#/s/${encodeURIComponent(realpathSync(conversation.file))}`;

test("Show later messages is pressed as it is after Go to the first message, one window at a time", async ({
	page,
}) => {
	await page.goto(address());
	const transcript = page.getByTestId("transcript");
	await expect(transcript.getByText(answerText(TURNS - 1))).toBeInViewport();
	// A click on "Go to the first message" shows the first window of the whole conversation, with the rest below it.
	await page.getByTestId("show-first").click();
	await expect(page.getByTestId("show-earlier")).toHaveCount(0, { timeout: 60_000 });
	const later = page.getByTestId("show-later");
	await expect(later).toBeVisible();
	await expect(transcript.getByText(promptText(0))).toBeInViewport();
	const end = async () => {
		await later.scrollIntoViewIfNeeded();
		await settleTranscript(transcript);
		await expect(later).toBeInViewport();
		const last = transcript.locator('[data-entry-id^="u"]').last();
		return Number((await last.getAttribute("data-entry-id"))?.slice(1));
	};
	let previous = await end();
	for (let n = 0; n < 8; n++) {
		await showMore(page, "later");
		const current = await end();
		// At most 30 segments (15 prompt/answer pairs) per press, even when the button is scrolled back into view.
		expect(current).toBeGreaterThan(previous);
		expect(current - previous).toBeLessThanOrEqual(15);
		previous = current;
	}
});

test("Show later messages that holds the keyboard focus stays in the view", async ({ page }) => {
	await page.goto(address());
	const transcript = page.getByTestId("transcript");
	await expect(transcript.getByText(answerText(TURNS - 1))).toBeInViewport();
	await page.getByTestId("show-first").click();
	await expect(page.getByTestId("show-earlier")).toHaveCount(0, { timeout: 60_000 });
	const later = page.getByTestId("show-later");
	const label = await later.textContent();
	await later.focus();
	await settleTranscript(transcript);
	await expect(later).toBeInViewport();
	expect(await later.textContent()).toBe(label);
	await showMore(page, "later", true);
	await expect(later).toBeFocused();
	await later.scrollIntoViewIfNeeded();
	await expect(transcript.getByText(answerText(29))).toBeInViewport();
});
