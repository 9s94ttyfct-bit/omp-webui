import type { ErrorParams } from "@shared/error-info.ts";
import {
	type ClientMessage,
	type EventCursor,
	type LiveListing,
	MAX_WS_MESSAGE_BYTES,
	type ServerMessage,
} from "@shared/protocol.ts";
import { ReplyAssembler } from "@shared/reply-parts.ts";
import { t } from "../i18n/index.ts";
import { FrameBatcher } from "./frame-batch.ts";
import { randomId } from "./random-id.ts";
import { remotePath } from "./remote-path.ts";
import { remoteSample, remoteState } from "./remote-sync.ts";
import { homeScreenApp } from "./save.ts";
import { inRemoteShell } from "./shell-notify.ts";
import { noteMessageSent } from "./usage-days.ts";

type Listener = (msg: ServerMessage) => void;
type Outgoing = ClientMessage extends infer M ? (M extends { req: string } ? Omit<M, "req"> : never) : never;

/** A connection nothing has been heard on for this long is asked something it must answer (see `Socket.look`). */
export const QUIET_MS = 20_000;
/** A connection that does not answer within this long is given up on, and made again. */
export const PONG_MS = 10_000;
/** A connection that has not opened within this long is given up on, and tried again: a handshake can be lost for good. */
export const CONNECT_MS = 10_000;
/** How often the connection is looked at. */
const LOOK_MS = 5_000;
/** Allow ordinary timer jitter; a longer gap can be a suspension even if no lifecycle event came through. */
const GAP_MS = LOOK_MS + 1_000;
/** A fast reply can arrive between the lifecycle events for one return. */
const RESUME_BURST_MS = 1_000;
/**
 * How long a quick request waits. An unacknowledged send is checked separately before reporting uncertainty.
 */
export const REPLY_MS = 45_000;
/** Starting a process (a resume restores a model, reads a conversation) takes longer than a click's request. */
const OPEN_MS = 120_000;
/** The close code with which the server ends a remote page's socket once its Cloudflare Access token has expired. */
const ACCESS_EXPIRED_CLOSE = 4401;

/**
 * The size in bytes of `text` as the server counts it when it is over `MAX_WS_MESSAGE_BYTES`, else null. A character is at
 * most 3 bytes, so only a text that could be over is measured.
 */
export function oversize(text: string): number | null {
	if (text.length * 3 <= MAX_WS_MESSAGE_BYTES) return null;
	const bytes = new TextEncoder().encode(text).byteLength;
	return bytes > MAX_WS_MESSAGE_BYTES ? bytes : null;
}

/** The omp commands a click's answer is waited for: they reply as soon as omp has taken them. */
const QUICK_COMMANDS = /^(get_|set_|predict_word|abort|cancel_subagent$|remove_queued_message$|fork$|branch$|goal$)/;

/**
 * How long a request waits. `reply`: for the answer, null for as long as it takes. `ack`: for the server to say it
 * handed the command to omp (`ack` of `ClientMessage`); once it has, the answer is waited for as `reply` says. A
 * request that waits for as long as it takes still ends when the connection does: the liveness check (`Socket.look`)
 * gives up on one that is dead and everything that waits on it fails.
 *
 * Except what the server has acknowledged: omp has that command, and a connection that ends before omp answers says
 * nothing of how it went. Such a request resolves with no answer rather than failing, so that what the user typed is not
 * given back to be sent twice: what omp made of it shows in the entries the page reads when it attaches again.
 */
export interface Bound {
	ack?: number;
	reply: number | null;
}

/**
 * How long to wait for `msg`. A `!command` replies when it exits, `/compact` and the other slash commands when they are
 * done, `retry_now` when omp has redone the turn: no bound. A prompt (and a steer) is answered when omp has taken it
 * in, which is at once unless omp holds it: behind a compaction or a handoff for minutes, and for other reasons that are
 * omp's to add. So only the server's acknowledgement is bounded, which says the message is where it can be answered;
 * a missed acknowledgement triggers a receipt check, not another send. A slash command is acknowledged too:
 * one that omp is running when the connection drops is not given back to be run twice. Starting a goal is answered at
 * once, but it is what the user typed too, so it is acknowledged as well.
 */
