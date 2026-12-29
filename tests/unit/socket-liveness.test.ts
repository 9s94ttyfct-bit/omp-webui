import { afterEach, beforeEach, expect, test, vi } from "bun:test";
import type { LiveListing } from "../../shared/protocol.ts";
import { replyMessages } from "../../shared/reply-parts.ts";
import { CONNECT_MS, PONG_MS, QUIET_MS, REPLY_MS, ReplyError, Socket } from "../../web/src/lib/ws.ts";

/**
 * A connection that is dead without saying so (a path that drops what it carries, a server that stopped answering,
 * a laptop that woke up) used to leave the page waiting for good: a request has no one to answer it, and its button
 * stays disabled. The page now asks a connection that has been quiet for a while something it must answer, and gives
 * up on one that does not; and a request of a kind that is answered at once is given up on when it is not.
 */

/** Minimal stand-in for the browser WebSocket: the test drives open/close/messages. */
class FakeWS {
	static OPEN = 1;
	static CLOSING = 2;
	static instances: FakeWS[] = [];
	readyState = 0;
	sent: { t?: string; req?: string; liveId?: string; sendId?: string; command?: { type?: string } }[] = [];
	closed = false;
	onopen: (() => void) | null = null;
	onclose: ((ev: { code: number }) => void) | null = null;
	onerror: (() => void) | null = null;
	onmessage: ((ev: { data: string }) => void) | null = null;
	constructor(public url: string) {
		FakeWS.instances.push(this);
	}
	send(text: string) {
		this.sent.push(JSON.parse(text));
	}
	close() {
		this.closed = true;
	}
	open() {
		this.readyState = FakeWS.OPEN;
		this.onopen?.();
	}
	/** The server says something. */
	say(msg: unknown) {
		this.onmessage?.({ data: JSON.stringify(msg) });
	}
	/** The server sends a text that is not JSON (a part of a big reply). */
	sayText(text: string) {
		this.onmessage?.({ data: text });
	}
	reply(req: string, data: unknown = null) {
		this.say({ t: "reply", req, ok: true, data });
	}
	/** The `list_lives` the page sent that has not been answered. */
	pings() {
		return this.sent.filter((m) => m.t === "list_lives");
	}
}

const saved = {
	WebSocket: globalThis.WebSocket,
	document: globalThis.document,
	fetch: globalThis.fetch,
	location: globalThis.location,
	window: globalThis.window,
};
let restoreClock: (() => void) | undefined;
let suspendedTime = 0;
beforeEach(() => {
	vi.useFakeTimers();
	FakeWS.instances = [];
	Object.assign(globalThis, {
		WebSocket: FakeWS,
		location: { protocol: "http:", host: "127.0.0.1:1", reload: vi.fn() },
	});
});
afterEach(() => {
	restoreClock?.();
	restoreClock = undefined;
	suspendedTime = 0;
	vi.useRealTimers();
	Object.assign(globalThis, saved);
});

/** Wall time passed while the browser did not run any timer callbacks. */
function suspendFor(ms: number): void {
	if (!restoreClock) {
		const now = Date.now;
		const clock = vi.spyOn(Date, "now").mockImplementation(() => now() + suspendedTime);
		restoreClock = () => clock.mockRestore();
	}
	suspendedTime += ms;
}

function browserPage(visibilityState: DocumentVisibilityState = "visible") {
	const doc = Object.assign(new EventTarget(), { visibilityState });
	const win = new EventTarget();
	Object.assign(globalThis, { document: doc, window: win });
	return {
		win,
		doc,
		visibility(state: DocumentVisibilityState) {
			doc.visibilityState = state;
			doc.dispatchEvent(new Event("visibilitychange"));
		},
		transition(type: "pagehide" | "pageshow", persisted = true) {
			win.dispatchEvent(Object.assign(new Event(type), { persisted }));
		},
	};
}

const listed: LiveListing[] = [
	{
		liveId: "L1",
		pid: 42,
		cwd: "/tmp",
		sessionFile: null,
		sessionId: null,
		args: [],
		startedAt: 0,
		pausedAt: null,
		mode: "full",
		streaming: false,
		exited: false,
		subscribers: 1,
		busy: false,
		holding: null,
	},
];

/** A connected socket whose server answers whatever `answers` says it does. */
function connected() {
	const s = new Socket();
	const status: boolean[] = [];
	s.onStatus((c) => status.push(c));
	s.connect();
	const ws = FakeWS.instances.at(-1) as FakeWS;
	ws.open();
	return { s, ws, status };
}
const lastReq = (ws: FakeWS) => ws.sent.at(-1)?.req as string;

