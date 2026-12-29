import { expect, test } from "bun:test";
import { EventWindow } from "../../server/event-window.ts";

const delta = (text: string) => ({ t: "frame", liveId: "L", frame: { type: "message_update", text } });

test("only a complete contiguous suffix is replayed, never a truncated or foreign stream", () => {
	const window = new EventWindow(2);
	const old = window.cursor();
	window.add(delta("first"));
	const cursor = window.cursor();
	window.add(delta("second"));
	window.add(delta("third"));
	expect(window.since(cursor)?.map((m) => JSON.parse(m).seq)).toEqual([2, 3]);
	expect(window.since(old)).toBeNull();
	expect(window.since(new EventWindow().cursor())).toBeNull();
	expect(window.since({ ...cursor, seq: 4 })).toBeNull();
	expect(window.since(window.cursor())).toEqual([]);
});

test("a dialog or oversized event requires a snapshot rather than replay of a stale decision", () => {
	const window = new EventWindow(10, 200);
	const before = window.cursor();
	window.add({ t: "frame", liveId: "L", frame: { type: "extension_ui_request" } });
	expect(window.since(before)).toBeNull();
	const next = window.cursor();
	window.add(delta("x".repeat(201)));
	expect(window.since(next)).toBeNull();
});