function replyBound(msg: Outgoing): Bound {
	// A switch of mode, and a Force restart, end the conversation's omp and resume it: as long as a start takes.
	if (msg.t === "open" || msg.t === "set_mode" || msg.t === "force_restart") return { reply: OPEN_MS };
	if (msg.t === "retry_now") return { reply: null };
	if (msg.t !== "rpc") return { reply: REPLY_MS };
	const type = String(msg.command.type);
	if (type === "prompt" || type === "steer") return { ack: REPLY_MS, reply: null };
	if (type === "goal" && msg.command.op === "create") return { ack: REPLY_MS, reply: REPLY_MS };
	return { reply: QUICK_COMMANDS.test(type) ? REPLY_MS : null };
}

interface Pending {
	resolve: (v: unknown) => void;
	reject: (e: Error) => void;
	/** Ends the wait when no acknowledgement or answer comes (see `replyBound`). */
	timer?: ReturnType<typeof setTimeout>;
	/** The server took the command: from here the wait is for the answer. Set for a request that asked for it. */
	acked?: () => void;
	/** The server has handed the command to omp (`acked` ran): the connection ending does not fail it (see `Bound`). */
	handedOver?: boolean;
	/** After a disconnect, only this receipt is queried on the new socket. The original command is never replayed. */
	delivery?: { liveId: string; sendId: string; checking: boolean };
	/** A part of the reply came in (see `shared/reply-parts.ts`): the wait for it starts again. */
	progress?: () => void;
}

export class ReplyError extends Error {
	constructor(
		message: string,
		readonly code?: string,
		readonly params?: ErrorParams,
	) {
		super(message);
	}
}

const unconfirmed = () => new ReplyError(t("common.sendUnconfirmed"), "send-unconfirmed");

/** Reconnecting WebSocket with request/reply correlation. */
export class Socket {
	private ws: WebSocket | null = null;
	private owner = "";
	private chatUpload = false;
	private deliveries?: typeof import("./delivery.ts");
	private seq = 0;
	private readonly cursors = new Map<string, EventCursor>();

	cursor(liveId: string): EventCursor | undefined {
		return this.cursors.get(liveId);
	}
	private pending = new Map<string, Pending>();
	private listeners = new Set<Listener>();
	/** Sent on the next open; `req` marks requests, which are dropped once rejected. */
	private queue: { text: string; req?: string }[] = [];
	private retry = 0;
	connected = false;
	private statusListeners = new Set<(c: boolean) => void>();
	private resumeListeners = new Set<(listed: LiveListing[]) => void>();
	/** Streamed tokens wait here for the next paint, so a burst of them is one store write (see `FrameBatcher`). */
	private inbox = new FrameBatcher((msg) => this.dispatch(msg));
	/** The parts of big replies that have come in, until their last one does. */
	private parts = new ReplyAssembler();
	private watching = false;
	private heard = 0;
	private looked = 0;
	private away = false;
	private resumed = -Infinity;
	private probe: { req: string; foreground: boolean; hiddenGrace?: boolean } | null = null;
	/** Wall-clock deadline for whichever is pending: opening, retrying, or the liveness reply. */
	private due = Infinity;
	private timer?: ReturnType<typeof setTimeout>;
	/** Whether the page is finding out if its sign-in has ended (see `signedOut`). */
	private checking = false;

	connect(): void {
		if (this.watching) return;
		this.watching = true;
		this.looked = Date.now();
		setInterval(() => this.look(), LOOK_MS);
		if (typeof document !== "undefined") {
			this.away = !this.visible();
			const away = () => {
				this.away = true;
				this.inbox.flush();
			};
			const wake = () => {
				if (this.visible()) this.look(true);
			};
			document.addEventListener("visibilitychange", () => (this.visible() ? wake() : away()));
			window.addEventListener("pagehide", away);
			window.addEventListener("pageshow", (e) => {
				if (e.persisted) wake();
			});
			const remote = inRemoteShell();
			window.addEventListener("online", () => {
				if (this.visible()) this.look(true, remote);
			});
			window.addEventListener("focus", () => {
				// A remote window in an older Mac app may get focus without ever becoming hidden.
				if (remote || this.away || Date.now() - this.looked > GAP_MS || homeScreenApp()) wake();
			});
			if (remote) {
				// A refused window is locked until sign-in. A route change must not redial with the old login.
				window.addEventListener("ompw-unauthorized", () => {
					this.owner = "";
					void this.deliveries?.recoverDeliveries("");
					if (this.ws) this.giveUp(this.ws);
					this.schedule();
				});
				window.addEventListener("ompw-remote-sync", (event) => {
					const reason = (event as CustomEvent).detail;
					if (reason === "focus") wake();
					else if (reason === "recover" || reason === "manual") {
						// A deliberate click after a completed refresh is a new request; one in flight is shared.
						if (reason === "manual") this.resumed = -Infinity;
						this.look(true, true);
					}
				});
			}
		}
		this.open();
	}

