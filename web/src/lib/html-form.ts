/**
 * omp's `ask` tool hands the person one HTML `<form>`. From omp 19.1.0 an RPC host is sent it whole (`extension_ui_request`
 * `form`, with its `html`) and answers with the submitted data (`{ data }`) or a cancel; before, omp asked its fields one at
 * a time as `select`/`input`/`editor` dialogs (`ask-form.ts`, `ask-checks.ts`).
 *
 * omp checks the data against its own reading of the form and fails the call on any mismatch, so the page reads it the same
 * way: this is omp's reader (`html-form/parse.ts` and `html-form/data.ts` of omp 19.4.9's `packages/coding-agent/src/tools`,
 * MIT License, Copyright (c) 2025 Mario Zechner) on the browser's `DOMParser`, which runs and loads nothing. The model it
 * gives is small: sections (one per top-level `<fieldset>`, plus untitled runs between them), context blocks (paragraphs,
 * headings, lists, preformatted text, Mermaid diagrams, tables, pictures), fields, and the yes/no cards of a `<booldeck>`.
 * Radios and checkboxes join one choice per `type` + `name` wherever they are; buttons are dropped (the page has Submit
 * and Cancel).
 */

export type FormSpanStyle = "code" | "strong" | "em" | "mark";

/** A run of inline text; `"\n"` inside `text` is a hard line break (`<br>`). */
export interface FormSpan {
	text: string;
	style?: FormSpanStyle;
}

export interface ChoiceOption {
	value: string;
	label: FormSpan[];
	checked: boolean;
	disabled: boolean;
}

/** A radio group (`multi: false`), a checkbox group (`multi: true`) or a `<select>` (`select: true`). */
export interface ChoiceField {
	kind: "choice";
	name: string;
	multi: boolean;
	select: boolean;
	/** The page adds a free-text "Other" answer: a radio or checkbox group of two or more options with none of its own. */
	other: boolean;
	/** The control's own label; empty for radio and checkbox groups, whose question is the text before them. */
	label: FormSpan[];
	options: ChoiceOption[];
	required: boolean;
}

/** A single-line `<input>` or a `<textarea>` (`multiline`). */
export interface TextField {
	kind: "text";
	name: string;
	/** The `<input type>` (`text`, `number`, `url`, …); `textarea` for a textarea. */
	type: string;
	multiline: boolean;
	label: FormSpan[];
	value: string;
	placeholder: string;
	required: boolean;
	min?: number;
	max?: number;
	pattern?: string;
	minLength?: number;
	maxLength?: number;
	rows: number;
}

export type FormField = ChoiceField | TextField;

/**
 * One yes/no question of a `<booldeck>` deck (`HtmlForm.cards`): answered yes (`true`), no (`false`), or skipped (no
 * answer). omp 19.4 and later; the model asks rapid-fire triage with it ("which of these findings should I fix?").
 */
export interface SwipeCard {
	/** The `name` its answer is submitted under; empty when the card has none. */
	name: string;
	/** Its content in document order: pictures, diagrams, text, lists, code and tables, never fields. */
	blocks: FormBlock[];
	/** What yes and no mean: the card's `yes`/`no`, else its deck's, else `Yes`/`No`. */
	yes: string;
	no: string;
}

export type FormBlock =
	| { kind: "text"; spans: FormSpan[]; heading: boolean }
	| { kind: "list"; items: FormSpan[][]; ordered: boolean }
	| { kind: "pre"; text: string }
	/** A Mermaid diagram: `<pre class="mermaid">` or `<pre><code class="language-mermaid">`. */
	| { kind: "mermaid"; source: string }
	| { kind: "table"; rows: FormSpan[][][]; headerRows: number }
	| { kind: "image"; src: string; alt: string }
	| { kind: "svg"; markup: string; alt: string }
	| OptionRun;

/**
 * A field (`field`), or more options of a radio or checkbox group that come after other blocks (`options`): text between
 * a group's options stays between them. `options` are the indices into the field's options drawn here.
 */
