/*
 * The service worker of omp-webui. It does two things:
 *
 *   - Web Push: it shows a notification when no page is open, and opens the conversation a click on it names. The payload is
 *     what the server sent encrypted to this browser (RFC 8291): a notification's title and two words, and which conversation.
 *     A message that cannot be read still shows a notification (iOS and Chrome revoke a subscription that gets a push and shows
 *     nothing), a plain one that names nothing. When the browser replaces the subscription (`pushsubscriptionchange`) it only
 *     tells the open pages: a page subscribes again with the server (`autoRenewPush` in `web/src/lib/push.ts`), which needs the
 *     page's token and its name for the device, neither of which the worker has.
 *
 *   - The offline cache (Settings › Offline cache), and only while it is on: the app's page (the last signed-in one, which carries
 *     the person's settings) and its code, so that the installed app opens without a connection and shows what the page kept in
 *     IndexedDB. While it is off the worker keeps nothing and its `fetch` handler lets every request go to the network as if it
 *     were not there. The page tells it the setting (`ompw-offline-cache`); the worker remembers it as the presence of its shell
 *     cache, so that a worker the browser started again knows it before any page has spoken. Switching the setting off deletes
 *     every cache (the worker does when told, and the page does, `clearSwCaches` in `web/src/lib/sw-register.ts`, also when it
 *     unregisters a worker nothing needs, which still serves the page that unregistered it); so does a 401 the page sees. A
 *     read never makes a cache (`caches.match`), and a write that lands after the switch removes the cache it made.
 *
 * Never kept: anything under `/api`, `/ws` or `/browser-engine`, an address with a token in it, a response that is not a success,
 * and as the app's page anything that is not HTML. The code (`/assets/`, named by its content) is served from the cache first and
 * is thrown away when the page names another build; the PDF viewer's files (`/pdfjs/`, not named by content), the manifest and
 * the icons are served from the cache and fetched again behind it, so a new release reaches them.
 *
 * `shared/push.ts` (`isPushPayload`, `openHash`) is the source of the payload's shape and of where a click goes;
 * `tests/unit/service-worker.test.ts` holds this file to both. This file is plain JavaScript because it is not built.
 */

// Version 2: what is kept and how changed (nothing while the setting is off); the caches of version 1 are deleted on activate.
const SHELL_CACHE = "ompw-shell-v2";
const ASSET_CACHE = "ompw-assets-v2";
const APP_SHELL_KEY = "/__app_shell__";
/** Kept with the page when the setting is switched on, and refreshed behind the cache after that. */
const SHELL_FILES = [
	"/manifest.webmanifest",
	"/favicon.png",
	"/icon-192.png",
	"/icon-512.png",
	"/icon-maskable-512.png",
	"/apple-touch-icon.png",
];

/**
 * Whether the offline cache is on: null until the worker has looked (it starts again often, with no page to tell it), then
 * what the page said last.
 */
let caching = null;
const known = typeof caches === "undefined" ? Promise.resolve(false) : caches.has(SHELL_CACHE).catch(() => false);
known.then((on) => {
	if (caching === null) caching = on;
});

