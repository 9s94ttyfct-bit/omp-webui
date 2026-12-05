import { inShell } from "./shell-notify.ts";

let regPromise: Promise<ServiceWorkerRegistration | null> | null = null;

/**
 * Register `/sw.js` once when running in a browser (not the native shell).
 * Calling this repeatedly returns the same in-flight/settled promise.
 */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
	if (inShell() || typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
		return Promise.resolve(null);
	}
	if (!regPromise) {
		regPromise = navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {
			regPromise = null;
			return null;
		});
	}
	return regPromise;
}

/** Clear the static App Shell caches held by the service worker. */
export async function clearSwCache(): Promise<void> {
	if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
		try {
			const reg = (await regPromise) ?? (await navigator.serviceWorker.getRegistration("/"));
			reg?.active?.postMessage({ type: "ompw-clear-cache" });
		} catch {
			// Fall back to CacheStorage deletion below.
		}
	}
	if (typeof caches !== "undefined") {
		await Promise.all(["ompw-shell-v1", "ompw-assets-v1"].map((k) => caches.delete(k).catch(() => false)));
	}
}

/** Test-only helper to clear the cached registration promise between test cases. */
export function resetSwRegistrationForTest(): void {
	regPromise = null;
}