export interface OptionRun {
	kind: "field" | "options";
	field: FormField;
	options: number[];
}

export interface FormSection {
	title: FormSpan[];
	blocks: FormBlock[];
	fieldset: boolean;
}

/** A parsed form; `cards` are those of its `<booldeck>` decks, merged into one deck in order (the sections hold the text around them). */
export interface HtmlForm {
	sections: FormSection[];
	fields: FormField[];
	hidden: [name: string, value: string][];
	cards: SwipeCard[];
}

/** One control's submitted value: text, a number for `number`/`range`, a group's checked values, or a card's yes/no. */
export type HtmlFormValue = string | number | boolean | string[];
export type HtmlFormData = Record<string, HtmlFormValue>;

const SKIPPED = new Set([
	"button",
	"head",
	"iframe",
	"link",
	"meta",
	"noscript",
	"script",
	"style",
	"template",
	"title",
]);
const BLOCK = new Set([
	"address",
	"article",
	"aside",
	"blockquote",
	"dd",
	"details",
	"div",
	"dl",
	"dt",
	"figure",
	"figcaption",
	"footer",
	"header",
	"li",
	"main",
	"nav",
	"p",
	"section",
]);
const HEADING = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "summary"]);
const STYLE_OF: Record<string, FormSpanStyle> = {
	b: "strong",
	code: "code",
	em: "em",
	i: "em",
	kbd: "code",
	mark: "mark",
	samp: "code",
	strong: "strong",
	tt: "code",
};
const IGNORED_INPUTS = new Set(["button", "file", "image", "reset", "submit"]);
const CONTROLS = "input, select, textarea";

const isText = (node: Node): node is Text => node.nodeType === Node.TEXT_NODE;
const isElement = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE;
const tagOf = (el: Element) => el.localName.toLowerCase();
const childElements = (el: Element) => Array.from(el.children);
const all = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll(selector));

/** Read agent-written form HTML; what is outside the first `<form>` is ignored when there is one. */
export function parseHtmlForm(html: string): HtmlForm {
	const doc = new DOMParser().parseFromString(html, "text/html");
	return new FormBuilder(doc.querySelector("form") ?? doc.body).build();
}

function appendSpan(spans: FormSpan[], text: string, style: FormSpanStyle | undefined): void {
	if (!text) return;
	const last = spans[spans.length - 1];
	if (last && last.style === style) last.text += text;
	else spans.push(style ? { text, style } : { text });
}

/** The non-empty parts in one line, separated by " · ". */
function joinSpans(parts: FormSpan[][]): FormSpan[] {
	const joined: FormSpan[] = [];
	for (const part of parts) {
		if (part.length === 0) continue;
		if (joined.length > 0) appendSpan(joined, " · ", undefined);
		for (const span of part) appendSpan(joined, span.text, span.style);
	}
	return joined;
}

