import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeChatSession } from "../support/chat-session.ts";
import { writeLongFakeOmp } from "../support/long-fake-omp-bin.ts";
import { readingPlace, settleTranscript } from "../support/long-history.ts";
import { startTestServer, type TestServer } from "../support/server.ts";
import { tapSocket } from "../support/socket-tap.ts";
import { expect, type Page, test } from "./fixtures.ts";

/**
 * A goal run is one turn of thousands of steps, and a conversation can be tens of megabytes. What they cost the page
 * must not grow with how long they have run: the turn on screen draws a window of its rows, Stop answers at once
 * in the middle of it, and an omp that starts on a conversation the page already holds is not sent the whole of it
 * again. The omp is a stand-in that streams a script (tests/support/long-fake-omp.ts): no model is called.
 */

declare global {
	interface Window {
		/** What `watchRun` saw of the run, frame by frame. */
		__longRun?: { most: number; cards: number };
		/** When the page got the press on Stop, and drew the first frame without it (`timeStop`), on its own clock. */
		__stopTimes?: { pressed?: number; gone?: number };
	}
}

let s: TestServer;
let binDir: string;
const TITLE = "Long turn probe";
const BIG_TITLE = "Long conversation probe";

test.beforeAll(async () => {
	binDir = mkdtempSync(join(tmpdir(), "ompw-fake-omp-"));
	const bin = writeLongFakeOmp(binDir);
	s = await startTestServer(0, { OMP_BIN: bin });
	mkdirSync(s.work, { recursive: true });
	writeChatSession(s.agentDir, { n: 1, title: TITLE, cwd: s.work, turns: [{ prompt: "hello", reply: "hi" }] });
	const turns = Array.from({ length: 400 }, (_, i) => ({
		prompt: `question ${i}`,
		reply: `answer ${i} ${"word ".repeat(60)}`,
	}));
	writeChatSession(s.agentDir, { n: 2, title: BIG_TITLE, cwd: s.work, turns });
});
test.afterAll(async () => {
	await s?.stop();
	rmSync(binDir, { recursive: true, force: true });
});

const script = (o: Record<string, unknown>) =>
	`@@fake ${JSON.stringify({ steps: 150, stepMs: 30, textDeltas: 3, thinkingDeltas: 2, toolUpdates: 1, toolBytes: 300, ...o })}`;

async function open(page: Page, title: string): Promise<void> {
	await page.goto(`${s.url}/?token=${s.accessToken}`);
	await page.addInitScript(() => localStorage.setItem("ompw.autoTitle", "off"));
	const row = page.locator('[data-testid="session-item"]', { hasText: title });
	await expect(row).toHaveCount(1, { timeout: 30_000 });
	await row.click();
	// The conversation, not New chat's message box, which is on screen until the conversation's code has loaded. The page
	// opens on New chat, so a conversation's header is this one's.
	await expect(page.getByTestId("chat-title")).toBeVisible();
	await expect(page.getByTestId("composer")).toBeVisible();
}

async function run(page: Page, o: Record<string, unknown>): Promise<void> {
	const composer = page.getByTestId("composer");
	await composer.fill(script(o));
	await composer.press("Enter");
	await expect(page.getByTestId("stop")).toBeVisible({ timeout: 60_000 });
}

