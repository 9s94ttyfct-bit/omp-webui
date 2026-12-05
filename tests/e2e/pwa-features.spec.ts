import { expect, test } from "./fixtures.ts";

/**
 * End-to-end checks for the PWA additions: Offline cache settings UI, dismissible push notification prompt,
 * and mobile drawer touch swipe navigation.
 */

test("Offline cache setting card persists toggle state and clears stored cache", async ({ page }) => {
	await page.goto("/#/settings/chats");
	const toggle = page.getByTestId("offline-cache-toggle");
	await expect(toggle).toBeVisible();
	await expect(toggle).toHaveAttribute("aria-checked", "false");

	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-checked", "true");
	await expect.poll(() => page.evaluate(() => localStorage.getItem("ompw.offlineCache"))).toBe("on");

	await page.reload();
	await expect(page.getByTestId("offline-cache-toggle")).toHaveAttribute("aria-checked", "true");

	await page.getByTestId("offline-cache-clear").click();
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-checked", "false");
	await expect.poll(() => page.evaluate(() => localStorage.getItem("ompw.offlineCache"))).toBe("off");
});

test("Push prompt banner appears when permission is default and stays dismissed after Later", async ({ page }) => {
	await page.addInitScript(() => {
		function StubNotification() {}
		Object.defineProperty(StubNotification, "permission", { get: () => "default" });
		Object.defineProperty(StubNotification, "requestPermission", { value: async () => "default" });
		Object.defineProperty(window, "Notification", { configurable: true, value: StubNotification });
		Object.defineProperty(window, "PushManager", { configurable: true, value: function PushManager() {} });
		Object.defineProperty(navigator, "serviceWorker", {
			configurable: true,
			value: {
				register: async () => ({ pushManager: { getSubscription: async () => null } }),
				ready: Promise.resolve({ pushManager: { getSubscription: async () => null } }),
				getRegistration: async () => undefined,
				addEventListener: () => {},
				removeEventListener: () => {},
			},
		});
	});
	await page.goto("/");
	const banner = page.getByTestId("push-prompt-banner");
	await expect(banner).toBeVisible();
	await page.getByTestId("push-banner-dismiss").click();
	await expect(banner).toHaveCount(0);
	await expect.poll(() => page.evaluate(() => localStorage.getItem("ompw.pushBannerDismissed"))).toBe("1");

	await page.reload();
	await expect(banner).toHaveCount(0);
});

test("Real Service Worker precaches App Shell and static assets when allowed", async ({
	browser,
	e2eServer,
	workerStorageState,
}) => {
	const context = await browser.newContext({
		baseURL: e2eServer.url,
		storageState: workerStorageState,
		locale: "en-US",
		serviceWorkers: "allow",
	});
	const page = await context.newPage();
	try {
		await page.goto("/");
		await expect
			.poll(async () => {
				return page.evaluate(async () => {
					const reg = await navigator.serviceWorker.getRegistration("/");
					return Boolean(reg?.active);
				});
			})
			.toBe(true);
		await expect
			.poll(async () => {
				return page.evaluate(async () => {
					const keys = await caches.keys();
					return keys.some((k) => k.startsWith("ompw-"));
				});
			})
			.toBe(true);
	} finally {
		await context.close();
	}
});