/** Whitespace as HTML lays it out: runs become one space, none beside a hard break, the ends trimmed. */
function normalizeSpans(spans: FormSpan[]): FormSpan[] {
	const out: FormSpan[] = [];
	for (const span of spans) appendSpan(out, span.text.replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n"), span.style);
	const first = out[0];
	if (first) first.text = first.text.replace(/^\s+/, "");
	const last = out[out.length - 1];
	if (last) last.text = last.text.replace(/\s+$/, "");
	return out.filter((span) => span.text !== "");
}

export function spansText(spans: readonly FormSpan[]): string {
	return spans.map((span) => span.text).join("");
}

/** The group key of a radio or checkbox (one field per type and name); undefined for any other control. */
function choiceGroupKey(control: Element): string | undefined {
	const type = (control.getAttribute("type") ?? "").toLowerCase();
	if (tagOf(control) !== "input" || (type !== "radio" && type !== "checkbox")) return undefined;
	return `${type}\0${control.getAttribute("name") ?? ""}`;
}

/** Whether a control becomes a field: hidden inputs, buttons and file pickers ask nothing. */
function isField(control: Element): boolean {
	const type = (control.getAttribute("type") ?? "").toLowerCase();
	return tagOf(control) !== "input" || (type !== "hidden" && !IGNORED_INPUTS.has(type));
}

function svgTitle(svg: Element): string {
	const label = svg.getAttribute("aria-label");
	if (label) return label.trim();
	const title = childElements(svg).find((child) => tagOf(child) === "title");
	return (title?.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** The diagram source of a Mermaid `<pre class="mermaid">` or `<pre><code class="language-mermaid">`. */
function mermaidSource(pre: Element): string | undefined {
	const only = pre.children.length === 1 ? pre.children[0] : undefined;
	const code = only && tagOf(only) === "code" ? only : undefined;
	const classes = `${pre.getAttribute("class") ?? ""} ${code?.getAttribute("class") ?? ""}`;
	return /(?:^|\s)(?:language-)?mermaid(?:\s|$)/i.test(classes) ? (pre.textContent ?? "").trim() : undefined;
}

/** A `yes`/`no` label attribute, whitespace collapsed; undefined when absent or blank. */
function sideLabel(el: Element, name: "yes" | "no"): string | undefined {
	return el.getAttribute(name)?.replace(/\s+/g, " ").trim() || undefined;
}

/** A placeholder is one hint line: its line breaks become single spaces. */
function placeholderAttr(control: Element): string {
	return (control.getAttribute("placeholder") ?? "").replace(/[^\S\n]*\r?\n\s*/g, " ");
}

function numberAttr(el: Element, name: string): number | undefined {
	const raw = el.getAttribute(name);
	if (raw === null || raw.trim() === "") return undefined;
	const value = Number(raw);
	return Number.isFinite(value) ? value : undefined;
}

class FormBuilder {
	private readonly sections: FormSection[] = [];
	private readonly fields: FormField[] = [];
	private readonly hidden: [string, string][] = [];
	private readonly cards: SwipeCard[] = [];
	/** Inside a `<card>`: content only, no controls and no sections. */
	private inCard = false;
	/** Radio and checkbox groups by `type\0name`, with the run of options their last option went into. */
	private readonly groups = new Map<string, { field: ChoiceField; run: OptionRun }>();
	/** `<label for>` by the id of the control it names. */
	private readonly labelFor = new Map<string, Element>();
	private section: FormSection = { title: [], blocks: [], fieldset: false };
	private inline: FormSpan[] = [];
	private fieldsetDepth = 0;

	constructor(private readonly root: Element) {
		this.sections.push(this.section);
	}

	build(): HtmlForm {
		const ids = new Set<string>();
		for (const control of all(this.root, CONTROLS)) if (control.id) ids.add(control.id);
		for (const label of all(this.root, "label")) {
			const target = label.getAttribute("for");
			if (target && ids.has(target) && !this.labelFor.has(target)) this.labelFor.set(target, label);
		}
		this.children(this.root, undefined);
		this.flush(false);
		for (const field of this.fields) {
			if (field.kind !== "choice" || field.select || field.options.length < 2) continue;
			field.other = !field.options.some((option) => /^\s*other\b/i.test(spansText(option.label)));
		}
		return {
			sections: this.sections.filter((s) => s.blocks.length > 0 || s.title.length > 0),
			fields: this.fields,
			hidden: this.hidden,
			cards: this.cards,
		};
	}

	private children(node: Node, style: FormSpanStyle | undefined): void {
		for (const child of Array.from(node.childNodes)) this.walk(child, style);
	}

	private walk(node: Node, style: FormSpanStyle | undefined): void {
		if (isText(node)) {
			appendSpan(this.inline, node.data, style);
			return;
		}
		if (!isElement(node)) return;
		const tag = tagOf(node);
		if (SKIPPED.has(tag)) return;
		switch (tag) {
			case "br":
				appendSpan(this.inline, "\n", undefined);
				return;
			case "hr":
				this.flush(false);
				return;
			case "input":
			case "select":
			case "textarea":
				this.control(node, undefined);
				return;
			case "label":
				this.label(node, style);
				return;
			case "fieldset":
				// A card has no sections: its fieldset is a plain block.
				if (this.inCard) break;
				this.fieldset(node);
				return;
			case "booldeck":
				if (!this.inCard) this.deck(node);
				return;
			case "card":
				// A card inside a card is a card of its deck on its own (`deck` takes every card in it), not part of this one.
				if (this.inCard) return;
				break;
			case "legend":
				this.flush(false);
				this.children(node, style);
				this.flush(true);
				return;
			case "ul":
			case "ol":
				this.list(node, tag === "ol");
				return;
			case "pre": {
				this.flush(false);
				const source = mermaidSource(node);
				this.section.blocks.push(
					source === undefined
						? { kind: "pre", text: (node.textContent ?? "").replace(/^\n/, "").trimEnd() }
						: { kind: "mermaid", source },
				);
				return;
			}
			case "table":
				this.table(node);
				return;
			case "img": {
				const src = node.getAttribute("src")?.trim();
				if (!src) return;
				this.flush(false);
				this.section.blocks.push({ kind: "image", src, alt: (node.getAttribute("alt") ?? "").trim() });
				return;
			}
			case "svg":
				this.flush(false);
				this.section.blocks.push({ kind: "svg", markup: node.outerHTML, alt: svgTitle(node) });
				return;
		}
		if (HEADING.has(tag) || BLOCK.has(tag) || tag === "fieldset") {
			this.flush(false);
			this.children(node, style);
			this.flush(HEADING.has(tag));
			return;
		}
		this.children(node, STYLE_OF[tag] ?? style);
	}

	/** A `<booldeck>`: each `<card>` in it becomes a `SwipeCard`; anything else in it is dropped. */
	private deck(deck: Element): void {
		this.flush(false);
		const yes = sideLabel(deck, "yes") ?? "Yes";
		const no = sideLabel(deck, "no") ?? "No";
		const outer = this.section;
		this.inCard = true;
		for (const card of all(deck, "card")) {
			this.section = { title: [], blocks: [], fieldset: false };
			this.children(card, undefined);
			this.flush(false);
			this.cards.push({
				name: card.getAttribute("name") ?? "",
				blocks: this.section.blocks,
				yes: sideLabel(card, "yes") ?? yes,
				no: sideLabel(card, "no") ?? no,
			});
		}
		this.inCard = false;
		this.section = outer;
	}

	private flush(heading: boolean): void {
		const spans = normalizeSpans(this.inline);
		this.inline = [];
		if (spans.length > 0) this.section.blocks.push({ kind: "text", spans, heading });
	}

	/** The inline text of `el`, its controls left out (their label is the text around them). */
	private spansOf(el: Element): FormSpan[] {
		const spans: FormSpan[] = [];
		const visit = (node: Node, style: FormSpanStyle | undefined): void => {
			if (isText(node)) {
				appendSpan(spans, node.data, style);
				return;
			}
			if (!isElement(node)) return;
			const tag = tagOf(node);
			if (SKIPPED.has(tag) || tag === "input" || tag === "select" || tag === "textarea" || tag === "svg") return;
			if (tag === "br") {
				appendSpan(spans, "\n", undefined);
				return;
			}
			if (tag === "img") {
				appendSpan(spans, node.getAttribute("alt") ?? "", style);
				return;
			}
			if (BLOCK.has(tag) || HEADING.has(tag)) appendSpan(spans, " ", undefined);
			for (const child of Array.from(node.childNodes)) visit(child, STYLE_OF[tag] ?? style);
		};
		for (const child of Array.from(el.childNodes)) visit(child, undefined);
		return normalizeSpans(spans);
	}

	private label(label: Element, style: FormSpanStyle | undefined): void {
		const controls = all(label, CONTROLS);
		if (controls.length === 0) {
			// A `<label for>` that names a control is that control's label, drawn with it.
			const target = label.getAttribute("for");
			if (target && this.labelFor.get(target) === label) return;
			this.children(label, style);
			return;
		}
		this.flush(false);
		const spans = this.spansOf(label);
		for (const control of controls) this.control(control, spans);
	}

	private fieldset(fieldset: Element): void {
		this.flush(false);
		const legend = childElements(fieldset).find((child) => tagOf(child) === "legend");
		// A nested fieldset stays in the outer section; its legend is a heading there.
		if (this.fieldsetDepth > 0) {
			if (legend) this.walk(legend, undefined);
		} else this.startSection(legend ? this.spansOf(legend) : [], true);
		this.fieldsetDepth++;
		for (const child of Array.from(fieldset.childNodes)) if (child !== legend) this.walk(child, undefined);
		this.flush(false);
		this.fieldsetDepth--;
		if (this.fieldsetDepth === 0) this.startSection([], false);
	}

	private startSection(title: FormSpan[], fieldset: boolean): void {
		if (this.section.blocks.length === 0 && this.section.title.length === 0) {
			this.section.title = title;
			this.section.fieldset = fieldset;
			return;
		}
		this.section = { title, blocks: [], fieldset };
		this.sections.push(this.section);
	}

	private list(list: Element, ordered: boolean): void {
		this.flush(false);
		// A list of controls is layout, not content.
		if (list.querySelector(CONTROLS)) {
			this.children(list, undefined);
			this.flush(false);
			return;
		}
		const items = childElements(list)
			.filter((child) => tagOf(child) === "li")
			.map((item) => this.spansOf(item))
			.filter((spans) => spans.length > 0);
		if (items.length > 0) this.section.blocks.push({ kind: "list", items, ordered });
	}

	private table(table: Element): void {
		this.flush(false);
		const rows = all(table, "tr").filter((row) => row.closest("table") === table);
		const cellsOf = (row: Element) => childElements(row).filter((cell) => ["td", "th"].includes(tagOf(cell)));
		if (!table.querySelector(CONTROLS)) {
			const cells = rows.map((row) => cellsOf(row).map((cell) => this.spansOf(cell)));
			let headerRows = 0;
			while (
				headerRows < rows.length &&
				(rows[headerRows].closest("thead") !== null || cellsOf(rows[headerRows]).every((c) => tagOf(c) === "th"))
			)
				headerRows++;
			if (cells.some((row) => row.length > 0)) this.section.blocks.push({ kind: "table", rows: cells, headerRows });
			return;
		}
		// A table of controls. In a decision matrix (a group's options side by side in one row) each row's text is a line, and
		// a control with no label of its own takes its column's header. A group spread down a column, one option per row, is
		// a list of options instead: a shared header cannot tell them apart, so each is labelled by its row's text.
		const rowKeys = rows.map((row) =>
			cellsOf(row).flatMap((cell) => all(cell, CONTROLS).filter(isField).map(choiceGroupKey)),
		);
		// A merged cell moves the cells after it out of their rows and columns: neither a row's text nor a column header can
		// then label one option, so a table with a rowspan or colspan other than 1 keeps the matrix rules.
		const merged = rows.some((row) =>
			cellsOf(row).some((cell) =>
				["rowspan", "colspan"].some((name) => {
					const span = Number.parseInt(cell.getAttribute(name) ?? "1", 10);
					return !Number.isNaN(span) && span !== 1;
				}),
			),
		);
		const hasText = rows.map((row) =>
			cellsOf(row).some((cell) => !cell.querySelector(CONTROLS) && this.spansOf(cell).length > 0),
		);
		// A group lists its options by row when at least two of its rows have text; with fewer, a lone text cell is more
		// likely a question spanning the rows, and the group keeps the matrix rules.
		const isRowOption = (key: string | undefined): key is string =>
			!merged &&
			key !== undefined &&
			rowKeys.every((keys) => keys.indexOf(key) === keys.lastIndexOf(key)) &&
			rowKeys.filter((keys, at) => hasText[at] && keys.includes(key)).length > 1;
		let header: FormSpan[][] = [];
		for (const [index, row] of rows.entries()) {
			const cells = cellsOf(row);
			if (cells.every((cell) => tagOf(cell) === "th") && !row.querySelector(CONTROLS)) {
				header = cells.map((cell) => this.spansOf(cell));
				continue;
			}
			const plain = cells.filter((cell) => !cell.querySelector(CONTROLS)).map((cell) => this.spansOf(cell));
			const text = joinSpans(plain);
			const cellTexts = plain.map(spansText);
			const keys = rowKeys[index];
			// A row that holds only row options adds no line of its own: its text joins their labels. A card drops its
			// controls, so its rows stay text.
			const optionRow = !this.inCard && hasText[index] && keys.length > 0 && keys.every(isRowOption);
			if (text.length > 0 && !optionRow) this.section.blocks.push({ kind: "text", spans: text, heading: false });
			// A column header captions a row option group where its first option shows, when several groups share that row,
			// or when no text or legend before the table asks the question.
			const asked = this.section.blocks.at(-1)?.kind === "text" || this.section.title.length > 0;
			const captioned = !this.inCard && (new Set(keys.filter(isRowOption)).size > 1 || !asked);
			cells.forEach((cell, column) => {
				for (const control of all(cell, CONTROLS)) {
					const key = choiceGroupKey(control);
					const own = control.closest("label");
					const spans = own && cell.contains(own) ? this.spansOf(own) : this.spansOf(cell);
					let label = spans.length > 0 ? spans : (header[column] ?? []);
					if (optionRow) {
						// The option's own label comes first, unless one of the row's cells already reads the same.
						const named = spans.length > 0 ? spans : this.detachedLabel(control);
						label = joinSpans([cellTexts.includes(spansText(named)) ? [] : named, text]);
					} else if (spans.length === 0 && isRowOption(key)) {
						// A row option beside other controls takes its own label, else its row's text; a row without text
						// ("Other: <input>") lends it the text beside its other controls, else it keeps the column header.
						const named = this.detachedLabel(control);
						const rowLabel =
							named.length > 0
								? named
								: text.length > 0
									? text
									: joinSpans(cells.map((other) => (other === cell ? [] : this.spansOf(other))));
						if (rowLabel.length > 0) label = rowLabel;
					}
					const caption = header[column];
					if (captioned && isRowOption(key) && !this.groups.has(key) && caption && caption.length > 0) {
						this.section.blocks.push({ kind: "text", spans: caption, heading: false });
					}
					this.control(control, label);
				}
			});
		}
	}

	/** The label of a control outside any wrapping `<label>`: `<label for>`, then `aria-label`, then `title`. */
	private detachedLabel(control: Element): FormSpan[] {
		const label = control.id ? this.labelFor.get(control.id) : undefined;
		if (label) return this.spansOf(label);
		const text = control.getAttribute("aria-label") ?? control.getAttribute("title");
		return text ? normalizeSpans([{ text }]) : [];
	}

	private control(control: Element, wrapping: FormSpan[] | undefined): void {
		this.flush(false);
		// A card asks yes or no: a control in it is dropped.
		if (this.inCard) return;
		const label = wrapping && wrapping.length > 0 ? wrapping : this.detachedLabel(control);
		const name = control.getAttribute("name") ?? "";
		const required = control.hasAttribute("required");
		const tag = tagOf(control);
		if (tag === "select") {
			const multi = control.hasAttribute("multiple");
			const options: ChoiceOption[] = all(control, "option").map((option) => {
				const text = (option.textContent ?? "").replace(/\s+/g, " ").trim();
				return {
					value: option.getAttribute("value") ?? text,
					label: [{ text }],
					checked: option.hasAttribute("selected"),
					disabled: option.hasAttribute("disabled"),
				};
			});
			// A single select always has a choice: the first enabled option unless one is marked.
			if (!multi && !options.some((o) => o.checked)) {
				const first = options.find((o) => !o.disabled);
				if (first) first.checked = true;
			}
			this.addField({ kind: "choice", name, multi, select: true, other: false, label, options, required });
			return;
		}
		if (tag === "textarea") {
			this.addField({
				kind: "text",
				name,
				type: "textarea",
				multiline: true,
				label: label.length > 0 ? label : nameLabel(name),
				value: (control.textContent ?? "").replace(/^\r?\n/, ""),
				placeholder: placeholderAttr(control),
				required,
				minLength: numberAttr(control, "minlength"),
				maxLength: numberAttr(control, "maxlength"),
				rows: numberAttr(control, "rows") ?? 4,
			});
			return;
		}
		const type = (control.getAttribute("type") ?? "text").toLowerCase();
		const value = control.getAttribute("value");
		if (!isField(control)) {
			if (type === "hidden" && name) this.hidden.push([name, value ?? ""]);
			return;
		}
		if (type === "radio" || type === "checkbox") {
			const option: ChoiceOption = {
				value: value ?? "on",
				label: label.length > 0 ? label : [{ text: value ?? name }],
				checked: control.hasAttribute("checked"),
				disabled: control.hasAttribute("disabled"),
			};
			const key = `${type}\0${name}`;
			const group = this.groups.get(key);
			if (group) {
				group.field.options.push(option);
				group.field.required ||= required;
				const at = group.field.options.length - 1;
				// Text between two options of a group (an option's description, a row of a table) stays between them.
				if (this.section.blocks.at(-1) === group.run) group.run.options.push(at);
				else {
					group.run = { kind: "options", field: group.field, options: [at] };
					this.section.blocks.push(group.run);
				}
				return;
			}
			const field: ChoiceField = {
				kind: "choice",
				name,
				multi: type === "checkbox",
				select: false,
				other: false,
				label: [],
				options: [option],
				required,
			};
			this.groups.set(key, { field, run: this.addField(field) });
			return;
		}
		this.addField({
			kind: "text",
			name,
			type,
			multiline: false,
			label: label.length > 0 ? label : nameLabel(name),
			value: value ?? "",
			placeholder: placeholderAttr(control),
			required,
			min: numberAttr(control, "min"),
			max: numberAttr(control, "max"),
			pattern: control.getAttribute("pattern") ?? undefined,
			minLength: numberAttr(control, "minlength"),
			maxLength: numberAttr(control, "maxlength"),
			rows: 1,
		});
	}

	private addField(field: FormField): OptionRun {
		this.fields.push(field);
		const block: OptionRun = {
			kind: "field",
			field,
			options: field.kind === "choice" ? field.options.map((_, i) => i) : [],
		};
		this.section.blocks.push(block);
		return block;
	}
}

/** The last resort for a label: the control's name, `sentry_dsn` → `sentry dsn`. */
function nameLabel(name: string): FormSpan[] {
	return name ? [{ text: name.replace(/[_-]+/g, " ") }] : [];
}

/** Whether a choice submits an array (a checkbox group, a multiple select) rather than one value. */
export function isArrayChoice(field: ChoiceField): boolean {
	return field.multi && field.options.length > 1;
}

/**
 * The question each field answers, as omp words it: its own label, else the text right before it (`<p>Which database?</p>`
 * over a radio group), else its section's title, else a lone option's label (one checkbox), else its name.
 */
export function fieldQuestions(form: HtmlForm): Map<FormField, string> {
	const questions = new Map<FormField, string>();
	const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
	for (const section of form.sections) {
		const title = spansText(section.title);
		let caption = "";
		for (const block of section.blocks) {
			if (block.kind === "options") continue;
			if (block.kind === "field") {
				const field = block.field;
				const lone = field.kind === "choice" && field.options.length === 1 ? spansText(field.options[0].label) : "";
				questions.set(field, oneLine(spansText(field.label) || caption || title || lone || field.name));
				caption = "";
				continue;
			}
			caption = block.kind === "text" ? spansText(block.spans) : "";
		}
	}
	return questions;
}

/** The block a card asks its question with: its first text block, or -1. */
export function cardTitle(card: SwipeCard): number {
	return card.blocks.findIndex((block) => block.kind === "text");
}

/** The question a card asks, as omp words it: its first text block, else its first picture's alt text, else its name. */
export function cardQuestion(card: SwipeCard): string {
	const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
	const title = card.blocks[cardTitle(card)];
	if (title?.kind === "text") return oneLine(spansText(title.spans));
	for (const block of card.blocks) {
		if ((block.kind === "image" || block.kind === "svg") && block.alt) return oneLine(block.alt);
	}
	return card.name;
}

/**
 * What a choice submits, given the options checked and the text typed in its "Other": the text stands in for a radio's
 * value, or joins a checkbox group's array. Undefined when it submits nothing; blank Other text is no answer.
 */
export function choiceValue(field: ChoiceField, checked: ReadonlySet<number>, other = ""): HtmlFormValue | undefined {
	const typed = field.other ? other.trim() : "";
	const values = field.options.flatMap((option, i) => (checked.has(i) && !option.disabled ? [option.value] : []));
	if (isArrayChoice(field)) return typed ? [...values, typed] : values;
	return typed || values[0];
}

/** What a text field submits: a number for a numeric `number`/`range` entry, else the text. */
export function textValue(field: TextField, text: string): HtmlFormValue {
	if ((field.type === "number" || field.type === "range") && text.trim() !== "") {
		const number = Number(text);
		if (Number.isFinite(number)) return number;
	}
	return text;
}

/** Why omp would refuse `value` for `field` (its rules on submit), or null when it takes it. */
export type FieldProblem =
	| { kind: "required" | "selectOne" | "number" | "email" | "url" }
	| { kind: "min" | "max" | "minLength" | "maxLength"; n: number }
	| { kind: "pattern"; pattern: string };

export function fieldProblem(field: FormField, value: HtmlFormValue | undefined): FieldProblem | null {
	if (field.kind === "choice") {
		const empty = value === undefined || (Array.isArray(value) && value.length === 0);
		if (!field.required || !empty) return null;
		return { kind: isArrayChoice(field) ? "selectOne" : "required" };
	}
	const text = value === undefined ? "" : String(value);
	if (text.trim() === "") return field.required ? { kind: "required" } : null;
	if (field.type === "number" || field.type === "range") {
		const number = Number(text);
		if (!Number.isFinite(number)) return { kind: "number" };
		if (field.min !== undefined && number < field.min) return { kind: "min", n: field.min };
		if (field.max !== undefined && number > field.max) return { kind: "max", n: field.max };
	}
	if (field.minLength !== undefined && text.length < field.minLength) return { kind: "minLength", n: field.minLength };
	if (field.maxLength !== undefined && text.length > field.maxLength) return { kind: "maxLength", n: field.maxLength };
	if (field.type === "email" && !/^[^\s@]+@[^\s@]+$/.test(text)) return { kind: "email" };
	if (field.type === "url" && !URL.canParse(text)) return { kind: "url" };
	if (field.pattern && compilePattern(field.pattern)?.test(text) === false)
		return { kind: "pattern", pattern: field.pattern };
	return null;
}

/** `pattern` anchored as HTML anchors it; undefined for a pattern that is not valid (omp then ignores it). */
function compilePattern(pattern: string): RegExp | undefined {
	try {
		return new RegExp(`^(?:${pattern})$`, "v");
	} catch {
		return undefined;
	}
}
