import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { capabilities } from "../../server/platform/capabilities.ts";
import { solidPng, writeChatSession } from "../support/chat-session.ts";
import { FIXTURE_BUCKET } from "../support/fixtures.ts";
import type { TestServer } from "../support/server.ts";
import { expect, type Page, test, webkit } from "./fixtures.ts";

/**
 * A link of a reply opens in a window of its own, so it must name somewhere else. A relative path, the empty address
 * react-markdown leaves for a scheme it refuses, and a footnote's `#anchor` named this page: a click opened a second
 * copy of the app in a browser (and nothing in the macOS app, which hands only web and mail addresses to the system).
 * File links now use the conversation's own folder, without giving the browser a local address. A footnote scrolls
 * within its message and a refused scheme stays plain text (no model call).
 */

const ts = (min: number) => new Date(Date.UTC(2026, 0, 15, 10, min)).toISOString();
const usage = {
	input: 1,
	output: 1,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 2,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/** One conversation whose reply has links of every kind, a task list, and a footnote defined far below its reference. */
function writeSession(agentDir: string): { file: string; title: string } {
	const bucket = join(agentDir, "sessions", FIXTURE_BUCKET);
	mkdirSync(bucket, { recursive: true });
	const id = "01a00000-0000-7000-8000-00000000e2e2";
	const title = "Links fixture: paths, footnotes, schemes";
	const file = join(bucket, `2026-01-15T10-00-00-000Z_${id}.jsonl`);
	const slot: Record<string, unknown> = { type: "title", v: 1, title, source: "user", updatedAt: ts(0), pad: "" };
	slot.pad = " ".repeat(Math.max(0, 255 - Buffer.byteLength(JSON.stringify(slot))));
	const filler = Array.from(
		{ length: 40 },
		(_, i) => `Paragraph ${i + 1}: ${"lorem ipsum dolor sit amet ".repeat(12)}`,
	);
	const reply = [
		"Open [the README](docs/README.md), [the handler](/tmp/project/src/a.ts#L10) and [a sibling](./b.ts); a [web page](https://example.com/ok), a [mail address](mailto:a@example.com), a [phone](tel:+15551234567), a [shell](ssh://evil.example), a [script](javascript:window.PWNED_LINK=1) and a claim with a note[^1].",
		"- [x] Read the handler\n- [ ] Write the **tests**",
		...filler,
		"[^1]: The note at the very end.",
	].join("\n\n");
	const entries = [
		{
			type: "message",
			id: "k1",
			parentId: null,
			timestamp: ts(1),
			message: { role: "user", content: [{ type: "text", text: "give links" }], attribution: "user", timestamp: 1 },
		},
		{
			type: "message",
			id: "k2",
			parentId: "k1",
			timestamp: ts(2),
			message: {
				role: "assistant",
				content: [{ type: "text", text: reply }],
				api: "anthropic-messages",
				provider: "anthropic",
				model: "claude-haiku-5-5",
				usage,
				stopReason: "stop",
				timestamp: 2,
			},
		},
	];
	const cwd = join(process.env.OMPW_E2E_WORK as string, "links");
	mkdirSync(cwd, { recursive: true });
	writeFileSync(join(cwd, "b.ts"), "export const sibling = 7;");
	const header = { type: "session", version: 3, id, timestamp: ts(0), cwd };
	writeFileSync(file, `${JSON.stringify(slot)}\n${[header, ...entries].map((e) => JSON.stringify(e)).join("\n")}\n`);
	return { file, title };
}

test("only web and mail links navigate; files open here, outside paths and refused schemes stay put", async ({
	page,
	context,
}) => {
	const { file, title } = writeSession(process.env.OMPW_E2E_AGENT_DIR as string);
	const opened: string[] = [];
	context.on("page", (p) => opened.push(p.url()));
	await page.goto(`/#/s/${encodeURIComponent(file)}`);
	await expect(page.getByTestId("chat-title")).toHaveText(title);
	const reply = page.getByTestId("msg-assistant").first();
	await expect(reply).toContainText("Paragraph 40");
	const hash = await page.evaluate(() => location.hash);

	// The links that are links.
	const hrefs = await reply.locator("a[href]").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
	expect(hrefs).toEqual(["https://example.com/ok", "mailto:a@example.com"]);
	await expect(reply.getByRole("link", { name: "web page" })).toHaveAttribute("target", "_blank");
	await expect(reply.getByRole("link", { name: "web page" })).toHaveAttribute("rel", /noopener/);

	// A Markdown file of the folder opens in the Markdown editor over this page (v0.13.0): a button, still no address.
	const readme = reply.getByTestId("md-open-link");
	await expect(readme).toHaveText("the README");
	await expect(readme).toHaveAttribute("data-path", "docs/README.md");
	await readme.click();
	const editor = page.getByTestId("md-editor");
	await expect(editor).toHaveAttribute("data-path", "docs/README.md");
	// The fixture folder has no such file: the editor says so, and one Escape closes it (A-010: the focus is not on Close,
	// whose tooltip would take the first Escape) and gives the focus back to the link.
	await expect(editor.getByTestId("md-open-error")).toBeVisible();
	await expect(editor).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(editor).toHaveCount(0);
	await expect(readme).toBeFocused();

	const sibling = reply.getByRole("button", { name: "a sibling" });
	await sibling.press("Enter");
	await expect(page.getByTestId("big-file-body")).toContainText("export const sibling = 7;");
	await page.keyboard.press("Escape");
	await expect(sibling).toBeFocused();
	await reply.getByRole("button", { name: "the handler" }).click();
	await expect(page.getByTestId("toast").last()).toContainText("not in this conversation's folder");
	await expect(page.getByTestId("big-view")).toHaveCount(0);
	for (const text of ["phone", "shell", "script"]) {
		const word = reply.getByText(text, { exact: true });
		await expect(word).not.toHaveAttribute("href", /.*/);
		await word.click();
	}
	await page.waitForTimeout(800);
	expect(opened).toEqual([]);
	expect(await page.evaluate(() => location.hash)).toBe(hash);
	expect(await page.evaluate(() => Object.keys(window).filter((k) => k.startsWith("PWNED")))).toEqual([]);
	await expect(reply.locator('a[href=""], a[href^="javascript:"], a[href^="/"], a[href^="docs"]')).toHaveCount(0);
});

/** A saved reply: files are in the conversation's project, not the server's working directory or the site's root. */
function writeDownloads(s: TestServer) {
	const cwd = join(realpathSync(s.work), "linked-files");
	const build = join(cwd, "build");
	mkdirSync(join(build, "Viewer.app"), { recursive: true });
	writeFileSync(join(build, "Viewer.app", "info.txt"), "Bundle contents");
	const picture = join(build, "界面 1.png");
	writeFileSync(picture, solidPng(110, 75));
	const zip = join(build, "Viewer.zip");
	writeFileSync(zip, Buffer.concat([Buffer.from("PK\x05\x06"), Buffer.alloc(18)]));
	mkdirSync(join(cwd, "audio", "voice-auditions"), { recursive: true });
	// One second of silence: 8 kHz, unsigned 8-bit mono PCM.
	const header = Buffer.from(
		"52494646641f000057415645666d74201000000001000100401f0000401f00000100080064617461401f0000",
		"hex",
	);
	writeFileSync(join(cwd, "audio", "voice-auditions", "sample.wav"), Buffer.concat([header, Buffer.alloc(8000, 128)]));
	const reply = [
		"| File | Link |\n|---|---|\n| WAV | [Listen](audio/voice-auditions/sample.wav) |\n| ZIP | [Download](build/Viewer.zip) |",
		`[Screenshot](build/${encodeURIComponent("界面 1.png")}?v=1) · [Absolute](${pathToFileURL(picture).href})`,
		"- [Viewer](build/Viewer.app)\n- [Folder](build/)\n- [Missing](build/missing.png)\n- [Gone](build/gone.zip)",
		"[Escape](%2e%2e/out.zip) [Not local](file://elsewhere/path/test.wav)",
	].join("\n\n");
	const file = writeChatSession(s.agentDir, {
		n: 0xa6,
		cwd,
		title: "Linked files",
		turns: [{ prompt: "Show the outputs", reply }],
	});
	return { url: `/#/s/${encodeURIComponent(file)}`, zip };
}

const link = (page: Page, name: string) => page.getByTestId("msg-assistant").getByRole("button", { name, exact: true });

test("a table download saves the original ZIP; pictures preview in place; missing files explain why", async ({
	page,
	e2eServer,
}) => {
	const { url, zip } = writeDownloads(e2eServer);
	const requests: string[] = [];
	page.on("request", (r) => {
		if (r.url().includes("/api/folder/download?")) requests.push(r.url());
	});
	await page.goto(url);
	await expect(link(page, "Download")).toBeVisible();
	expect(requests).toEqual([]);
	for (const text of ["Escape", "Not local"]) {
		await expect(page.getByText(text, { exact: true })).toBeVisible();
		await expect(link(page, text)).toHaveCount(0);
	}
	const [download] = await Promise.all([page.waitForEvent("download"), link(page, "Download").click()]);
	expect(download.suggestedFilename()).toBe("Viewer.zip");
	expect(readFileSync(await download.path())).toEqual(readFileSync(zip));
	await expect(page.getByTestId("download-strip")).toHaveCount(0);
	await link(page, "Gone").click();
	await expect(page.getByTestId("toast").last()).toContainText("Couldn't download");
	await page.getByTestId("composer").fill("Keep this draft");
	for (const name of ["Screenshot", "Absolute"]) {
		await link(page, name).click();
		const large = page.getByTestId("big-view");
		await expect(large).toHaveAttribute("data-path", "build/界面 1.png");
		await expect(large.getByRole("img")).toHaveJSProperty("naturalWidth", 110);
		await expect(large.getByTestId("big-download")).toBeVisible();
		await page.getByTestId("big-close").click();
		await expect(link(page, name)).toBeFocused();
	}
	await expect(page.getByTestId("composer")).toHaveValue("Keep this draft");
	await link(page, "Missing").click();
	await expect(page.getByTestId("big-file-body")).toContainText("This file is no longer there.");
});

async function hearSample(page: Page, url: string) {
	await page.goto(url);
	await link(page, "Listen").click();
	const player = page.getByTestId("big-view").locator("audio");
	await expect(player).toHaveJSProperty("duration", 1);
	await player.evaluate(async (el: HTMLAudioElement) => {
		el.currentTime = 0.5;
		await el.play();
	});
	await expect(player).toHaveJSProperty("ended", true);
	await page.getByTestId("big-close").click();
	await expect(link(page, "Listen")).toBeFocused();
}

test("a WAV in a table plays and seeks in the built-in preview", async ({ page, e2eServer }) => {
	await hearSample(page, writeDownloads(e2eServer).url);
});

test("WebKit can play the linked WAV from the authenticated server", async ({ e2eServer, workerStorageState }) => {
	const browser = await webkit.launch({ channel: undefined });
	try {
		const page = await browser.newPage({ baseURL: e2eServer.url, storageState: workerStorageState });
		await hearSample(page, writeDownloads(e2eServer).url);
	} finally {
		await browser.close();
	}
});

test("on this Mac an app bundle is revealed, never launched; a folder opens as a directory", async ({
	page,
	e2eServer,
}) => {
	test.skip(!capabilities.openFiles, "macOS only");
	const posted: unknown[] = [];
	// Stop at the desktop boundary: the test must never open a real Finder window.
	await page.route("**/api/folder/open", (route) => {
		posted.push(route.request().postDataJSON());
		return route.fulfill({ json: { ok: true } });
	});
	await page.goto(writeDownloads(e2eServer).url);
	await link(page, "Viewer").click();
	await expect.poll(() => posted.length).toBe(1);
	await link(page, "Folder").click();
	await expect.poll(() => posted.length).toBe(2);
	expect(posted).toMatchObject([
		{ path: "build/Viewer.app", reveal: true, file: expect.stringContaining(".jsonl") },
		{ path: "build", dir: true },
	]);
});

test("a remote app link shows the bundle here instead of asking another Mac to open it", async ({
	page,
	e2eServer,
}) => {
	await page.route("**/api/meta", async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, json: { ...(await response.json()), local: false, remote: true } });
	});
	await page.route("**/api/folder/open", (route) => route.abort());
	await page.goto(writeDownloads(e2eServer).url);
	await link(page, "Viewer").click();
	await page.getByTestId("big-view").getByRole("button", { name: "info.txt" }).click();
	await expect(page.getByTestId("big-file-body")).toContainText("Bundle contents");
	await page.keyboard.press("Escape");
	await expect(link(page, "Viewer")).toBeFocused();
});

