import type { Element, Root as HastRoot } from "hast";
import { Check, Copy } from "lucide-react";
import type { Root as MdastRoot } from "mdast";
import {
	Children,
	createContext,
	createElement,
	Fragment,
	isValidElement,
	memo,
	type ReactNode,
	useContext,
	useEffect,
	useRef,
	useState,
} from "react";
import ReactMarkdown, { type Components, defaultUrlTransform, type UrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import "../i18n/later.ts";
import { useT } from "../i18n/index.ts";
import { useCopy } from "../lib/clipboard.ts";
import { hastText } from "../lib/hast-text.ts";
import { highlight, highlighted } from "../lib/highlight.ts";
import { isAllowedImageSrc } from "../lib/image-src.ts";
import { linkTarget } from "../lib/link-target.ts";
import { useOnBeat } from "../lib/live-motion.ts";
import { type Nesting, nestsTooDeep, scanNesting } from "../lib/markdown-depth.ts";
import { linkedMarkdown, linkedPath, MdOpenContext, openLinked } from "../lib/md-open.ts";
import { useScrolls } from "../lib/scrolls.ts";
import { findSection } from "../lib/slug.ts";
import { useApp } from "../store/app.ts";
import { isMarkdownPath } from "../store/md-editor.ts";
import { type Block, type Blocks, type Group, splitBlocks } from "./markdown-blocks.ts";

/** Longer blocks are left plain: tokenising them is slow and the HTML would be thousands of elements. */
const MAX_HIGHLIGHT_CHARS = 60_000;

export function CopyButton({ text, label }: { text: string; label?: string }) {
	const t = useT();
	const { done, copy } = useCopy();
	label ??= t("common.copy");
	return (
		<button
			type="button"
			aria-label={label}
			title={label}
			className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted hover:bg-hover hover:text-fg"
			onClick={() => copy(text)}
		>
			{done ? <Check size={14} /> : <Copy size={14} />}
		</button>
	);
}

export const CodeBlock = memo(function CodeBlock({ code, lang }: { code: string; lang: string }) {
	const t = useT();
	const language = lang || "text";
	// The last block highlighted, with the code it was for: a block that has grown since (it is streaming) shows its
	// current text until it is highlighted again, never the old colours of text that is gone.
	const [done, setDone] = useState<{ code: string; language: string; html: string } | null>(null);
	const html = highlighted(code, language) ?? (done?.code === code && done.language === language ? done.html : null);
	useEffect(() => {
		if (html !== null || code.length > MAX_HIGHLIGHT_CHARS) return;
		let alive = true;
		const timer = setTimeout(() => {
			void highlight(code, language).then((h) => alive && h !== null && setDone({ code, language, html: h }));
		}, 120);
		return () => {
			alive = false;
			clearTimeout(timer);
		};
	}, [code, language, html]);
	return (
		<div className="group/code my-3 overflow-hidden rounded-xl border border-border bg-code">
			<div className="flex items-center justify-between border-b border-border px-3 py-1 text-xs text-faint">
				<span className="font-mono">{language}</span>
				<CopyButton text={code} label={t("chat.copyCode")} />
			</div>
			{html ? (
				<div
					className="overflow-x-auto p-3 text-xs leading-relaxed [&_pre]:font-mono"
					// biome-ignore lint/security/noDangerouslySetInnerHtml: shiki escapes the code it highlights
					dangerouslySetInnerHTML={{ __html: html }}
				/>
			) : (
				<pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">{code}</pre>
			)}
		</div>
	);
});

/** Scroll to the footnote (or back to its reference) `id` names, within the message the button is in. */
function scrollToNote(from: HTMLElement, id: string): void {
	const root = from.closest(".prose-omp");
	const note = root ? [...root.querySelectorAll<HTMLElement>("[id]")].find((el) => el.id === id) : undefined;
	if (note) arriveAt(note, "center");
}

/** Scroll to `el`; keyboard and screen reader users arrive where the page does. */
function arriveAt(el: HTMLElement, block: ScrollLogicalPosition): void {
	el.scrollIntoView({ block });
	el.tabIndex = -1;
	el.focus({ preventScroll: true });
}

/** Scroll to the heading a section link's `fragment` names (`lib/slug.ts`), within the text the button is in. */
function scrollToSection(from: HTMLElement, fragment: string): void {
	const root = from.closest(".prose-omp");
	const heading = root ? findSection(root, fragment) : null;
	if (heading) arriveAt(heading, "start");
}

/**
 * A link of the text. One that opens somewhere else (a web or mail address) opens in a window of its own. A footnote
 * reference scrolls within the message, and so does a link to a section (`#install`) in a text whose headings have ids (the
 * Markdown editor's preview: `MdOpen.sections`). A file in a conversation opens through the folder API, never as an
 * address in a second window. In the modal editor itself only Markdown files replace the document being edited.
 */
function MarkdownLink({
	href,
	id,
	label,
	describedBy,
	children,
}: {
	href?: string;
	id?: string;
	label?: string;
	describedBy?: string;
	children?: ReactNode;
}) {
	const t = useT();
	const md = useContext(MdOpenContext);
	const target = linkTarget(href);
	if (target.kind === "open") {
		return (
			<a href={target.href} id={id} target="_blank" rel="noreferrer noopener">
				{children}
			</a>
		);
	}
	if (target.kind === "anchor") {
		return (
			<button
				type="button"
				id={id}
				aria-label={label}
				aria-describedby={describedBy}
				className="md-anchor"
				data-testid="md-anchor"
				onClick={(e) => scrollToNote(e.currentTarget, target.id)}
			>
				{children}
			</button>
		);
	}
	if (target.kind === "section" && md?.sections) {
		return (
			<button
				type="button"
				id={id}
				className="md-anchor"
				data-testid="md-section-link"
				onClick={(e) => scrollToSection(e.currentTarget, target.fragment)}
			>
				{children}
			</button>
		);
	}
	const linked = md ? (md.sections ? linkedMarkdown : linkedPath)(href, md.base) : null;
	if (md && linked) {
		const markdown = !linked.directory && isMarkdownPath(linked.path);
		return (
			<button
				type="button"
				id={id}
				className={markdown ? "md-anchor" : "md-file"}
				title={markdown ? t("chat.mdOpenLink", { path: linked.path }) : linked.path}
				data-testid={markdown ? "md-open-link" : "md-file-link"}
				data-path={linked.path}
				onClick={(e) =>
					void openLinked(md, linked, e.currentTarget, (message) => useApp.getState().toast("error", message))
				}
			>
				{children}
			</button>
		);
	}
	// A path is kept as a hint to what the text points at, not as an address.
	return href ? (
		<span id={id} className="md-ref" title={href}>
			{children}
		</span>
	) : (
		<span id={id}>{children}</span>
	);
}

/** The text of the task list item a box is in: what names the box (`TaskBox`). */
const TaskContext = createContext<string | null>(null);

/** Not the text of a task: a nested list's items are tasks of their own. */
const NOT_THE_TASK = ["ul", "ol"] as const;

/**
 * A task list's box (GFM draws a bare checkbox, which a screen reader reads as "checkbox, checked"): named by its task's
 * text, as a `<label>` around the item would name it; by what it marks when the item has no text.
 */
function TaskBox({ checked }: { checked: boolean }) {
	const t = useT();
	const task = useContext(TaskContext);
	return (
		<input
			type="checkbox"
			checked={checked}
			disabled
			readOnly
			aria-label={task || (checked ? t("chat.mdTaskDone") : t("chat.mdTaskOpen"))}
		/>
	);
}

/**
 * A table wider than the column scrolls sideways (`.prose-omp table`); while it does it is a stop of the Tab key, named, so
 * the keyboard can reach and scroll it in Safari and the macOS app, which do not make a scroller focusable on their own.
 */
function ScrollTable({ children }: { children?: ReactNode }) {
	const t = useT();
	const [ref, scrolls] = useScrolls<HTMLTableElement>();
	return (
		<table ref={ref} tabIndex={scrolls ? 0 : undefined} aria-label={scrolls ? t("chat.tableScrolls") : undefined}>
			{children}
		</table>
	);
}

/** How the conversation's Markdown draws its elements: the Markdown editor's preview draws a file with the same ones. */
export const markdownComponents: Components = {
	pre: ({ children }) => <>{children}</>,
	table: ScrollTable,
	code({ className, children }) {
		const text = String(children ?? "");
		const m = /language-([\w+#.-]+)/.exec(className ?? "");
		if (!m && !text.includes("\n")) return <code>{children}</code>;
		return <CodeBlock code={text.replace(/\n$/, "")} lang={m?.[1] ?? ""} />;
	},
	// The footnote links carry the ids they point at each other by, and their labels.
	a: ({ href, children, id, "aria-label": label, "aria-describedby": describedBy }) => (
		<MarkdownLink href={href} id={id} label={label} describedBy={describedBy}>
			{children}
		</MarkdownLink>
	),
	img: ({ src, alt }) => <MarkdownImage src={src} alt={alt} />,
	// A task's item tells its box the task's text; any other item is drawn as it is.
	li({ node, children, ...props }) {
		const classes = node?.properties.className;
		if (!Array.isArray(classes) || !classes.includes("task-list-item")) return <li {...props}>{children}</li>;
		const task = node ? hastText(node, NOT_THE_TASK).replace(/\s+/g, " ").trim() : "";
		return (
			<li {...props}>
				<TaskContext.Provider value={task}>{children}</TaskContext.Provider>
			</li>
		);
	},
	input: ({ type, checked }) => (type === "checkbox" ? <TaskBox checked={checked === true} /> : null),
};

/**
 * An <img> of the text. It is fetched the moment it renders, so a model (or a page it read) could leak data through the URL:
 * only this server's stored attachments and inline images render; any other source becomes a link.
 */
export function MarkdownImage({ src, alt }: { src?: string; alt?: string }) {
	if (isAllowedImageSrc(src, location.origin)) return <img src={src} alt={alt ?? ""} className="rounded-lg" />;
	const href = defaultUrlTransform(src ?? "");
	const label = alt || src || "";
	const target = linkTarget(href);
	return target.kind === "open" ? (
		<a href={target.href} target="_blank" rel="noreferrer noopener" title={target.href} data-testid="md-image-link">
			{label}
		</a>
	) : (
		<span>{label}</span>
	);
}

/** The image renderer checks sources itself. A local file URL or drive path reaches only MarkdownLink, never an href. */
export const urlTransform: UrlTransform = (url, key, node) => {
	if (key === "src" && node.tagName === "img") return url;
	if (key === "href" && node.tagName === "a" && /^(?:file:\/\/(?:localhost)?\/|[a-z]:[\\/])/i.test(url)) return url;
	return defaultUrlTransform(url);
};

const remarkPlugins = [remarkGfm];

/** One top-level block of the text, rendered on its own: a block whose text did not change is not rendered again. */
export const MarkdownBlock = memo(function MarkdownBlock({ text }: { text: string }) {
	return (
		<ReactMarkdown remarkPlugins={remarkPlugins} components={markdownComponents} urlTransform={urlTransform}>
			{text}
		</ReactMarkdown>
	);
});

// A long list, table or quote is rendered in two kinds of pieces (see `Group`). The last chunk renders as Markdown does,
// whatever it holds: the rest of the list, and the blocks that follow it when the next parse has not come yet. The
// element its first node makes is marked, and holds the complete chunks in front of what it was given. Each complete
// chunk renders on its own, as a list, table or quote, and only what that holds is kept. What this puts together is
// what the whole text renders, element for element.

/** Marks the first node of a text, the element that holds a group: a list or quote, a table and its body. */
function markHost() {
	return (tree: HastRoot) => {
		const host = tree.children.find((node): node is Element => node.type === "element");
		if (!host) return;
		host.properties.dataMdHost = true;
		for (const node of host.tagName === "table" ? host.children : []) {
			if (node.type === "element" && node.tagName === "tbody") node.properties.dataMdHost = true;
		}
	};
}

/** The list a chunk is, whole, renders every item as a loose list does when `loose`. A chunk read alone does not see the blank lines between the other chunks' items. */
function makeLoose() {
	return (tree: MdastRoot) => {
		const list = tree.children[0];
		if (list?.type === "list") list.spread = true;
	};
}

const markHostPlugins = [markHost];
const chunkPlugins = [remarkGfm];
const looseChunkPlugins = [remarkGfm, makeLoose];

/** What the marked element of the last chunk is given: the chunks before it, and the group's own mark on the element. */
const GroupContext = createContext<{ frozen: ReactNode[]; start?: number; task: boolean } | null>(null);

interface HostProps {
	node?: Element;
	className?: string;
	start?: number;
	children?: ReactNode;
}

type HostTag = "ul" | "ol" | "blockquote" | "tbody";

/**
 * The children react-markdown made of a list, quote or table body, to move into another element. A list or quote's
 * begin with the newline that follows the opening tag and have one after each; a table body has none (react-markdown
 * leaves out the whitespace between the elements of a table).
 */
const childrenOf = (tag: HostTag, children: ReactNode): ReactNode[] =>
	tag === "tbody" ? Children.toArray(children) : Children.toArray(children).slice(1);

/**
 * `tag` as react-markdown renders it, except the marked one of a group's last chunk, which holds the complete chunks
 * before the rest of what it held.
 */
function host(tag: HostTag) {
	return function Host({ node, className, start, children }: HostProps) {
		const group = useContext(GroupContext);
		if (!group || !node?.properties.dataMdHost) return createElement(tag, { className, start }, children);
		return createElement(
			tag,
			{ className: group.task ? "contains-task-list" : className, start: group.start },
			tag === "tbody" ? null : "\n",
			group.frozen,
			childrenOf(tag, children),
		);
	};
}

/**
 * `tag` as react-markdown renders it, except the marked one of a chunk, which renders as what it holds: its children,
 * so that the chunks add up to the children of the element they are in.
 */
function extract(tag: HostTag) {
	return function Extract({ node, className, start, children }: HostProps) {
		if (!node?.properties.dataMdHost) return createElement(tag, { className, start }, children);
		return <>{childrenOf(tag, children)}</>;
	};
}

const extractTbody = extract("tbody");

/** In a chunk of rows the table is only what its body holds. */
function ExtractTable({ node, children }: Pick<HostProps, "node" | "children">) {
	if (!node?.properties.dataMdHost) return <ScrollTable>{children}</ScrollTable>;
	return <>{Children.toArray(children).find((child) => isValidElement(child) && child.type === extractTbody)}</>;
}

const hostComponents: Components = {
	...markdownComponents,
	ul: host("ul"),
	ol: host("ol"),
	blockquote: host("blockquote"),
	table: ScrollTable,
	tbody: host("tbody"),
};

const chunkComponents: Components = {
	...markdownComponents,
	ul: extract("ul"),
	ol: extract("ol"),
	blockquote: extract("blockquote"),
	table: ExtractTable,
	tbody: extractTbody,
};

/** A complete chunk of a group, rendered on its own (with the table's head, for rows) and not again while its text is the same. */
const MarkdownChunk = memo(function MarkdownChunk({
	head,
	text,
	loose,
}: {
	head: string;
	text: string;
	loose: boolean;
}) {
	return (
		<ReactMarkdown
			remarkPlugins={loose ? looseChunkPlugins : chunkPlugins}
			rehypePlugins={markHostPlugins}
			components={chunkComponents}
			urlTransform={urlTransform}
		>
			{head + text}
		</ReactMarkdown>
	);
});

/** A long list, table or quote: the complete chunks once each, and the rest of the text as it comes. */
const MarkdownGroup = memo(function MarkdownGroup({ group }: { group: Group }) {
	const last = group.chunks.length - 1;
	const frozen = group.chunks.slice(0, last).map((chunk, i) => (
		// biome-ignore lint/suspicious/noArrayIndexKey: chunks are only ever added at the end
		<MarkdownChunk key={i} head={group.head} text={chunk} loose={group.loose} />
	));
	return (
		<GroupContext.Provider value={{ frozen, start: group.start, task: group.task }}>
			<ReactMarkdown
				remarkPlugins={group.loose ? looseChunkPlugins : chunkPlugins}
				rehypePlugins={markHostPlugins}
				components={hostComponents}
				urlTransform={urlTransform}
			>
				{group.head + group.chunks[last]}
			</ReactMarkdown>
		</GroupContext.Provider>
	);
});

/**
 * Blocks cut from one text (see `splitBlocks`), rendered as that text renders whole: react-markdown puts a newline between
 * top-level nodes, and so does this between blocks. `caret`: the live animations' intensity while this text is being
 * written, which puts a caret that breathes at its end (`.live-caret` in index.css); the blocks themselves do not render
 * again for it. The caret is a pseudo-element of the last block, a new one as blocks are added: each render puts its
 * animation on the beat of the one before (`useOnBeat`).
 */
export function MarkdownBlocks({ blocks, caret = null }: { blocks: readonly Block[]; caret?: string | null }) {
	const box = useRef<HTMLDivElement>(null);
	useOnBeat(box, caret !== null);
	return (
		<div
			ref={box}
			className={caret ? "prose-omp live-caret" : "prose-omp"}
			data-motion={caret ?? undefined}
			data-testid={caret ? "live-caret" : undefined}
		>
			{blocks.map((block, i) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: a block is identified by its place; the text only grows at the end
				<Fragment key={i}>
					{i > 0 ? "\n" : null}
					{typeof block === "string" ? <MarkdownBlock text={block} /> : <MarkdownGroup group={block} />}
				</Fragment>
			))}
		</div>
	);
}

/**
 * The text as Markdown. An answer streams in at its end: it is cut into blocks and each token renders and parses only
 * the last one, instead of everything written so far. `caret`: see `MarkdownBlocks`.
 */
export const Markdown = memo(function Markdown({ text, caret = null }: { text: string; caret?: string | null }) {
	const t = useT();
	const nesting = useRef<Nesting | undefined>(undefined);
	const last = useRef<Blocks | undefined>(undefined);
	const scanned = scanNesting(text, nesting.current);
	nesting.current = scanned;
	// Text that nests quotes or lists beyond anything written is shown as written: converting it overflows the stack,
	// and parsing it takes seconds (see `lib/markdown-depth.ts`).
	if (nestsTooDeep(scanned)) {
		return (
			<div className="prose-omp" data-testid="markdown-plain">
				<p className="text-xs text-muted">{t("chat.markdownPlain")}</p>
				<div className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">{text}</div>
			</div>
		);
	}
	const split = splitBlocks(text, last.current);
	last.current = split;
	return <MarkdownBlocks blocks={split.blocks} caret={caret} />;
});