test("duplicate replay is ignored and a missing sequence forces a cursorless reattach", () => {
	const { s, ws } = connected();
	const heard: string[] = [];
	s.on((m) => {
		if (m.t === "frame") heard.push(String(m.frame.text));
	});
	ws.say({ t: "attached", liveId: "L", cursor: { epoch: "same", seq: 10 }, dialogs: [], message: null });
	const say = (seq: number, text: string) =>
		ws.say({ t: "frame", liveId: "L", seq, frame: { type: "queue_update", text } });
	say(11, "first");
	say(11, "duplicate");
	expect(s.cursor("L")?.seq).toBe(11);
	say(13, "gap");
	expect(heard).toEqual(["first"]);
	expect(s.cursor("L")).toBeUndefined();
	expect(ws.closed).toBe(true);
});

/** Time passes, and the connection answers whenever it is asked something: it is the one thing that does not answer. */
function passWhileAnswering(ws: FakeWS, ms: number): void {
	const answered = new Set<string>();
	for (let t = 0; t < ms; t += 1000) {
		vi.advanceTimersByTime(Math.min(1000, ms - t));
		for (const ping of ws.pings()) {
			if (ping.req && !answered.has(ping.req)) {
				answered.add(ping.req);
				ws.reply(ping.req, []);
			}
		}
	}
}

/** What a request ended with: its answer, or the code of the error it failed with. */
const outcomeOf = (p: Promise<unknown>) =>
	p.then(
		(answer) => ({ answer }),
		(e: ReplyError) => ({ failed: e.code }),
	);

test("a connection that says nothing for a while is asked something, and stays while it answers", () => {
	const { ws, status } = connected();
	vi.advanceTimersByTime(QUIET_MS + 6000);
	expect(ws.pings()).toHaveLength(1);
	ws.reply(lastReq(ws), []);
	vi.advanceTimersByTime(QUIET_MS + 6000);
	expect(ws.pings()).toHaveLength(2);
	ws.reply(lastReq(ws), []);
	vi.advanceTimersByTime(PONG_MS * 3);
	expect(status).toEqual([true]);
	expect(ws.closed).toBe(false);
});

test("a short background return flushes held tokens and refreshes a healthy socket once", () => {
	const page = browserPage();
	const { s, ws, status } = connected();
	const resume = vi.fn();
	const frame = vi.fn();
	s.onResume(resume);
	s.on(frame);
	page.transition("pageshow", false);
	page.win.dispatchEvent(new Event("focus"));
	expect(ws.pings()).toHaveLength(0);

	page.visibility("hidden");
	ws.say({ t: "frame", liveId: "L1", frame: { type: "message_update" } });
	expect(frame).not.toHaveBeenCalled();
	page.visibility("visible");
	expect(frame).toHaveBeenCalledTimes(1);
	expect(ws.pings()).toHaveLength(1);
	page.win.dispatchEvent(new Event("focus"));
	ws.reply(lastReq(ws), listed);
	// The online/pageshow part of the burst may not arrive until after the fast list reply.
	page.win.dispatchEvent(new Event("online"));
	page.transition("pageshow");
	expect(ws.pings()).toHaveLength(1);
	expect(resume.mock.calls).toEqual([[listed]]);
	expect(status).toEqual([true]);
	expect(ws.closed).toBe(false);
	expect(FakeWS.instances).toEqual([ws]);

	vi.advanceTimersByTime(QUIET_MS);
	expect(ws.pings()).toHaveLength(2);
	ws.reply(lastReq(ws), []);
	expect(resume.mock.calls).toEqual([[listed]]);
});

function macWindow() {
	const page = browserPage();
	Object.assign(page.win, { webkit: { messageHandlers: { ompwView: { postMessage: vi.fn() } } } });
	const sync = (detail: string) => page.win.dispatchEvent(new CustomEvent("ompw-remote-sync", { detail }));
	return { ...page, sync };
}

test("Mac focus, restore and route changes share one foreground read without interrupting an active connection", () => {
	const page = macWindow();
	const { s, ws, status } = connected();
	const resumed = vi.fn();
	s.onResume(resumed);
	page.sync("unknown");
	expect(ws.pings()).toHaveLength(0);
	// An older Mac app sends only the web focus event.
	page.win.dispatchEvent(new Event("focus"));
	page.sync("focus");
	page.sync("recover");
	page.sync("manual");
	expect(ws.pings()).toHaveLength(1);
	ws.reply(lastReq(ws), listed);
	page.sync("recover");
	page.win.dispatchEvent(new Event("online"));
	expect(ws.pings()).toHaveLength(1);
	vi.advanceTimersByTime(1500);
	page.sync("manual");
	expect(ws.pings()).toHaveLength(2);
	ws.reply(lastReq(ws), []);
	page.visibility("hidden");
	page.sync("recover");
	expect(ws.pings()).toHaveLength(2);
	page.visibility("visible");
	ws.reply(lastReq(ws), listed);
	expect(resumed.mock.calls).toEqual([[listed], [[]], [listed]]);
	expect(status).toEqual([true]);
	expect(ws.closed).toBe(false);
});

