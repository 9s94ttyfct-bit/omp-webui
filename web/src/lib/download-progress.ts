import { CSRF_HEADER, type DownloadProgress } from "@shared/transfer.ts";
import { create } from "zustand";
import { remoteSample } from "./remote-sync.ts";
import { homeScreenApp } from "./save.ts";

/**
 * A remote Mac can count what WebKit received and confirm the save. An iOS Home Screen app reads the stream itself.
 * Other browsers (and older Mac apps) can only ask what the server handed to the connection, which may be ahead of
 * the receiver. All three use the same random `progress` id, never the filename, and the same per-conversation list.
 */
export interface DownloadRow extends DownloadProgress {
	key: string;
	name: string;
	source: "mac" | "share" | "server";
	started: number;
	heard: boolean;
	choosing: boolean;
	/** Monotonic times (ms). A save panel can be open indefinitely; don't count that time towards the rate. */
	sampled: number;
	moved: number;
	/** Smoothed bytes per second. Null until measured, zero when stalled. */
	speed: number | null;
}

type Reading = Omit<DownloadProgress, "state" | "total"> & {
	state: DownloadProgress["state"] | "choosing";
	total?: number | null;
};

const POLL_MS = 700;
const STALL_MS = 4_000;
/** A link that neither WebKit nor the host ever saw was not followed. */
const UNHEARD_MS = 20_000;

export const useDownloads = create<{ rows: DownloadRow[] }>(() => ({ rows: [] }));
useDownloads.subscribe(({ rows }) => {
	let down = 0;
	for (const row of rows) if (row.state === "running") down += row.speed ?? 0;
	remoteSample({ down: Math.round(down) });
});

const EMPTY: DownloadRow[] = [];

/** The downloads of one conversation, newest last. */
export function useDownloadRows(key: string): DownloadRow[] {
	const rows = useDownloads((s) => s.rows);
	const mine = rows.filter((r) => r.key === key);
	return mine.length ? mine : EMPTY;
}

/** How far the conversation's running downloads have got together: a share (0…1), `null` when one has no size, or `false` when none runs. */
export function useDownloadShare(key: string): number | null | false {
	return useDownloads((s) => {
		const running = s.rows.filter((r) => r.key === key && r.state === "running");
		if (!running.length) return false;
		if (running.some((r) => r.total === null)) return null;
		const total = running.reduce((n, r) => n + (r.total ?? 0), 0);
		return total > 0 ? Math.min(1, running.reduce((n, r) => n + r.sent, 0) / total) : 0;
	});
}

const isRunning = (r: DownloadRow) => r.state === "running";
const update = (change: (rows: DownloadRow[]) => DownloadRow[]) =>
	useDownloads.setState((s) => ({ rows: change(s.rows) }));

/** Smooth bursts over about two seconds. After a pause, start fresh rather than predicting from the old connection. */
export function sampleDownload(row: DownloadRow, reading: Reading, now: number): DownloadRow {
	const { sent, state } = reading;
	const elapsed = now - row.sampled;
	const moved = sent !== row.sent || state === "choosing" ? now : row.moved;
	let speed = row.speed;
	if (state !== "running" || sent < row.sent) speed = null;
	else if (now - moved >= STALL_MS) speed = 0;
	else if (elapsed > 0 && (sent > row.sent || speed)) {
		const rate = ((sent - row.sent) * 1000) / elapsed;
		speed = speed && elapsed < STALL_MS ? rate + (speed - rate) * Math.exp(-elapsed / 2000) : rate;
	}
	return {
		...row,
		sent,
		total: reading.total ?? row.total,
		state: state === "choosing" ? "running" : state,
		heard: true,
		choosing: state === "choosing",
		sampled: now,
		moved,
		speed,
	};
}

// The share sheet's stream updates a counter per chunk, not the React store. Only active transfers have a counter.
const sharing = new Map<string, DownloadProgress>();
export function shareCounter(url: string): DownloadProgress | undefined {
	const id = new URLSearchParams(url.split("?", 2)[1]).get("progress");
	return id ? sharing.get(id) : undefined;
}

