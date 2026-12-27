import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeChatSession } from "../support/chat-session.ts";
import { writeLongFakeOmp } from "../support/long-fake-omp-bin.ts";
import { startTestServer, type TestServer } from "../support/server.ts";
import { boxOf } from "../support/style.ts";
import { devices, expect, type Page, test } from "./fixtures.ts";

/**
 * Login shells in the standalone Terminal and in a conversation's Terminal tab. They keep running when not shown,
 * Restart gives a new one, and a remote page with `meta.shell: false` says shells are off and opens none. The server's
 * gate is in `tests/contract/remote-shell.test.ts`.
 */

let s: TestServer;
let binDir: string;
let proj: string;
let standaloneDir: string;
const TITLE = "Shell tab conversation";

test.beforeAll(async () => {
	binDir = mkdtempSync(join(tmpdir(), "ompw-shell-bin-"));
	s = await startTestServer(0, { OMP_BIN: writeLongFakeOmp(binDir) }, { login: false });
	proj = join(realpathSync(s.work), "shell-proj");
	mkdirSync(proj);
	standaloneDir = join(realpathSync(s.work), "standalone-folder");
	mkdirSync(standaloneDir);
	writeChatSession(s.agentDir, { n: 0x71, title: TITLE, cwd: proj, turns: [{ prompt: "hello", reply: "hi" }] });
});
test.afterAll(async () => {
	await s?.stop();
	rmSync(binDir, { recursive: true, force: true });
});

const panel = (page: Page) => page.getByTestId("right-panel");
const tab = (page: Page, name: RegExp) =>
	panel(page).locator('[data-testid^="panel-pane-"]').getByRole("tab", { name });
const screen = (page: Page) => page.getByTestId("shell-screen");

async function openTerminal(page: Page, shown = "shell-tab"): Promise<void> {
	await page.addInitScript(() => localStorage.setItem("ompw.autoTitle", "off"));
	await page.goto(`${s.url}/?token=${s.accessToken}`);
	await openConversationTerminal(page, shown);
}

async function openConversationTerminal(page: Page, shown = "shell-tab"): Promise<void> {
	const item = page.locator('[data-testid="session-item"]', { hasText: TITLE });
	await expect(item).toHaveCount(1, { timeout: 30_000 });
	await item.click();
	await expect(page.getByTestId("composer")).toBeVisible();
	await page.getByTestId("toggle-panel").click();
	await tab(page, /^Terminal/).click();
	await expect(page.getByTestId(shown)).toBeVisible();
}

/** Type a line into the shell, as a person does: the screen has the keyboard. */
async function typeLine(page: Page, line: string): Promise<void> {
	await screen(page).click();
	await page.keyboard.type(line);
	await page.keyboard.press("Enter");
}