test("a restored Mac route skips backoff once, but neither drops a handshake nor retries a refused login", () => {
	const page = macWindow();
	const { ws } = connected();
	ws.onclose?.({ code: 1006 });
	page.sync("recover");
	page.sync("manual");
	page.win.dispatchEvent(new Event("online"));
	vi.advanceTimersByTime(500);
	expect(FakeWS.instances).toHaveLength(2);
	const next = FakeWS.instances[1];
	expect(next.closed).toBe(false);
	next.open();
	page.win.dispatchEvent(new Event("ompw-unauthorized"));
	page.sync("recover");
	page.sync("manual");
	vi.advanceTimersByTime(60_000);
	expect(next.closed).toBe(true);
	expect(FakeWS.instances).toHaveLength(2);
	expect(location.reload).not.toHaveBeenCalled();
});

test("a Sync now event cannot bypass Access sign-in or wake an ordinary browser tab", () => {
	const tab = browserPage();
	const normal = connected();
	tab.win.dispatchEvent(new CustomEvent("ompw-remote-sync", { detail: "manual" }));
	expect(normal.ws.pings()).toHaveLength(0);
	const page = macWindow();
	const { ws } = connected();
	ws.onclose?.({ code: 4401 });
	page.sync("manual");
	page.sync("recover");
	expect(location.reload).toHaveBeenCalledTimes(1);
	expect(FakeWS.instances).toHaveLength(2);
});

test("persisted pageshow and focus recover even if the page forgot to send visibilitychange", () => {
	const page = browserPage("hidden");
	const { s, ws, status } = connected();
	const resume = vi.fn();
	s.onResume(resume);
	page.win.dispatchEvent(new Event("focus"));
	expect(ws.pings()).toHaveLength(0);

	page.doc.visibilityState = "visible";
	page.transition("pageshow");
	expect(ws.pings()).toHaveLength(1);
	ws.reply(lastReq(ws), listed);
	page.transition("pagehide");
	page.win.dispatchEvent(new Event("focus"));
	expect(ws.pings()).toHaveLength(2);
	ws.reply(lastReq(ws), []);
	expect(resume.mock.calls).toEqual([[listed], [[]]]);
	expect(status).toEqual([true]);
});

test("focus alone on the iOS Home Screen app can detect even a short return", () => {
	const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
	Object.defineProperty(globalThis, "navigator", {
		configurable: true,
		value: { standalone: true, maxTouchPoints: 1 },
	});
	try {
		const page = browserPage();
		const { s, ws } = connected();
		const resume = vi.fn();
		s.onResume(resume);
		page.win.dispatchEvent(new Event("focus"));
		expect(ws.pings()).toHaveLength(1);
		ws.reply(lastReq(ws), listed);
		expect(resume.mock.calls).toEqual([[listed]]);
	} finally {
		if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor);
	}
});

test("a reply buffered before sleep cannot certify a dead connection or supply the foreground listing", () => {
	const page = browserPage();
	const { s, ws, status } = connected();
	const resume = vi.fn();
	s.onResume(resume);
	vi.advanceTimersByTime(QUIET_MS);
	const stale = lastReq(ws);
	page.visibility("hidden");
	suspendFor(60_000);
	page.visibility("visible");
	ws.reply(stale, listed);
	expect(resume).not.toHaveBeenCalled();
	expect(ws.closed).toBe(false);

	vi.advanceTimersByTime(PONG_MS - 100);
	page.win.dispatchEvent(new Event("online"));
	page.transition("pageshow");
	page.win.dispatchEvent(new Event("focus"));
	expect(ws.closed).toBe(false);
	vi.advanceTimersByTime(100);
	expect(ws.closed).toBe(true);
	expect(status).toEqual([true, false]);
	expect(resume).not.toHaveBeenCalled();

	vi.advanceTimersByTime(300);
	const next = FakeWS.instances.at(-1) as FakeWS;
	next.open();
	expect(FakeWS.instances).toHaveLength(2);
	expect(next.pings()).toHaveLength(0);
	expect(status).toEqual([true, false, true]);
	expect(resume).not.toHaveBeenCalled();
});

test("a gap in timers detects suspension without lifecycle events or a quiet socket", () => {
	browserPage();
	const { s, ws, status } = connected();
	const resume = vi.fn();
	s.onResume(resume);
	suspendFor(60_000);
	ws.say({ t: "hello", ompVersion: "x", serverVersion: "y", time: 0 });
	vi.advanceTimersByTime(5_000);
	expect(ws.pings()).toHaveLength(1);
	ws.reply(lastReq(ws), listed);
	expect(resume.mock.calls).toEqual([[listed]]);
	expect(status).toEqual([true]);
});

