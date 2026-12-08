import { inShell } from "./shell-notify.ts";

/**
 * The service worker (`web/public/sw.js`) of this browser: registered while Web Push or the offline cache needs it, and told
 * whether it may keep the app's page and code (the offline cache setting). The worker names its caches; every one starts with
 * this, which is all the page needs to know of them to delete them.
 */
const CACHE_PREFIX = "ompw-";

let regPromise: Promise<ServiceWorkerRegistration | null> | null = null;

const workers = (): ServiceWorkerContainer | null =>
	inShell() || typeof navigator === "undefined" || !("serviceWorker" in navigator) ? null : navigator.serviceWorker;

/**
 * Register `/sw.js` once when running in a browser (not the native shell).
 * Calling this repeatedly returns the same in-flight/settled promise.
 */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
	const container = workers();
	if (!container) return Promise.resolve(null);
	if (!regPromise) {
		regPromise = container.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {
			regPromise = null;
			return null;
		});
	}
	return regPromise;
}

/** Delete every cache the worker made (the app's page, its code, the icons). */
export async function clearSwCaches(): Promise<void> {
	if (typeof caches === "undefined") return;
	try {
		const keys = await caches.keys();
		await Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX)).map((k) => caches.delete(k)));
	} catch {
		// Cache storage that refuses (a private window): there is nothing in it either.
	}
}

/**
 * Tell the worker whether it may keep the app's page and code. On registers it (the worker then keeps the page, so that the
 * app opens without a connection); off tells a worker that is there to keep nothing more, and deletes what it kept.
 */
export async function tellWorkerOfflineCache(on: boolean): Promise<void> {
	const container = workers();
	if (container) {
		try {
			const reg = on ? await registerServiceWorker() : await container.getRegistration("/");
			// On: `ready` waits for the worker just registered to be active. Off: only an active worker can be keeping
			// anything, and `ready` would never settle for a registration whose worker failed to install.
			const worker = on ? reg && (await container.ready).active : reg?.active;
			worker?.postMessage({ type: "ompw-offline-cache", on });
		} catch {
			// A worker that cannot be told: what it kept is still deleted below, and the next start tells it again.
		}
	}
	if (!on) await clearSwCaches();
}

/**
 * At the page's start: the worker is there while push (`push`) or the offline cache (`offline`) needs it, and is told the
 * setting; with neither, one left from before is told to keep nothing (it still serves this page after it is unregistered,
 * and would otherwise keep the code the page loads from now on), unregistered, and its caches deleted (a worker that kept
 * the page while the setting was off, as release 0.29.0's did in every tab, leaves nothing behind).
 */
export async function syncServiceWorker(offline: boolean, push: boolean): Promise<void> {
	await tellWorkerOfflineCache(offline);
	const container = workers();
	if (offline || push || !container) return;
	try {
		await (await container.getRegistration("/"))?.unregister();
	} catch {
		// Nothing to unregister, or the browser refuses: the next start asks again.
	}
}

/** Test-only helper to clear the cached registration promise between test cases. */
export function resetSwRegistrationForTest(): void {
	regPromise = null;
}