/** Sample inside the page: the driver may miss most frames while a busy run streams. */
async function watchRun(page: Page) {
	await page.evaluate(() => {
		const seen = { most: 0, cards: 0 };
		const visited = new WeakSet<Element>();
		window.__longRun = seen;
		const tick = () => {
			if (document.querySelector('[data-testid="stop"]')) {
				seen.most = Math.max(seen.most, document.querySelectorAll("[data-segment]").length);
				for (const card of document.querySelectorAll('[data-testid="tool-card"]')) {
					if (visited.has(card)) continue;
					visited.add(card);
					seen.cards++;
				}
			}
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});
	return () =>
		page.evaluate(() => {
			if (!window.__longRun) throw new Error("Lost the live run");
			return window.__longRun;
		});
}

/**
 * How long Stop took to go, from the press: both on the page's own clock, the press when the page got it and the end when
 * the page drew a frame without the button. Playwright's click spends seconds of its own on a page that is busy (each of
 * its checks waits its turn in the page), and that is not Stop's. Null until both have happened.
 */
async function timeStop(page: Page): Promise<() => Promise<number | null>> {
	await page.evaluate(() => {
		const times: { pressed?: number; gone?: number } = {};
		window.__stopTimes = times;
		document.addEventListener(
			"click",
			(e) => {
				if (e.target instanceof Element && e.target.closest('[data-testid="stop"]'))
					times.pressed ??= performance.now();
			},
			true,
		);
		const tick = () => {
			if (times.pressed !== undefined && !document.querySelector('[data-testid="stop"]')) {
				times.gone = performance.now();
				return;
			}
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});
	return () =>
		page.evaluate(() => {
			const times = window.__stopTimes;
			return times?.pressed === undefined || times.gone === undefined ? null : times.gone - times.pressed;
		});
}

test("a long live run mounts bounded rows, folds at the end, and opens to a continuously scrollable turn", async ({
	page,
}) => {
	await open(page, TITLE);
	const seen = await watchRun(page);
	await run(page, { steps: 200, stepMs: 25 });
	await expect(page.getByTestId("stop")).toHaveCount(0, { timeout: 90_000 });
	const { most, cards } = await seen();
	expect(cards, "tool cards encountered during the live run").toBeGreaterThan(40);
	expect(most).toBeGreaterThan(0);
	expect(most).toBeLessThan(80);

	const view = page.getByTestId("transcript");
	const summary = view.getByTestId("work-summary");
	// A tall final answer fills the viewport. The work summary precedes it.
	await expect(view.getByTestId("msg-assistant").last()).toBeInViewport();
	await expect(summary).toHaveAttribute("aria-expanded", "false");
	await summary.scrollIntoViewIfNeeded();
	await expect(summary).toBeInViewport();
	await expect(view.getByTestId("tool-card")).toHaveCount(0);
	await summary.click();
	await expect(view.getByTestId("tool-card").first()).toBeAttached();
	await view.evaluate((el) => {
		el.scrollTop = el.scrollHeight / 2;
	});
	const middle = await readingPlace(view, '[data-testid="msg-assistant"][data-entry-id]');
	expect(await view.locator("[data-segment]").count()).toBeLessThan(80);
	await view.evaluate((el) => {
		el.scrollTop = 0;
	});
	await settleTranscript(view);
	await expect(view.getByTestId("tool-card").first()).toBeInViewport();
	await expect(view.locator(`[data-entry-id="${middle.id}"]`)).toHaveCount(0);
	await view.evaluate((el) => {
		el.scrollTop = el.scrollHeight;
	});
	await settleTranscript(view);
	await expect(view.getByTestId("msg-assistant").last()).toBeInViewport();
	await expect(view).toHaveAttribute("data-following", "true");
});

test("Stop answers at once in the middle of a long run, and the next message goes through", async ({ page }) => {
	await open(page, TITLE);
	// Paced at a rate the page keeps up with on a slow machine: a CI runner's page drew about 19 steps a second of this
	// script, and at 30 ms a step (33 a second) it was 7 s behind the run by the time Stop was pressed, so that what Stop
	// was timed against was a backlog of frames the run had sent long before, not the run.
	const seen = await watchRun(page);
	await run(page, { steps: 600, stepMs: 150 });
	// Well into it, even though earlier steps have already left the DOM.
	await expect.poll(async () => (await seen()).cards, { timeout: 60_000 }).toBeGreaterThan(40);
	const took = await timeStop(page);
	await page.getByTestId("stop").click();
	await expect(page.getByTestId("stop")).toHaveCount(0, { timeout: 15_000 });
	await expect.poll(took, { message: "the time from the press to Stop's end" }).not.toBeNull();
	expect(await took()).toBeLessThan(5000);
	// Sending is possible again, and the page waits for nothing.
	const composer = page.getByTestId("composer");
	await composer.fill(script({ steps: 1 }));
	await page.getByTestId("send").click();
	await expect(page.getByText(/Working…/)).toHaveCount(0, { timeout: 10_000 });
	await expect(page.getByTestId("stop")).toHaveCount(0, { timeout: 30_000 });
});

test("an omp started on a long conversation the page already shows is not sent the whole of it again", async ({
	page,
}) => {
	const tap = await tapSocket(page);
	await open(page, BIG_TITLE);
	await run(page, { steps: 6, stepMs: 300 });
	await expect(page.getByTestId("stop")).toHaveCount(0, { timeout: 30_000 });
	// The process of this conversation (the new-chat page starts one of its own, which is empty).
	const liveId = tap.sent.find((m) => m.t === "rpc" && m.command?.type === "prompt")?.liveId;
	const pulls = tap.sent.filter((m) => m.t === "rpc" && m.liveId === liveId && m.command?.type === "get_entries");
	expect(pulls.length).toBeGreaterThan(0);
	// Every pull continues from the last entry of the file the page fetched (its 400th reply); none asks for it all.
	for (const pull of pulls) expect(pull.command?.since).toBeDefined();
	expect(pulls[0].command?.since).toBe("t399r");
});
