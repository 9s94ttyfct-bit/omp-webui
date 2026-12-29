import { realpathSync, rmSync } from "node:fs";
import { answerText, type LongConversation, writeLongConversation } from "../support/long-history.ts";
import { expect, type Page, test } from "./fixtures.ts";

/**
 * A conversation's end is asked for as early as the page knows which one it is (#590): by the document for a page opened on a
 * conversation's address, and by the click on a conversation in the list, before the code that shows it is loaded; and it is
 * asked for once, not again when the session list arrives while the answer is on its way. The code that is holding things
 * up is held back by the test (a route that answers late), so what the page asks for while it waits is what is measured.
 */

const SOURCE = "01a00000-0000-7000-8000-00000000fe20";
const TITLE = "History early conversation";
const TURNS = 80;

let conversation: LongConversation;

test.beforeAll(() => {
	conversation = writeLongConversation(process.env.OMPW_E2E_AGENT_DIR as string, {
		id: SOURCE,
		turns: TURNS,
		title: TITLE,
	});
});
test.afterAll(() => {
	rmSync(conversation.file, { force: true });
});

const address = () => `/#/s/${encodeURIComponent(realpathSync(conversation.file))}`;

function tailRequests(page: Page) {
	let count = 0;
	const file = realpathSync(conversation.file);
	page.on("request", (r) => {
		const u = new URL(r.url());
		if (u.pathname === "/api/family" && u.searchParams.get("view") === "tail" && u.searchParams.get("file") === file)
			count++;
	});
	return () => count;
}

/** Gate the resource until the other request actually arrives, independent of the runner's speed. */
async function holdBack(page: Page, match: string | RegExp) {
	const blocked = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	await page.route(match, async (route) => {
		blocked.resolve();
		await release.promise;
		await route.continue();
	});
	return { waiting: blocked.promise, release: release.resolve };
}

test("a page opened on a conversation's address asks for its end before the application's code has arrived", async ({
	page,
}) => {
	const asked = tailRequests(page);
	const scripts = await holdBack(page, "**/assets/*.js");
	await page.goto(address(), { waitUntil: "commit" });
	await scripts.waiting;
	await expect.poll(asked).toBe(1);
	scripts.release();
	await expect(page.getByTestId("transcript").getByText(answerText(TURNS - 1))).toBeInViewport({ timeout: 30_000 });
	expect(asked(), "the page must reuse the document's request").toBe(1);
});

test("a page opened on a conversation's address fetches the code that shows it while the app finds out what to show", async ({
	page,
}) => {
	const first = await holdBack(page, /\/api\/omp$/);
	const chunk = page.waitForRequest(/\/assets\/ChatView-[^/]*\.js$/);
	await page.goto(address(), { waitUntil: "commit" });
	await Promise.all([first.waiting, chunk]);
	first.release();
	await expect(page.getByTestId("transcript").getByText(answerText(TURNS - 1))).toBeInViewport({ timeout: 30_000 });
});

test("a click on a conversation in the list asks for its end before the code that shows it is loaded", async ({
	page,
}) => {
	await page.goto("/");
	const row = page.locator('[data-testid="session-item"]', { hasText: TITLE }).first();
	await expect(row).toBeVisible();
	const asked = tailRequests(page);
	const chunks = await holdBack(page, "**/assets/ChatView-*.js");
	await row.click();
	await chunks.waiting;
	await expect.poll(asked).toBe(1);
	chunks.release();
	await expect(page.getByTestId("transcript").getByText(answerText(TURNS - 1))).toBeInViewport({ timeout: 30_000 });
	expect(asked(), "the page must reuse the click's request").toBe(1);
});

test("the session list arriving while the end is on its way does not ask for the end again", async ({ page }) => {
	const asked = tailRequests(page);
	const list = await holdBack(page, /\/api\/sessions/);
	const tail = await holdBack(page, /\/api\/family\?.*view=tail/);
	await page.goto(address(), { waitUntil: "commit" });
	await Promise.all([list.waiting, tail.waiting]);
	list.release();
	await expect(page.getByTestId("session-item").first()).toBeVisible();
	expect(asked()).toBe(1);
	tail.release();
	await expect(page.getByTestId("transcript").getByText(answerText(TURNS - 1))).toBeInViewport({ timeout: 30_000 });
	expect(asked()).toBe(1);
});