test("waking honors overdue handshake and retry deadlines without making duplicate sockets", () => {
	const page = browserPage();
	const s = new Socket();
	const status: boolean[] = [];
	const resume = vi.fn();
	s.onStatus((c) => status.push(c));
	s.onResume(resume);
	s.connect();
	const first = FakeWS.instances.at(-1) as FakeWS;
	const staleOpen = first.onopen;
	const staleClose = first.onclose;

	suspendFor(CONNECT_MS + 1);
	page.win.dispatchEvent(new Event("online"));
	page.transition("pageshow");
	expect(first.closed).toBe(true);
	expect(FakeWS.instances).toEqual([first]);
	suspendFor(300);
	page.win.dispatchEvent(new Event("online"));
	page.transition("pageshow");
	vi.advanceTimersByTime(300);
	expect(FakeWS.instances).toHaveLength(2);
	const next = FakeWS.instances.at(-1) as FakeWS;
	next.open();
	page.transition("pageshow");
	expect(next.pings()).toHaveLength(0);
	staleOpen?.();
	staleClose?.({ code: 4401 });
	expect(location.reload).not.toHaveBeenCalled();
	expect(status).toEqual([false, true]);
	expect(resume).not.toHaveBeenCalled();
});

test("a connection that is heard from is not asked anything", () => {
	const { ws } = connected();
	for (let i = 0; i < 12; i++) {
		vi.advanceTimersByTime(QUIET_MS / 2);
		ws.say({ t: "hello", ompVersion: "x", serverVersion: "y", time: 0 });
	}
	expect(ws.pings()).toHaveLength(0);
});

test("a connection that does not answer is given up on: what waited on it fails, and a new one is made", async () => {
	const { s, ws, status } = connected();
	const waiting = s.request({ t: "rpc", liveId: "L1", command: { type: "bash", command: "sleep 1" } });
	const failure = waiting.catch((e: unknown) => e);
	vi.advanceTimersByTime(QUIET_MS + 6000);
	expect(ws.pings()).toHaveLength(1);
	expect(status).toEqual([true]);
	vi.advanceTimersByTime(PONG_MS + 100);
	await Promise.resolve();
	expect(status).toEqual([true, false]);
	expect(ws.closed).toBe(true);
	const error = await failure;
	expect(error).toBeInstanceOf(ReplyError);
	expect((error as Error).message).toBe("Connection lost");
	// It is made again, as after any lost connection.
	vi.advanceTimersByTime(1000);
	expect(FakeWS.instances).toHaveLength(2);
	// What the dead connection says late is nothing to the page.
	ws.reply("r1", "late");
});

test("an unanswered state read times out without a delivery probe or resubmission", async () => {
	const { s, ws } = connected();
	const stuck = s.rpc("L1", { type: "get_state" }).catch((e: unknown) => e);
	const sent = lastReq(ws);
	// The connection itself is fine: it answers what it is asked.
	passWhileAnswering(ws, REPLY_MS + 1000);
	const error = (await stuck) as ReplyError;
	expect(error).toBeInstanceOf(ReplyError);
	expect(error.code).toBe("timeout");
	expect(error.message).toMatch(/no answer/i);
	// An answer that comes after that is ignored.
	ws.reply(sent, { isStreaming: false });
	expect(ws.sent.filter((m) => m.t !== "list_lives")).toHaveLength(1);
});

test("a prompt (a slash command too) asks the server to say when omp has it; other requests do not", () => {
	const { s, ws } = connected();
	void s.rpc("L1", { type: "prompt", message: "hello" }).catch(() => {});
	void s.rpc("L1", { type: "steer", message: "this way" }).catch(() => {});
	void s.rpc("L1", { type: "prompt", message: "/compact" }).catch(() => {});
	void s.rpc("L1", { type: "get_state" }).catch(() => {});
	void s.request({ t: "list_lives" }).catch(() => {});
	expect(ws.sent.map((m) => [m.command?.type ?? m.t, "ack" in m ? m.ack : undefined])).toEqual([
		["prompt", true],
		["steer", true],
		["prompt", true],
		["get_state", undefined],
		["list_lives", undefined],
	]);
});

test("a prompt omp holds (behind a compaction, a handoff) is not given up on once the server has handed it over", async () => {
	const { s, ws } = connected();
	const outcomes: string[] = [];
	s.rpc("L1", { type: "prompt", message: "while it compacts" }).then(
		(r) => outcomes.push(`answered ${JSON.stringify(r)}`),
		(e: Error) => outcomes.push(e.message),
	);
	const sent = lastReq(ws);
	// The server took it to omp at once; omp answers when the compaction is over, minutes later. The connection is fine.
	vi.advanceTimersByTime(300);
	ws.say({ t: "ack", req: sent });
	passWhileAnswering(ws, 10 * 60_000);
	await Promise.resolve();
	expect(outcomes).toEqual([]);
	ws.reply(sent, { agentInvoked: true });
	await Promise.resolve();
	expect(outcomes).toEqual(['answered {"agentInvoked":true}']);
});

