import { writeChatSession } from "../support/chat-session.ts";
import { FIXTURE } from "../support/fixtures.ts";
import { newChatIn } from "../support/new-chat.ts";
import { expect, type Page, test } from "./fixtures.ts";

/**
 * Sideways swipes on a phone (`web/src/lib/swipe-nav.ts`): the sidebar and the side panel are pulled out with the finger
 * from anywhere on the conversation and pushed back the same way; a swipe in the panel turns its tabs; a short swipe
 * springs back, and a swipe that is more up than sideways scrolls. Touches are the browser's own (CDP), so the page sees
 * what a finger makes.
 */

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

/** A finger from `from` to `to` in `steps` moves over `ms`, then lifted. */
async function swipe(page: Page, from: [number, number], to: [number, number], ms = 240, steps = 10) {
	const cdp = await page.context().newCDPSession(page);
	const at = (i: number) => ({
		x: from[0] + ((to[0] - from[0]) * i) / steps,
		y: from[1] + ((to[1] - from[1]) * i) / steps,
	});
	await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at(0)] });
	for (let i = 1; i <= steps; i++) {
		await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [at(i)] });
		await page.waitForTimeout(ms / steps);
	}
	await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	await cdp.detach();
}

async function openConversation(page: Page) {
	await page.goto(newChatIn(process.env.OMPW_E2E_WORK as string));
	await page.getByRole("button", { name: "Show sidebar" }).click();
	await page.locator('[data-testid="session-item"]', { hasText: FIXTURE.alphaTitle }).click();
	await expect(page.getByTestId("chat-title")).toHaveText(FIXTURE.alphaTitle);
	await expect(page.getByTestId("sidebar-drawer")).toBeHidden();
}

test("a swipe right anywhere pulls the sidebar out, a swipe left pushes it back; a short one springs back", async ({
	page,
}) => {
	await openConversation(page);
	const drawer = page.getByTestId("sidebar-drawer");

	// Too short and slow: it springs back.
	await swipe(page, [150, 420], [200, 422], 600);
	await expect(drawer).toBeHidden();

	// More up than sideways: a scroll, not a swipe.
	await swipe(page, [150, 600], [230, 380]);
	await expect(drawer).toBeHidden();

	await swipe(page, [120, 420], [330, 425]);
	await expect(drawer).toBeVisible();
	await expect(drawer).toHaveCSS("transform", "none");

	await swipe(page, [250, 420], [20, 425]);
	await expect(drawer).toBeHidden();
});

test("the phone can claim either navigation edge before movement without taking taps or changing history", async ({
	page,
}) => {
	// CDP delivers real touch events but has no iOS browser chrome. Observe cancellation at touchstart, not after a move.
	await page.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "iPhone" }));
	await openConversation(page);
	const chat = page.url();
	const starts: boolean[] = [];
	await page.exposeFunction("recordStart", (claimed: boolean) => starts.push(claimed));
	await page.evaluate(() =>
		document.addEventListener("touchstart", (event) => {
			(window as unknown as { recordStart: (claimed: boolean) => void }).recordStart(event.defaultPrevented);
		}),
	);
	await swipe(page, [3, 420], [265, 421]);
	await expect(page.getByTestId("sidebar-drawer")).toHaveCSS("transform", "none");
	await swipe(page, [235, 400], [21, 401]);
	await expect(page.getByTestId("sidebar-drawer")).toBeHidden();
	await swipe(page, [387, 420], [90, 420]);
	await expect(page.getByTestId("right-panel")).toHaveCSS("transform", "none");
	expect(starts).toEqual([true, false, true]);
	expect(page.url()).toBe(chat);
	await page.keyboard.press("Escape");
	await expect(page.getByTestId("right-panel")).toBeHidden();
	await page.getByTestId("show-sidebar").tap({ position: { x: 5, y: 10 } });
	await expect(page.getByTestId("sidebar-drawer")).toBeVisible();
	expect(starts.at(-1)).toBe(false);
});

test("wide code blocks and tables scroll instead of opening tools", async ({ page }) => {
	const code = `\`\`\`ts\nconst text = "${"words ".repeat(60)}";\n\`\`\``;
	const table = `| ${"long column ".repeat(10)} | Value |\n| --- | --- |\n| One | Two |`;
	const file = writeChatSession(process.env.OMPW_E2E_AGENT_DIR as string, {
		n: 0x84,
		title: "Code gesture",
		turns: [{ prompt: "Show code and a table", reply: `${code}\n\n${table}` }],
	});
	await page.goto(`/#/s/${encodeURIComponent(file)}`);
	// After syntax highlighting the scrolling box wraps the pre, replacing the initial plain pre.
	const transcript = page.getByTestId("transcript");
	for (const block of [transcript.locator(".overflow-x-auto:has(> pre.shiki)"), transcript.locator("table")]) {
		await expect(block).toBeVisible();
		const y = await block.evaluate((el) => el.getBoundingClientRect().top + el.clientHeight / 2);
		await swipe(page, [310, y], [90, y]);
		await expect.poll(() => block.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
		await expect(page.getByTestId("right-panel")).toBeHidden();
	}
});

test("a swipe left pulls the side panel out; inside it a swipe turns the tab, and right on the first tab closes it", async ({
	page,
}) => {
	await openConversation(page);
	const panel = page.getByTestId("right-panel");
	const pane = panel.getByTestId("panel-pane-top");

	await swipe(page, [330, 420], [80, 425]);
	await expect(panel).toBeVisible();
	const tabs = await panel
		.locator("[data-pane-tab]")
		.evaluateAll((els) => els.map((el) => el.getAttribute("data-pane-tab")));
	expect(tabs.length).toBeGreaterThan(2);

	// The panel opens on the first tab here (nothing chose another): left goes to the second, right comes back.
	await panel.getByRole("tab").first().click();
	await expect(pane).toHaveAttribute("data-tab", tabs[0] as string);
	await swipe(page, [300, 500], [80, 505]);
	await expect(pane).toHaveAttribute("data-tab", tabs[1] as string);
	await swipe(page, [100, 500], [320, 505]);
	await expect(pane).toHaveAttribute("data-tab", tabs[0] as string);

	// Right on the first tab: the panel goes.
	await swipe(page, [100, 500], [380, 505]);
	await expect(panel).toBeHidden();
});
