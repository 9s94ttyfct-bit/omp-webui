import { realpathSync, rmSync } from "node:fs";
import { type ChatTurn, writeChatSession } from "../support/chat-session.ts";
import { appReady, ownSession, sessionRow } from "../support/live.ts";
import { scrollToEntry, settleTranscript, showMore } from "../support/long-history.ts";
import { expect, type Page, test } from "./fixtures.ts";

/**
 * Leaving a conversation and pressing Back reopens it as it was left: the messages that had been shown (not only the
 * latest ones) and the message at the top of the view where it was. Opening a conversation from the sidebar still
 * starts at its end. No model call: the conversations are files.
 */

const TITLE = "Back probe";
const turns: ChatTurn[] = Array.from({ length: 80 }, (_, i) => ({
	prompt: `Question ${i}: what does item ${i} do?`,
	reply: `Item ${i} does thing ${i}. `.repeat(6),
}));

/** The native window onto another Mac has the viewing bridge, not the local app's notification bridge. */
async function remoteWindow(page: Page) {
	await page.addInitScript(() => {
		Object.assign(window, { webkit: { messageHandlers: { ompwView: { postMessage: () => {} } } } });
		// Even a browser profile that opted into offline storage must not turn this into a persistent cache.
		localStorage.setItem("ompw.offlineCache", "on");
	});
}

function tailOf(file: string) {
	const canonical = realpathSync(file);
	return (u: URL) =>
		u.pathname === "/api/family" && u.searchParams.get("file") === canonical && u.searchParams.get("view") === "tail";
}

/** How far below the top of the transcript's view a message starts (negative: above it). */
const offsetOf = (page: Page, entry: string): Promise<number> =>
	page.evaluate((id) => {
		const view = document.querySelector('[data-testid="transcript"]') as HTMLElement;
		const el = view.querySelector(`[data-entry-id="${id}"]`) as HTMLElement;
		return el.getBoundingClientRect().top - view.getBoundingClientRect().top;
	}, entry);

test("Back reopens a conversation with the messages that were shown and the place in them, and the sidebar opens it at the end", async ({
	page,
}) => {
	const file = writeChatSession(process.env.OMPW_E2E_AGENT_DIR as string, { n: 0xe2, title: TITLE, turns });
	ownSession(0xe3, "Back elsewhere");
	try {
		await page.goto(`/#/s/${encodeURIComponent(file)}`);
		await appReady(page);
		const view = page.getByTestId("transcript");
		await expect(page.locator('[data-entry-id="t79r"]')).toBeInViewport();

		// Reveal two pages and read from the middle, outside the initial latest page.
		await showMore(page, "earlier");
		await showMore(page, "earlier");
		const target = page.locator('[data-entry-id="t60p"]');
		await scrollToEntry(view, "t60p", "later");
		await settleTranscript(view);
		await page.getByTestId("transcript").evaluate((view, id) => {
			const el = view.querySelector(`[data-entry-id="${id}"]`) as HTMLElement;
			view.scrollTop += el.getBoundingClientRect().top - view.getBoundingClientRect().top - 180;
		}, "t60p");
		// The reader's place has settled once the offset stops changing.
		await expect.poll(() => offsetOf(page, "t60p")).toBeCloseTo(180, -1);
		const left = await offsetOf(page, "t60p");

		// Another conversation, then Back.
		await sessionRow(page, "Back elsewhere").click();
		await expect(page.getByText("Back elsewhere.", { exact: true })).toBeVisible();
		await expect(page.locator('[data-entry-id="t60p"]')).toHaveCount(0);
		await page.goBack();

		await expect(target).toBeInViewport();
		await settleTranscript(view);
		await expect.poll(async () => Math.abs((await offsetOf(page, "t60p")) - left)).toBeLessThan(1);
		// The older page was retained too: no further "Show earlier" press is needed to read its first prompt.
		await view.evaluate((el) => {
			el.scrollTop = 0;
		});
		await expect(page.locator('[data-entry-id="t35p"]')).toBeInViewport();

		// Forward and then the sidebar: a conversation opened from the list is shown from its end, as it always was.
		await page.goForward();
		await expect(page.getByText("Back elsewhere.", { exact: true })).toBeVisible();
		await sessionRow(page, TITLE).click();
		await expect(page.locator('[data-entry-id="t79r"]')).toBeInViewport();
		await expect(view).toHaveAttribute("data-following", "true");
	} finally {
		rmSync(file, { force: true });
	}
});

