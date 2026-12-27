import { createContext } from "react";
import "../i18n/later.ts";
import { t } from "../i18n/index.ts";
import { useApp } from "../store/app.ts";
import { openBig } from "../store/big.ts";
import { isMarkdownPath, openMdEditor } from "../store/md-editor.ts";
import { type FolderScope, folder } from "./folder-api.ts";

/**
 * File links in rendered Markdown. A conversation's messages, the Files tab and the Markdown editor's preview each say,
 * through `MdOpenContext`, which conversation they are of and which folder their relative paths start from.
 * Paths are only ever named to the server relative to the conversation's folder,
 * which resolves them inside it and refuses the rest (`server/folder.ts`): nothing here widens what can be read.
 */

export interface MdOpen {
	scope: FolderScope;
	/** The conversation's key (`lib/chat-key.ts`): the editor is kept for it. */
	chatKey: string;
	/** The folder relative links start from, relative to the conversation's ("" is that folder itself). */
	base: string;
	/**
	 * The text gives its headings GitHub's ids (`lib/slug.ts`), so a link to a section of it (`#install`) scrolls there: the
	 * Markdown editor's preview. A conversation's text has none, and shows such a link as text.
	 */
	sections?: boolean;
	/** The conversation's folder, absolute, when it is known: a tool card names a file in it relative to it. */
	cwd?: string;
}

export const MdOpenContext = createContext<MdOpen | null>(null);

/**
 * A path a link names: relative to the conversation's folder, or absolute (resolved against the folder when it is known);
 * `section` is the fragment it names in that file (`guide.md#install`), decoded, when it has one.
 */
export type LinkedPath = { kind: "relative" | "absolute"; path: string; section?: string; directory?: true };

/** `a/b/../c/./d` as `a/c/d`; null when it climbs out of where it starts. */
function normalize(parts: string[]): string | null {
	const out: string[] = [];
	for (const part of parts) {
		if (part === "" || part === ".") continue;
		if (part === "..") {
			if (out.length === 0) return null;
			out.pop();
		} else out.push(part);
	}
	return out.length > 0 ? out.join("/") : null;
}

/** A Windows path from its drive (`C:\proj\README.md`, `C:/proj/README.md`), as omp on Windows writes a file it edited. */
const DRIVE = /^[A-Za-z]:[\\/]/;

/**
 * The file a link's address names, or null when it names none: a web or other address, an anchor, a path that climbs out
 * of the folder. `base` is the folder relative paths start from. A query and a `:line[:column]` suffix (as agents write
 * paths) are dropped; a fragment is kept as the section it names.
 */
export function linkedPath(href: string | undefined, base: string): LinkedPath | null {
	if (!href) return null;
	let raw = href.trim();
	if (/^file:\/\/(?:localhost)?\//i.test(raw)) {
		raw = raw.replace(/^file:\/\/(?:localhost)?/i, "");
		// `file:///C:/proj/x.md` names `C:/proj/x.md` (#345).
		if (/^\/[A-Za-z]:\//.test(raw)) raw = raw.slice(1);
	} else if (DRIVE.test(raw)) {
		// Not an address with the scheme `C:`; its `\` are Windows's separators (#345).
		raw = raw.replace(/\\/g, "/");
	} else if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("//") || raw.startsWith("#")) return null;
	const hash = raw.indexOf("#");
	const fragment = hash < 0 ? "" : raw.slice(hash + 1);
	raw = raw.replace(/[?#].*$/, "").replace(/:\d+(?::\d+)?$/, "");
	try {
		raw = decodeURIComponent(raw);
	} catch {
		return null;
	}
	if (raw === "" || raw.startsWith("~") || raw.startsWith("//") || raw.includes("\\") || raw.includes("\0"))
		return null;
	// A fragment that does not decode names no section: the file still opens, at its top.
	let named = "";
	try {
		named = decodeURIComponent(fragment);
	} catch {
		// Left unnamed.
	}
	const absolute = raw.startsWith("/") || DRIVE.test(raw);
	const path = absolute ? raw : normalize([...base.split("/"), ...raw.split("/")]);
	if (path === null) return null;
	const linked: LinkedPath = { kind: absolute ? "absolute" : "relative", path };
	if (named) linked.section = named;
	if (raw.endsWith("/")) linked.directory = true;
	return linked;
}

/** The Markdown file a link names (see `linkedPath`), or null. */
export function linkedMarkdown(href: string | undefined, base: string): LinkedPath | null {
	const linked = linkedPath(href, base);
	return linked && !linked.directory && isMarkdownPath(linked.path) ? linked : null;
}

/**
 * The file of the folder an image of a Markdown file names by a relative path, or null. Only a relative path: the page
 * fetches it from the conversation's folder (`GET /api/folder/raw`, which serves images only, from inside the folder),
 * never from elsewhere.
 */
export function linkedImage(src: string | undefined, base: string): string | null {
	if (src?.trim().toLowerCase().startsWith("file:")) return null;
	const linked = linkedPath(src, base);
	return linked?.kind === "relative" ? linked.path : null;
}

/**
 * `abs` relative to the folder `root`, or null when it is not in it. A Windows root (`C:\proj`, the server's `realpath` on
 * Windows) is compared with `/` for `\` and without case, as Windows names files (#345).
 */
export function insideRoot(abs: string, root: string): string | null {
	const windows = DRIVE.test(root);
	const path = windows ? abs.replace(/\\/g, "/") : abs;
	const top = (windows ? root.replace(/\\/g, "/") : root).replace(/\/+$/, "");
	const head = path.slice(0, top.length + 1);
	if (windows ? head.toLowerCase() !== `${top.toLowerCase()}/` : head !== `${top}/`) return null;
	return normalize(path.slice(top.length + 1).split("/"));
}

/** The conversation's folder as the server resolved it: asked for once per conversation, when an absolute path needs it. */
const roots = new Map<string, Promise<string>>();

function rootOf(open: MdOpen): Promise<string> {
	let root = roots.get(open.chatKey);
	if (!root) {
		root = folder.list(open.scope, "", false, false).then((listing) => listing.root);
		root.catch(() => roots.delete(open.chatKey));
		roots.set(open.chatKey, root);
	}
	return root;
}

/**
 * Resolve an absolute path against the server's root before choosing any action. Never navigate to a raw path or
 * launch a program from a message. App bundles are folders: select one in Finder, or show its contents remotely.
 */
export async function openLinked(
	open: MdOpen,
	linked: LinkedPath,
	from: Element | null,
	onError: (message: string) => void,
): Promise<void> {
	try {
		const path = linked.kind === "absolute" ? insideRoot(linked.path, await rootOf(open)) : linked.path;
		if (path === null) {
			onError(t("chat.mdOpenOutside", { path: linked.path }));
			return;
		}
		const app = /\.app$/i.test(path);
		if (app || linked.directory) {
			const meta = useApp.getState().meta;
			if (meta?.local && meta.capabilities?.openFiles) {
				if (app) await folder.open(open.scope, path, true);
				else await folder.openDir(open.scope, path);
			} else {
				openBig(open.chatKey, { kind: "folder", path }, from);
			}
		} else if (isMarkdownPath(path)) {
			openMdEditor(open.chatKey, path, from, linked.section);
		} else if (/\.(?:zip|7z|rar|tar|tgz|gz|bz2|xz|dmg)$/i.test(path)) {
			const { saveFolderFile } = await import("./save-folder-file.ts");
			await saveFolderFile(open.scope, path);
		} else {
			openBig(open.chatKey, { kind: "file", path }, from);
		}
	} catch (e) {
		onError(e instanceof Error ? e.message : String(e));
	}
}
