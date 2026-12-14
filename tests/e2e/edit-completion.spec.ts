import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURE_BUCKET, FIXTURE_CWD } from "../support/fixtures.ts";
import { ownSession, sessionRow, startLive } from "../support/live.ts";
import { type SocketTap, tapSocket } from "../support/socket-tap.ts";
import { expect, type Page, test } from "./fixtures.ts";

/**
 * The message fields that edit what was written already complete as the composer does (an earlier prompt, a queued
 * message): omp's commands for `/` (not the page's own `/status`), a `/name` omp would not run held back. A skill the
 * person invoked (omp 19.6 keeps it as a `skill-prompt` custom message) is their prompt: a bubble with the skill as a chip,
 * the skill's text folded under it, editable. The status line estimates whether the prompt cache is still warm. No model
 * call: the command list and omp's answers are stubbed, the sessions are written here.
 */

const COMMANDS = [
	{ name: "skill:grill-me", description: "Interview me about a plan", source: "skill" },
	{ name: "review", description: "Review the change", source: "prompt" },
];

async function withCommands(page: Page): Promise<SocketTap> {
	const tap = await tapSocket(page);
	tap.answer("get_available_commands", () => ({ ok: true, data: { commands: COMMANDS } }));
	await page.addInitScript(() => localStorage.setItem("ompw.autoTitle", "off"));
	return tap;
}

const edit = (page: Page) => page.getByRole("button", { name: "Edit (creates a branch)" });

test("an earlier prompt being edited completes omp's commands, and holds back one omp would not run", async ({
	page,
}) => {
	ownSession(0x5c01, "Edit completes commands");
	const tap = await withCommands(page);
	tap.answer("branch", () => ({ ok: true, data: {} }));
	tap.answer("prompt", () => ({ ok: true, data: { agentInvoked: true } }));
	await page.goto("/");
	await startLive(page, tap, "Edit completes commands", "edit-completion-1");

	await page.getByTestId("msg-user").first().hover();
	await edit(page).click();
	const field = page.getByLabel("Edit message");
	await field.fill("/gri");
	const menu = page.getByTestId("slash-menu");
	await expect(menu.getByRole("option")).toHaveText([/\/skill:grill-me/]);
	// The page's own commands open a dialog: they are not offered for a message that goes to omp.
	await field.fill("/stat");
	await expect(menu).toHaveCount(0);
	await field.fill("/gri");
	await field.press("Tab");
	await expect(field).toHaveValue("/skill:grill-me ");
	await expect(menu).toHaveCount(0);
	await field.pressSequentially("my plan");

	// A command omp does not know is held back before anything is sent; Send anyway sends it as written.
	await field.fill("/nosuch thing");
	await page.getByRole("button", { name: "Send as new branch" }).click();
	await expect(page.getByTestId("slash-unknown")).toContainText("nosuch");
	expect(tap.commands("branch")).toHaveLength(0);
	await field.fill("/skill:grill-me my plan");
	await page.getByRole("button", { name: "Send as new branch" }).click();
	await expect.poll(() => tap.commands("prompt").map((c) => c.message)).toEqual(["/skill:grill-me my plan"]);
	expect(tap.commands("branch")).toHaveLength(1);
});

test("a queued message's editor completes commands; Esc closes the menu before the editor", async ({ page }) => {
	ownSession(0x5c02, "Queue edit completes");
	const tap = await withCommands(page);
	await page.goto("/");
	const liveId = await startLive(page, tap, "Queue edit completes", "edit-completion-2");
	tap.push({ t: "frame", liveId, frame: { type: "queue_update", steering: [], followUp: ["first"], liveSteered: 0 } });

	await page.getByTestId("queue-edit-open").click();
	const field = page.getByTestId("queue-edit-text");
	await field.fill("/rev");
	const menu = page.getByTestId("slash-menu");
	await expect(menu.getByRole("option")).toHaveText([/\/review/]);
	await field.press("Escape");
	await expect(menu).toHaveCount(0);
	await expect(page.getByTestId("queue-edit")).toBeVisible();
	// Closed for that text; it opens again once the text changes.
	await field.fill("/re");
	await expect(menu.getByRole("option")).toHaveText([/\/review/]);
	await field.press("Tab");
	await expect(field).toHaveValue("/review ");
});