test("a late acknowledgement on a healthy connection settles the original send, not a second prompt", async () => {
	const { s, ws } = connected();
	const outcome = outcomeOf(s.rpc("L1", { type: "prompt", message: "late" }));
	const sent = lastReq(ws);
	passWhileAnswering(ws, REPLY_MS + 1000);
	const check = ws.sent.find((m) => m.t === "send_status");
	expect(check?.sendId).toBe(ws.sent[0].sendId);
	expect(check?.req).not.toBe(sent);
	ws.say({ t: "ack", req: sent });
	ws.reply(sent, { agentInvoked: true });
	ws.reply(check?.req as string, null);
	expect(await outcome).toEqual({ answer: { agentInvoked: true } });
	expect(ws.sent.filter((m) => m.t === "rpc")).toHaveLength(1);
});

test("no answer to either prompt or verification never becomes a definite refusal", async () => {
	const { s, ws } = connected();
	const outcome = outcomeOf(s.rpc("L1", { type: "prompt", message: "unknown" }));
	passWhileAnswering(ws, REPLY_MS * 2 + 1000);
	expect(await outcome).toEqual({ failed: "send-unconfirmed" });
});

test("an acknowledgement a moment before the bound moves the wait on to the answer, which is not bounded", async () => {
	const { s, ws } = connected();
	const outcomes: string[] = [];
	s.rpc("L1", { type: "prompt", message: "taken late" }).then(
		() => outcomes.push("answered"),
		(e: Error) => outcomes.push(e.message),
	);
	const sent = lastReq(ws);
	passWhileAnswering(ws, REPLY_MS - 1000);
	ws.say({ t: "ack", req: sent });
	passWhileAnswering(ws, REPLY_MS * 3);
	await Promise.resolve();
	expect(outcomes).toEqual([]);
	ws.reply(sent, null);
	await Promise.resolve();
	expect(outcomes).toEqual(["answered"]);
});

test("a prompt omp holds still ends when the connection is dead: the page stops waiting, and does not call it failed", async () => {
	const { s, ws, status } = connected();
	const outcome = outcomeOf(s.rpc("L1", { type: "prompt", message: "held" }));
	ws.say({ t: "ack", req: lastReq(ws) });
	// Nothing answers any more, and nothing is heard.
	vi.advanceTimersByTime(QUIET_MS + 6000 + PONG_MS + 100);
	await Promise.resolve();
	expect(status).toEqual([true, false]);
	// omp has the prompt (the server said so): it is no more "not sent" than it is "sent and answered".
	expect(await outcome).toEqual({ answer: undefined });
});

test("a prompt the server has handed to omp is not failed by a connection that ends before omp answers (#361)", async () => {
	const { s, ws } = connected();
	const prompt = outcomeOf(s.rpc("L1", { type: "prompt", message: "held behind a compaction" }));
	const steer = outcomeOf(s.rpc("L1", { type: "steer", message: "this way" }));
	const goal = outcomeOf(s.rpc("L1", { type: "goal", op: "create", objective: "ship it" }));
	for (const m of ws.sent) ws.say({ t: "ack", req: m.req });
	// omp holds them (behind a compaction), then the connection ends: it has all three, and the drafts they came from are not given back.
	passWhileAnswering(ws, REPLY_MS - 15_000);
	ws.onclose?.({ code: 1006 });
	expect(await prompt).toEqual({ answer: undefined });
	expect(await steer).toEqual({ answer: undefined });
	expect(await goal).toEqual({ answer: undefined });
});

test("after a disconnect only a receipt is requested; a confirmed refusal fails the send", async () => {
	const { s, ws } = connected();
	const prompt = outcomeOf(s.rpc("L1", { type: "prompt", message: "not taken yet" }));
	const query = outcomeOf(s.rpc("L1", { type: "get_state" }));
	const acked = outcomeOf(s.rpc("L1", { type: "prompt", message: "taken" }));
	ws.say({ t: "ack", req: ws.sent[2]?.req });
	ws.onclose?.({ code: 1006 });
	expect(await query).toEqual({ failed: "connection-lost" });
	expect(await acked).toEqual({ answer: undefined });
	vi.advanceTimersByTime(1000);
	const next = FakeWS.instances.at(-1) as FakeWS;
	next.open();
	const { req, sendId } = ws.sent[0];
	expect(next.sent).toEqual([{ t: "send_status", liveId: "L1", req, sendId }]);
	next.reply(lastReq(next), false);
	expect(await prompt).toEqual({ failed: "send-rejected" });
});

test("lost acknowledgements are matched by send, not text, even when the first receipt check disconnects", async () => {
	const { s, ws } = connected();
	const first = outcomeOf(s.rpc("L1", { type: "prompt", message: "again" }));
	const second = outcomeOf(s.rpc("L1", { type: "steer", message: "again" }));
	expect(ws.sent[0].sendId).not.toBe(ws.sent[1].sendId);
	let current = ws;
	for (let i = 0; i < 2; i++) {
		current.onclose?.({ code: 1006 });
		vi.advanceTimersByTime(1000);
		current = FakeWS.instances.at(-1) as FakeWS;
		current.open();
		expect(current.sent).toEqual(ws.sent.map(({ req, sendId }) => ({ t: "send_status", req, sendId, liveId: "L1" })));
	}
	current.reply(current.sent[1].req as string, null);
	current.reply(current.sent[0].req as string, true);
	expect(await first).toEqual({ answer: undefined });
	expect(await second).toEqual({ failed: "send-unconfirmed" });
});