test("a remote Mac returns to the earlier page before the network answers, without prefetching or persisting it", async ({
	page,
}) => {
	await remoteWindow(page);
	const title = "Remote long history";
	const file = writeChatSession(process.env.OMPW_E2E_AGENT_DIR as string, {
		n: 0xd1,
		title,
		turns: Array.from({ length: 640 }, (_, i) => ({ prompt: `Page ${i}`, reply: `Answer ${i}` })),
	});
	ownSession(0xd2, "Remote elsewhere");
	const tails = new Set<string>();
	page.on("request", (r) => {
		const u = new URL(r.url());
		if (u.pathname === "/api/family" && u.searchParams.get("view") === "tail")
			tails.add(u.searchParams.get("file") ?? "");
	});
	await page.goto("/");
	await appReady(page);
	await sessionRow(page, title).click();
	await expect(page.locator('[data-entry-id="t639r"]')).toBeInViewport();
	await page.getByTestId("show-first").click();
	const first = page.locator('[data-entry-id="t0p"]');
	await expect(first).toBeInViewport();
	await expect(page.getByTestId("transcript")).toHaveAttribute("data-following", "false");
	expect([...tails]).toEqual([realpathSync(file)]);
	const top = await offsetOf(page, "t0p");
	await sessionRow(page, "Remote elsewhere").click();
	await expect(page.getByText("Remote elsewhere.", { exact: true })).toBeVisible();
	const release = Promise.withResolvers<void>();
	const matches = tailOf(file);
	await page.route(matches, async (route) => {
		await release.promise;
		await route.continue();
	});
	const sync = page.waitForResponse((r) => matches(new URL(r.url())));
	try {
		await sessionRow(page, title).click();
		await expect(first).toBeInViewport();
		await expect(page.getByTestId("chat-loading")).toHaveCount(0);
		await expect.poll(async () => Math.abs((await offsetOf(page, "t0p")) - top)).toBeLessThan(5);
	} finally {
		release.resolve();
	}
	await sync;
	await expect(first).toBeInViewport();
	expect(await page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name))).not.toContain(
		"ompw-offline-v1",
	);
});

test("a remote Mac can revisit a ninth short chat immediately and validate it without downloading it", async ({
	page,
	browserName,
}) => {
	await remoteWindow(page);
	const title = "Mac visit ";
	const files = Array.from({ length: 10 }, (_, n) =>
		writeChatSession(process.env.OMPW_E2E_AGENT_DIR as string, {
			n: 0xb0 + n,
			title: title + n,
			turns: [{ prompt: `Prompt ${n}`, reply: `Answer ${n}` }],
		}),
	);
	await page.goto("/");
	await appReady(page);
	for (let n = 0; n < files.length; n++) {
		await sessionRow(page, title + n).click();
		await expect(page.getByText(`Answer ${n}`, { exact: true })).toBeVisible();
	}
	const matches = tailOf(files[0]);
	const release = Promise.withResolvers<void>();
	// WebKit reports cache hits as 200 and rejects a fulfilled 304. Check the same
	// conditional request on the wire there, then let the browser revalidate normally.
	let wireStatus: number | undefined;
	await page.route(matches, async (route) => {
		await release.promise;
		if (browserName === "webkit") wireStatus = (await route.fetch()).status();
		await route.continue();
	});
	const revalidated = page.waitForResponse((r) => matches(new URL(r.url())));
	try {
		await sessionRow(page, `${title}0`).click();
		await expect(page.getByText("Answer 0", { exact: true })).toBeVisible();
		await expect(page.getByTestId("chat-loading")).toHaveCount(0);
	} finally {
		release.resolve();
	}
	const response = await revalidated;
	expect(wireStatus ?? response.status()).toBe(304);
	await expect(page.getByText("Answer 0", { exact: true })).toBeVisible();
});

