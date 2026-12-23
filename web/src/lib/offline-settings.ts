import { useSyncExternalStore } from "react";
import { inRemoteShell, inShell } from "./shell-notify.ts";

/**
 * Whether this device keeps conversations for offline reading (Settings › Offline cache): the sidebar's list and the ends of
 * the last conversations in IndexedDB (`offline-cache.ts`), and the app's page and code in the service worker's caches
 * (`web/public/sw.js`). Off, nothing of it is kept anywhere: switching it off deletes both.
 *
 * The default is the window's: on in the installed app (Home Screen, or a desktop browser's installed app), off in a browser tab.
 * The installed app writes its default down at its first start (`settleOfflineCacheDefault`), so that a tab of the same browser
 * profile, which shares its storage on Android and on a computer, shows the same setting and keeps nothing the setting does not
 * say. On an iPhone or iPad the Home Screen app has storage of its own, and Safari's tabs keep their own default.
 */
export const OFFLINE_CACHE_KEY = "ompw.offlineCache";

const listeners = new Set<() => void>();
let listeningStorage = false;

/** This page's `localStorage`, null where there is none or it refuses (a private window that blocks it). */
export function pageStorage(): Storage | null {
	try {
		return typeof localStorage === "undefined" ? null : localStorage;
	} catch {
		return null;
	}
}

function ensureStorageListener(): void {
	if (listeningStorage || typeof window === "undefined") return;
	listeningStorage = true;
	window.addEventListener("storage", (e) => {
		if (e.key === OFFLINE_CACHE_KEY || e.key === null) emit();
	});
}

function emit(): void {
	for (const fn of listeners) fn();
}

/** Whether this page runs as an installed app (an iPhone or iPad Home Screen app, an installed app of Android or a computer). */
export function isStandalone(): boolean {
	if (typeof window === "undefined") return false;
	const displayStandalone = window.matchMedia?.("(display-mode: standalone)")?.matches === true;
	// `navigator.standalone` is Safari's own flag for a Home Screen app.
	const iosStandalone = (window.navigator as { standalone?: boolean } | undefined)?.standalone === true;
	return displayStandalone || iosStandalone;
}

/** Whether this device keeps conversations for offline reading: the person's choice, else the window's default. */
export function offlineCacheEnabled(): boolean {
	if (inShell() || inRemoteShell()) return false;
	const raw = pageStorage()?.getItem(OFFLINE_CACHE_KEY);
	if (raw === "on") return true;
	if (raw === "off") return false;
	return isStandalone();
}

/** The installed app's default, written down at its start: a tab that shares its storage then says what is kept. */
export function settleOfflineCacheDefault(): void {
	if (inShell() || inRemoteShell() || !isStandalone()) return;
	const store = pageStorage();
	try {
		if (store && store.getItem(OFFLINE_CACHE_KEY) === null) store.setItem(OFFLINE_CACHE_KEY, "on");
	} catch {
		// Storage that refuses: the default stays the window's.
	}
}

/**
 * The person's choice for this browser profile. Off deletes what was kept (IndexedDB and the worker's caches) and tells the
 * worker to keep nothing more; on tells it to keep the app's page and code from now on.
 */
export function setOfflineCacheEnabled(on: boolean): void {
	if (inShell() || inRemoteShell()) return;
	try {
		pageStorage()?.setItem(OFFLINE_CACHE_KEY, on ? "on" : "off");
	} catch {
		// Ignore storage quota / security errors.
	}
	emit();
	if (!on) void import("./pwa-runtime.ts").then((m) => m.pwaClearAll());
	else void import("./sw-register.ts").then((m) => m.tellWorkerOfflineCache(true));
}

export function useOfflineCacheEnabled(): boolean {
	return useSyncExternalStore(
		(cb) => {
			ensureStorageListener();
			listeners.add(cb);
			return () => {
				listeners.delete(cb);
			};
		},
		offlineCacheEnabled,
		() => false,
	);
}