test("an unreachable receipt stays unconfirmed only until the original send deadline", async () => {
	const { s, ws } = connected();
	const sent = outcomeOf(s.rpc("L1", { type: "prompt", message: "did it arrive?" }));
	passWhileAnswering(ws, REPLY_MS - 1000);
	ws.onclose?.({ code: 1006 });
	const queued = outcomeOf(s.rpc("L1", { type: "prompt", message: "not on the wire" }));
	vi.advanceTimersByTime(500);
	const next = FakeWS.instances.at(-1) as FakeWS;
	next.onclose?.({ code: 1006 });
	expect(await queued).toEqual({ failed: "connection-lost" });
	vi.advanceTimersByTime(500);
	expect(await sent).toEqual({ failed: "send-unconfirmed" });
	vi.advanceTimersByTime(1000);
	const final = FakeWS.instances.at(-1) as FakeWS;
	final.open();
	expect(final.sent).toEqual([]);
});

test("a socket the server ended because the Cloudflare Access token ran out loads the page again, and does not retry", () => {
	const { ws, status } = connected();
	const loc = globalThis.location as unknown as { reload: () => void };
	const reload = vi.fn();
	loc.reload = reload;
	ws.onclose?.({ code: 4401 });
	expect(reload).toHaveBeenCalledTimes(1);
	// The new page makes its own connection; this one does not queue another (a retry would come within a second).
	vi.advanceTimersByTime(QUIET_MS - 1000);
	expect(FakeWS.instances).toHaveLength(1);
	expect(status).toEqual([true]);
});

test("a return while the socket is closing still honors the Access expiry close code", () => {
	const page = browserPage();
	const { ws, status } = connected();
	ws.readyState = FakeWS.CLOSING;
	page.win.dispatchEvent(new Event("online"));
	expect(ws.pings()).toHaveLength(0);
	expect(ws.closed).toBe(false);
	ws.onclose?.({ code: 4401 });
	vi.advanceTimersByTime(PONG_MS);
	expect(location.reload).toHaveBeenCalledTimes(1);
	expect(status).toEqual([true]);
	expect(FakeWS.instances).toEqual([ws]);
});

test("any other end of the connection is retried, not a reload", () => {
	const { ws } = connected();
	const loc = globalThis.location as unknown as { reload: () => void };
	const reload = vi.fn();
	loc.reload = reload;
	ws.onclose?.({ code: 1006 });
	vi.advanceTimersByTime(1000);
	expect(reload).not.toHaveBeenCalled();
	expect(FakeWS.instances).toHaveLength(2);
});

/** What the page's own `fetch` answers (a test that never calls this has the real one: it must not be reached). */
function fetchAnswers(answer: () => Promise<unknown>) {
	const fetched = vi.fn((_url: string, _init?: RequestInit) => answer());
	globalThis.fetch = fetched as unknown as typeof fetch;
	return fetched;
}
/** A socket whose handshake was refused: it never opened, and closed. */
function refused() {
	const s = new Socket();
	s.connect();
	const ws = FakeWS.instances.at(-1) as FakeWS;
	ws.onclose?.({ code: 1006 });
	return { s, ws };
}
/** The answer of a `fetch` has been taken up. */
const settled = async () => {
	for (let i = 0; i < 5; i++) await Promise.resolve();
};

test("a connection refused before it opened, where Cloudflare Access answers with a redirect to its sign-in, loads the page again", async () => {
	// A redirect that cannot be followed (another origin) is all a socket's handshake gets; a request told not to follow
	// it says what it was.
	const fetched = fetchAnswers(async () => ({ type: "opaqueredirect" }));
	const loc = globalThis.location as unknown as { reload: () => void };
	const reload = vi.fn();
	loc.reload = reload;
	refused();
	await settled();
	expect(reload).toHaveBeenCalledTimes(1);
	expect(fetched).toHaveBeenCalledTimes(1);
	expect(fetched.mock.calls[0]?.[0]).toBe("/api/meta");
	expect(fetched.mock.calls[0]?.[1]).toMatchObject({ redirect: "manual" });
});

test("a connection refused while the network is out is retried, and the page is not loaded again", async () => {
	fetchAnswers(() => Promise.reject(new TypeError("Load failed")));
	const loc = globalThis.location as unknown as { reload: () => void };
	const reload = vi.fn();
	loc.reload = reload;
	refused();
	await settled();
	vi.advanceTimersByTime(1000);
	expect(reload).not.toHaveBeenCalled();
	expect(FakeWS.instances).toHaveLength(2);
});

