import { ANSWERED_ASK_TITLE, writeAnsweredAskFixture } from "../support/answered-ask-fixture.ts";
import { openSidebar, sessionRow } from "../support/live.ts";
import { expect, type Page, test } from "./fixtures.ts";

async function openConversation(page: Page) {
	await openSidebar(page);
	await sessionRow(page, ANSWERED_ASK_TITLE).click();
	await expect(page.getByText("The migration plan is ready.")).toBeVisible();
}

test("answered asks stay inline in a folded turn, including after reloading the saved conversation", async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	writeAnsweredAskFixture(process.env.OMPW_E2E_AGENT_DIR as string);
	await page.goto("/");
	await openConversation(page);

	const transcript = page.getByTestId("transcript");
	const summary = transcript.getByTestId("work-summary");
	const exchanges = transcript.getByTestId("ask-exchange");
	const expectFoldedAnswers = async () => {
		await expect(summary).toHaveAttribute("aria-expanded", "false");
		await expect(exchanges).toHaveCount(3);
		await expect(exchanges.nth(0)).toContainText("Choose a database for the migration.");
		await expect(exchanges.nth(0).getByText("Session store", { exact: true })).toBeVisible();
		await expect(exchanges.nth(0).getByText("What should we watch?", { exact: true })).toHaveCount(1);
		await expect(exchanges.nth(0).getByTestId("ask-answer")).toHaveText(
			["SQLite: one file", "CPU load, Network traffic, Other: Disk I/O", "Run after 18:00.\nKeep <b>literal text</b>."],
			{ useInnerText: true },
		);
		await expect(exchanges.nth(1)).toContainText("Which findings should we fix?");
		await expect(exchanges.nth(1)).toContainText("It falls behind after sign-out.");
		await expect(exchanges.nth(1).getByTestId("ask-answer")).toHaveText(["Keep as is"]);
		await expect(exchanges.nth(2)).toContainText("Where should the backup go?");
		await expect(exchanges.nth(2).getByTestId("ask-answer")).toHaveText(["Local storage"]);
		await expect(transcript.getByTestId("tool-card")).toHaveCount(0);
		await expect(
			transcript.getByText(/Optional blank|Footer typo|Auto-selected region|Approve the command/),
		).toHaveCount(0);
	};
	await expectFoldedAnswers();
	await expect(exchanges.nth(0).getByText("Your answers", { exact: true })).toBeVisible();

	await summary.click();
	await expect(summary).toHaveAttribute("aria-expanded", "true");
	await expect(exchanges).toHaveCount(3);
	const privateAsk = transcript
		.getByTestId("msg-assistant")
		.filter({ has: page.getByText("Session store", { exact: true }) });
	await expect(privateAsk.getByTestId("tool-card")).toHaveCount(0);
	await expect(transcript.getByText(/fixture-password-value|fixture-hidden-value/)).toHaveCount(0);
	const legacyAsk = transcript
		.getByTestId("msg-assistant")
		.filter({ has: page.getByText("Where should the backup go?", { exact: true }) });
	await legacyAsk.getByTestId("tool-card").getByRole("button").click();
	await expect(legacyAsk.getByText("User selected: Local storage", { exact: true })).toBeVisible();

	await page.addInitScript(() => localStorage.setItem("ompw.lang", "zh-CN"));
	await page.reload();
	await openConversation(page);
	await expectFoldedAnswers();
	await expect(exchanges.nth(0).getByText("你的回答", { exact: true })).toBeVisible();
});