/** A conversation whose second prompt invoked a skill, as omp 19.6 writes it, and a skill omp invoked by itself. */
function writeSkillSession(): string {
	const title = "Skill prompt shown";
	const id = "01a00000-0000-7000-8000-000000005c03";
	const at = Date.now() - 600_000;
	const stamp = (s: number) => new Date(at + s * 1000).toISOString();
	const usage = { input: 10, output: 5, cacheRead: 900, cacheWrite: 90, totalTokens: 1005, cost: { total: 0.001 } };
	const reply = (entry: string, parent: string, s: number, text: string) => ({
		type: "message",
		id: entry,
		parentId: parent,
		timestamp: stamp(s),
		message: {
			role: "assistant",
			content: [{ type: "text", text }],
			api: "anthropic-messages",
			provider: "anthropic",
			model: "claude-haiku-5-5",
			usage,
			stopReason: "stop",
			timestamp: at + s * 1000,
		},
	});
	const lines = [
		{ type: "session", version: 3, id, timestamp: stamp(0), cwd: FIXTURE_CWD },
		{ type: "title_change", id: "sk000000", parentId: null, timestamp: stamp(0), title },
		{
			type: "message",
			id: "sk000001",
			parentId: "sk000000",
			timestamp: stamp(1),
			message: { role: "user", content: [{ type: "text", text: "First question" }], attribution: "user" },
		},
		reply("sk000002", "sk000001", 2, "First answer."),
		{
			type: "custom_message",
			id: "sk000003",
			parentId: "sk000002",
			timestamp: stamp(3),
			customType: "skill-prompt",
			display: true,
			attribution: "user",
			content: "# Grill me\n\nAsk one question at a time.\n\nUser: plan the release",
			details: {
				name: "grill-me",
				path: "/skills/grill-me/SKILL.md",
				lineCount: 3,
				prompt: "/skill:grill-me plan the release",
				args: "plan the release",
			},
		},
		reply("sk000004", "sk000003", 4, "Question one."),
		{
			type: "custom_message",
			id: "sk000005",
			parentId: "sk000004",
			timestamp: stamp(5),
			customType: "skill-prompt",
			display: true,
			attribution: "agent",
			content: "# Tidy\n\nKeep it short.",
			details: { name: "tidy", lineCount: 3, prompt: "/skill:tidy now", args: "now" },
		},
	];
	const bucket = join(process.env.OMPW_E2E_AGENT_DIR as string, "sessions", FIXTURE_BUCKET);
	mkdirSync(bucket, { recursive: true });
	const file = join(bucket, `2026-01-09T00-5c-03-000Z_${id}.jsonl`);
	writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
	utimesSync(file, Date.now() / 1000, Date.now() / 1000);
	return title;
}

test("a skill the person invoked is their prompt: chip, what they typed, the skill's text folded, editable", async ({
	page,
}) => {
	const title = writeSkillSession();
	await withCommands(page);
	await page.goto("/");
	await sessionRow(page, title).click();
	const prompts = page.getByTestId("msg-user");
	await expect(prompts).toHaveCount(2);
	const skill = prompts.nth(1);
	await expect(skill.getByTestId("user-skill")).toHaveText("grill-me");
	await expect(skill).toContainText("plan the release");
	// The skill's own text is not the bubble's: it is folded under it.
	await expect(skill).not.toContainText("Ask one question at a time");
	await skill.getByTestId("user-skill-body-toggle").click();
	await expect(skill.getByTestId("user-skill-body")).toContainText("Ask one question at a time");

	// Editing puts back the line that was typed.
	await skill.hover();
	await skill.getByRole("button", { name: "Edit (creates a branch)" }).click();
	await expect(page.getByLabel("Edit message")).toHaveValue("/skill:grill-me plan the release");

	// A skill omp invoked by itself is a note named after it, not a prompt of the person's.
	await expect(page.getByText("Skill: tidy")).toBeVisible();

	// Its last request ended ten minutes ago and wrote a 5-minute entry (no `cttl`: Anthropic's short default): cold.
	const cache = page.getByTestId("status-cache");
	await expect(cache).toHaveAttribute("data-state", "cold");
	await expect(cache).toHaveAttribute("data-rate", "90");
});