test("a connection refused by a server that answers as usual (it is starting, or says no) is retried, not a reload", async () => {
	fetchAnswers(async () => ({ type: "basic", status: 401 }));
	const loc = globalThis.location as unknown as { reload: () => void };
	const reload = vi.fn();
	loc.reload = reload;
	refused();
	await settled();
	vi.advanceTimersByTime(1000);
	expect(reload).not.toHaveBeenCalled();
	expect(FakeWS.instances).toHaveLength(2);
});

test("a connection that was open and dropped asks nothing: its session was good a moment ago", async () => {
	const fetched = fetchAnswers(async () => ({ type: "opaqueredirect" }));
	const { ws } = connected();
	ws.onclose?.({ code: 1006 });
	await settled();
	expect(fetched).not.toHaveBeenCalled();
});

test("a refusal that follows another before the first was answered asks once", async () => {
	const { promise, resolve } = Promise.withResolvers<unknown>();
	const fetched = fetchAnswers(() => promise);
	const loc = globalThis.location as unknown as { reload: () => void };
	loc.reload = vi.fn();
	refused();
	vi.advanceTimersByTime(1000);
	(FakeWS.instances.at(-1) as FakeWS).onclose?.({ code: 1006 });
	expect(fetched).toHaveBeenCalledTimes(1);
	resolve({ type: "basic" });
});

test("Stop is such a request too", async () => {
	const { s, ws } = connected();
	const stop = s.rpc("L1", { type: "abort_and_restore_queue" }).catch((e: unknown) => e);
	passWhileAnswering(ws, REPLY_MS + 1000);
	expect(((await stop) as ReplyError).code).toBe("timeout");
});

test("stopping a subagent is such a request too: omp answers it at once, and a button waiting on it must not wait for good", async () => {
	const { s, ws } = connected();
	const stop = s.act("L1", { type: "cancel_subagent", subagentId: "Scout" }).catch((e: unknown) => e);
	passWhileAnswering(ws, REPLY_MS + 1000);
	expect(((await stop) as ReplyError).code).toBe("timeout");
});

test("a command that takes as long as it takes (a !command, a slash command) is not given up on", async () => {
	const { s, ws } = connected();
	const outcomes: string[] = [];
	for (const command of [
		{ type: "bash", command: "make" },
		{ type: "prompt", message: "/compact" },
		{ type: "compact" },
	]) {
		s.rpc("L1", command).then(
			() => outcomes.push("answered"),
			(e: Error) => outcomes.push(e.message),
		);
	}
	const bashReq = ws.sent[0].req as string;
	// The slash command, a prompt, was handed to omp: the server said so.
	ws.say({ t: "ack", req: ws.sent[1].req as string });
	// An hour, with the connection answering whenever it is asked.
	passWhileAnswering(ws, 3600_000);
	await Promise.resolve();
	expect(outcomes).toEqual([]);
	ws.reply(bashReq, { exitCode: 0 });
	await Promise.resolve();
	expect(outcomes).toEqual(["answered"]);
});

/** A reply of about `n` entries, as the JSON text omp wrote it. */
const entriesText = (n: number) =>
	JSON.stringify({
		entries: Array.from({ length: n }, (_, i) => ({ id: `e${i}`, text: "x".repeat(80) })),
		leafId: `e${n - 1}`,
	});

test("a big reply that takes minutes to arrive is heard as it comes: the connection is not given up on, and the request does not time out", async () => {
	const { s, ws, status } = connected();
	const outcomes: unknown[] = [];
	s.rpc("L1", { type: "get_entries" }).then(
		(r) => outcomes.push(r),
		(e: Error) => outcomes.push(e.message),
	);
	const req = lastReq(ws);
	const text = entriesText(60);
	const parts = replyMessages(req, text, 400);
	expect(parts.length).toBeGreaterThan(10);
	// A part every 15 s: more than the connection's quiet time and the request's bound have passed long before the last.
	for (const part of parts.slice(0, -1)) {
		ws.sayText(part);
		vi.advanceTimersByTime(15_000);
	}
	expect(parts.length * 15_000).toBeGreaterThan(QUIET_MS + PONG_MS + REPLY_MS);
	expect(ws.pings()).toHaveLength(0);
	expect(status).toEqual([true]);
	expect(outcomes).toEqual([]);
	ws.sayText(parts.at(-1) as string);
	await Promise.resolve();
	expect(outcomes).toEqual([JSON.parse(text)]);
});

test("a request waiting for a big reply gives up when its bound passes without a part", async () => {
	const { s, ws } = connected();
	const outcome = s.rpc("L1", { type: "get_entries" }).catch((e: unknown) => e);
	const req = lastReq(ws);
	const parts = replyMessages(req, entriesText(40), 400);
	ws.sayText(parts[0] as string);
	// The connection answers whatever it is asked; the reply is what stops.
	passWhileAnswering(ws, REPLY_MS - 1000);
	ws.sayText(parts[1] as string);
	passWhileAnswering(ws, REPLY_MS - 1000);
	let settled = false;
	void outcome.then(() => {
		settled = true;
	});
	await Promise.resolve();
	expect(settled).toBe(false);
	passWhileAnswering(ws, 2000);
	const error = (await outcome) as ReplyError;
	expect(error.code).toBe("timeout");
	// What comes of it later is nothing.
	for (const part of parts.slice(2)) ws.sayText(part);
});

