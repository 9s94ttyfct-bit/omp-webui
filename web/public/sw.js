/*
 * The service worker of omp-webui: it exists to show a Web Push notification when no page is open, and to open the conversation
 * a click on it names. It does nothing else, on purpose:
 *
 *   - no `fetch` handler and no `caches`: every request of the page goes to the network as it would without a worker, so that
 *     what the server answers a signed-in page (the conversations, the files) is never kept anywhere a later visitor of the
 *     browser could read it, and a page is never an older build than the server's;
 *   - the payload is what the server sent encrypted to this browser (RFC 8291): a notification's title and two words, and
 *     which conversation. A message that cannot be read still shows a notification (iOS and Chrome revoke a subscription
 *     that gets a push and shows nothing), a plain one that names nothing.
 *
 * `shared/push.ts` (`isPushPayload`, `openHash`) is the source of the payload's shape and of where a click goes;
 * `tests/unit/service-worker.test.ts` holds this file to both. This file is plain JavaScript because it is not built.
 */

const SHELL_CACHE = "ompw-shell-v1";
const ASSET_CACHE = "ompw-assets-v1";
const APP_SHELL_KEY = "/__app_shell__";
const PRECACHE_URLS = [
	"/manifest.webmanifest",
	"/favicon.png",
	"/icon-192.png",
	"/icon-512.png",
	"/icon-maskable-512.png",
	"/apple-touch-icon.png",
];

function isCacheableResponse(res) {
	return Boolean(res?.ok && res.type !== "opaque" && res.type !== "error");
}

function isAssetPath(pathname) {
	return pathname.startsWith("/assets/") || pathname.startsWith("/pdfjs/") || PRECACHE_URLS.includes(pathname);
}

function shouldBypassFetch(request, url) {
	if (request.method !== "GET") return true;
	if (self.location?.origin && url.origin !== self.location.origin) return true;
	const p = url.pathname;
	if (p.startsWith("/api/") || p === "/api" || p === "/ws" || p.startsWith("/ws/") || p.startsWith("/browser-engine")) {
		return true;
	}
	if (url.searchParams.has("token")) return true;
	return false;
}

self.addEventListener("install", (event) => {
	self.skipWaiting();
	if (!event?.waitUntil || typeof caches === "undefined") return;
	event.waitUntil(
		(async () => {
			try {
				const cache = await caches.open(SHELL_CACHE);
				await Promise.all(
					PRECACHE_URLS.map(async (path) => {
						try {
							const res = await fetch(path);
							if (isCacheableResponse(res)) await cache.put(path, res);
						} catch {
							// Best-effort precache; a missing optional icon must not block SW install.
						}
					}),
				);
			} catch {
				// Ignore cache storage errors.
			}
		})(),
	);
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		(async () => {
			if (typeof caches !== "undefined") {
				try {
					const keys = await caches.keys();
					await Promise.all(
						keys
							.filter((k) => k.startsWith("ompw-") && k !== SHELL_CACHE && k !== ASSET_CACHE)
							.map((k) => caches.delete(k)),
					);
				} catch {
					// Ignore cache cleanup errors.
				}
			}
			await self.clients.claim();
		})(),
	);
});

/** The page address a click opens, as `hashOf` of the page's store writes it: a conversation by its file, else by its process. */
function openHash(p) {
	if (p.file) return `#/s/${encodeURIComponent(p.file)}`;
	if (p.liveId) return `#/live/${p.liveId}`;
	return "#/";
}

function isPayload(v) {
	return (
		typeof v === "object" &&
		v !== null &&
		v.v === 1 &&
		(v.kind === "asking" || v.kind === "finished" || v.kind === "test") &&
		typeof v.title === "string" &&
		typeof v.body === "string" &&
		(v.liveId === null || typeof v.liveId === "string") &&
		(v.file === null || typeof v.file === "string")
	);
}

/** What is shown for a message that is no notification of ours (a push service's own, or a payload from a newer server). */
function plain() {
	const zh = /^zh/i.test(self.navigator.language || "");
	return { title: "omp", body: zh ? "有对话需要你" : "A conversation needs you" };
}

