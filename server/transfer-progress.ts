import type { DownloadProgress as DownloadState } from "../shared/transfer.ts";
import { TransferError } from "./transfer-core.ts";

/**
 * How far each download has got, for the page that started it (#downloads): the browser saves the file itself, so the page
 * cannot see its bytes, and asks the server instead. A page names its download (`?progress=<id>` on the address it hands
 * the browser); the server counts what it has handed to the connection, which can be a little ahead of what the device has
 * received. Only who started a download reads it or stops it. A download that ended is kept a minute, so that a page that
 * asks late still learns how it ended.
 */

/** What a download of `progress` is told while it runs. */
export interface Tracker {
	/** `n` more bytes were handed to the connection. */
	add(n: number): void;
	/** It ended: `ok`, or how it did not. */
	end(status: DownloadState["state"]): void;
}

interface Entry {
	who: string;
	state: DownloadState;
	stop: () => void;
	endedAt: number | null;
}

/** An id a page may give: what it makes (`crypto.randomUUID`, or any word of its own) and nothing longer. */
const ID = /^[A-Za-z0-9_-]{8,64}$/;
/** How long an ended download is remembered. */
const KEEP_MS = 60_000;
/** How many downloads one asker has followed at once, at most (running or remembered). */
const PER_ASKER = 32;

export class DownloadProgress {
	readonly #entries = new Map<string, Entry>();
	readonly #now: () => number;

	constructor(now: () => number = Date.now) {
		this.#now = now;
	}

	/**
	 * Follow the download `id` of `who`, of `total` bytes (null: not known before it is made, a ZIP); `stop` ends it when
	 * the page cancels. Null when the page named none, or one that cannot be followed (a bad id, one in use, too many).
	 */
	start(id: string | null, who: string, total: number | null, stop: () => void): Tracker | null {
		if (id === null || !ID.test(id) || this.#entries.has(id)) return null;
		this.#prune();
		let mine = 0;
		for (const e of this.#entries.values()) if (e.who === who) mine++;
		if (mine >= PER_ASKER) return null;
		const entry: Entry = { who, state: { id, sent: 0, total, state: "running" }, stop, endedAt: null };
		this.#entries.set(id, entry);
		return {
			add: (n) => {
				entry.state.sent += n;
			},
			end: (status) => {
				if (entry.endedAt !== null) return;
				entry.state.state = status;
				entry.endedAt = this.#now();
			},
		};
	}

	/** How the downloads `ids` of `who` are; one it does not know (another's, or long over) is left out. */
	read(ids: readonly string[], who: string): DownloadState[] {
		this.#prune();
		const out: DownloadState[] = [];
		for (const id of ids) {
			const e = this.#entries.get(id);
			if (e && e.who === who) out.push({ ...e.state });
		}
		return out;
	}

	/** Stop the download `id` of `who`: the browser is told it failed. Whether there was one running to stop. */
	cancel(id: string, who: string): boolean {
		const e = this.#entries.get(id);
		if (!e || e.who !== who || e.endedAt !== null) return false;
		e.stop();
		return true;
	}

	#prune(): void {
		const now = this.#now();
		for (const [id, e] of this.#entries) if (e.endedAt !== null && now - e.endedAt > KEEP_MS) this.#entries.delete(id);
	}
}

/** `GET /api/folder/progress?ids=a,b`: how the asker's downloads are. */
export function readProgress(url: URL, who: string, progress: DownloadProgress): Response {
	const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean).slice(0, PER_ASKER);
	return Response.json({ downloads: progress.read(ids, who) }, { headers: { "cache-control": "no-store" } });
}

/** `POST /api/folder/progress/cancel` with `{ id }`: stop one of the asker's downloads. */
export async function cancelProgress(req: Request, who: string, progress: DownloadProgress): Promise<Response> {
	const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
	if (typeof body?.id !== "string") throw new TransferError("id is required", 400, "badRequest");
	return Response.json({ cancelled: progress.cancel(body.id, who) });
}
