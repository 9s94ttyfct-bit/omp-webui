import type { ChatProject } from "@shared/chat-projects.ts";
import type { SessionSummary } from "@shared/protocol.ts";
import { useApp } from "../store/app.ts";
import { useOmp } from "../store/omp.ts";
import { fullViewOpen, isPopOut } from "./agent-full.ts";
import { useChangeFolder } from "./change-folder.ts";
import { clearOfflineCache, getCachedSessions, putCachedSessions } from "./offline-cache.ts";
import { cancelOfflinePrefetch, scheduleOfflinePrefetch } from "./offline-prefetch.ts";
import { offlineCacheEnabled } from "./offline-settings.ts";
import { useProjectAsk } from "./project-actions.ts";
import { autoRenewPush, PUSH_OPT_OUT_KEY } from "./push.ts";
import { inRemoteShell, inShell } from "./shell-notify.ts";
import { mountMobileDrawerSwipe } from "./sidebar-swipe.ts";
import { clearSwCache, registerServiceWorker } from "./sw-register.ts";

export interface SessionsSnapshot {
	cursor: string | null;
	sessions: SessionSummary[];
	pins: string[];
	archived: string[];
	chatProjects: ChatProject[];
	chatProjectsExcluded: string[];
	chatProjectsProblem: string | null;
}

/** Hydrate cached sessions from IndexedDB into the store if offline cache is active. */
export async function pwaHydrateSessions(setCursor: (cursor: string | null) => void): Promise<void> {
	if (!offlineCacheEnabled()) return;
	const cached = await getCachedSessions();
	const now = useApp.getState();
	if (!cached || now.locked || now.sessionsLoaded) return;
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

/** Persist loaded sessions to IndexedDB and schedule idle prefetch of the top 5 chats. */
export function pwaPersistSessions(cursor: string | null, state: Omit<SessionsSnapshot, "cursor">): void {
	if (!offlineCacheEnabled()) return;
	const snap: SessionsSnapshot = {
		cursor,
		sessions: state.sessions,
		pins: state.pins,
		archived: state.archived,
		chatProjects: state.chatProjects,
		chatProjectsExcluded: state.chatProjectsExcluded,
		chatProjectsProblem: state.chatProjectsProblem,
	};
	void putCachedSessions(snap);
	scheduleOfflinePrefetch(snap.sessions, snap.archived);
}

/** Wipe all offline caches (IndexedDB + SW static caches) and cancel any queued prefetch. */
export function pwaClearAll(): void {
	cancelOfflinePrefetch();
	void clearOfflineCache();
	void clearSwCache();
}

/** Register SW, attach network listeners + mobile drawer swipe, and silently verify/renew Web Push if already granted. */
export function pwaBoot(authenticated: boolean, getCursor?: () => string | null): void {
	void registerServiceWorker();
	if (typeof location !== "undefined" && !isPopOut(location.search)) {
		mountMobileDrawerSwipe({
			isLocked: () => useApp.getState().locked,
			isOpen: () => useApp.getState().sidebarOpen,
			setOpen: (sidebarOpen) => useApp.setState({ sidebarOpen }),
			setSwipingOpen: (swipingOpen) => useApp.setState({ swipingOpen }),
			isBlocked: () => {
				const st = useApp.getState();
				return (
					fullViewOpen() ||
					st.paletteOpen ||
					st.feedbackOpen ||
					st.goalRequest !== null ||
					useChangeFolder.getState().ask !== null ||
					useProjectAsk.getState().ask !== null
				);
			},
			subscribeLocked: (cb) =>
				useApp.subscribe((s, prev) => {
					if (s.locked !== prev.locked) cb();
				}),
		});
	}
	if (typeof window !== "undefined") {
		window.addEventListener("online", () => useApp.setState({ online: true }));
		window.addEventListener("offline", () => {
			useApp.setState({ online: false });
			cancelOfflinePrefetch();
		});
		window.addEventListener("ompw-unauthorized", pwaClearAll);
	}
	if (getCursor) {
		let lastSessions: SessionSummary[] | null = useApp.getState().sessions;
		let lastPins: string[] = useApp.getState().pins;
		let lastArchived: string[] = useApp.getState().archived;
		useApp.subscribe((s) => {
			if (!s.sessionsLoaded || s.locked) return;
			if (s.sessions === lastSessions && s.pins === lastPins && s.archived === lastArchived) return;
			lastSessions = s.sessions;
			lastPins = s.pins;
			lastArchived = s.archived;
			pwaPersistSessions(getCursor(), s);
		});
	}
	if (
		authenticated &&
		!inShell() &&
		!inRemoteShell() &&
		typeof Notification !== "undefined" &&
		Notification.permission === "granted"
	) {
		try {
			if (localStorage.getItem(PUSH_OPT_OUT_KEY) !== "1") void autoRenewPush();
		} catch {
			void autoRenewPush();
		}
	}
}

/** Run startup PWA tasks in parallel with `/api/meta`, returning `true` when offline launch already marked omp loaded. */
export async function pwaStart(
	metaPromise: Promise<Response | null>,
	getCursor: () => string | null,
	setCursor: (cursor: string | null) => void,
): Promise<boolean> {
	const hydration = pwaHydrateSessions(setCursor).catch(() => {});
	const res = await metaPromise;
	if (res?.status === 401) {
		setCursor(null);
		useApp.setState({ sessions: [], sessionsLoaded: false });
		pwaClearAll();
		return true;
	}
	pwaBoot(Boolean(res?.ok), getCursor);
	if (!res) {
		await hydration;
		useOmp.setState({ loaded: true });
		return true;
	}
	return false;
}
