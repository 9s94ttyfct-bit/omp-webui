import { expect, test } from "bun:test";
import { answeredAsk } from "../../web/src/lib/answered-ask.ts";
import type { ToolExec } from "../../web/src/store/live.ts";

const args = { questions: [{ id: "checks", question: "Which checks should we run?" }] };

// omp 18.17 returns a single question directly in details, whether the host used the ask dialog or the field fallback.
test("a legacy answer includes picked labels and multiline words, without falling back to recommendations", () => {
	const details = {
		question: "Which checks should we run?",
		options: ["Types", "Lint", "Network"],
		multi: true,
		selectedOptions: ["Types", "Lint"],
		customInput: "Check storage too.\nOnly use temporary files.",
	};
	const exec: ToolExec = { toolName: "ask", toolCallId: "call-1", args, startedAt: 0, done: true, result: { details } };
	expect(answeredAsk(args, undefined, { ...exec, done: false }).exchange).toBeUndefined();
	expect(answeredAsk(args, undefined, exec).exchange?.questions).toEqual([
		{ question: details.question, answer: "Types\nLint\nCheck storage too.\nOnly use temporary files." },
	]);
	expect(answeredAsk(args, { role: "toolResult", isError: true }, exec).exchange).toBeUndefined();
});

test("a legacy series can mix human, skipped and timed-out fields without attributing any automatic answer to the person", () => {
	const role = "toolResult";
	const details = {
		results: [
			{ id: "colour", question: "Which colour?", selectedOptions: ["Blue"], timedOut: true },
			{ id: "size", question: "What size?", selectedOptions: [], customInput: "Large" },
			{ id: "notes", question: "More details?", selectedOptions: [], customInput: "   " },
		],
	};
	expect(answeredAsk(args, { role, details }).exchange?.questions).toEqual([
		{ question: "What size?", answer: "Large" },
	]);
	expect(answeredAsk(args, { role, details: { ...details, chatRedirect: true } }).exchange).toBeUndefined();
});

test("modern timeout defaults and results missing the form are not displayed as the person's answers", () => {
	const role = "toolResult";
	const answers = [{ name: "checks", question: args.questions[0].question, answer: "TypeScript" }];
	// Recent omp accepts the old questions array and returns the human-facing form details for those non-secret controls.
	expect(answeredAsk(args, { role, details: { answers } }).exchange?.questions[0].answer).toBe("TypeScript");
	expect(answeredAsk(args, { role, details: { answers, timedOut: true } }).exchange).toBeUndefined();
	const missing = answeredAsk(undefined, { role, details: { answers } });
	expect(missing.exchange).toBeUndefined();
	expect(missing.hideToolContent).toBe(true);
});