test("parts that stop coming on a connection that says nothing else are a dead connection", async () => {
	const { s, ws, status } = connected();
	const outcome = s.rpc("L1", { type: "get_entries" }).catch((e: unknown) => e);
	const parts = replyMessages(lastReq(ws), entriesText(40), 400);
	ws.sayText(parts[0] as string);
	ws.sayText(parts[1] as string);
	// Nothing more, and nothing answers the question the page asks.
	vi.advanceTimersByTime(QUIET_MS + 6000 + PONG_MS + 100);
	await Promise.resolve();
	expect(status).toEqual([true, false]);
	expect(((await outcome) as ReplyError).code).toBe("connection-lost");
	// A new connection does not inherit half a reply: its parts are its own.
	vi.advanceTimersByTime(1000);
	const next = FakeWS.instances.at(-1) as FakeWS;
	next.open();
	const again = s.rpc("L1", { type: "get_entries" }).catch((e: unknown) => e);
	const text = entriesText(40);
	for (const part of replyMessages(lastReq(next), text, 400)) next.sayText(part);
	expect(await again).toEqual(JSON.parse(text));
});

test("a big reply whose text is not JSON fails its request instead of leaving it waiting", async () => {
	const { s, ws } = connected();
	const outcome = s.rpc("L1", { type: "get_entries" }).catch((e: unknown) => e);
	for (const part of replyMessages(lastReq(ws), `{"entries":[${"1,".repeat(300)}`, 400)) ws.sayText(part);
	const error = (await outcome) as ReplyError;
	expect(error).toBeInstanceOf(ReplyError);
	expect(error.code).toBe("bad-reply");
});

test("a connection that never opens (its handshake was lost) is given up on and tried again", () => {
	const s = new Socket();
	s.connect();
	const first = FakeWS.instances.at(-1) as FakeWS;
	vi.advanceTimersByTime(CONNECT_MS - 100);
	expect(FakeWS.instances).toHaveLength(1);
	vi.advanceTimersByTime(200);
	expect(first.closed).toBe(true);
	// Tried again, after the usual wait.
	vi.advanceTimersByTime(1000);
	expect(FakeWS.instances).toHaveLength(2);
	const second = FakeWS.instances.at(-1) as FakeWS;
	second.open();
	// One that opens in time is left alone.
	vi.advanceTimersByTime(CONNECT_MS * 2);
	expect(second.closed).toBe(false);
});

test("a request made while there is no connection fails when the connection is given up on, and is not sent when one returns", async () => {
	const s = new Socket();
	s.connect();
	const first = FakeWS.instances.at(-1) as FakeWS;
	const waiting = s.rpc("L1", { type: "get_state" }).catch((e: unknown) => e);
	vi.advanceTimersByTime(REPLY_MS + 1);
	expect(await waiting).toBeInstanceOf(ReplyError);
	first.open();
	expect(first.sent.filter((m) => m.t === "rpc")).toEqual([]);
});

/**
 * Through Cloudflare's tunnel the connection crosses a proxy that drops a WebSocket nothing has crossed for about 100 s.
 * The page's own question to a quiet connection (a message each way every `QUIET_MS` plus the look interval) is what keeps
 * it open: the server says nothing on its own when no conversation is working.
 */
test("a connection that nothing but the page's own question crosses stays open through a proxy that drops one idle for 100 s", async () => {
	const PROXY_IDLE_LIMIT_MS = 100_000;
	const { ws, status } = connected();
	let lastCrossed = Date.now();
	let longestIdle = 0;
	let dropped = false;
	const answered = new Set<string>();
	// Five minutes (the page was idle for 120 s five times over): every second the proxy looks, and the server answers what it is asked.
	for (let t = 0; t < 300_000 && !dropped; t += 1000) {
		const sentBefore = ws.sent.length;
		vi.advanceTimersByTime(1000);
		if (ws.sent.length > sentBefore) lastCrossed = Date.now();
		for (const ping of ws.pings()) {
			if (ping.req && !answered.has(ping.req)) {
				answered.add(ping.req);
				ws.reply(ping.req, []);
				await Promise.resolve();
				lastCrossed = Date.now();
			}
		}
		longestIdle = Math.max(longestIdle, Date.now() - lastCrossed);
		if (Date.now() - lastCrossed > PROXY_IDLE_LIMIT_MS) dropped = true;
	}
	expect(dropped).toBe(false);
	expect(longestIdle).toBeLessThanOrEqual(QUIET_MS + 6000);
	expect(FakeWS.instances).toHaveLength(1);
	expect(ws.closed).toBe(false);
	expect(status).toEqual([true]);
});
