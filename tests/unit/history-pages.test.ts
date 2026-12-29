import { expect, test } from "bun:test";
import type { SessionEntry } from "../../shared/protocol.ts";
import type { Answer } from "../../web/src/lib/answer.ts";
import type { HistoryRequest } from "../../web/src/lib/api.ts";
import { type Held, HistoryPages, heldFrom, refreshed, trimmedLater } from "../../web/src/lib/history.ts";

const file = "/a.jsonl";
function windowOf(
	from: number,
	to: number,
	leaf: number,
	kind: Answer["view"]["kind"],
	head = leaf,
	path = file,
): Answer {
	const entries: SessionEntry[] = [];
	for (let i = from; i <= to; i++) {
		entries.push({
			type: "message",
			id: `e${i}`,
			parentId: i > 0 ? `e${i - 1}` : null,
			timestamp: "2026-01-01T00:00:00Z",
			message: { role: "user", content: String(i) },
		});
	}
	return {
		file: path,
		members: [{ file: path, header: null, entries, total: head + 1, subagents: [], advisors: [] }],
		view: { kind, leaf: `e${leaf}`, head: `e${head}`, earlier: from > 0, later: to < leaf, versions: [] },
	};
}

function reader(initial: Held) {
	const pending: { file: string; request: HistoryRequest; reply: ReturnType<typeof Promise.withResolvers<Answer>> }[] =
		[];
	const state = {
		held: initial,
		loading: { earlier: false, later: false, first: false },
		error: null as unknown,
		recheck: false,
	};
	const pages = new HistoryPages({
		current: () => state.held,
		read: (file, request) => {
			// Deliberately ignore abort: a response may already be on its way from the remote host.
			const reply = Promise.withResolvers<Answer>();
			pending.push({ file, request, reply });
			return reply.promise;
		},
		commit: (held) => {
			state.held = held;
			state.error = null;
		},
		failed: (_, error) => {
			state.error = error;
		},
		loading: (next) => {
			state.loading = next;
		},
		recheck: () => {
			state.recheck = true;
		},
	});
	function take() {
		const ask = pending.shift();
		if (!ask) throw new Error("No history request pending");
		return ask;
	}
	return { pages, state, take };
}

for (const late of ["answer", "failure"]) {
	test(`an obsolete after-page ${late} cannot clear a newer flight or move its destination`, async () => {
		const { pages, state, take } = reader(heldFrom(windowOf(80, 90, 100, "around"), null));
		const old = pages.loadLater();
		const stale = take();
		state.held = refreshed(state.held, windowOf(95, 101, 101, "tail"));
		const current = pages.loadLater();
		if (late === "failure") stale.reply.reject(new Error("old error"));
		else stale.reply.resolve(windowOf(91, 100, 100, "after"));
		expect(await old).toBe(false);
		expect(state.loading.later).toBe(true);
		expect(state.error).toBeNull();
		expect(state.held.entries.at(-1)?.id).toBe("e90");
		expect([state.held.leaf, state.held.head, state.held.total, state.held.later]).toEqual(["e101", "e101", 102, true]);
		const next = take();
		expect(next.request).toEqual({ kind: "after", at: "e90", leaf: "e101" });
		next.reply.resolve(windowOf(91, 101, 101, "after"));
		expect(await current).toBe(true);
		expect(state.held.entries.at(-1)?.id).toBe("e101");
		expect(state.held.later).toBe(false);
	});
}

test("a recovery read for a rewritten edge cannot report a failure over a newer healthy tail", async () => {
	const { pages, state, take } = reader(heldFrom(windowOf(90, 100, 100, "tail"), null));
	const page = pages.loadEarlier();
	take().reply.resolve(windowOf(70, 80, 100, "before"));
	await Promise.resolve();
	const recovery = take();
	state.held = refreshed(state.held, windowOf(95, 101, 101, "tail"));
	recovery.reply.reject(new Error("obsolete recovery"));
	expect(await page).toBe(false);
	expect(state.error).toBeNull();
	expect(state.held.entries.at(-1)?.id).toBe("e101");
});

test("a session switch invalidates pages, including their failures and loading state", async () => {
	const { pages, state, take } = reader(heldFrom(windowOf(5, 9, 9, "tail"), null));
	const old = pages.loadEarlier();
	const stale = take();
	pages.invalidate();
	state.held = heldFrom(windowOf(5, 9, 9, "tail", 9, "/b.jsonl"), null);
	const current = pages.loadEarlier();
	stale.reply.reject(new Error("old error"));
	expect(await old).toBe(false);
	expect(state.error).toBeNull();
	expect(state.loading.earlier).toBe(true);
	take().reply.resolve(windowOf(0, 4, 9, "before", 9, "/b.jsonl"));
	expect(await current).toBe(true);
	expect(state.held.file).toBe("/b.jsonl");
	expect(state.held.entries[0]?.id).toBe("e0");
});

