import * as omp from "../support/omp-frames.ts";
import { show, startWorld } from "../support/two-pages.ts";
import { expect, type Page, test, webkit } from "./fixtures.ts";

declare global {
	interface Window {
		macLink: string[];
		missBroadcasts: boolean;
	}
}

/** Supply the Mac window's viewing bridge, not the local app's notification handler. */
async function macWindow(page: Page) {
	await page.addInitScript(() => {
		window.macLink = [];
		const ompwView = {
			postMessage(m: { type: string; state: string }) {
				if (m.type === "connection") window.macLink.push(m.state);
			},
		};
		Object.assign(window, { webkit: { messageHandlers: { ompwView } } });
		window.WebSocket = class extends WebSocket {
			constructor(url: string | URL, protocols?: string | string[]) {
				super(url, protocols);
				this.addEventListener("message", (event) => {
					if (window.missBroadcasts && JSON.parse(event.data).t !== "reply") event.stopImmediatePropagation();
				});
			}
		};
	});
}

const state = (page: Page) => page.evaluate(() => window.macLink.at(-1));
const sync = (page: Page, detail: string) =>
	page.evaluate((detail) => window.dispatchEvent(new CustomEvent("ompw-remote-sync", { detail })), detail);

test("a Mac window catches up without a visibility event, and reconnects to a restarted host without losing its draft", async ({
	browser,
}) => {
	const world = await startWorld();
	const title = "Mac recovery";
	const file = world.seed(47, title);
	const pages = await world.open(browser);
	const safari = await webkit.launch({ channel: undefined });
	try {
		await show(pages.local, title);
		const mac = await safari.newPage({ storageState: await pages.remote.context().storageState() });
		await macWindow(mac);
		await mac.goto(`${world.tunnel.url}/#/s/${encodeURIComponent(file)}`);
		const draft = mac.getByTestId("composer");
		await draft.fill("Only on the remote Mac");
		await expect.poll(() => state(mac)).toBe("connected");
		const count = world.tunnel.sockets.length;
		await mac.evaluate(() => {
			window.missBroadcasts = true;
		});
		await pages.local.getByTestId("composer").fill("Start on the other Mac");
		await pages.local.getByTestId("send").click();
		const id = await world.turnOf(file);
		await world.emit(id, omp.approval("confirm", "bash", "echo hello"));
		await expect(pages.local.getByTestId("ui-request")).toBeVisible();
		await expect(mac.getByTestId("ui-request")).toHaveCount(0);
		await mac.evaluate(() => {
			window.missBroadcasts = false;
		});
		await sync(mac, "focus");
		await expect(mac.getByTestId("ui-request")).toContainText("Allow tool: bash");
		await expect.poll(() => state(mac)).toBe("connected");
		await expect(draft).toHaveValue("Only on the remote Mac");
		expect(world.tunnel.sockets.length).toBe(count);
		await pages.local.getByRole("button", { name: /Allow once/ }).click();
		await world.finish(id);
		await expect(mac.getByTestId("ui-request")).toHaveCount(0);
		await world.disconnect("remote", pages);
		await expect.poll(() => state(mac)).toBe("reconnecting");
		await world.restart();
		await world.reconnect("remote", pages);
		await sync(mac, "recover");
		await expect.poll(() => state(mac), { timeout: 15_000 }).toBe("connected");
		await expect(draft).toHaveValue("Only on the remote Mac");
		await expect(mac.getByTestId("chat-title")).toHaveText(title);
		expect(await mac.evaluate(() => window.macLink)).toContain("reconnecting");
	} finally {
		await safari.close();
		await pages.close();
		await world.stop();
	}
});

test("manual sync waits for history, keeps a read-only copy across a tunnel outage and stops at a login refusal", async ({
	page,
}) => {
	const world = await startWorld();
	const file = world.seed(48, "Recheck a saved chat", [{ prompt: "First", reply: "Still here" }]);
	try {
		await macWindow(page);
		await page.goto(`${world.server.url}/?token=${world.server.accessToken}#/s/${encodeURIComponent(file)}`);
		await expect(page.getByText("Still here")).toBeVisible();
		await expect.poll(() => state(page)).toBe("connected");
		const tail = (url: URL) => url.pathname === "/api/family" && url.searchParams.get("view") === "tail";
		const release = Promise.withResolvers<void>();
		const started = page.waitForRequest((request) => tail(new URL(request.url())));
		await page.route(
			tail,
			async (route) => {
				await release.promise;
				await route.fulfill({ status: 522, json: { error: "Origin timed out" } });
			},
			{ times: 1 },
		);
		try {
			await sync(page, "manual");
			await started;
			expect(await state(page)).toBe("syncing");
			await expect(page.getByText("Still here")).toBeVisible();
		} finally {
			release.resolve();
		}
		await expect(page.getByTestId("history-unsynced")).toBeVisible();
		await expect(page.getByText("Still here")).toBeVisible();
		await expect.poll(() => state(page)).toBe("connected");
		expect(await page.evaluate(() => window.macLink)).toContain("delayed");
		await expect(page.getByTestId("history-unsynced")).toHaveCount(0);
		await page.route(tail, (route) => route.fulfill({ status: 401, json: { error: "Sign in" } }));
		await sync(page, "manual");
		await expect(page.getByTestId("unlock")).toBeVisible();
		await expect(page.getByText("Still here")).toHaveCount(0);
		expect(await state(page)).toBe("locked");
	} finally {
		await world.stop();
	}
});
