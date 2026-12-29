import "./browser-globals.ts";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { appended } from "../../web/src/lib/lineage.ts";
import { LiveKeys, pendingMessages } from "../../web/src/lib/live-keys.ts";
import type { AgentMessage } from "../../web/src/lib/messages.ts";
import type { OverlayMessage } from "../../web/src/store/live.ts";
import { assistant, user } from "../support/session-entries.ts";
import { installGlobals, restoreGlobals } from "./browser-globals.ts";

/**
 * The row that streams a message and the row of the entry omp saves for it are one message to the reader: the saved row
 * takes over the streamed row's key (omp keeps the `timestamp` the message streamed with), so its DOM is not rebuilt.
 */

// The real `fetch` is put back when this file ends: a later file in the same process (a contract test's requests to
// its server, puppeteer's discovery) would otherwise get the stub's `[]` for every request (#24).
beforeAll(installGlobals);
afterAll(restoreGlobals);

const streamed = (messageId: string, timestamp: number | undefined, ended = false): OverlayMessage => {
	const message: AgentMessage = { role: "assistant", content: [], timestamp };
	return { messageId, message, ended };
};

test("a saved entry takes the key of the streamed message it replaces, and others keep their id", () => {
	const keys = new LiveKeys();
	const saved = assistant("a1", "u1", 5, { text: "answer" });
	// Before it is saved, or when nothing streamed it: its own id.
	expect(keys.entry(saved)).toBe("a1");
	const stamp = Date.UTC(2026, 0, 20, 10, 0, 5);
	keys.note([streamed("m-1", stamp)]);
	expect(keys.entry(saved)).toBe(keys.overlay(streamed("m-1", stamp)));
	expect(keys.entry(saved)).not.toBe("a1");
	// Another message of another time is not matched, nor is a prompt of the same time, nor a streamed message without a timestamp.
	expect(keys.entry(assistant("a2", "a1", 9, { text: "later" }))).toBe("a2");
	expect(keys.entry(user("u2", "a1", 5, "same second"))).toBe("u2");
	keys.note([streamed("m-2", undefined)]);
	expect(keys.entry(assistant("a3", "a2", 11, {}))).toBe("a3");
});

test("the claim outlives the streamed message: the overlay is gone when the saved row is drawn", () => {
	const keys = new LiveKeys();
	const stamp = Date.UTC(2026, 0, 20, 10, 0, 7);
	keys.note([streamed("m-7", stamp, false)]);
	keys.note([streamed("m-7", stamp, true)]);
	keys.note([]);
	expect(keys.entry(assistant("a7", "u1", 7, {}))).toBe("live:m-7");
});

test("a prompt saved at the same millisecond cannot hide an answer, even as a path grows or the reader changes branches", () => {
	const timestamp = Date.UTC(2026, 0, 20, 10, 0, 5);
	const prompt = user("u", null, 5, "question");
	const answer = streamed("reply", timestamp, true);
	const overlay = [{ messageId: "ask", message: { role: "user", timestamp }, ended: true }, answer];
	const before = [prompt];
	expect(pendingMessages(overlay, before)).toEqual([answer]);
	const after = appended(before, [assistant("a", "u", 5, { text: "answer" })]);
	expect(pendingMessages(overlay, after)).toEqual([]);
	// Neither a snapshot of the old path nor another path inherited the new answer.
	expect(pendingMessages(overlay, before)).toEqual([answer]);
	expect(pendingMessages(overlay, [prompt, assistant("other", "u", 6, {})])).toEqual([answer]);
});

test("the user's streamed skill prompt disappears when the corresponding skill is saved", () => {
	const timestamp = Date.UTC(2026, 0, 20, 10, 0, 5);
	const skill = {
		customType: "skill-prompt",
		attribution: "user",
		content: "Instructions",
		details: { name: "notes" },
	};
	const message = { role: "custom", ...skill, timestamp } as AgentMessage;
	const overlay = [{ message, messageId: "skill", ended: true }];
	const row = { ...user("u", null, 5, "prompt"), type: "custom_message", ...skill, display: true };
	expect(pendingMessages(overlay, [row])).toEqual([]);
});

test("tool calls keep their streamed keys without a timestamp and cannot claim a different call at the same time", () => {
	const keys = new LiveKeys();
	const first = assistant("one", "u", 5, { calls: { first: "bash" } });
	const timestamp = (first.message as AgentMessage).timestamp;
	const step = (id: string, at?: number): OverlayMessage => ({
		messageId: `m-${id}`,
		ended: true,
		message: { role: "assistant", timestamp: at, content: [{ type: "toolCall", id, name: "bash" }] },
	});
	const untimed = step("first");
	const a = step("a", timestamp);
	const b = step("b", timestamp);
	// Before the call's arguments are complete the only identity is its timestamp.
	keys.note([streamed("m-a", timestamp)]);
	keys.note([untimed, a, b]);
	const second = assistant("two", "one", 5, { calls: { a: "bash" } });
	const third = assistant("three", "two", 5, { calls: { b: "bash" } });
	expect(pendingMessages([untimed, a, b], [first, second])).toEqual([b]);
	keys.note([]);
	expect(keys.entry(first)).toBe("live:m-first");
	expect(keys.entry(second)).toBe("live:m-a");
	expect(keys.entry(third)).toBe("live:m-b");
	const text = assistant("text", "three", 5, { text: "done" });
	expect(keys.entry(text)).toBe("text");
	keys.note([streamed("m-text", timestamp)]);
	expect(keys.entry(text)).toBe("live:m-text");
	// Even where two saved text messages would otherwise have the same key, only one can take the claim.
	expect(keys.entry(assistant("other", "text", 5, { text: "later" }))).toBe("other");
});

test("a message streamed again under a new id is drawn under the new one", () => {
	const keys = new LiveKeys();
	const stamp = Date.UTC(2026, 0, 20, 10, 0, 3);
	keys.note([streamed("m-old", stamp)]);
	keys.note([streamed("m-new", stamp)]);
	expect(keys.entry(assistant("a3", "u1", 3, {}))).toBe("live:m-new");
});
