import type { SessionSummary } from "@shared/protocol.ts";
import { api } from "./api.ts";
import { peekCachedConversation, putCachedConversation } from "./offline-cache.ts";
import { offlineCacheEnabled } from "./offline-settings.ts";

const PREFETCH_COUNT = 5;
const PREFETCH_DELAY_MS = 1200;

let scheduledHandle: ReturnType<typeof setTimeout> | number | null = null;
let runSerial = 0;
/**
 * The conversations the last prefetch was for, newest first: a list that changes while a conversation runs (its time and size,
 * every second or two) asks again only when another conversation comes into the five or one leaves them.
 */
let warmed: string | null = null;

function cancelScheduledIdle(): void {
	if (scheduledHandle === null) return;
	const rIC = (globalThis as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
	if (typeof scheduledHandle === "number" && rIC) {
		try {
			rIC(scheduledHandle);
		} catch {
			clearTimeout(scheduledHandle);
		}
	} else {
		clearTimeout(scheduledHandle);
	}
	scheduledHandle = null;
}

function scheduleIdle(fn: () => void): void {
	cancelScheduledIdle();
	const rIC = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
		.requestIdleCallback;
	if (typeof rIC === "function") {
		scheduledHandle = rIC(fn, { timeout: PREFETCH_DELAY_MS * 2 });
		return;
	}
	scheduledHandle = setTimeout(fn, PREFETCH_DELAY_MS);
}

/**
 * With the offline cache on and the page online, keep the ends of the five most recent conversations that are not archived, one
 * after the other while the browser is idle: once per start of the page, and again when another conversation comes into the five.
 */
export function scheduleOfflinePrefetch(sessions: readonly SessionSummary[], archived: readonly string[]): void {
	if (!offlineCacheEnabled()) return;
	if (typeof navigator !== "undefined" && navigator.onLine === false) return;

	const archivedSet = new Set(archived);
	const targets = [...sessions]
		.filter((s) => !archivedSet.has(s.file))
		.sort((a, b) => b.modifiedAt - a.modifiedAt)
		.slice(0, PREFETCH_COUNT)
		.map((s) => s.file);
	const key = targets.join("\0");
	if (targets.length === 0 || key === warmed) return;
	runSerial++;
	const mine = runSerial;
	warmed = key;
	scheduleIdle(() => {
		scheduledHandle = null;
		void warmSequentially(targets, mine);
	});
}

/** Stop what is queued or going on; the next list warms the five again (they may not all have been kept). */
export function cancelOfflinePrefetch(): void {
	runSerial++;
	warmed = null;
	cancelScheduledIdle();
}

async function warmSequentially(files: readonly string[], runId: number): Promise<void> {
	for (const file of files) {
		if (runId !== runSerial || !offlineCacheEnabled()) return;
		if (typeof navigator !== "undefined" && navigator.onLine === false) return;
		try {
			const cached = await peekCachedConversation(file);
			if (runId !== runSerial) return;
			await api.history(file, { kind: "tail" }, undefined, {
				knownEtag: cached?.etag ?? null,
				cachedAnswer: cached?.answer ?? null,
				// The page's own memory of ends is for what the reader opens: a warmed end must not push out the one on screen.
				remember: false,
				onNetworkAnswer: (etag, answer) => {
					if (runId === runSerial && offlineCacheEnabled())
						void putCachedConversation({ file, etag, answer, touch: false });
				},
			});
		} catch {
			// Best-effort prefetch; stop or skip cleanly if offline or auth changed.
		}
		await new Promise<void>((r) => setTimeout(r, 150));
	}
}
