import type { ChatProject } from "@shared/chat-projects.ts";
import { PUSH_DEVICE_KEY } from "@shared/prefs.ts";
import type { SessionSummary } from "@shared/protocol.ts";
import { useApp } from "../store/app.ts";
import { useOmp } from "../store/omp.ts";
import { offlineCacheEnabled, pageStorage, settleOfflineCacheDefault } from "./offline-settings.ts";

/**
 * What the installed app (and a tab with the offline cache on) does at its start and while it runs: the sidebar's list kept in
 * IndexedDB and shown at once, the five latest conversations kept for reading offline, the service worker told the setting, and
 * everything kept deleted when the server refuses this page.
 */

export interface SessionsSnapshot {
	cursor: string | null;
	sessions: SessionSummary[];
	pins: string[];
	archived: string[];
	chatProjects: ChatProject[];
	chatProjectsExcluded: string[];
	chatProjectsProblem: string | null;
}

/** The list is written at most this often: while a conversation runs it changes every second or two, and it is written whole. */
const PERSIST_MS = 30_000;

let pending: SessionsSnapshot | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let persistedAt = 0;
/** Never start a download to cancel a prefetch, especially on the offline event. */
let cancelPrefetch: (() => void) | undefined;
/** The server refused this page (401): nothing more is kept for the rest of its life, whatever is still in the store. */
let refused = false;

/** Show the list this device kept while the server's is on its way (or cannot come: no connection). */
async function hydrateSessions(setCursor: (cursor: string | null) => void): Promise<void> {
	if (!offlineCacheEnabled()) return;
	const { getCachedSessions } = await import("./offline-cache.ts");
	const cached = await getCachedSessions();
	const now = useApp.getState();
	if (!cached || refused || now.locked || now.sessionsLoaded) return;
	setCursor(cached.cursor);
	useApp.setState({
		sessions: cached.sessions,
		pins: cached.pins,
		archived: cached.archived,
		chatProjects: cached.chatProjects,
		chatProjectsExcluded: cached.chatProjectsExcluded,
		chatProjectsProblem: cached.chatProjectsProblem,
		sessionsLoaded: true,
		sessionsError: null,
	});
}

function writeSessions(): void {
	clearTimeout(persistTimer ?? undefined);
	persistTimer = null;
	const snap = pending;
	pending = null;
	if (!snap || refused || !offlineCacheEnabled()) return;
	persistedAt = Date.now();
	void import("./offline-cache.ts").then((m) => m.putCachedSessions(snap));
}

/** Keep the list: the first one at once, then at most every `PERSIST_MS`, and whatever is waiting when the page is put away. */
function persistSessions(snap: SessionsSnapshot): void {
	if (refused || !offlineCacheEnabled()) return;
	pending = snap;
	if (persistTimer === null)
		persistTimer = setTimeout(writeSessions, Math.max(0, persistedAt + PERSIST_MS - Date.now()));
	void import("./offline-prefetch.ts").then((m) => {
		cancelPrefetch = m.cancelOfflinePrefetch;
		if (!refused) m.scheduleOfflinePrefetch(snap.sessions, snap.archived);
	});
}

/**
 * Delete everything the offline cache kept (IndexedDB, the worker's caches), tell the worker to keep nothing more, and drop
 * what was waiting to be written or fetched: the setting was switched off, or the server refused this page.
 */
export function pwaClearAll(): void {
	pending = null;
	clearTimeout(persistTimer ?? undefined);
	persistTimer = null;
	cancelPrefetch?.();
	void import("./offline-cache.ts").then((m) => m.clearOfflineCache());
	void import("./sw-register.ts").then((m) => m.tellWorkerOfflineCache(false));
}

/** What a 401 from any request leads to (`api.ts`): this page keeps nothing from now on, and what was kept goes. */
function refuse(): void {
	refused = true;
	pwaClearAll();
}

/**
 * The service worker as the settings want it, network listeners, and the list kept as it changes. With the offline cache off,
 * a database or caches left from before (another window, an older release) are deleted too.
 */
function pwaBoot(getCursor: () => string | null): void {
	settleOfflineCacheDefault();
	const offline = offlineCacheEnabled();
	const push = pageStorage()?.getItem(PUSH_DEVICE_KEY) != null;
	void import("./sw-register.ts").then((m) => m.syncServiceWorker(offline, push));
	if (!offline) void import("./offline-cache.ts").then((m) => m.clearOfflineCache());
	if (typeof window !== "undefined") {
		window.addEventListener("online", () => useApp.setState({ online: true }));
		window.addEventListener("offline", () => {
			useApp.setState({ online: false });
			cancelPrefetch?.();
		});
		window.addEventListener("ompw-unauthorized", refuse);
		// A page that is put away may never come back (iOS ends it): what is waiting is written now.
		window.addEventListener("pagehide", writeSessions);
		document.addEventListener("visibilitychange", () => {
			if (document.visibilityState === "hidden") writeSessions();
		});
	}
	let lastSessions: SessionSummary[] | null = useApp.getState().sessions;
	let lastPins: string[] = useApp.getState().pins;
	let lastArchived: string[] = useApp.getState().archived;
	useApp.subscribe((s) => {
		if (!s.sessionsLoaded || s.locked) return;
		if (s.sessions === lastSessions && s.pins === lastPins && s.archived === lastArchived) return;
		lastSessions = s.sessions;
		lastPins = s.pins;
		lastArchived = s.archived;
		persistSessions({
			cursor: getCursor(),
			sessions: s.sessions,
			pins: s.pins,
			archived: s.archived,
			chatProjects: s.chatProjects,
			chatProjectsExcluded: s.chatProjectsExcluded,
			chatProjectsProblem: s.chatProjectsProblem,
		});
	});
}

/**
 * The page's start, once `/api/meta` answered: a 401 deletes what was kept; otherwise the worker and the listeners are set up,
 * and the kept list is shown — after the server let this page in, or when it could not be reached at all (no connection: the
 * app opens on what it kept). Returns `true` when the page is to go on without the server (it marked omp loaded).
 */
export async function pwaStart(
	metaPromise: Promise<Response | null>,
	getCursor: () => string | null,
	setCursor: (cursor: string | null) => void,
): Promise<boolean> {
	const res = await metaPromise;
	if (res?.status === 401) {
		setCursor(null);
		useApp.setState({ sessions: [], sessionsLoaded: false });
		refuse();
		return true;
	}
	pwaBoot(getCursor);
	if (!res) {
		await hydrateSessions(setCursor).catch(() => {});
		useOmp.setState({ loaded: true });
		return true;
	}
	if (res.ok) void hydrateSessions(setCursor).catch(() => {});
	return false;
}
