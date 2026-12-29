import { realpathSync, rmSync } from "node:fs";
import { answerText, type LongConversation, settleTranscript, writeLongConversation } from "../support/long-history.ts";
import { expect, type Page, test } from "./fixtures.ts";

// Both files have the same entry ids, tool call ids and times, as two copies of a conversation would.
const LAST = 649;
const OTHER = "Another copy of the history";
let first: LongConversation;
let second: LongConversation;

test.beforeAll(() => {
	const dir = process.env.OMPW_E2E_AGENT_DIR as string;
	first = writeLongConversation(dir, {
		id: "01a00000-0000-7000-8000-00000000fea1",
		turns: LAST + 1,
		title: "History with open cards",
	});
	second = writeLongConversation(dir, {
		id: "01a00000-0000-7000-8000-00000000fea2",
		turns: LAST + 1,
		title: OTHER,
		prompt: (t) => `Question ${t} in the other copy`,
	});
});

test.afterAll(() => {
	rmSync(first.file, { force: true });
	rmSync(second.file, { force: true });
});

async function open(page: Page) {
	await page.goto(`/#/s/${encodeURIComponent(realpathSync(first.file))}`);
	const view = page.getByTestId("transcript");
	await expect(view.getByText(answerText(LAST))).toBeInViewport();
	return view;
}

async function leaveEnd(page: Page) {
	// A focused control may keep its row mounted. Move focus out before scrolling away.
	await page.getByTestId("composer").focus();
	const view = page.getByTestId("transcript");
	await view.hover();
	await page.mouse.wheel(0, -100_000);
	await expect(view.getByText(answerText(LAST))).toHaveCount(0);
}

test("thinking and tool output reopen only on their own step after it leaves the page", async ({ page }) => {
	const view = await open(page);
	const step = view.locator(`[data-entry-id="a${LAST}x"]`);
	const thinking = step.getByTestId("thinking").getByRole("button");
	const tool = step.getByTestId("tool-card").locator("button[aria-expanded]");
	const thought = step.getByText(`Looking at item ${LAST}.`);
	const output = step.getByText(`item ${LAST}`, { exact: true });
	await thinking.click();
	// Do not let the automation scroll a still-moving button to the lower edge to click it.
	await expect(thought).toBeInViewport();
	await settleTranscript(view);
	await tool.click();
	await expect(thought).toBeInViewport();
	await expect(output).toBeInViewport();

	await leaveEnd(page);
	await expect(step).toHaveCount(0);
	await expect(view.getByTestId("thinking").first().getByRole("button")).toHaveAttribute("aria-expanded", "false");
	await expect(view.getByTestId("tool-card").first().locator("button[aria-expanded]")).toHaveAttribute(
		"aria-expanded",
		"false",
	);
	await page.getByRole("button", { name: "Scroll to bottom" }).click();
	await expect(view.getByText(answerText(LAST))).toBeInViewport();
	await expect(thought).toBeInViewport();
	await expect(output).toBeInViewport();

	// Switch in the same page: a reload would also clear a cache shared by the whole app.
	await page.getByTestId("session-item").filter({ hasText: OTHER }).click();
	await expect(view.getByText(`Question ${LAST} in the other copy`)).toBeInViewport();
	await expect(thinking).toHaveAttribute("aria-expanded", "false");
	await expect(tool).toHaveAttribute("aria-expanded", "false");
});

test("a selection spanning messages survives scrolling past the selected rows", async ({ page }) => {
	const view = await open(page);
	const selected = await view.evaluate((el, last) => {
		const start = el.querySelector(`[data-entry-id="u${last - 1}"]`);
		const end = el.querySelector(`[data-entry-id="a${last}y"]`);
		const selection = document.getSelection();
		if (!start || !end || !selection) throw new Error("Missing selection endpoints");
		selection.setBaseAndExtent(start, 0, end, end.childNodes.length);
		return selection.toString();
	}, LAST);
	expect(selected).toContain(answerText(LAST - 1));
	expect(selected).toContain(answerText(LAST));
	await view.hover();
	await page.mouse.wheel(0, -100_000);
	await expect(view.getByText(answerText(LAST))).not.toBeInViewport();
	await expect(view.getByText(answerText(LAST - 3))).toHaveCount(0);
	expect(await page.evaluate(() => document.getSelection()?.toString())).toBe(selected);
});

test("an open prompt editor keeps an unsent change even when focus and the viewport leave it", async ({ page }) => {
	const view = await open(page);
	const prompt = view.locator(`[data-entry-id="u${LAST}"]`);
	await prompt.hover();
	await prompt.getByRole("button", { name: "Edit (creates a branch)" }).click();
	const editor = prompt.getByTestId("user-edit-text");
	await editor.fill("A revision I have not sent");
	await leaveEnd(page);
	await expect(editor).not.toBeInViewport();
	await view.getByTestId("show-first").click();
	await expect(view.locator('[data-entry-id="u0"]')).toBeInViewport();
	// Late measurements of the previous viewport must not undo the jump.
	await settleTranscript(view);
	expect(await view.evaluate((el) => el.scrollTop)).toBeLessThanOrEqual(1);
	await expect(editor).toHaveCount(0);
	await page.getByRole("button", { name: "Scroll to bottom" }).click();
	await expect(editor).toBeInViewport();
	await expect(editor).toHaveValue("A revision I have not sent");
});
