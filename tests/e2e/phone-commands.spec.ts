import { writeSimpleSession } from "../support/fixtures.ts";
import { newChatIn } from "../support/new-chat.ts";
import { tapSocket } from "../support/socket-tap.ts";
import { devices, expect, type Locator, type Page, test, webkit } from "./fixtures.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 15"];
test.use({ ...phone });

async function openSaved(page: Page, n: number) {
	const file = writeSimpleSession(process.env.OMPW_E2E_AGENT_DIR as string, n, `Phone commands ${n}`);
	await page.goto(`/#/s/${encodeURIComponent(file)}`);
	await expect(page.getByTestId("msg-user")).toHaveCount(1);
	return page.getByTestId("composer");
}

// An absolutely positioned menu can have a perfectly good bounding box and still be clipped by the short chat footer.
async function hittable(row: Locator) {
	await expect
		.poll(() =>
			row.evaluate((el) => {
				const r = el.getBoundingClientRect();
				const vv = window.visualViewport;
				const top = vv?.offsetTop ?? 0;
				return (
					r.top >= top &&
					r.bottom <= top + (vv?.height ?? innerHeight) &&
					el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
				);
			}),
		)
		.toBe(true);
}

test("the short phone footer does not clip /; erasing a dismissed slash allows the same menu again", async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 380 });
	const box = await openSaved(page, 0xb6);
	const status = page.getByRole("option", { name: /\/status/ });
	await box.fill("/");
	await hittable(status);
	await box.press("Escape");
	await expect(status).toHaveCount(0);
	await box.fill("");
	await box.fill("/");
	await status.tap();
	await expect(page.getByTestId("loaded-panel")).toBeVisible();
});

test("a filtered full-width slash resumes only on request and inserts a command without sending", async ({ page }) => {
	const tap = await tapSocket(page);
	const box = await openSaved(page, 0xb7);
	const load = page.getByRole("button", { name: "Load all commands" });
	await box.fill("／");
	await expect(page.getByRole("option", { name: /\/skills/ })).toBeVisible();
	await expect(load).toBeVisible();
	await box.fill("/Users/me/");
	await expect(load).toHaveCount(0);
	await box.fill("检查文件 ／cont");
	await expect(load).toBeVisible();
	expect(tap.sent.filter((m) => m.t === "open")).toHaveLength(0);
	await load.tap();
	const context = page.getByRole("option", { name: /^\/context\b/ });
	await expect(context).toBeVisible({ timeout: 30_000 });
	await expect(box).toHaveValue("检查文件 ／cont");
	await context.tap();
	await expect(page.getByTestId("composer-command")).toHaveText("/context");
	await expect(box).toHaveValue("检查文件");
	await expect(box).toBeFocused();
	expect(tap.sent.filter((m) => m.t === "open")).toHaveLength(1);
	expect(tap.commands("prompt")).toHaveLength(0);
});

test("a failed catalog can be retried without reopening; Return and Send do not convert unpicked text", async ({
	page,
}) => {
	const tap = await tapSocket(page);
	let fail = true;
	tap.answer("get_available_commands", () => (fail ? { ok: false, error: "Unavailable" } : undefined));
	tap.answer("prompt", () => ({ ok: true, data: { agentInvoked: false } }));
	const box = await openSaved(page, 0xb8);
	await box.fill("/cont");
	await page.getByRole("button", { name: "Load all commands" }).tap();
	const retry = page.getByRole("button", { name: "Retry loading commands" });
	await expect(retry).toBeVisible({ timeout: 30_000 });
	await expect(box).toHaveValue("/cont");
	fail = false;
	await retry.tap();
	await expect(page.getByRole("option", { name: /^\/context\b/ })).toBeVisible();
	expect(tap.sent.filter((m) => m.t === "open")).toHaveLength(1);
	await box.fill("／status");
	await box.press("Enter");
	await expect(box).toHaveValue("／status\n");
	await box.fill("／status");
	await page.getByTestId("send").tap();
	await expect.poll(() => tap.commands("prompt").map((c) => c.message)).toEqual(["／status"]);
});

test("WebKit: a long menu follows the panned visual viewport above the phone keyboard", async ({
	e2eServer,
	workerStorageState,
}) => {
	const browser = await webkit.launch({ channel: undefined });
	try {
		const page = await browser.newPage({ ...phone, baseURL: e2eServer.url, storageState: workerStorageState });
		// WebKit in Playwright has no software keyboard. As in approval-phone, model the viewport, not the menu.
		await page.addInitScript(() => {
			const vv = Object.assign(new EventTarget(), {
				width: innerWidth,
				height: innerHeight,
				offsetTop: 0,
				offsetLeft: 0,
				scale: 1,
			});
			Object.defineProperty(window, "visualViewport", { value: vv });
		});
		await page.goto(newChatIn(e2eServer.work));
		await expect(page.getByTestId("model-picker")).toBeVisible({ timeout: 30_000 });
		const box = page.getByTestId("composer");
		await box.fill("／");
		const first = page.getByTestId("slash-menu").getByRole("option").first();
		await expect(first).toBeVisible();
		await box.evaluate((el) => {
			const vv = window.visualViewport;
			if (!vv) throw new Error("No visual viewport");
			Object.assign(vv, { width: innerWidth, height: 285, offsetTop: el.getBoundingClientRect().top - 150 });
			vv.dispatchEvent(new Event("resize"));
		});
		await hittable(first);
		await expect
			.poll(() =>
				first.evaluate((el) => {
					const box = document.querySelector('[data-testid="composer"]');
					const menu = el.parentElement?.parentElement;
					return !!box && !!menu && menu.getBoundingClientRect().bottom <= box.getBoundingClientRect().top;
				}),
			)
			.toBe(true);
		await box.fill("／cont");
		await page.getByRole("option", { name: /^\/context\b/ }).tap();
		await expect(page.getByTestId("composer-command")).toHaveText("/context");
	} finally {
		await browser.close();
	}
});