	private visible(): boolean {
		return typeof document !== "undefined" && document.visibilityState === "visible";
	}

	private schedule(ms = 0): void {
		clearTimeout(this.timer);
		this.due = ms ? Date.now() + ms : Infinity;
		if (ms) this.timer = setTimeout(() => this.look(), ms);
	}

	private open(): void {
		const ws = new WebSocket(remotePath().control);
		this.ws = ws;
		this.schedule(CONNECT_MS);
		ws.onopen = () => {
			if (this.ws !== ws) return;
			this.schedule();
			this.retry = 0;
			this.heard = Date.now();
			for (const [req, { delivery }] of this.pending) {
				if (!delivery?.checking) continue;
				const { liveId, sendId } = delivery;
				ws.send(
					JSON.stringify({
						t: "send_status",
						req,
						liveId,
						sendId,
						...(this.owner && { observe: true }),
					} satisfies ClientMessage),
				);
			}
			this.setConnected(true);
			for (const m of this.queue.splice(0)) ws.send(m.text);
		};
		ws.onmessage = (ev) => {
			if (this.ws !== ws) return;
			this.heard = Date.now();
			// A part of a big reply is heard when it arrives, which is how a slow connection is told from a dead one.
			const part = typeof ev.data === "string" ? this.parts.push(ev.data) : null;
			if (part) {
				this.pending.get(part.req)?.progress?.();
				if (part.data !== null) this.inbox.push(this.replyOf(part.req, part.data));
				return;
			}
			let msg: ServerMessage;
			try {
				msg = JSON.parse(ev.data);
			} catch {
				return;
			}
			// Count before batching: a rendered delta can contain several wire events. A partial snapshot is not a cursor.
			if (msg.t === "attached") {
				if (msg.cursor) this.cursors.set(msg.liveId, msg.cursor);
				else this.cursors.delete(msg.liveId);
			} else if (msg.t === "live_exit" || (msg.t === "frame" && msg.seq === undefined)) {
				this.cursors.delete(msg.liveId);
			} else if (msg.t === "frame" && msg.seq !== undefined) {
				const previous = this.cursors.get(msg.liveId);
				if (previous) {
					if (msg.seq <= previous.seq) return;
					if (msg.seq !== previous.seq + 1) {
						this.cursors.delete(msg.liveId);
						this.giveUp(ws, "gap");
						return;
					}
					previous.seq = msg.seq;
				}
			}
			this.inbox.push(msg);
		};
		ws.onclose = (ev) => {
			if (this.ws !== ws) return;
			// Through the tunnel the server ends the socket when the Cloudflare Access token has run out. Opening the socket
			// again with that token is refused until Cloudflare issues a new one, which it does for a page load (or shows
			// its sign-in): so the page is loaded again, not retried.
			if (ev.code === ACCESS_EXPIRED_CLOSE) {
				this.ws = null;
				this.schedule();
				location.reload();
				return;
			}
			// A socket that never opened was refused, which behind Cloudflare Access is also what a sign-in that has ended
			// looks like.
			if (!this.connected) void this.signedOut();
			this.lost("closed");
		};
	}

	/**
	 * Behind Cloudflare Access a sign-in that has ended answers every request, the socket's included, with a redirect to
	 * Access's own sign-in: another origin, which a socket cannot follow and a `fetch` is not allowed to read. All the
	 * socket learns is that its handshake failed, the same as when the network is down, and it would be retried for ever
	 * with a token that is no good. A request told not to follow redirects tells the two apart: the redirect comes back
	 * as an opaque response, a network that is down as an error. The page is then loaded again, which Access sends to
	 * its sign-in and, once signed in, back here.
	 */
	private async signedOut(): Promise<void> {
		if (this.checking) return;
		this.checking = true;
		try {
			const answer = await fetch("/api/meta", {
				redirect: "manual",
				cache: "no-store",
				signal: AbortSignal.timeout(CONNECT_MS),
			});
			if (this.connected) return;
			if (answer.type === "opaqueredirect") location.reload();
			else if (answer.status === 401 || answer.status === 403) window.dispatchEvent(new Event("ompw-unauthorized"));
		} catch {
			// The network is out: the next try finds out when it is back.
		} finally {
			this.checking = false;
		}
	}

