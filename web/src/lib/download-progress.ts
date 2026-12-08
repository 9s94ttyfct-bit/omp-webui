import { CSRF_HEADER, type DownloadProgress } from "@shared/transfer.ts";
import { create } from "zustand";

/**
 * The downloads of the Files tab and its previews, as far as they have got (#downloads). The browser saves each file
 * itself (`lib/save.ts`), so the page cannot see its bytes: it names the download (`progress=<id>` on its address) and
 * asks the server how much it has sent (`GET /api/folder/progress`), every `POLL_MS` while one runs. What the server says
 * is a little ahead of what the device has received; it is the most the page can know. Kept by conversation (`keyOf`) as
 * the uploads are, apart from the panel that shows them: closing the panel does not lose them.
 */

export interface DownloadRow {
	id: string;
	/** The conversation it is of (`keyOf(scope)`). */
	key: string;
	name: string;
	sent: number;
	/** Bytes in all; null for a ZIP, which is made as it is sent. */
	total: number | null;
	state: DownloadProgress["state"];
	/** When the page handed it to the browser (ms): one the server never hears of is let go after `UNHEARD_MS`. */
	started: number;
	/** Whether the server has said anything of it yet. */
	heard: boolean;
}

/** How often the server is asked while a download runs. */
const POLL_MS = 700;
/**
 * A download the server has not heard of this long after the page handed it over was never started (the save was
 * declined, a window that asks where to save was closed): its row goes.
 */
const UNHEARD_MS = 20_000;

interface Downloads {
	rows: DownloadRow[];
}

export const useDownloads = create<Downloads>(() => ({ rows: [] }));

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
		return total > 0 ? running.reduce((n, r) => n + r.sent, 0) / total : 0;
	});
}

const isRunning = (r: DownloadRow) => r.state === "running";

const update = (change: (rows: DownloadRow[]) => DownloadRow[]) =>
	useDownloads.setState((s) => ({ rows: change(s.rows) }));

let timer: ReturnType<typeof setTimeout> | null = null;

/** Ask the server about the downloads that run, and again in `POLL_MS` while any does. */
async function poll(): Promise<void> {
	timer = null;
	const running = useDownloads.getState().rows.filter(isRunning);
	if (!running.length) return;
	try {
		const res = await fetch(`/api/folder/progress?ids=${running.map((r) => r.id).join(",")}`, {
			cache: "no-store",
		});
		if (res.ok) {
			const { downloads } = (await res.json()) as { downloads: DownloadProgress[] };
			const said = new Map(downloads.map((d) => [d.id, d]));
			const now = Date.now();
			update((rows) =>
				rows.flatMap((r) => {
					const d = said.get(r.id);
					if (d) return [{ ...r, sent: d.sent, total: d.total ?? r.total, state: d.state, heard: true }];
					// Not (or no longer) known to the server: never started, or ended long before this page asked.
					if (isRunning(r) && now - r.started > UNHEARD_MS) return r.heard ? [{ ...r, state: "failed" }] : [];
					return [r];
				}),
			);
		}
	} catch {
		// The server is away for a moment: asked again in a while.
	}
	schedule();
}

function schedule(): void {
	if (timer === null && useDownloads.getState().rows.some(isRunning)) timer = setTimeout(() => void poll(), POLL_MS);
}

/**
 * Follow the download of `url` (a file of the conversation `key`, or its ZIP) named `name`: the address to hand the browser,
 * which carries the name the server follows it by.
 */
export function followDownload(key: string, url: string, name: string, total: number | null): string {
	// Not `crypto.randomUUID`: a page on the network over plain HTTP is no secure context, and has none.
	const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
	update((rows) => [...rows, { id, key, name, sent: 0, total, state: "running", started: Date.now(), heard: false }]);
	schedule();
	return `${url}${url.includes("?") ? "&" : "?"}progress=${id}`;
}

/** Stop a running download: the server ends it, and the browser shows it failed. */
export async function cancelDownload(id: string): Promise<void> {
	update((rows) => rows.map((r) => (r.id === id && isRunning(r) ? { ...r, state: "aborted" } : r)));
	await fetch("/api/folder/progress/cancel", {
		method: "POST",
		headers: { "content-type": "application/json", [CSRF_HEADER]: "1" },
		body: JSON.stringify({ id }),
	}).catch(() => {});
}

/** Take the conversation's downloads that are over off its list. */
export function clearDownloads(key: string): void {
	update((rows) => rows.filter((r) => r.key !== key || isRunning(r)));
}
