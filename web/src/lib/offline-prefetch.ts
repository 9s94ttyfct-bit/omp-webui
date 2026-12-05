import type { SessionSummary } from "@shared/protocol.ts";
import { api } from "./api.ts";
import { getCachedConversation, putCachedConversation } from "./offline-cache.ts";
import { offlineCacheEnabled } from "./offline-settings.ts";

const PREFETCH_COUNT = 5;
const PREFETCH_DELAY_MS = 1200;

let scheduledHandle: ReturnType<typeof setTimeout> | number | null = null;
let runSerial = 0;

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
 * After session list loads online and offline caching is enabled, serially warm up the
 * tail of up to 5 most recent non-archived conversations in IndexedDB during browser idle time.
 */
export function scheduleOfflinePrefetch(sessions: readonly SessionSummary[], archived: readonly string[]): void {
	runSerial++;
	const mine = runSerial;
	cancelScheduledIdle();
	if (!offlineCacheEnabled()) return;
	if (typeof navigator !== "undefined" && navigator.onLine === false) return;

	const archivedSet = new Set(archived);
	const targets = [...sessions]
		.filter((s) => !archivedSet.has(s.file))
		.sort((a, b) => b.modifiedAt - a.modifiedAt)
		.slice(0, PREFETCH_COUNT)
		.map((s) => s.file);
	if (targets.length === 0) return;

	scheduleIdle(() => {
		scheduledHandle = null;
		void warmSequentially(targets, mine);
	});
}

export function cancelOfflinePrefetch(): void {
	runSerial++;
	cancelScheduledIdle();
}

async function warmSequentially(files: readonly string[], runId: number): Promise<void> {
	for (const file of files) {
		if (runId !== runSerial || !offlineCacheEnabled()) return;
		if (typeof navigator !== "undefined" && navigator.onLine === false) return;
		try {
			const cached = await getCachedConversation(file);
			if (runId !== runSerial) return;
			await api.history(file, { kind: "tail" }, undefined, {
				knownEtag: cached?.etag ?? null,
				cachedAnswer: cached?.answer ?? null,
				onNetworkAnswer: (etag, answer) => {
					if (offlineCacheEnabled()) void putCachedConversation({ file, etag, answer });
				},
			});
		} catch {
			// Best-effort prefetch; stop or skip cleanly if offline or auth changed.
		}
		await new Promise<void>((r) => setTimeout(r, 150));
	}
}
