import { solidPng } from "../support/chat-session.ts";
import { attachPicked } from "../support/drop-files.ts";
import * as omp from "../support/omp-frames.ts";
import { show, startWorld } from "../support/two-pages.ts";
import { expect, type Page, test, webkit } from "./fixtures.ts";

declare global {
	interface Window {
		macLink: string[];
		quality?: { rtt?: number; synced?: number; pending?: number; path?: string };
		missBroadcasts: boolean;
	}
}

/** Supply the Mac window's viewing bridge, not the local app's notification handler. */
async function macWindow(page: Page) {
	await page.addInitScript(() => {
		window.macLink = [];
		const ompwView = {
			postMessage(m: { type: string; state: string; quality?: Window["quality"] }) {
				if (m.type === "connection") {
					window.macLink.push(m.state);
					window.quality = m.quality;
				}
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
		await expect
			.poll(() => mac.evaluate(() => window.quality))
			.toMatchObject({
				path: "origin",
				rtt: expect.any(Number),
				synced: expect.any(Number),
				pending: 0,
			});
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

test("the remote Mac loses the acknowledgement, not the send or the next draft", async ({ browser }) => {
	const world = await startWorld();
	const title = "Image delivery";
	const file = world.seed(49, title);
	const pages = await world.open(browser);
	const safari = await webkit.launch({ channel: undefined });
	try {
		await show(pages.local, title);
		await pages.local.getByTestId("composer").fill("Start the conversation");
		await pages.local.getByTestId("send").click();
		await world.finish(await world.turnOf(file));
		await expect(pages.local.getByTestId("stop")).toHaveCount(0);

		const mac = await safari.newPage({ storageState: await pages.remote.context().storageState() });
		await macWindow(mac);
		await mac.goto(`${world.tunnel.url}/#/s/${encodeURIComponent(file)}`);
		await expect(mac.getByTestId("msg-user").last()).toContainText("Start the conversation");
		await expect.poll(() => state(mac)).toBe("connected");
		const composer = mac.getByTestId("composer");
		const text = "Please check these four screenshots";
		const pictures = [1, 2, 3, 4].map((i) => ({
			name: `shot-${i}.png`,
			mimeType: "image/png",
			buffer: solidPng(100 + i, 80),
		}));
		await attachPicked(mac, pictures);
		const thumbs = mac.getByRole("img", { name: /shot-\d\.png/ });
		await expect(thumbs).toHaveCount(4);
		await composer.fill(text);
		const hold = Promise.withResolvers<void>();
		const parts: number[] = [];
		await mac.route("**/api/chat-upload?**", async (route) => {
			const params = new URL(route.request().url()).searchParams;
			parts.push(Number(params.get("index")));
			if (parts.length === 1) await hold.promise;
			await route.continue();
		});
		world.tunnel.cutReplies();
		await mac.getByTestId("send").click();
		try {
			await expect(mac.getByTestId("pending-send").getByRole("progressbar")).toBeVisible();
			expect(world.received().some((m) => m.message === text)).toBe(false);
		} finally {
			hold.resolve();
		}
		await expect(pages.local.getByTestId("msg-user").last()).toContainText(text);
		await composer.fill("Keep this next draft");
		await world.disconnect("remote", pages);
		await expect.poll(() => state(mac)).toBe("reconnecting");
		await world.reconnect("remote", pages);
		await expect.poll(() => state(mac)).toBe("connected");
		await expect(mac.getByTestId("msg-user").filter({ hasText: text })).toHaveCount(1);
		await expect(mac.getByTestId("send")).toBeEnabled();
		await expect(composer).toHaveValue("Keep this next draft");
		await expect(thumbs).toHaveCount(0);
		await expect(mac.getByTestId("toast").filter({ hasText: /Send failed|Delivery could not/ })).toHaveCount(0);
		const sent = world.received().filter((c) => c.type === "prompt" && c.message === text);
		expect(sent).toHaveLength(1);
		expect(parts).toEqual([0, 1, 2, 3]);
		// WebKit does not expose a Blob request's raw bytes to the route. Check the bytes actually received by omp.
		expect(sent[0].images).toMatchObject(
			pictures.map((p) => ({ data: p.buffer.toString("base64"), mimeType: p.mimeType })),
		);
		await expect(mac.getByTestId("pending-send")).toHaveCount(0);
	} finally {
		await safari.close();
		await pages.close();
		await world.stop();
	}
});

test("cancelling an attachment upload gives back both drafts and the image without reporting a failed send", async ({
	browser,
}) => {
	const world = await startWorld();
	const title = "Cancel before submit";
	world.seed(50, title);
	const pages = await world.open(browser);
	const page = pages.remote;
	try {
		for (const existing of [false, true]) {
			if (existing) await show(page, title);
			const composer = page.getByTestId("composer");
			await composer.fill("Check this");
			await attachPicked(page, { name: "check.png", mimeType: "image/png", buffer: solidPng(110, 80) });
			const thumb = page.getByRole("img", { name: "check.png" });
			await expect(thumb).toBeVisible();
			const hold = Promise.withResolvers<void>();
			await page.route(
				"**/api/chat-upload?**",
				async (route) => {
					await hold.promise;
					await route.abort();
				},
				{ times: 1 },
			);
			try {
				const started = page.waitForRequest((r) => r.method() === "POST" && r.url().includes("/api/chat-upload?"));
				await page.getByTestId("send").click();
				await started;
				await composer.fill("Next draft");
				await page.getByTestId("pending-send").getByRole("button", { name: "Cancel" }).click();
				await expect(composer).toHaveValue("Check this\n\nNext draft");
				await expect(thumb).toBeVisible();
				await expect(page.getByTestId("pending-send")).toHaveCount(0);
				await expect(page.getByTestId("toast").filter({ hasText: /failed|abort/i })).toHaveCount(0);
			} finally {
				hold.resolve();
			}
		}
		expect(world.received().filter((c) => c.type === "prompt")).toEqual([]);
	} finally {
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
