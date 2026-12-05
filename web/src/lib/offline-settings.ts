import { useSyncExternalStore } from "react";
import { inShell } from "./shell-notify.ts";

export const OFFLINE_CACHE_KEY = "ompw.offlineCache";

const listeners = new Set<() => void>();
let listeningStorage = false;

function storage(): Storage | null {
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

/** Whether the app is launched as an installed PWA standalone window (Android/Desktop/iOS). */
export function isStandalone(): boolean {
	if (typeof window === "undefined") return false;
	const displayStandalone = window.matchMedia?.("(display-mode: standalone)")?.matches === true;
	const iosStandalone = (window.navigator as { standalone?: boolean } | undefined)?.standalone === true;
	return displayStandalone || iosStandalone;
}

/**
 * Whether local IndexedDB conversation & session list caching is enabled.
 * Standalone PWA defaults to on; regular browser tabs default to off unless explicitly toggled on.
 */
export function offlineCacheEnabled(): boolean {
	if (inShell()) return false;
	const raw = storage()?.getItem(OFFLINE_CACHE_KEY);
	if (raw === "on") return true;
	if (raw === "off") return false;
	return isStandalone();
}

/** Persist the user's choice (`on`/`off`) for this device/origin. */
export function setOfflineCacheEnabled(on: boolean): void {
	if (inShell()) return;
	try {
		storage()?.setItem(OFFLINE_CACHE_KEY, on ? "on" : "off");
	} catch {
		// Ignore storage quota / security errors.
	}
	emit();
	if (!on) {
		void import("./offline-cache.ts").then((m) => m.clearOfflineCache());
	}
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
