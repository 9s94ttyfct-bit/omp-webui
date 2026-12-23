import { newChatIn } from "../support/new-chat.ts";
import { ompAtLeast } from "../support/omp-version.ts";
import { type Msg, type SocketTap, tapSocket } from "../support/socket-tap.ts";
import { expect, type Page, test } from "./fixtures.ts";

/**
 * The header follows the real builtin `/plan` where supported. The legacy tests give the page an older omp's state
 * and catalog: it falls back to the `--plan-yolo` flag and the hidden handoff entry, and `/plan` points at New chat.
 */

const HANDOFF = {
	type: "custom_message",
	id: "handoff1",
	parentId: null,
	timestamp: "2026-01-05T10:00:00.000Z",
	customType: "plan-yolo-handoff",
	display: false,
	content: "hidden",
};

/**
 * Send `!echo probe` from the new-chat page. A message sent before the page has its omp process is refused and stays in the
 * box, so it is sent again until the box has taken it.
 */
async function sendProbe(page: Page, probe: string): Promise<void> {
	const composer = page.getByTestId("composer");
	await expect(async () => {
		await composer.fill(`!echo ${probe}`);
		await composer.press("Enter");
		await expect(composer).toHaveValue("", { timeout: 1500 });
	}).toPass();
	await expect(page.getByText(probe, { exact: true })).toBeVisible({ timeout: 30_000 });
}

/** A legacy plan-yolo chat, opened on a `!command` so it needs the process but not a model. */
async function planChat(page: Page, probe: string): Promise<{ tap: SocketTap; liveId: string }> {
	const tap = await tapSocket(page);
	tap.rewrite((msg, request) => {
		if (request?.command?.type === "get_state" && msg.ok === true) {
			const { planModeEnabled: _ignored, ...data } = msg.data as Record<string, unknown>;
			return { ...msg, data };
		}
		if (request?.command?.type === "get_available_commands" && msg.ok === true) {
			const data = msg.data as { commands: { name: string }[] };
			return { ...msg, data: { ...data, commands: data.commands.filter((c) => c.name !== "plan") } };
		}
		const frame = msg.frame as { type?: string; commands: { name: string }[] } | undefined;
		return msg.t === "frame" && frame?.type === "available_commands_update"
			? { ...msg, frame: { ...frame, commands: frame.commands.filter((c) => c.name !== "plan") } }
			: msg;
	});
	await page.addInitScript(() => localStorage.setItem("ompw.autoTitle", "off"));
	await page.goto(newChatIn(process.env.OMPW_E2E_WORK as string));
	await page.getByRole("button", { name: /^(Options|选项)/ }).click();
	await page.getByTestId("flag-form").locator('[data-flag="--plan-yolo"]').check();
	const opened = () => tap.sent.findLast((m): m is Msg => m.t === "open")?.target;
	await expect.poll(() => opened()?.args).toEqual(["--plan-yolo"]);
	await sendProbe(page, probe);
	const bash = tap.sent.findLast((m) => m.t === "rpc" && m.command?.type === "bash");
	if (typeof bash?.liveId !== "string") throw new Error("the page did not run the command");
	return { tap, liveId: bash.liveId };
}

test("a --plan-yolo chat shows Plan mode in its header until omp's handoff entry arrives", async ({ page }) => {
	const { tap, liveId } = await planChat(page, "plan-chip-probe");
	const badge = page.getByTestId("plan-badge");
	await expect(badge).toBeVisible();
	await expect(badge).toContainText("Plan mode");
	await expect(badge).toHaveAttribute("title", /writes a plan before implementing it/);

	// Other hidden entries do not end it.
	tap.answer("get_entries", () => ({
		ok: true,
		data: { entries: [{ ...HANDOFF, id: "digest1", customType: "system-prompt-digest" }], leafId: "digest1" },
	}));
	tap.push({ t: "frame", liveId, frame: { type: "turn_end" } });
	await expect.poll(() => tap.commands("get_entries").length).toBeGreaterThan(1);
	await expect(badge).toBeVisible();

	// The plan is approved: omp writes its handoff entry.
	tap.answer("get_entries", (command) => ({
		ok: true,
		data:
			command.since === "handoff1" ? { entries: [], leafId: "handoff1" } : { entries: [HANDOFF], leafId: "handoff1" },
	}));
	tap.push({ t: "frame", liveId, frame: { type: "turn_end" } });
	await expect(badge).toHaveCount(0);
});

test("a chat started without --plan-yolo shows no Plan mode", async ({ page }) => {
	const tap = await tapSocket(page);
	await page.goto(newChatIn(process.env.OMPW_E2E_WORK as string));
	await expect.poll(() => tap.sent.some((m) => m.t === "open")).toBe(true);
	await sendProbe(page, "no-plan-probe");
	await expect(page.getByTestId("chat-title")).toBeVisible();
	await expect(page.getByTestId("plan-badge")).toHaveCount(0);
});

test("a catalogued /plan toggles the header badge without calling a model", async ({ page }) => {
	test.skip(!ompAtLeast("19.8.4"), "omp does not expose /plan in its RPC catalog");
	await page.goto(newChatIn(process.env.OMPW_E2E_WORK as string));
	await sendProbe(page, "builtin-plan-probe");
	const composer = page.getByTestId("composer");
	const badge = page.getByTestId("plan-badge");
	await expect(badge).toHaveCount(0);
	await composer.fill("/plan");
	await composer.press("Enter");
	await expect(badge).toBeVisible();
	await composer.fill("/plan off");
	await composer.press("Enter");
	await expect(badge).toHaveCount(0);
	await expect(page.getByTestId("slash-unknown")).toHaveCount(0);
});

test("/plan is held back with where plan mode lives, and New chat takes you there", async ({ page }) => {
	await planChat(page, "plan-slash-probe");
	const composer = page.getByTestId("composer");
	await composer.fill("/plan");
	await composer.press("Enter");
	const notice = page.getByTestId("slash-unknown");
	await expect(notice).toBeVisible();
	await expect(notice).toContainText("--plan-yolo");
	await expect(notice.getByTestId("slash-equivalent")).toHaveText("New chat");
	await notice.getByTestId("slash-equivalent").click();
	await expect(page.getByTestId("new-project-name")).toBeVisible();
});

test("the badge and the /plan hint are in Chinese with the interface in Chinese", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("ompw.lang", "zh-CN"));
	await planChat(page, "plan-zh-probe");
	const badge = page.getByTestId("plan-badge");
	await expect(badge).toContainText("计划模式");
	await expect(badge).toHaveAttribute("title", /先调研并写出计划/);
	const composer = page.getByTestId("composer");
	await composer.fill("/plan");
	await composer.press("Enter");
	await expect(page.getByTestId("slash-unknown")).toContainText("此对话不支持 /plan");
});
