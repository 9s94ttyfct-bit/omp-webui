import { expect, test } from "bun:test";
import {
	actsOnPick,
	commandPrefix,
	isCommand,
	loadedCommands,
	loadedSlash,
	slashAt,
	slashName,
	unknownSlash,
	WEB_EQUIVALENTS,
} from "../../web/src/lib/slash.ts";
import type { SlashCommand } from "../../web/src/store/live.ts";

/**
 * omp sends a `/name` it does not know to the model as an ordinary message, which costs a turn. The composer
 * holds such a message back; what counts as unknown is decided by the live process's own command catalog.
 */

const cmd = (name: string, aliases?: string[]): SlashCommand => ({ name, source: "builtin", aliases });
const catalog = [cmd("context"), cmd("model", ["models"]), cmd("force", ["force:"]), cmd("skill:review"), cmd("retry")];

test("a command of the catalog is known by its name or an alias, whatever the case", () => {
	expect(unknownSlash("/context", catalog)).toBeNull();
	expect(unknownSlash("/models", catalog)).toBeNull();
	expect(unknownSlash("/Context now", catalog)).toBeNull();
	expect(unknownSlash("/skill:review the diff", catalog)).toBeNull();
});

test("a prefix omp dispatches on before the colon is known (/force:read)", () => {
	expect(unknownSlash("/force:read fix it", catalog)).toBeNull();
	expect(unknownSlash("/skill:other", catalog)).toBe("skill:other");
});

test("a name the catalog lacks is reported without the slash", () => {
	expect(unknownSlash("/clear", catalog)).toBe("clear");
	expect(unknownSlash("/tree show me", catalog)).toBe("tree");
	expect(unknownSlash("/clear\nand more lines", catalog)).toBe("clear");
});

test("text that only starts with a slash is not a command", () => {
	for (const text of [
		"/Users/me/project/src/main.ts is broken",
		"/ 5 is the divisor",
		"/5 of them",
		"hello /clear",
		"/",
	]) {
		expect(slashName(text), text).toBeNull();
		expect(unknownSlash(text, catalog), text).toBeNull();
	}
});

test("/plan is only held back if omp has not advertised it", () => {
	expect(unknownSlash("/plan off", [])).toBe("plan");
	expect(unknownSlash("/plan off", catalog)).toBe("plan");
	expect(unknownSlash("/plan off", [...catalog, cmd("plan")])).toBeNull();
});

test("without a catalog only the names that are terminal-only are held back", () => {
	expect(unknownSlash("/clear", [])).toBe("clear");
	expect(unknownSlash("/new", [])).toBe("new");
	expect(unknownSlash("/context", [])).toBeNull();
	expect(unknownSlash("/some-prompt-template", [])).toBeNull();
});

test("the terminal-only commands that have a web counterpart name it", () => {
	for (const name of ["new", "clear", "resume", "tree", "branch", "settings", "hotkeys"]) {
		expect(WEB_EQUIVALENTS[name], name).toBeDefined();
	}
	expect(WEB_EQUIVALENTS.context).toBeUndefined();
});

test("/status, /extensions and /skills ask for the Loaded dialog, unless omp's own catalog has a command of that name", () => {
	for (const text of ["/status", "/extensions", "/skills", "/Status", "/skills now", "/status\nmore"])
		expect(loadedSlash(text, catalog), text).toBe(true);
	// Before the catalog has loaded they are still those commands.
	expect(loadedSlash("/skills", [])).toBe(true);
	// A future omp that runs one of them over RPC gets the line.
	expect(loadedSlash("/status", [...catalog, cmd("status")])).toBe(false);
	expect(loadedSlash("/extensions", [...catalog, cmd("ext", ["extensions"])])).toBe(false);
	// Neighbours are not them: a skill command, a longer name, text that is not a command.
	for (const text of ["/skill:review", "/statuses", "/context", "status", "/ status", "check /status"])
		expect(loadedSlash(text, catalog), text).toBe(false);
});