test("a remote Mac follows new messages at the end and recovers automatically from network loss", async ({ page }) => {
	await remoteWindow(page);
	const options = { n: 0xd3, title: "Remote tail" };
	const dir = process.env.OMPW_E2E_AGENT_DIR as string;
	const file = writeChatSession(dir, { ...options, turns: turns.slice(0, 40) });
	ownSession(0xd4, "Remote other tail");
	await page.goto(`/#/s/${encodeURIComponent(file)}`);
	await expect(page.locator('[data-entry-id="t39r"]')).toBeInViewport();
	await sessionRow(page, "Remote other tail").click();
	await expect(page.getByText("Remote other tail.", { exact: true })).toBeVisible();
	const matches = tailOf(file);
	await page.route(matches, (r) => r.abort("internetdisconnected"));
	await sessionRow(page, options.title).click();
	await expect(page.getByTestId("history-unsynced")).toContainText("Read only");
	await expect(page.locator('[data-entry-id="t39r"]')).toBeInViewport();
	await expect(page.locator("[data-chat-bottom][inert]")).toBeVisible();
	await expect(page.getByTestId("send")).toBeDisabled();
	writeChatSession(dir, { ...options, turns: turns.slice(0, 42) });
	await page.unroute(matches);
	await expect(page.locator('[data-entry-id="t41r"]')).toBeInViewport();
	await expect(page.getByTestId("history-unsynced")).toHaveCount(0);
	await expect(page.getByTestId("transcript")).toHaveAttribute("data-following", "true");
	await page.context().setOffline(true);
	await expect(page.getByTestId("history-unsynced")).toBeVisible();
	await sessionRow(page, "Remote other tail").click();
	await expect(page.getByText("Remote other tail.", { exact: true })).toBeVisible();
	await page.context().setOffline(false);
	await expect(page.getByTestId("history-unsynced")).toHaveCount(0);
});

for (const status of [401, 403, 404]) {
	test(`a remote Mac drops the saved messages after HTTP ${status}`, async ({ page }) => {
		await remoteWindow(page);
		const title = `Remote private ${status}`;
		const n = 0xa0 + 2 * (status - 400);
		const file = writeChatSession(process.env.OMPW_E2E_AGENT_DIR as string, { n, title, turns: turns.slice(0, 2) });
		ownSession(n + 1, `Remote public ${status}`);
		await page.goto(`/#/s/${encodeURIComponent(file)}`);
		const reply = page.locator('[data-entry-id="t1r"]');
		await expect(reply).toBeVisible();
		await sessionRow(page, `Remote public ${status}`).click();
		await expect(page.getByText(`Remote public ${status}.`, { exact: true })).toBeVisible();
		await page.route(tailOf(file), (r) => r.fulfill({ status, json: { error: "Refused" } }));
		await sessionRow(page, title).click();
		await expect(page.getByTestId(status === 401 ? "unlock" : "load-error")).toBeVisible();
		await expect(reply).toHaveCount(0);
		if (status === 401) return;
		await sessionRow(page, `Remote public ${status}`).click();
		await expect(page.getByText(`Remote public ${status}.`, { exact: true })).toBeVisible();
		await page.route(tailOf(file), (r) => r.abort());
		await sessionRow(page, title).click();
		await expect(page.getByTestId("load-error")).toBeVisible();
		await expect(reply).toHaveCount(0);
	});
}

test("Back to a conversation left at its end opens it at its end, following new messages", async ({ page }) => {
	const file = writeChatSession(process.env.OMPW_E2E_AGENT_DIR as string, {
		n: 0xe4,
		title: "Back at the end",
		turns: turns.slice(0, 40),
	});
	ownSession(0xe5, "Back other end");
	try {
		await page.goto(`/#/s/${encodeURIComponent(file)}`);
		await appReady(page);
		await expect(page.locator('[data-entry-id="t39r"]')).toBeInViewport();
		await sessionRow(page, "Back other end").click();
		await expect(page.getByText("Back other end.", { exact: true })).toBeVisible();
		await page.goBack();
		await expect(page.locator('[data-entry-id="t39r"]')).toBeInViewport();
		await expect(page.getByTestId("transcript")).toHaveAttribute("data-following", "true");
		// At the end it is followed: the scroll-to-bottom button is not offered.
		await expect(page.getByRole("button", { name: "Scroll to bottom" })).toHaveCount(0);
	} finally {
		rmSync(file, { force: true });
	}
});