	/** The reply a big answer's parts made up: its `data` is read once, from the whole text. A text that is not JSON fails the request. */
	private replyOf(req: string, data: string): ServerMessage {
		try {
			return { t: "reply", req, ok: true, data: JSON.parse(data) };
		} catch {
			return { t: "reply", req, ok: false, error: t("common.badReply"), code: "bad-reply" };
		}
	}

	/** The connection ended. Keep only sends whose acknowledgement may have been lost, with their original deadline. */
	private lost(reason: "closed" | "timeout" | "gap"): void {
		this.ws = null;
		this.probe = null;
		this.schedule(Math.min(10_000, 300 * 2 ** this.retry++));
		// What the connection said before it closed is applied before anything reacts to it closing.
		this.inbox.flush();
		this.setConnected(false);
		remoteSample({ reason });
		for (const [req, p] of this.pending) {
			if (p.delivery && !p.handedOver && !this.queue.some((m) => m.req === req)) {
				p.delivery.checking = true;
				continue;
			}
			clearTimeout(p.timer);
			this.pending.delete(req);
			// What the server handed to omp is not "not sent": see `Bound`.
			if (p.handedOver) {
				if (p.delivery) this.deliveries?.watchHandoff(p.delivery.sendId);
				p.resolve(undefined);
			} else p.reject(new ReplyError(t("common.connectionLost"), "connection-lost"));
		}
		// A queued request never reached the wire and was rejected above. Don't send it on the next connection.
		this.queue = this.queue.filter((m) => !m.req);
		this.parts.clear();
	}

	private look(wake = false, expedite = false): void {
		const now = Date.now();
		const gap = now - this.looked > GAP_MS;
		this.looked = now;
		const foreground = (wake || gap) && this.visible();
		const away = this.away;
		if (foreground) {
			this.away = false;
			this.inbox.flush();
		}

		const ws = this.ws;
		const overdue = now >= this.due;
		if (!ws || !this.connected) {
			if (foreground) this.resumed = now;
			// A new route or Sync now can skip a retry delay. Never replace a handshake in progress
			// or dial again after the server sent us to sign-in (no retry scheduled).
			if (overdue || (expedite && foreground && !ws && this.due !== Infinity)) {
				if (ws) this.giveUp(ws);
				else this.open();
			}
			return;
		}
		if (ws.readyState !== WebSocket.OPEN) {
			// Give a closing handshake time to deliver its close code (which can require signing in again).
			if (foreground) this.resumed = now;
			if (overdue || ws.readyState === WebSocket.CLOSED) this.giveUp(ws);
			else if (this.due === Infinity) this.schedule(PONG_MS);
			return;
		}

		const probe = this.probe;
		if (probe) {
			// A reply buffered before sleep proves neither that the route still works nor which processes run now.
			// Replace that probe once. Other events from this same return must not move its deadline.
			if (foreground && (!probe.foreground || gap || away)) {
				this.pending.delete(probe.req);
				this.ask(ws, true);
			} else if (overdue) {
				// A suspended timer may be delivered before the browser reports that the page is visible again.
				if (gap && !probe.hiddenGrace) {
					probe.hiddenGrace = true;
					this.schedule(PONG_MS);
				} else {
					if (probe.foreground) this.resumed = now;
					this.giveUp(ws);
				}
			}
		} else {
			const resume = foreground && (away || gap || now - this.resumed >= RESUME_BURST_MS);
			if (resume || now - this.heard >= QUIET_MS) this.ask(ws, resume);
		}
	}

	/** Both quiet heartbeats and foreground probes ask the same cheap question. Only a foreground answer updates the UI. */
	private ask(ws: WebSocket, foreground: boolean): void {
		const req = `r${++this.seq}`;
		const started = performance.now();
		const probe = { req, foreground };
		this.probe = probe;
		if (foreground) remoteState("socket", "syncing");
		const done = () => {
			if (this.probe !== probe) return;
			this.probe = null;
			this.schedule();
		};
		this.pending.set(req, {
			resolve: (listed) => {
				done();
				remoteSample({ rtt: Math.round(performance.now() - started) });
				if (!probe.foreground) return;
				if (!this.away && this.visible()) {
					this.resumed = Date.now();
					for (const fn of this.resumeListeners) fn(listed as LiveListing[]);
				}
				remoteState("socket", "connected");
			},
			reject: () => {
				done();
				if (foreground && this.connected) remoteState("socket", "delayed");
			},
			progress: () => {
				if (!probe.foreground) this.schedule(PONG_MS);
			},
		});
		this.schedule(PONG_MS);
		ws.send(JSON.stringify({ t: "list_lives", req }));
	}