function isCacheableResponse(res) {
	return Boolean(res?.ok && res.type !== "opaque" && res.type !== "error");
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

/** Every cache this worker made. */
async function dropCaches() {
	try {
		const keys = await caches.keys();
		await Promise.all(keys.filter((k) => k.startsWith("ompw-")).map((k) => caches.delete(k)));
	} catch {
		// Cache storage that refuses: there is nothing in it either.
	}
}

/**
 * `res` kept under `key`, if the setting is still on now that it has come (it may have been switched off meanwhile); one
 * switched off while it was written takes what it wrote away again.
 */
async function keep(cacheName, key, res) {
	if (!caching) return;
	try {
		await (await caches.open(cacheName)).put(key, res);
		if (!caching) await dropCaches();
	} catch {
		// A full or refused cache: the response was still served.
	}
}

/** The copy of `key` kept in `cacheName`, without making that cache when it is not there. */
const kept = (cacheName, key) => caches.match(key, { cacheName }).catch(() => undefined);

/** The code a page names (`/assets/…`): what tells one build from another. */
const assetsOf = (html) =>
	[...html.matchAll(/\/assets\/[^"'\s)]+/g)]
		.map((m) => m[0])
		.sort()
		.join("\n");

/**
 * The app's page, as the network gave it, kept for a launch without a connection. A page that names other code than the one
 * kept is a new build: the code kept for the old one goes (its files are named by content, so they would only pile up).
 */
async function keepShell(res) {
	if (!caching || !isCacheableResponse(res)) return;
	// Only a page is the app's page: an image or a PDF opened in a tab is not what an offline launch should show.
	if (!(res.headers?.get?.("content-type") ?? "").startsWith("text/html")) return;
	try {
		const before = await kept(SHELL_CACHE, APP_SHELL_KEY);
		const [now, then] = await Promise.all([res.clone().text(), before ? before.text() : Promise.resolve(null)]);
		if (then !== null && assetsOf(then) !== assetsOf(now)) await caches.delete(ASSET_CACHE);
	} catch {
		// What cannot be compared is kept all the same.
	}
	await keep(SHELL_CACHE, APP_SHELL_KEY, res);
}

/** The setting was switched on: keep the page and the icons now, so the next launch works without a connection. */
async function startCaching() {
	caching = true;
	await caches.open(SHELL_CACHE);
	await Promise.all(
		["/", ...SHELL_FILES].map(async (path) => {
			try {
				const res = await fetch(path);
				if (path === "/") await keepShell(res);
				else if (isCacheableResponse(res)) await keep(SHELL_CACHE, path, res);
			} catch {
				// Best effort: what could not be fetched now is kept the next time it is.
			}
		}),
	);
}

self.addEventListener("install", () => {
	self.skipWaiting();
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

/** The app's page from the network, kept; without a connection, the one kept. */
async function navigate(event) {
	try {
		const res = await fetch(event.request);
		// Kept behind the answer: the page does not wait for the comparison with the page kept before.
		event.waitUntil(keepShell(res.clone()));
		return res;
	} catch (err) {
		const cached = await kept(SHELL_CACHE, APP_SHELL_KEY);
		if (cached) return cached;
		throw err;
	}
}

/** Code named by its content: the kept copy is the file. */
async function cacheFirst(request, path) {
	const cached = await kept(ASSET_CACHE, path);
	if (cached) return cached;
	const res = await fetch(request);
	if (isCacheableResponse(res)) await keep(ASSET_CACHE, path, res.clone());
	return res;
}

/** A file whose name stays when it changes: the kept copy at once, and the network's behind it for the next time. */
async function staleWhileRevalidate(event, cacheName, path) {
	const cached = await kept(cacheName, path);
	const fresh = fetch(event.request).then(async (res) => {
		if (isCacheableResponse(res)) await keep(cacheName, path, res.clone());
		return res;
	});
	if (!cached) return fresh;
	event.waitUntil(fresh.catch(() => {}));
	return cached;
}

/** How a request is answered while the setting is on; null: it goes to the network untouched. */
function handler(event, url) {
	const { request } = event;
	const p = url.pathname;
	if (request.mode === "navigate") return () => navigate(event);
	if (p.startsWith("/assets/")) return () => cacheFirst(request, p);
	if (p.startsWith("/pdfjs/")) return () => staleWhileRevalidate(event, ASSET_CACHE, p);
	if (SHELL_FILES.includes(p)) return () => staleWhileRevalidate(event, SHELL_CACHE, p);
	return null;
}

self.addEventListener("fetch", (event) => {
	if (typeof caches === "undefined" || caching === false) return;
	let url;
	try {
		url = new URL(event.request.url, self.location?.origin);
	} catch {
		return;
	}
	if (shouldBypassFetch(event.request, url)) return;
	const answer = handler(event, url);
	if (!answer) return;
	if (caching) {
		event.respondWith(answer());
		return;
	}
	// Started again and not yet sure of the setting: the network answers unless the cache turns out to be on.
	event.respondWith(known.then((on) => (on && caching !== false ? answer() : fetch(event.request))));
});

self.addEventListener("message", (event) => {
	if (event.data?.type !== "ompw-offline-cache" || typeof caches === "undefined") return;
	if (event.data.on === true) {
		event.waitUntil(startCaching().catch(() => {}));
		return;
	}
	// Off: nothing more is kept, and what was is deleted (the page deletes it too, with or without a worker to tell).
	caching = false;
	event.waitUntil(dropCaches());
});

self.addEventListener("pushsubscriptionchange", (event) => {
	event.waitUntil(
		(async () => {
			const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
			for (const client of clients) client.postMessage?.({ type: "ompw-push-change" });
		})(),
	);
});
