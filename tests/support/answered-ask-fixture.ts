import { assistant, entry, user, writeEntries } from "./session-entries.ts";

export const ANSWERED_ASK_TITLE = "Answered ask transcript";

/** A folded conversation both the spec and a visual check can open, with fields from real omp result formats. */
export function writeAnsweredAskFixture(agentDir: string): string {
	const html = `<form>
<p>Choose a database for the migration.</p>
<fieldset><legend>Session store</legend>
<label><input type="radio" name="store" value="sqlite"> SQLite: one file</label>
<label><input type="radio" name="store" value="redis"> Redis: shared</label>
</fieldset>
<p>What should we watch?</p>
<label><input type="checkbox" name="watch" value="cpu"> CPU load</label>
<label><input type="checkbox" name="watch" value="net"> Network traffic</label>
<label>Migration notes <textarea name="notes"></textarea></label>
<label>Optional blank <input name="blank"></label>
<label>Password <input type="password" name="pw"></label>
<input type="hidden" name="internal" value="fixture-hidden-value">
</form>`;
	const ask = (
		id: string,
		parent: string,
		n: number,
		name: string,
		args: unknown,
		details: object,
		output = "",
		isError = false,
	) => [
		assistant(`a${id}`, parent, n, {
			extra: { stopReason: "toolUse", content: [{ type: "toolCall", id, name, arguments: args }] },
		}),
		entry(`r${id}`, `a${id}`, n + 1, {
			role: "toolResult",
			toolCallId: id,
			toolName: name,
			isError,
			details,
			content: [{ type: "text", text: output }],
		}),
	];
	const notes = "Run after 18:00.\nKeep <b>literal text</b>.";
	const entries = [
		user("u1", null, 1, "Plan a cautious session migration."),
		...ask(
			"form",
			"u1",
			2,
			"ask",
			{ html },
			{
				answers: [
					{ name: "store", question: "Session store", answer: "SQLite: one file" },
					{ name: "watch", question: "What should we watch?", answer: "CPU load, Network traffic, Other: Disk I/O" },
					{ name: "notes", question: "Migration notes", answer: notes },
					{ name: "blank", question: "Optional blank", answer: "" },
					{ name: "pw", question: "Password", answer: "fixture-password-value" },
				],
			},
			`User answers:\n${JSON.stringify(
				{
					store: "sqlite",
					watch: ["cpu", "net", "Disk I/O"],
					notes,
					blank: "",
					pw: "fixture-password-value",
					internal: "fixture-hidden-value",
				},
				null,
				2,
			)}`,
		),
		...ask(
			"deck",
			"rform",
			4,
			"ask",
			{
				html: `<form><p>Which findings should we fix?</p><booldeck yes="Fix" no="Keep as is">
  <card name="stale"><p>Stale status badge</p><p>It falls behind after sign-out.</p></card>
  <card name="typo"><p>Footer typo</p></card>
</booldeck></form>`,
			},
			{
				answers: [
					{ name: "stale", question: "Stale status badge", answer: "Keep as is" },
					{ name: "typo", question: "Footer typo", answer: "" },
				],
			},
			'User answers:\n{ "stale": false }',
		),
		...ask(
			"legacy",
			"rdeck",
			6,
			"ask",
			{
				questions: [{ id: "backup", question: "Where should the backup go?", options: [{ label: "Local storage" }] }],
			},
			{
				question: "Where should the backup go?",
				options: ["Local storage"],
				multi: false,
				selectedOptions: ["Local storage"],
			},
			"User selected: Local storage",
		),
		...ask(
			"timeout",
			"rlegacy",
			8,
			"ask",
			{ questions: [{ id: "region", question: "Which region?", options: [{ label: "Auto-selected region" }] }] },
			{
				question: "Which region?",
				selectedOptions: ["Auto-selected region"],
				timedOut: true,
			},
			"User selected: Auto-selected region (auto-selected after timeout)",
		),
		...ask(
			"cancelled",
			"rtimeout",
			10,
			"ask",
			{ html: '<form><label>Cancelled ask <input name="cancelled"></label></form>' },
			{},
			"Ask tool was cancelled by the user",
			true,
		),
		...ask(
			"work",
			"rcancelled",
			12,
			"bash",
			{ command: "cat migration-plan.txt" },
			{ question: "Approve the command?", selectedOptions: ["Approved"] },
			"Workspace inspected",
		),
		assistant("final", "rwork", 14, { text: "The migration plan is ready." }),
	];
	return writeEntries(agentDir, 0x4a, ANSWERED_ASK_TITLE, entries);
}
