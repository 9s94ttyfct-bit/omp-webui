import { writeChatSession } from "../support/chat-session.ts";
import * as omp from "../support/omp-frames.ts";
import { show, startWorld } from "../support/two-pages.ts";
import { type BrowserContext, devices, expect, type Page, test, webkit } from "./fixtures.ts";

const { defaultBrowserType: _b, ...iphone } = devices["iPhone 15"];

/** Simulate a suspended home-screen app: the connection survives but the page misses broadcasts. */
async function openPhone(context: BrowserContext, url: string, file: string) {
	const page = await context.newPage();
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "standalone", { value: true });
		window.WebSocket = class extends WebSocket {
			constructor(url: string | URL, protocols?: string | string[]) {
				super(url, protocols);
				this.addEventListener("message", (event) => {
					if (document.hidden && JSON.parse(event.data).t !== "reply") event.stopImmediatePropagation();
				});
			}
		};
	});
	await page.goto(`${url}/#/s/${encodeURIComponent(file)}`);
	await expect(page.getByTestId("composer")).toBeVisible();
	return page;
}

async function hidden(page: Page, away: boolean) {
	await page.evaluate((away) => {
		Object.defineProperty(document, "hidden", { configurable: true, value: away });
		Object.defineProperty(document, "visibilityState", { configurable: true, value: away ? "hidden" : "visible" });
		document.dispatchEvent(new Event("visibilitychange"));
	}, away);
}

test("an iPhone returning over the same tunnel catches up on a new turn, its question and its end without losing a draft", async ({
	browser,
}) => {
	const world = await startWorld();
	const title = "Working while the phone is away";
	const file = world.seed(61, title);
	const pages = await world.open(browser);
	const safari = await webkit.launch({ channel: undefined });
	try {
		await show(pages.local, title);
		const context = await safari.newContext({ ...iphone, storageState: await pages.remote.context().storageState() });
		const phone = await openPhone(context, world.tunnel.url, file);
		const draft = phone.getByTestId("composer");
		await draft.fill("Keep this unsent");
		const connections = world.tunnel.sockets.length;
		await hidden(phone, true);
		await pages.local.getByTestId("composer").fill("Started on the Mac");
		await pages.local.getByTestId("send").click();
		const id = await world.turnOf(file);
		await world.emit(id, omp.messageStart("m"), ...omp.block("m", "text", 0, ["Missed while away"]));
		await expect(pages.local.getByText("Missed while away")).toBeVisible();
		await expect(phone.getByText("Missed while away")).toHaveCount(0);
		await hidden(phone, false);
		await expect(phone.getByText("Missed while away")).toBeVisible();
		await expect(draft).toHaveValue("Keep this unsent");

		await hidden(phone, true);
		await world.emit(id, omp.approval("confirm", "bash", "echo hello"));
		const request = pages.local.getByTestId("ui-request");
		await expect(request).toBeVisible();
		await hidden(phone, false);
		await expect(phone.getByTestId("ui-request")).toContainText("Allow tool: bash");
		await hidden(phone, true);
		await request.getByRole("button", { name: /Allow once/ }).click();
		await world.emit(id, omp.messageEnd("m", [{ type: "text", text: "Finished on the Mac" }]));
		await world.finish(id);
		await expect(pages.local.getByTestId("stop")).toHaveCount(0);
		await hidden(phone, false);
		await expect(phone.getByTestId("ui-request")).toHaveCount(0);
		await expect(phone.getByTestId("stop")).toHaveCount(0);
		await expect(phone.getByText("Finished on the Mac")).toBeVisible();
		await expect(phone.getByText("Missed while away")).toHaveCount(0);
		await expect(draft).toHaveValue("Keep this unsent");
		expect(world.tunnel.sockets).toHaveLength(connections);
		expect(world.received().filter((c) => c.type === "extension_ui_response")).toHaveLength(1);
	} finally {
		await safari.close();
		await pages.close();
		await world.stop();
	}
});

test("a saved conversation refreshes on wake even if its list did not change and the first history read loses the network", async ({
	e2eServer,
	workerStorageState,
}) => {
	const safari = await webkit.launch({ channel: undefined });
	try {
		const context = await safari.newContext({ ...iphone, storageState: workerStorageState, serviceWorkers: "block" });
		const session = { n: 62, title: "Saved while away", turns: [{ prompt: "Start", reply: "Before sleep" }] };
		const file = writeChatSession(e2eServer.agentDir, session);
		const phone = await openPhone(context, e2eServer.url, file);
		await expect(phone.getByText("Before sleep")).toBeVisible();
		await expect(phone.getByTestId("chat-title")).toHaveText(session.title);
		await hidden(phone, true);
		// The list is deliberately one snapshot behind the file: a list update cannot trigger this refresh.
		const list = await (await context.request.get(`${e2eServer.url}/api/sessions`)).json();
		await phone.route("**/api/sessions", (route) => route.fulfill({ json: list }));
		await phone.route("**/api/family?**", (route) => route.abort("connectionreset"), { times: 1 });
		session.turns.push({ prompt: "Another turn", reply: "After sleep" });
		writeChatSession(e2eServer.agentDir, session);
		await hidden(phone, false);
		await expect(phone.getByText("After sleep")).toBeVisible();
		await expect(phone.getByText("Before sleep")).toBeVisible();
		await expect(phone.getByTestId("load-error")).toHaveCount(0);
	} finally {
		await safari.close();
	}
});