test("the standalone terminal needs no conversation and keeps a different shell from the chat tab", async ({
	page,
}) => {
	const chatOpens: string[] = [];
	page.on("websocket", (ws) =>
		ws.on("framesent", ({ payload }) => {
			const message = String(payload);
			if (message.includes('"t":"open"')) chatOpens.push(message);
		}),
	);
	await page.goto(`${s.url}/?token=${s.accessToken}#/terminal`);
	const terminal = page.getByTestId("terminal-page");
	const status = page.getByTestId("shell-status");
	await expect(terminal.getByRole("heading", { name: "Terminal", exact: true })).toBeVisible();
	await expect(status).toHaveText("running", { timeout: 15_000 });
	await typeLine(page, 'if [ "$PWD" -ef "$HOME" ]; then echo AT-HOME=$((1+1)); fi; OMPW_BEFORE_MOVE=home');
	await expect(screen(page)).toContainText("AT-HOME=2");
	await expect(page.getByTestId("composer")).toHaveCount(0);
	expect(chatOpens).toEqual([]);

	await terminal.getByRole("button", { name: "Change working folder" }).click();
	const picker = page.getByRole("dialog", { name: "Change working folder" });
	await expect(picker.getByTestId("dir-up")).toBeVisible();
	await picker.getByRole("textbox", { name: "Path" }).fill(standaloneDir);
	await picker.getByRole("button", { name: "Use this folder" }).click();
	await expect(picker).toBeHidden();
	await expect(status).toHaveText("running");
	await typeLine(page, 'printf "PLACE=%s;OLD=[%s]\\n" "$(basename "$PWD")" "$OMPW_BEFORE_MOVE"; OMPW_STANDALONE=kept');
	await expect(screen(page)).toContainText("PLACE=standalone-folder;OLD=[]");

	await openConversationTerminal(page);
	await expect(status).toHaveText("running");
	await typeLine(page, 'printf "CHAT=%s;OTHER=[%s]\\n" "$(basename "$PWD")" "$OMPW_STANDALONE"');
	await expect(screen(page)).toContainText("CHAT=shell-proj;OTHER=[]");

	await page.getByTestId("nav-terminal").click();
	await expect(page).toHaveURL(/#\/terminal$/);
	await expect(terminal).toBeVisible();
	await expect(screen(page)).toContainText("PLACE=standalone-folder;OLD=[]");
	await typeLine(page, 'printf "BACK=%s;SHELL=%s\\n" "$(basename "$PWD")" "$OMPW_STANDALONE"');
	await expect(screen(page)).toContainText("BACK=standalone-folder;SHELL=kept");
});

test("Sync now in a remote Mac window keeps a running standalone shell and its environment", async ({ page }) => {
	await page.addInitScript(() => {
		Object.assign(window, { webkit: { messageHandlers: { ompwView: { postMessage: () => {} } } } });
	});
	await page.goto(`${s.url}/?token=${s.accessToken}#/terminal`);
	await expect(page.getByTestId("shell-status")).toHaveText("running");
	await typeLine(page, "OMPW_SYNC_PID=$$; echo CHECK=$((3+4))");
	await expect(screen(page)).toContainText("CHECK=7");
	const resumed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/sessions");
	await page.evaluate(() => window.dispatchEvent(new CustomEvent("ompw-remote-sync", { detail: "manual" })));
	await resumed;
	await typeLine(page, 'if [ "$OMPW_SYNC_PID" = "$$" ]; then echo SAME=$((4+4)); fi');
	await expect(screen(page)).toContainText("SAME=8");
});

test("a shell in the conversation's folder; it keeps running behind another tab, and Restart starts a new one", async ({
	page,
}) => {
	await openTerminal(page);
	await expect(page.getByTestId("shell-status")).toHaveText("running", { timeout: 15_000 });
	await typeLine(page, "echo AT=$PWD; X=kept");
	await expect(screen(page)).toContainText(`AT=${proj}`);

	// Another tab, then back: the same shell (its variable is still set), with what it printed.
	await tab(page, /^Files/).click();
	await tab(page, /^Terminal/).click();
	await expect(screen(page)).toContainText(`AT=${proj}`);
	await typeLine(page, "echo X=$X");
	await expect(screen(page)).toContainText("X=kept");

	// Restart: a new shell, which has not the old one's variable.
	await page.getByTestId("shell-restart").click();
	await expect(page.getByTestId("shell-status")).toHaveText("running");
	await typeLine(page, "echo Y=$X.");
	await expect(screen(page)).toContainText("Y=.");

	// `exit` ends it, and the screen says so.
	await typeLine(page, "exit");
	await expect(page.getByTestId("shell-status")).toHaveText(/^exited/);
});

test("Clear, and ⌘K, empty the screen and its scrollback; what the shell prints next still shows (#696)", async ({
	page,
}) => {
	await openTerminal(page);
	await expect(page.getByTestId("shell-status")).toHaveText("running", { timeout: 15_000 });
	await typeLine(page, "echo OLD-ONE=$((40+2))");
	await expect(screen(page)).toContainText("OLD-ONE=42");

	await page.getByTestId("shell-clear").click();
	await expect(screen(page)).not.toContainText("OLD-ONE=42");
	// The shell is the same one and the screen has the keyboard again.
	await typeLine(page, "echo NEW-ONE=$((50+5))");
	await expect(screen(page)).toContainText("NEW-ONE=55");
	await expect(screen(page)).not.toContainText("OLD-ONE=42");

	// Drawn again (another tab, then back) it is not given what was cleared either.
	await tab(page, /^Files/).click();
	await tab(page, /^Terminal/).click();
	await expect(screen(page)).toContainText("NEW-ONE=55");
	await expect(screen(page)).not.toContainText("OLD-ONE=42");

	// ⌘K does the same, and is not the page's search while the screen has the keyboard.
	await screen(page).click();
	await page.keyboard.press("Meta+k");
	await expect(screen(page)).not.toContainText("NEW-ONE=55");
	await expect(page.getByTestId("palette-input")).toHaveCount(0);
	await typeLine(page, "echo LAST-ONE=$((60+6))");
	await expect(screen(page)).toContainText("LAST-ONE=66");
});

test("Copy output says it could not copy when the browser refuses, instead of failing unseen", async ({ page }) => {
	await page.addInitScript(() => {
		navigator.clipboard.writeText = () =>
			Promise.reject(new DOMException("Document is not focused", "NotAllowedError"));
	});
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	await openTerminal(page);
	await expect(page.getByTestId("shell-status")).toHaveText("running", { timeout: 15_000 });
	await page.getByTestId("shell-copy").click();
	await expect(page.getByTestId("toast-text")).toContainText("Could not copy");
	await expect(page.getByTestId("shell-copy").locator("svg.lucide-check")).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("a page that may not open shells says so and asks for none", async ({ page }) => {
	const opened: string[] = [];
	page.on("websocket", (ws) =>
		ws.on("framesent", (f) => {
			const text = String(f.payload);
			if (text.includes('"pty_open"')) opened.push(text);
		}),
	);
	await page.route("**/api/meta", async (route) => {
		const res = await route.fetch();
		const meta = await res.json();
		return route.fulfill({ response: res, json: { ...meta, shell: false } });
	});
	await openTerminal(page, "shell-tab-off");
	const off = page.getByTestId("shell-tab-off");
	const message = "Shells are off for pages that are not on this computer";
	await expect(off).toContainText(message);

	await page.getByTestId("nav-terminal").click();
	await expect(page.getByTestId("terminal-page").getByTestId("shell-tab-off")).toContainText(message);
	expect(opened).toEqual([]);
});

test.describe("on a phone", () => {
	const { defaultBrowserType: _browser, ...pixel } = devices["Pixel 5"];
	test.use({ ...pixel, viewport: { width: 390, height: 844 } });

	test("the sidebar drawer opens the standalone terminal without selecting a chat", async ({ page }) => {
		await page.goto(`${s.url}/?token=${s.accessToken}`);
		await page.getByRole("button", { name: "Show sidebar" }).tap();
		const drawer = page.getByTestId("sidebar-drawer");
		await drawer.getByRole("button", { name: "Terminal", exact: true }).tap();
		await expect(drawer).toBeHidden();
		await expect(page).toHaveURL(/#\/terminal$/);
		await expect(page.getByTestId("terminal-page").getByTestId("shell-status")).toHaveText("running");
		await expect(page.getByTestId("terminal-keys")).toBeVisible();
		await expect(page.getByTestId("composer")).toHaveCount(0);
	});

	test("the toolbar's buttons keep their labels inside them and inside the panel", async ({ page }) => {
		await page.addInitScript(() => localStorage.setItem("ompw.autoTitle", "off"));
		await page.goto(`${s.url}/?token=${s.accessToken}`);
		await page.getByRole("button", { name: "Show sidebar" }).click();
		const item = page.locator('[data-testid="session-item"]', { hasText: TITLE });
		await expect(item).toHaveCount(1, { timeout: 30_000 });
		await item.click();
		await page.getByTestId("toggle-panel").click();
		await tab(page, /^Terminal/).click();
		const shell = page.getByTestId("shell-tab");
		await expect(shell).toBeVisible();
		const edge = await boxOf(shell);
		for (const id of ["shell-restart", "shell-clear", "shell-copy", "terminal-reader"]) {
			const button = shell.getByTestId(id);
			// A label that wraps spills out of the fixed-height button; one on a single line ran past the panel's edge.
			expect(
				await button.evaluate((n) => n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1),
				`${id} spills`,
			).toBe(false);
			const b = await boxOf(button);
			expect(b.x + b.width, `${id} is inside the panel`).toBeLessThanOrEqual(edge.x + edge.width);
		}
	});
});

test("opening the tab does not take the keyboard; Ctrl+F6 gives it back, and the screen says so (#277)", async ({
	page,
}) => {
	await openTerminal(page);
	await expect(page.getByTestId("shell-status")).toHaveText("running", { timeout: 15_000 });
	const input = page.locator(".xterm-helper-textarea");
	await expect(input).not.toBeFocused();
	await expect(input).toHaveAttribute("aria-label", /Ctrl\+F6 leaves the terminal/);
	await expect(page.getByTestId("terminal-leave-hint")).toHaveCount(0);

	await screen(page).click();
	await expect(input).toBeFocused();
	await expect(page.getByTestId("terminal-leave-hint")).toHaveText("Ctrl+F6 leaves the terminal");
	// Tab and Esc are the shell's: the screen keeps them.
	await page.keyboard.press("Tab");
	await expect(input).toBeFocused();
	await page.keyboard.press("Control+F6");
	await expect(page.getByTestId("shell-restart")).toBeFocused();
	await expect(page.getByTestId("terminal-leave-hint")).toHaveCount(0);
	// And Tab goes on from there, to the page's other controls.
	await page.keyboard.press("Tab");
	await expect(page.getByTestId("shell-clear")).toBeFocused();
});

test("screen reader mode exposes what the shell prints, and is remembered (#289)", async ({ page }) => {
	await openTerminal(page);
	await expect(page.getByTestId("shell-status")).toHaveText("running", { timeout: 15_000 });
	await expect(page.locator(".xterm-accessibility")).toHaveCount(0);
	const toggle = page.getByTestId("terminal-reader");
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
	await typeLine(page, "echo READ-ALOUD=$((20+22))");
	await expect(page.locator(".xterm-accessibility")).toContainText("READ-ALOUD=42");
	expect(await page.evaluate(() => localStorage.getItem("ompw.termScreenReader"))).toBe("on");
	// A terminal opened later starts with it.
	await openTerminal(page);
	await expect(page.getByTestId("terminal-reader")).toHaveAttribute("aria-pressed", "true");
});

test.describe("on a phone, the keys its keyboard lacks", () => {
	const { defaultBrowserType: _browser, ...pixel } = devices["Pixel 5"];
	test.use({ ...pixel, viewport: { width: 390, height: 844 } });

	test("Ctrl-C interrupts a running command and Ctrl turns the next letter into a control key (#369)", async ({
		page,
	}) => {
		await page.addInitScript(() => localStorage.setItem("ompw.autoTitle", "off"));
		await page.goto(`${s.url}/?token=${s.accessToken}`);
		await page.getByRole("button", { name: "Show sidebar" }).click();
		const item = page.locator('[data-testid="session-item"]', { hasText: TITLE });
		await expect(item).toHaveCount(1, { timeout: 30_000 });
		await item.click();
		await page.getByTestId("toggle-panel").click();
		await tab(page, /^Terminal/).click();
		await expect(page.getByTestId("shell-status")).toHaveText("running", { timeout: 15_000 });
		await expect(page.getByTestId("terminal-keys")).toBeVisible();

		// A command that does not end: Ctrl-C ends it, and the shell takes the next line at once.
		// The shell has finished starting (the user's own startup files can take a while: a Ctrl-C before that flushes the
		// typed line), and the command has begun: it printed what only its running prints.
		await typeLine(page, "echo READY=$((1+1))");
		await expect(screen(page)).toContainText("READY=2");
		await typeLine(page, "echo STARTED-$((3+3)); sleep 60");
		await expect(screen(page)).toContainText("STARTED-6");
		await page.getByTestId("terminal-key-ctrlc").tap();
		await typeLine(page, "echo AFTER-INTERRUPT=$((7*6))");
		await expect(screen(page)).toContainText("AFTER-INTERRUPT=42");

		// Ctrl is one-shot: the next letter typed is Ctrl+L, which clears the screen, and the one after is a letter again.
		await typeLine(page, "echo BEFORE-CLEAR=1");
		await expect(screen(page)).toContainText("BEFORE-CLEAR=1");
		const ctrl = page.getByTestId("terminal-key-ctrl");
		await ctrl.tap();
		await expect(ctrl).toHaveAttribute("aria-pressed", "true");
		await page.keyboard.type("l");
		await expect(ctrl).toHaveAttribute("aria-pressed", "false");
		await expect(screen(page)).not.toContainText("BEFORE-CLEAR=1");
		await typeLine(page, "echo l-IS-A-LETTER=$((1+1))");
		await expect(screen(page)).toContainText("l-IS-A-LETTER=2");
	});
});