self.addEventListener("push", (event) => {
	let payload = null;
	try {
		payload = event.data ? event.data.json() : null;
	} catch {
		payload = null;
	}
	const shown = isPayload(payload) ? payload : null;
	const { title, body } = shown ?? plain();
	event.waitUntil(
		self.registration.showNotification(title, {
			body,
			// One notification per conversation: a newer one replaces the older (and alerts again).
			tag: shown?.liveId ? `omp-${shown.liveId}` : "omp",
			renotify: true,
			icon: "/icon-192.png",
			data: { hash: shown ? openHash(shown) : "#/" },
		}),
	);
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const hash = typeof event.notification.data?.hash === "string" ? event.notification.data.hash : "#/";
	event.waitUntil(
		(async () => {
			const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
			// A window of this app that is open (in the background, or suspended by the system) is brought forward and told where to go;
			// none: a new one is opened on the conversation.
			for (const w of windows) {
				if (new URL(w.url).origin !== self.location.origin) continue;
				try {
					await w.focus();
				} catch {
					// A window that cannot be focused is still told.
				}
				w.postMessage({ type: "ompw-open", hash });
				return;
			}
			await self.clients.openWindow(`/${hash}`);
		})(),
	);
});

self.addEventListener("fetch", (event) => {
	if (typeof caches === "undefined") return;
	const { request } = event;
	let url;
	try {
		url = new URL(request.url, self.location?.origin);
	} catch {
		return;
	}
	if (shouldBypassFetch(request, url)) return;

	const accept = request.headers?.get?.("accept") ?? "";
	const isNavigate = request.mode === "navigate" || accept.includes("text/html");
	if (isNavigate) {
		event.respondWith(
			(async () => {
				try {
					const res = await fetch(request);
					if (isCacheableResponse(res)) {
						try {
							const cache = await caches.open(SHELL_CACHE);
							await cache.put(APP_SHELL_KEY, res.clone());
						} catch {
							// Ignore cache write failures.
						}
					}
					return res;
				} catch (err) {
					const cache = await caches.open(SHELL_CACHE);
					const cached = await cache.match(APP_SHELL_KEY);
					if (cached) return cached;
					throw err;
				}
			})(),
		);
		return;
	}

	if (!isAssetPath(url.pathname)) return;
	event.respondWith(
		(async () => {
			const cached = await caches.match(url.pathname);
			if (cached) return cached;
			const res = await fetch(request);
			if (isCacheableResponse(res)) {
				try {
					const cacheName =
						url.pathname.startsWith("/assets/") || url.pathname.startsWith("/pdfjs/") ? ASSET_CACHE : SHELL_CACHE;
					const cache = await caches.open(cacheName);
					await cache.put(url.pathname, res.clone());
				} catch {
					// Ignore cache write failures.
				}
			}
			return res;
		})(),
	);
});

self.addEventListener("message", (event) => {
	if (event.data?.type !== "ompw-clear-cache" || typeof caches === "undefined") return;
	event.waitUntil(Promise.all([caches.delete(SHELL_CACHE), caches.delete(ASSET_CACHE)]));
});

self.addEventListener("pushsubscriptionchange", (event) => {
	event.waitUntil(
		(async () => {
			const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
			for (const client of clients) {
				client.postMessage?.({ type: "ompw-push-change" });
			}
			const key = event.oldSubscription?.options?.applicationServerKey;
			if (!key || !self.registration?.pushManager?.subscribe) return;
			try {
				const sub = await self.registration.pushManager.subscribe({
					userVisibleOnly: true,
					applicationServerKey: key,
				});
				const label = typeof self.navigator?.userAgent === "string" ? self.navigator.userAgent.slice(0, 60) : "PWA";
				await fetch("/api/push/subscribe", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ subscription: sub.toJSON(), label }),
				});
			} catch {
				// Client will also renew on next focus/startup via autoRenewPush.
			}
		})(),
	);
});