const macBridge = () => window.webkit?.messageHandlers?.ompwDownloads;

/** One receiver per page. Never fall back to server completion while a native save is pending. */
async function readProgress(source: DownloadRow["source"], ids: string[]): Promise<Reading[]> {
	if (source === "share") return [...sharing.values()];
	if (source === "mac") {
		const reply = (await macBridge()?.postMessage(ids)) as { downloads: Reading[] };
		return reply.downloads;
	}
	const res = await fetch(`/api/folder/progress?ids=${ids.join(",")}`, {
		cache: "no-store",
		signal: AbortSignal.timeout(6000),
	});
	if (!res.ok) throw new Error(res.statusText);
	return (await res.json()).downloads;
}

let timer: ReturnType<typeof setTimeout> | null = null;

async function poll(): Promise<void> {
	const running = useDownloads.getState().rows.filter(isRunning);
	if (running.length) {
		const readings = await readProgress(
			running[0].source,
			running.map((r) => r.id),
		).catch(() => null);
		const said = new Map(readings?.map((d) => [d.id, d]));
		const now = performance.now();
		update((rows) => {
			const next: DownloadRow[] = [];
			for (const r of rows) {
				// A reply in flight must not resurrect a cancelled transfer or time out one started since the request.
				if (!isRunning(r) || !running.includes(r)) {
					next.push(r);
					continue;
				}
				const d = said.get(r.id);
				if (d) {
					if (r.source === "share" && d.state !== "running") sharing.delete(r.id);
					next.push(sampleDownload(r, d, now));
				} else if (readings && now - r.started > UNHEARD_MS) {
					if (r.heard) next.push({ ...r, state: "failed", sampled: now });
				} else {
					// A disconnected host doesn't mean the download failed, but its last speed is no longer useful.
					next.push(now - r.moved >= STALL_MS && r.speed !== 0 ? { ...r, speed: 0 } : r);
				}
			}
			return next;
		});
	}
	timer = null;
	schedule();
}

function schedule(): void {
	if (timer === null && useDownloads.getState().rows.some(isRunning)) timer = setTimeout(() => void poll(), POLL_MS);
}

/** The address to hand the browser, carrying the id the receiver and the server follow it by. */
export function followDownload(key: string, url: string, name: string, total: number | null): string {
	// Not `crypto.randomUUID`: a page on the network over plain HTTP is no secure context, and has none.
	const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
	const started = performance.now();
	const source = homeScreenApp() ? "share" : macBridge() ? "mac" : "server";
	const row: DownloadRow = {
		id,
		key,
		name,
		source,
		sent: 0,
		total,
		state: "running",
		started,
		heard: false,
		choosing: false,
		sampled: started,
		moved: started,
		speed: null,
	};
	if (source === "share") sharing.set(id, { id, sent: 0, total, state: "running" });
	update((rows) => [...rows, row]);
	schedule();
	return `${url}${url.includes("?") ? "&" : "?"}progress=${id}`;
}

/** Stop a running download: the server ends it, and the browser shows it failed. */
export async function cancelDownload(id: string): Promise<void> {
	const cancelled = await fetch("/api/folder/progress/cancel", {
		method: "POST",
		headers: { "content-type": "application/json", [CSRF_HEADER]: "1" },
		body: JSON.stringify({ id }),
	})
		.then(async (r) => r.ok && (await r.json()).cancelled)
		.catch(() => false);
	// If the host already finished sending, WebKit may still be saving. Wait for its actual result.
	if (!cancelled) return;
	sharing.delete(id);
	update((rows) =>
		rows.map((r) => (r.id === id && isRunning(r) ? { ...r, state: "aborted", sampled: performance.now() } : r)),
	);
}

/** Take the conversation's downloads that are over off its list. */
export function clearDownloads(key: string): void {
	update((rows) => rows.filter((r) => r.key !== key || isRunning(r)));
}