	/** Stop using a connection that does not answer, whether or not it ever says it is closed. */
	private giveUp(ws: WebSocket, reason: "timeout" | "gap" = "timeout"): void {
		ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
		try {
			ws.close();
		} catch {
			// a socket that cannot be closed is as good as closed
		}
		this.lost(reason);
	}

	/** Hand one message from the server to whoever waits for it: the caller of a request, or the listeners. */
	private dispatch(msg: ServerMessage): void {
		if (msg.t === "hello" && typeof window !== "undefined") {
			this.owner = msg.deliveryScope ?? "";
			this.chatUpload = msg.chatUpload === true;
			if (this.owner || this.deliveries)
				void import("./delivery.ts").then((delivery) => {
					this.deliveries = delivery;
					void delivery.recoverDeliveries(this.owner);
				});
		}
		if (msg.t === "ack") {
			this.pending.get(msg.req)?.acked?.();
			return;
		}
		if (msg.t === "reply") {
			const p = this.pending.get(msg.req);
			if (p) {
				clearTimeout(p.timer);
				this.pending.delete(msg.req);
				if (!msg.ok)
					p.reject(
						msg.code === "send-unconfirmed" || p.delivery?.checking
							? unconfirmed()
							: new ReplyError(msg.error, msg.code, msg.params),
					);
				else if (!p.delivery?.checking) p.resolve(msg.data);
				else if (msg.data === true || msg.data === "handed") {
					if (msg.data === "handed") this.deliveries?.watchHandoff(p.delivery.sendId);
					p.resolve(undefined);
				} else if (msg.data === false) p.reject(new ReplyError(t("common.sendRejected"), "send-rejected"));
				else p.reject(unconfirmed());
			}
			return;
		}
		for (const l of this.listeners) l(msg);
	}

	private setConnected(c: boolean): void {
		this.connected = c;
		for (const l of this.statusListeners) l(c);
	}

	onStatus(fn: (c: boolean) => void): () => void {
		this.statusListeners.add(fn);
		return () => this.statusListeners.delete(fn);
	}

	onResume(fn: (listed: LiveListing[]) => void): () => void {
		this.resumeListeners.add(fn);
		return () => this.resumeListeners.delete(fn);
	}