test("the Loaded commands are suggested with the catalog's, except the ones it has", () => {
	expect(loadedCommands(catalog, "Show it").map((c) => c.name)).toEqual(["status", "extensions", "skills"]);
	expect(loadedCommands(catalog, "Show it")[0]).toMatchObject({ description: "Show it" });
	expect(loadedCommands([...catalog, cmd("status")], "Show it").map((c) => c.name)).toEqual(["extensions", "skills"]);
});

test("without a conversation to show it for, the new-chat page holds them back and says where the dialog is", () => {
	expect(unknownSlash("/status", [])).toBe("status");
	expect(WEB_EQUIVALENTS.skills?.hint).toBe("loaded.slashHint");
});

test("a command omp runs at once is told from a message that only looks like one", () => {
	// A command of the catalog: omp runs it itself.
	expect(isCommand("/context now", false, catalog)).toBe(true);
	expect(isCommand("/models", false, catalog)).toBe(true);
	// A path, a sentence, a lone slash: the model gets it as text.
	for (const text of [
		"/Users/me/project/src/main.ts is broken",
		"/ 5 is the divisor",
		"/5 of them",
		"hello /clear",
		"/",
	])
		expect(isCommand(text, false, catalog), text).toBe(false);
	// A name omp does not know is a message too (the composer holds it back, and it can be sent anyway).
	expect(isCommand("/clear", false, catalog)).toBe(false);
	// Without a catalog nothing says it is a message, so it is left to omp.
	expect(isCommand("/nonsense", false, [])).toBe(true);
	// Text with images is a message: the composer reads no command out of it.
	expect(isCommand("/context now", true, catalog)).toBe(false);
});

test("a command omp runs, once a space follows it, is the chip in front of the message; anything else stays text", () => {
	expect(commandPrefix("/skill:review the diff", catalog)).toEqual({ name: "skill:review", prefix: "/skill:review " });
	expect(commandPrefix("/models ", catalog)).toEqual({ name: "models", prefix: "/models " });
	// Still being typed, a path, a name omp would not run, a command further in.
	expect(commandPrefix("/context", catalog)).toBeNull();
	expect(commandPrefix("/tmp/a.ts is broken", catalog)).toBeNull();
	expect(commandPrefix("/clear now", catalog)).toBeNull();
	expect(commandPrefix("see /context ", catalog)).toBeNull();
});

test("a full-width slash offers completion at a word boundary but never turns unpicked text into a command", () => {
	expect(slashAt("说明 ／rev 文件", 7)).toEqual({ start: 3, query: "rev", rest: "说明 文件" });
	expect(slashAt("第一行\n／", 5)).toEqual({ start: 4, query: "", rest: "第一行" });
	expect(slashAt("目录／rev", 6)).toBeNull();
	expect(slashAt("目录 ／a/b", 7)).toBeNull();
	expect(commandPrefix("／context arg", catalog)).toBeNull();
	expect(loadedSlash("／status", catalog)).toBe(false);
	expect(isCommand("／context", false, catalog)).toBe(false);
});

test("a /name typed after the start is found up to the caret, and the text around it is what is left", () => {
	expect(slashAt("review this /sk", 15)).toEqual({ start: 12, query: "sk", rest: "review this" });
	// A lone slash opens the whole menu; the caret may be in the middle of the text.
	expect(slashAt("fix / the bug", 5)).toEqual({ start: 4, query: "", rest: "fix the bug" });
	expect(slashAt("line one\n/con", 13)).toEqual({ start: 9, query: "con", rest: "line one" });
	// The start of the message is the menu's usual case; a path, a word glued to the slash, a caret inside a word are not.
	expect(slashAt("/con", 4)).toBeNull();
	expect(slashAt("see src/main.ts", 15)).toBeNull();
	expect(slashAt("a /b/c", 6)).toBeNull();
	expect(slashAt("try /context now", 7)).toBeNull();
});

test("only the Loaded dialog's commands act when picked, unless omp's catalog has one of the name", () => {
	expect(actsOnPick("status", catalog)).toBe(true);
	expect(actsOnPick("Skills", catalog)).toBe(true);
	expect(actsOnPick("context", catalog)).toBe(false);
	expect(actsOnPick("status", [...catalog, cmd("status")])).toBe(false);
});