test("a footnote reference scrolls to its note in the same message, and back, without opening anything", async ({
	page,
	context,
}) => {
	const { file } = writeSession(process.env.OMPW_E2E_AGENT_DIR as string);
	const opened: string[] = [];
	context.on("page", (p) => opened.push(p.url()));
	await page.goto(`/#/s/${encodeURIComponent(file)}`);
	const reply = page.getByTestId("msg-assistant").first();
	await expect(reply).toContainText("Paragraph 40");
	const hash = await page.evaluate(() => location.hash);

	const note = reply.locator("li#user-content-fn-1");
	const reference = reply.locator("#user-content-fnref-1");
	await expect(note).toHaveCount(1);
	await expect(reference).toHaveCount(1);
	// The reference is a button, and the note is a screen away from it.
	await expect(reference).toHaveAttribute("data-testid", "md-anchor");
	await reference.scrollIntoViewIfNeeded();
	await expect(note).not.toBeInViewport();

	await reference.click();
	await expect(note).toBeInViewport();
	await expect(note).toBeFocused();
	// The way back is the note's own button, named for a screen reader.
	const back = note.getByTestId("md-anchor");
	await expect(back).toHaveAccessibleName(/back to reference 1/i);
	await back.click();
	await expect(reference).toBeInViewport();

	// Nothing opened and the address of the page did not change.
	await page.waitForTimeout(500);
	expect(opened).toEqual([]);
	expect(await page.evaluate(() => location.hash)).toBe(hash);
});

test("a reply's task list boxes are named by their tasks, and the reply passes axe (A-011)", async ({ page }) => {
	const { file } = writeSession(process.env.OMPW_E2E_AGENT_DIR as string);
	await page.goto(`/#/s/${encodeURIComponent(file)}`);
	const reply = page.getByTestId("msg-assistant").first();
	await expect(reply).toContainText("Paragraph 40");
	await expect(reply.getByRole("checkbox", { name: "Read the handler" })).toBeChecked();
	await expect(reply.getByRole("checkbox", { name: "Write the tests" })).not.toBeChecked();
	const result = await new AxeBuilder({ page }).include('[data-testid="msg-assistant"]').analyze();
	expect(result.violations.map((v) => `${v.id} ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
});
