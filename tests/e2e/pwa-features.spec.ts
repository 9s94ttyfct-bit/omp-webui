import { expect, test } from "./fixtures.ts";

/**
 * End-to-end checks for the PWA additions: the Offline cache settings card, the dismissible push notification prompt, and the
 * real service worker, which keeps the app only while the offline cache is on.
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
	await expect
		.poll(() => page.evaluate(() => Number(localStorage.getItem("ompw.pushBannerDismissed"))))
		.toBeGreaterThan(Date.now() - 60_000);

	await page.reload();
	await expect(banner).toHaveCount(0);
});

test("Real Service Worker keeps the app's page once the offline cache is on, and nothing while it is off", async ({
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
	const ompwCaches = () => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith("ompw-")));
	try {
		// A browser tab: the setting is off, so no worker is registered and nothing is kept.
		await page.goto("/");
		await expect(page.getByTestId("sidebar-footer")).toBeVisible();
		expect(await page.evaluate(async () => Boolean(await navigator.serviceWorker.getRegistration("/")))).toBe(false);
		expect(await ompwCaches()).toEqual([]);

		await page.evaluate(() => localStorage.setItem("ompw.offlineCache", "on"));
		await page.reload();
		await expect
			.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration("/"))?.active)))
			.toBe(true);
		await expect
			.poll(() =>
				page.evaluate(async () => {
					const shell = (await caches.keys()).find((k) => k.startsWith("ompw-shell-"));
					return shell ? Boolean(await (await caches.open(shell)).match("/__app_shell__")) : false;
				}),
			)
			.toBe(true);

		// Switched off: everything kept goes.
		await page.evaluate(() => localStorage.setItem("ompw.offlineCache", "off"));
		await page.reload();
		await expect.poll(ompwCaches).toEqual([]);
	} finally {
		await context.close();
	}
});