test("returning to a trimmed branch commits its kept end and revalidates without waiting for another download", async () => {
	const branch = heldFrom(windowOf(0, 9, 9, "tail", 15), "e9");
	const { pages, state } = reader(trimmedLater(branch, 5));
	const controller = new AbortController();
	const cancelled = pages.showLatest(controller.signal);
	controller.abort();
	expect(await cancelled).toBe(false);
	expect(state.held.entries.at(-1)?.id).toBe("e4");
	expect(await pages.showLatest()).toBe(true);
	expect(state.held.entries.at(-1)?.id).toBe("e9");
	expect([state.held.asked, state.held.head, state.held.later]).toEqual(["e9", "e15", false]);
	expect(state.recheck).toBe(true);
});

test("a cancelled or failed return cannot replace the reader; retry still asks for the explicit leaf", async () => {
	const around = heldFrom(windowOf(5, 9, 20, "around", 30), "e20");
	const { pages, state, take } = reader(around);
	const controller = new AbortController();
	const cancelled = pages.showLatest(controller.signal);
	controller.abort();
	take().reply.resolve(windowOf(15, 20, 20, "tail", 30));
	expect(await cancelled).toBe(false);
	expect(state.held).toBe(around);
	const failed = pages.showLatest();
	take().reply.reject(new Error("offline"));
	expect(await failed).toBe(false);
	expect(state.held).toBe(around);
	const retry = pages.showLatest();
	const ask = take();
	expect(ask.request).toEqual({ kind: "tail", leaf: "e20" });
	ask.reply.resolve(windowOf(15, 20, 20, "tail", 30));
	expect(await retry).toBe(true);
	expect(state.error).toBeNull();
	expect(state.held.entries.at(-1)?.id).toBe("e20");
});

for (const [background, foreground] of [
	[100, 101],
	[101, 100],
]) {
	test(`returning keeps the newer tail: refresh e${background}, foreground e${foreground}`, async () => {
		const { pages, state, take } = reader(heldFrom(windowOf(5, 9, 98, "around"), null));
		const jump = pages.showLatest();
		state.held = refreshed(state.held, windowOf(92, background, background, "tail"));
		take().reply.resolve(windowOf(92, foreground, foreground, "tail"));
		expect(await jump).toBe(true);
		expect(state.held.entries.at(-1)?.id).toBe("e101");
	});
}

test("a return with the end still visible supersedes an outstanding search", async () => {
	const { pages, state, take } = reader(heldFrom(windowOf(92, 100, 100, "tail"), null));
	const hit = pages.focus("e20");
	expect(await pages.showLatest()).toBe(true);
	take().reply.resolve(windowOf(11, 29, 100, "around"));
	expect(await hit).toBeNull();
	expect(state.held.entries.at(-1)?.id).toBe("e100");
});

test("a search answered from the previous end cannot roll back a refresh that landed during navigation", async () => {
	const { pages, state, take } = reader(heldFrom(windowOf(95, 100, 100, "tail"), null));
	const hit = pages.focus("e92");
	state.held = refreshed(state.held, windowOf(96, 101, 101, "tail"));
	take().reply.resolve(windowOf(90, 100, 100, "around"));
	expect(await hit).toEqual({ leaf: "e101", head: "e101", holds: true });
	expect(state.held.entries.at(-1)?.id).toBe("e101");
});

test("a return cannot win over a search on a different branch with the same file and entry ids", async () => {
	const { pages, state, take } = reader(heldFrom(windowOf(5, 9, 20, "around", 30), "e20"));
	const back = pages.showLatest();
	const stale = take();
	const hit = pages.focus("e32");
	take().reply.resolve(windowOf(30, 34, 35, "around", 40));
	expect((await hit)?.holds).toBe(true);
	stale.reply.resolve(windowOf(15, 20, 20, "tail", 30));
	expect(await back).toBe(false);
	expect(state.held.asked).toBe("e35");
	const latest = pages.showLatest();
	const next = take();
	expect(next.request).toEqual({ kind: "tail", leaf: "e35" });
	next.reply.resolve(windowOf(32, 35, 35, "tail", 40));
	expect(await latest).toBe(true);
	expect(state.held.entries.at(-1)?.id).toBe("e35");
});

test("a walk to the first entry is shared, atomic across failures, and does not stick after reaching the root", async () => {
	const initial = heldFrom(windowOf(10, 14, 14, "tail"), null);
	const { pages, state, take } = reader(initial);
	const walk = pages.loadFirst();
	expect(pages.loadFirst()).toBe(walk);
	take().reply.resolve(windowOf(5, 9, 14, "before"));
	await Promise.resolve();
	expect(state.held).toBe(initial);
	take().reply.reject(new Error("unavailable"));
	expect(await walk).toBe(false);
	expect(state.held).toBe(initial);
	expect(state.loading.first).toBe(false);
	const retry = pages.loadFirst();
	state.held = refreshed(state.held, windowOf(12, 15, 15, "tail"));
	take().reply.resolve(windowOf(0, 9, 14, "before"));
	expect(await retry).toBe(true);
	expect(state.held.entries[0]?.id).toBe("e0");
	expect(state.held.entries.at(-1)?.id).toBe("e15");
	expect(await pages.loadFirst()).toBe(true);
	expect(state.loading.first).toBe(false);
});
