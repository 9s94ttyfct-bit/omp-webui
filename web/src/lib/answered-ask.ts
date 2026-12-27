import type { ToolExec } from "../store/live.ts";
import { cardQuestion, cardTitle, type FormBlock, fieldQuestions, parseHtmlForm, spansText } from "./html-form.ts";
import type { AgentMessage } from "./messages.ts";

interface AnsweredQuestion {
	question: string;
	answer: string;
	context?: string;
}

export interface AskExchange {
	questions: AnsweredQuestion[];
	context?: string;
}

interface AskTranscript {
	exchange?: AskExchange;
	/** The raw HTML and result can both contain secrets. */
	hideToolContent: boolean;
}

interface AskForm {
	/** Only named, visible controls are questions; password and hidden values must not enter the transcript. */
	fields: Set<string>;
	private: boolean;
	context: string;
	cards: Map<string, string>;
}

const forms = new WeakMap<object, AskForm>();
const record = (value: unknown) =>
	value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

/** Retain the words around fields, not the controls, markup, or resources. */
function blockText(block: FormBlock): string {
	switch (block.kind) {
		case "text":
			return spansText(block.spans);
		case "list":
			return block.items.map((item, i) => `${block.ordered ? `${i + 1}.` : "•"} ${spansText(item)}`).join("\n");
		case "pre":
			return block.text;
		case "table":
			return block.rows.map((row) => row.map(spansText).join(" · ")).join("\n");
		case "image":
		case "svg":
			return block.alt;
		default:
			return "";
	}
}

/** The call's HTML is needed for question context and privacy, not to decode the answers. */
function askForm(args: object, html: string): AskForm {
	const cached = forms.get(args);
	if (cached) return cached;
	const form = parseHtmlForm(html);
	const blocked = new Set(form.hidden.map(([name]) => name));
	for (const field of form.fields) if (field.kind === "text" && field.type === "password") blocked.add(field.name);
	const fields = new Set<string>();
	const questions = new Set<string>();
	for (const [field, question] of fieldQuestions(form)) {
		if (!field.name) continue;
		if (!blocked.has(field.name)) fields.add(field.name);
		questions.add(oneLine(question));
	}
	const cards = new Map<string, string>();
	for (const card of form.cards) {
		if (!card.name || blocked.has(card.name)) continue;
		fields.add(card.name);
		const question = cardQuestion(card);
		questions.add(oneLine(question));
		const title = cardTitle(card);
		cards.set(
			card.name,
			card.blocks
				.map((b, i) => (i === title ? "" : blockText(b)))
				.filter((s) => s && oneLine(s) !== oneLine(question))
				.join("\n\n"),
		);
	}
	const context = form.sections
		.flatMap(({ title, blocks }) => [spansText(title), ...blocks.map(blockText)])
		.filter((part) => part.trim() && !questions.has(oneLine(part)))
		.join("\n\n");
	const view = { fields, private: blocked.size > 0, context, cards };
	forms.set(args, view);
	return view;
}

const NOTHING: AskTranscript = { hideToolContent: false };
const PRIVATE: AskTranscript = { hideToolContent: true };

/**
 * omp records human-readable HTML form answers from 18.18.3 (the same details in the live end and the saved result).
 * Before HTML it records `results` for several questions and puts the fields of a single result directly in `details`.
 * Read those only: prompt defaults and the tool's text for the model are not evidence of the user's answer.
 */
export function answeredAsk(args: unknown, saved?: AgentMessage, exec?: ToolExec): AskTranscript {
	const source = record(args ?? exec?.args);
	const html = typeof source?.html === "string" ? source.html : null;
	const end = exec?.done ? record(exec.result) : null;
	if (!saved && !end) return html !== null ? PRIVATE : NOTHING;
	const result = record(saved ? saved.details : end?.details);
	const modern = Array.isArray(result?.answers) ? result.answers : null;
	const form = source && html !== null ? askForm(source, html) : null;
	// A recent omp also accepts pre-HTML `questions`: it converts them to radios, checkboxes, and textareas, never secrets.
	// With neither kind of arguments, there is no way to tell a password from any other free text.
	if (modern && !form && !Array.isArray(source?.questions)) return PRIVATE;
	const redaction = form?.private ? PRIVATE : NOTHING;
	if (!result || (saved ? saved.isError : exec?.isError) || result.timedOut === true || result.chatRedirect === true)
		return redaction;
	const rows = modern ?? (Array.isArray(result.results) ? result.results : [result]);
	const questions: AnsweredQuestion[] = [];
	for (const item of rows) {
		const row = record(item);
		if (!row || row.timedOut === true) continue;
		const question = text(row.question);
		if (!question) continue;
		if (modern) {
			const name = typeof row.name === "string" ? row.name : "";
			if (!name || (form && !form.fields.has(name))) continue;
			const answer = text(row.answer);
			if (answer) questions.push({ question, answer, context: form?.cards.get(name) });
		} else {
			const selected = Array.isArray(row.selectedOptions) ? row.selectedOptions.map(text).filter(Boolean) : [];
			const typed = text(row.customInput);
			if (typed) selected.push(typed);
			if (selected.length) questions.push({ question, answer: selected.join("\n") });
		}
	}
	return questions.length
		? { hideToolContent: redaction.hideToolContent, exchange: { questions, context: form?.context } }
		: redaction;
}
