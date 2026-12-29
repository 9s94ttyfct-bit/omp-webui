import { mentionOf } from "@shared/folder.ts";
import { type KeyboardEvent, useEffect, useId, useMemo, useState } from "react";
import { api } from "../lib/api.ts";
import { matches } from "../lib/shortcuts.ts";
import { slashAt } from "../lib/slash.ts";
import type { SlashCommand } from "../store/live.ts";

/** What a message field completes from: omp's commands (skills, prompt templates, extension commands), and the folder `@file` reads. */
export interface CompletionSource {
	commands: SlashCommand[];
	/** Working directory for `@file` completions; none: no file completions. */
	cwd?: string;
}

export interface Suggestion {
	value: string;
	label: string;
	description?: string;
	hint?: string;
	/** The command it puts at the start of the message, and the text left without what was typed of it (`slashAt`). */
	command?: { name: string; rest: string };
}

/** The menu of commands whose names hold `q`, those that start with it first. */
function commandsMatching(q: string, commands: SlashCommand[]): SlashCommand[] {
	if (!q) return commands;
	const lower = q.toLowerCase();
	return commands
		.filter((c) => c.name.toLowerCase().includes(lower) || c.aliases?.some((a) => a.toLowerCase().startsWith(lower)))
		.sort((a, b) => Number(!a.name.toLowerCase().startsWith(lower)) - Number(!b.name.toLowerCase().startsWith(lower)));
}

/**
 * What the menu offers for `text` with the caret at `caret`: a command (or a subcommand of the one there) for a message that
 * starts with `/`, and a command for a `/name` typed anywhere else (`slashAt`), which goes to the start of the message with
 * the text around it as its arguments. With a command already at the start there is no second one: omp reads one.
 */
function commandAt(text: string, caret: number, hasCommand: boolean) {
	if ((text.startsWith("/") || text.startsWith("／")) && !text.includes("\n"))
		return text.includes(" ") ? null : { start: 0, query: text.slice(1), rest: "" };
	return hasCommand ? null : slashAt(text, caret);
}

function subcommands(text: string, commands: SlashCommand[]): Suggestion[] {
	if (!(text.startsWith("/") || text.startsWith("／")) || text.includes("\n")) return [];
	const space = text.indexOf(" ");
	if (space < 0) return [];
	const name = text.slice(1, space);
	const rest = text.slice(space + 1);
	if (rest.includes(" ")) return [];
	const cmd = commands.find((c) => c.name === name || c.aliases?.includes(name));
	return (cmd?.subcommands ?? [])
		.filter((s) => s.name.startsWith(rest))
		.map((s) => ({ value: `/${name} ${s.name} `, label: s.name, description: s.description }));
}

/** The `@path` token being typed at the end of the text, if any. */
function mentionQuery(text: string): string | null {
	const m = /(?:^|\s)@([^\s@]*)$/.exec(text);
	return m ? m[1] : null;
}

export interface Completion {
	suggestions: Suggestion[];
	/** A command name, even if none of the commands available before starting omp matches it. */
	commandQuery: boolean;
	/** The `@path` being completed (the menu lists files), or null (it lists commands). */
	mention: string | null;
	/** The highlighted entry. */
	sel: number;
	/** The list's id; its entries are `${listId}-<n>`. */
	listId: string;
	/** Close the menu for `text` (it opens again once the text changes). */
	dismiss(text: string): void;
	/**
	 * The menu's keys, for the field's `onKeyDown`: Up and Down move the highlight, Esc closes the menu, and Tab (or Enter,
	 * unless the text already is the entry) returns the entry to take. "handled": the key was the menu's; null: it was not.
	 */
	menuKey(e: KeyboardEvent<HTMLTextAreaElement>): Suggestion | "handled" | null;
}

/**
 * The command and `@file` menu of a message field: what it offers for `text` with the caret at `caret`. `hasCommand`: the
 * text starts with a command omp runs, so no second one is offered.
 */
export function useCompletion(
	text: string,
	caret: number,
	commands: SlashCommand[],
	cwd: string | undefined,
	hasCommand: boolean,
): Completion {
	const [dismissed, setDismissed] = useState<string | null>(null);
	// Escape is for this edit, not every future occurrence of the same slash.
	if (dismissed !== null && dismissed !== text) setDismissed(null);
	const [sel, setSel] = useState(0);
	const listId = useId();
	const mention = mentionQuery(text);
	const command = useMemo(
		() => (dismissed === text || mention !== null ? null : commandAt(text, caret, hasCommand)),
		[dismissed, text, mention, caret, hasCommand],
	);
	const [fileHits, setFileHits] = useState<{ q: string; files: string[] }>({ q: "", files: [] });
	useEffect(() => {
		if (mention === null || !cwd) return;
		let live = true;
		const t = setTimeout(() => {
			api
				.files(cwd, mention)
				.then((files) => live && setFileHits({ q: mention, files }))
				.catch(() => live && setFileHits({ q: mention, files: [] }));
		}, 100);
		return () => {
			live = false;
			clearTimeout(t);
		};
	}, [mention, cwd]);
	const suggestions = useMemo((): Suggestion[] => {
		if (dismissed === text) return [];
		if (mention !== null) {
			if (fileHits.q !== mention) return [];
			// The text before the `@` that is typed; the path goes in as omp reads it back, quoted where it must be (#301).
			const head = text.slice(0, text.length - mention.length - 1);
			return fileHits.files.map((f) => ({ value: `${head}${mentionOf(f)} `, label: `@${f}` }));
		}
		if (!command) return subcommands(text, commands);
		return commandsMatching(command.query, commands).map((c) => ({
			value: `/${c.name} ${command.rest}`,
			label: `/${c.name}`,
			description: c.description,
			hint: c.input?.hint,
			command: { name: c.name, rest: command.rest },
		}));
	}, [text, command, commands, dismissed, mention, fileHits]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset the highlighted suggestion whenever the list changes.
	useEffect(() => setSel(0), [suggestions.length]);
	const menuKey = (e: KeyboardEvent<HTMLTextAreaElement>): Suggestion | "handled" | null => {
		if (!suggestions.length) return null;
		if (matches("menuNext", e) || matches("menuPrev", e)) {
			e.preventDefault();
			const step = matches("menuNext", e) ? 1 : suggestions.length - 1;
			setSel((s) => (s + step) % suggestions.length);
			return "handled";
		}
		const pick = suggestions[sel];
		// Enter on unpicked full-width text is not an instruction to turn it into an executable command.
		const explicitOnly = mention === null && text[command?.start ?? 0] === "／";
		if (
			pick &&
			(matches("menuAccept", e) || (!explicitOnly && matches("send", e) && text.trim() !== pick.value.trim()))
		) {
			e.preventDefault();
			return pick;
		}
		if (matches("menuDismiss", e)) {
			e.preventDefault();
			setDismissed(text);
			return "handled";
		}
		return null;
	};
	const commandQuery = command !== null && /^(?:[A-Za-z][\w.:-]*)?$/.test(command.query);
	return { suggestions, commandQuery, mention, sel, listId, dismiss: setDismissed, menuKey };
}