	on(fn: Listener): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}

	private raw(text: string, req?: string): void {
		if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(text);
		else this.queue.push({ text, req });
	}

	/** Fire-and-forget message (no reply expected). */
	post(msg: Exclude<ClientMessage, { req: string }>): void {
		if (msg.t === "detach") this.cursors.delete(msg.liveId);
		const text = JSON.stringify(msg);
		// The server closes the whole socket on a message over its limit, and every request on it fails with it.
		if (oversize(text) !== null) return;
		this.raw(text);
	}

	/**
	 * Send a request and wait for its answer, as long as `bound` says (by default, what `replyBound` says of its kind):
	 * past it the request fails with code `timeout` and an answer that comes later is ignored. A bound with `ack` makes
	 * the server say when it has handed the command to omp: until then the wait is `ack`, after it `reply`.
	 */
	request<T = unknown>(msg: Outgoing, bound: Bound = replyBound(msg)): Promise<T> {
		if (msg.t === "rpc" && bound.ack !== undefined && this.owner) {
			const owner = this.owner;
			return import("./delivery.ts").then(({ deliver }) =>
				deliver<T>(owner, msg, (prepared) => this.transmit<T>(prepared, bound), this.chatUpload),
			);
		}
		return this.transmit<T>(msg, bound);
	}

	private transmit<T>(msg: Outgoing, bound: Bound): Promise<T> {
		const req = `r${++this.seq}`;
		const { promise, resolve, reject } = Promise.withResolvers<T>();
		const entry: Pending = { resolve: resolve as (v: unknown) => void, reject };
		/** What is being waited for now, in ms (null: as long as it takes). */
		let waiting: number | null = null;
		/** Wait `ms` from now, in place of what was being waited for. */
		const wait = (ms: number | null) => {
			waiting = ms;
			clearTimeout(entry.timer);
			entry.timer = undefined;
			if (ms === null) return;
			entry.timer = setTimeout(() => {
				const delivery = entry.delivery;
				const queued = this.queue.some((m) => m.req === req);
				if (delivery && !queued && !delivery.checking && !entry.handedOver && this.connected) {
					// Keep the original correlation alive: either its late reply or a separate observation can win.
					const { liveId, sendId } = delivery;
					this.deliveries?.deliveryPhase(sendId, "checking");
					entry.timer = setTimeout(() => {
						this.pending.delete(req);
						reject(unconfirmed());
					}, REPLY_MS);
					void this.request<boolean | "handed" | null>({ t: "send_status", liveId, sendId, observe: true }).then(
						(answer) => {
							if (this.pending.get(req) !== entry || entry.handedOver || answer === null) return;
							if (answer === "handed") return entry.acked?.();
							this.pending.delete(req);
							clearTimeout(entry.timer);
							if (answer === true) entry.resolve(undefined);
							else reject(new ReplyError(t("common.sendRejected"), "send-rejected"));
						},
						() => {},
					);
					return;
				}
				this.pending.delete(req);
				if (queued) this.queue = this.queue.filter((m) => m.req !== req);
				if (delivery && !queued) reject(unconfirmed());
				else reject(new ReplyError(t("common.noAnswer", { s: Math.round(ms / 1000) }), "timeout"));
			}, ms);
		};
		const asked = bound.ack !== undefined && msg.t === "rpc";
		if (asked) entry.delivery = { liveId: msg.liveId, sendId: msg.sendId ?? randomId(), checking: false };
		const text = JSON.stringify({ ...msg, ...(asked ? { ack: true, sendId: entry.delivery?.sendId } : {}), req });
		// Over the server's limit the whole socket would be closed (code 1009), not just this message: the person is told
		// what is too large, and the other requests on the page go on (#381).
		const bytes = oversize(text);
		if (bytes !== null) {
			const mib = (n: number) => (n / 1024 / 1024).toFixed(1);
			reject(
				new ReplyError(
					t("common.messageTooLarge", { size: mib(bytes), limit: mib(MAX_WS_MESSAGE_BYTES) }),
					"too-large",
				),
			);
			return promise;
		}
		if (asked) {
			entry.acked = () => {
				entry.handedOver = true;
				if (entry.delivery) this.deliveries?.deliveryPhase(entry.delivery.sendId, "handed");
				wait(bound.reply);
			};
		}
		// A reply that comes in parts is on its way as long as parts come: each one starts the wait again.
		entry.progress = () => wait(waiting);
		wait(asked ? (bound.ack ?? null) : bound.reply);
		this.pending.set(req, entry);
		this.raw(text, req);
		return promise;
	}

	/**
	 * Forward one omp RPC command to a live session: a refresh the page makes by itself, which a paused one refuses.
	 * `slim`: the answer comes without what the page does not read of it — the system prompt and the bodies of the
	 * tool schemas (their names are kept). A state read asks for it: the whole prompt and every schema are tens of KB
	 * over the connection and parsed on the main thread for a page that reads neither (see `shared/slim.ts`).
	 */
	rpc<T = unknown>(liveId: string, command: Record<string, unknown>, slim = false): Promise<T> {
		return this.countMessage(command, this.request<T>({ t: "rpc", liveId, command, ...(slim ? { slim: true } : {}) }));
	}

	/** A prompt omp accepted is a day of use (the GitHub star prompt counts days); the reply goes on unchanged. */
	private countMessage<T>(command: Record<string, unknown>, reply: Promise<T>): Promise<T> {
		if (command.type === "prompt") reply.then(noteMessageSent, () => {});
		return reply;
	}

	/**
	 * Like `rpc`, for a command that is the answer to a click (a setting, a goal button, a rename…): a paused
	 * conversation answers it, and stays paused (see `Live.rpc` on the server). Never for polls and refreshes.
	 * `slim`: as for `rpc`.
	 */
	act<T = unknown>(liveId: string, command: Record<string, unknown>, slim = false): Promise<T> {
		return this.countMessage(
			command,
			this.request<T>({ t: "rpc", liveId, command, user: true, ...(slim ? { slim: true } : {}) }),
		);
	}

	/**
	 * The Stop button's command (`abort`, `abort_and_restore_queue`, `abort_bash`): the server carries it through until the
	 * conversation has stopped, or omp's process has been ended (see `Live.stop`), and answers then. Any other `abort` sent
	 * with `rpc` or `act` is omp's plain command.
	 */
	stop<T = unknown>(liveId: string, command: Record<string, unknown>): Promise<T> {
		return this.request<T>({ t: "rpc", liveId, command, stop: true });
	}
}

export const socket = new Socket();
