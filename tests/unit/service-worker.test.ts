import { describe, expect, test } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { isPushPayload, openHash, type PushPayload } from "../../shared/push.ts";

/**
 * The service worker is a plain file in `web/public` (it is not built, and the page's code does not import it), so the page's
 * rules are held to it here: what it may keep (nothing while the offline cache is off), what it shows, and where a click goes.
 */

const PUBLIC = join(import.meta.dirname, "../../web/public");
const source = readFileSync(join(PUBLIC, "sw.js"), "utf8");
/** The worker's code, its comments taken out (they say what it does not do). */
const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const SHELL = "ompw-shell-v2";
const ASSETS = "ompw-assets-v2";

interface Shown {
	title: string;
	options: { body: string; tag: string; renotify: boolean; icon: string; data: { hash: string } };
}
interface MockResponse {
	ok: boolean;
	status: number;
	type?: string;
	body?: string;
	headers: { get: (name: string) => string | null };
	clone: () => MockResponse;
	text: () => Promise<string>;
}

interface Worker {
	listeners: Record<string, (event: unknown) => void>;
	shown: Shown[];
	opened: string[];
	posted: { to: string; message: unknown }[];
	focused: string[];
	closed: number;
	skipped: number;
	claimed: number;
	fetches: { url: string; init?: Record<string, unknown> }[];
	cacheStore: Map<string, Map<string, MockResponse>>;
	subscribed: number;
}

function mockResponse(body = "", init: { status?: number; type?: string; contentType?: string } = {}): MockResponse {
	const status = init.status ?? 200;
	const contentType = init.contentType ?? (body.startsWith("<html") ? "text/html; charset=utf-8" : "text/javascript");
	return {
		ok: status >= 200 && status < 300,
		status,
		type: init.type ?? "basic",
		body,
		headers: { get: (name: string) => (name.toLowerCase() === "content-type" ? contentType : null) },
		clone: () => mockResponse(body, { ...init, contentType }),
		text: async () => body,
	};
}

/** A tick for what the worker does when it starts (it looks whether its shell cache is there). */
const settle = () => new Promise((r) => setTimeout(r, 0));

/** The worker's code run against a stand-in of the service worker's global scope. */
function load(
	options: {
		windows?: string[];
		language?: string;
		origin?: string;
		initialCaches?: Record<string, Record<string, MockResponse>>;
		fetchImpl?: (url: string, init?: Record<string, unknown>) => Promise<MockResponse>;
	} = {},
) {
	const cacheStore = new Map<string, Map<string, MockResponse>>();
	for (const [name, entries] of Object.entries(options.initialCaches ?? {})) {
		cacheStore.set(name, new Map(Object.entries(entries)));
	}
	const w: Worker = {
		listeners: {},
		shown: [],
		opened: [],
		posted: [],
		focused: [],
		closed: 0,
		skipped: 0,
		claimed: 0,
		fetches: [],
		cacheStore,
		subscribed: 0,
	};
	const origin = options.origin ?? "https://omp.example.com";
	const windows = (options.windows ?? []).map((url) => ({
		url,
		focus: async () => {
			w.focused.push(url);
		},
		postMessage: (message: unknown) => w.posted.push({ to: url, message }),
	}));
	const caches = {
		open: async (name: string) => {
			let map = cacheStore.get(name);
			if (!map) {
				map = new Map();
				cacheStore.set(name, map);
			}
			const bucket = map;
			return {
				put: async (key: string, res: MockResponse) => {
					bucket.set(key, res);
				},
				match: async (key: string) => bucket.get(key),
			};
		},
		has: async (name: string) => cacheStore.has(name),
		// As the browser's: a read in one named cache, which makes no cache.
		match: async (key: string, opts: { cacheName: string }) => cacheStore.get(opts.cacheName)?.get(key),
		keys: async () => [...cacheStore.keys()],
		delete: async (name: string) => cacheStore.delete(name),
	};
	const fetch = async (input: string | { url: string }, init?: Record<string, unknown>) => {
		const url = typeof input === "string" ? input : input.url;
		w.fetches.push({ url, init });
		if (options.fetchImpl) return options.fetchImpl(url, init);
		return mockResponse("ok");
	};
	const self = {
		addEventListener: (type: string, fn: (event: unknown) => void) => {
			w.listeners[type] = fn;
		},
		skipWaiting: () => {
			w.skipped++;
		},
		navigator: { language: options.language ?? "en-US", userAgent: "TestPWA/1.0" },
		location: { origin },
		clients: {
			claim: async () => {
				w.claimed++;
			},
			matchAll: async () => windows,
			openWindow: async (url: string) => {
				w.opened.push(url);
			},
		},
		registration: {
			showNotification: async (title: string, shown: Shown["options"]) => {
				w.shown.push({ title, options: shown });
			},
			pushManager: {
				subscribe: async () => {
					w.subscribed++;
					return { toJSON: () => ({ endpoint: "https://push.example/new" }) };
				},
			},
		},
	};
	vm.runInNewContext(source, { self, URL, encodeURIComponent, caches, fetch });
	return w;
}

/** A worker whose offline cache is on: its shell cache is there when it starts, as the page's `ompw-offline-cache` left it. */
async function loadCaching(options: Parameters<typeof load>[0] = {}) {
	const w = load({ ...options, initialCaches: { [SHELL]: {}, ...options.initialCaches } });
	await settle();
	return w;
}

/** What a push event carries: nothing, text the browser could not read as JSON, or JSON. */
const none = null;
const broken = {
	json: () => {
		throw new SyntaxError("not json");
	},
};
const json = (value: unknown) => ({ json: () => value });

/** A `push` event with `data`, and the work the worker asked to wait for. */
async function push(w: Worker, data: { json: () => unknown } | null): Promise<void> {
	const waits: Promise<unknown>[] = [];
	w.listeners.push({ data, waitUntil: (p: Promise<unknown>) => waits.push(p) });
	await Promise.all(waits);
}

async function click(w: Worker, hash: unknown): Promise<void> {
	const waits: Promise<unknown>[] = [];
	w.listeners.notificationclick({
		notification: { close: () => w.closed++, data: hash === undefined ? undefined : { hash } },
		waitUntil: (p: Promise<unknown>) => waits.push(p),
	});
	await Promise.all(waits);
}

/** An event with `waitUntil`, and what it asked to wait for. */
async function fire(w: Worker, type: string, event: Record<string, unknown> = {}): Promise<void> {
	const waits: Promise<unknown>[] = [];
	w.listeners[type]({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p) });
	await Promise.all(waits);
}

const payload = (over: Partial<PushPayload> = {}): PushPayload => ({
	v: 1,
	kind: "finished",
	liveId: "live-1",
	file: "/Users/someone/.omp/agent/sessions/-proj/2026_abc.jsonl",
	title: "Fixing the build",
	body: "Finished",
	...over,
});

async function dispatchFetch(
	w: Worker,
	request: { url: string; method?: string; mode?: string },
): Promise<{ responded: boolean; response?: MockResponse }> {
	let promise: Promise<MockResponse> | null = null;
	const waits: Promise<unknown>[] = [];
	w.listeners.fetch({
		request: { url: request.url, method: request.method ?? "GET", mode: request.mode ?? "same-origin" },
		respondWith: (p: Promise<MockResponse>) => {
			promise = p;
		},
		waitUntil: (p: Promise<unknown>) => waits.push(p),
	});
	if (!promise) return { responded: false };
	const response = await promise;
	await Promise.all(waits);
	return { responded: true, response };
}

describe("what the worker may do", () => {
	test("it registers lifecycle, push, message and fetch listeners, and touches no page storage", () => {
		expect(code).not.toMatch(/\bXMLHttpRequest\b|\bindexedDB\b|\blocalStorage\b|\bimportScripts\b/);
		expect(Object.keys(load().listeners).sort()).toEqual([
			"activate",
			"fetch",
			"install",
			"message",
			"notificationclick",
			"push",
			"pushsubscriptionchange",
		]);
	});

	test("while the offline cache is off it keeps nothing and answers nothing: every request goes to the network untouched", async () => {
		const w = load();
		await settle();
		for (const req of [
			{ url: "https://omp.example.com/", mode: "navigate" },
			{ url: "https://omp.example.com/assets/app-abc123.js" },
			{ url: "https://omp.example.com/pdfjs/cmaps/a.bcmap" },
			{ url: "https://omp.example.com/icon-192.png" },
		]) {
			expect(await dispatchFetch(w, req)).toEqual({ responded: false });
		}
		expect(w.fetches).toHaveLength(0);
		expect([...w.cacheStore.keys()]).toEqual([]);
	});

	test("switched off while on, it stops keeping at once", async () => {
		const w = await loadCaching();
		await fire(w, "message", { data: { type: "ompw-offline-cache", on: false } });
		expect(await dispatchFetch(w, { url: "https://omp.example.com/", mode: "navigate" })).toEqual({ responded: false });
		expect([...w.cacheStore.keys()]).toEqual([]);
	});

	test("switched on, it keeps the app's page and the icons at once, so the next launch needs no connection", async () => {
		const w = load({ fetchImpl: async (url) => mockResponse(url === "/" ? "<html>app</html>" : "png") });
		await settle();
		await fire(w, "message", { data: { type: "ompw-offline-cache", on: true } });
		expect(w.cacheStore.get(SHELL)?.get("/__app_shell__")?.body).toBe("<html>app</html>");
		expect(w.cacheStore.get(SHELL)?.has("/icon-192.png")).toBe(true);
	});

	test("fetch strictly bypasses APIs, WebSocket, browser-engine, token URLs, non-GET, and cross-origin requests", async () => {
		const w = await loadCaching();
		for (const req of [
			{ url: "https://omp.example.com/api/sessions" },
			{ url: "https://omp.example.com/ws" },
			{ url: "https://omp.example.com/browser-engine/frame" },
			{ url: "https://omp.example.com/?token=secret-123", mode: "navigate" },
			{ url: "https://omp.example.com/assets/index.js", method: "POST" },
			{ url: "https://cdn.example.net/assets/index.js" },
			{ url: "https://omp.example.com/some-other-file.json" },
		]) {
			expect(await dispatchFetch(w, req)).toEqual({ responded: false });
		}
		expect(w.fetches).toHaveLength(0);
	});

	test("navigations go to the network first; only an HTML success is kept as the app's page, which answers offline", async () => {
		let failNetwork = false;
		let next = mockResponse("<html>v1</html>");
		const w = await loadCaching({
			fetchImpl: async () => {
				if (failNetwork) throw new Error("offline");
				return next;
			},
		});
		const shell = () => w.cacheStore.get(SHELL)?.get("/__app_shell__")?.body;

		expect((await dispatchFetch(w, { url: "https://omp.example.com/", mode: "navigate" })).response?.body).toBe(
			"<html>v1</html>",
		);
		expect(shell()).toBe("<html>v1</html>");

		next = mockResponse("<html>locked</html>", { status: 401 });
		expect((await dispatchFetch(w, { url: "https://omp.example.com/", mode: "navigate" })).response?.status).toBe(401);
		// A picture or a PDF opened in a tab is no app page.
		next = mockResponse("%PDF", { contentType: "application/pdf" });
		await dispatchFetch(w, { url: "https://omp.example.com/favicon.png", mode: "navigate" });
		expect(shell()).toBe("<html>v1</html>");

		failNetwork = true;
		const offline = await dispatchFetch(w, { url: "https://omp.example.com/#/s/chat", mode: "navigate" });
		expect(offline.response?.body).toBe("<html>v1</html>");
	});

	test("code is served from the cache first, never kept when it failed, and thrown away when the page names another build", async () => {
		const w = await loadCaching({
			fetchImpl: async (url) => {
				if (url.endsWith("/missing.js")) return mockResponse("not found", { status: 404 });
				if (url.endsWith("/opaque.js")) return mockResponse("opaque", { status: 200, type: "opaque" });
				if (url === "https://omp.example.com/") return mockResponse('<html><script src="/assets/index-B.js"></script>');
				return mockResponse("console.log('bundle')");
			},
			initialCaches: {
				[SHELL]: { "/__app_shell__": mockResponse('<html><script src="/assets/index-A.js"></script>') },
			},
		});

		await dispatchFetch(w, { url: "https://omp.example.com/assets/app-abc123.js" });
		await dispatchFetch(w, { url: "https://omp.example.com/assets/app-abc123.js" });
		expect(w.fetches).toHaveLength(1);

		await dispatchFetch(w, { url: "https://omp.example.com/assets/missing.js" });
		await dispatchFetch(w, { url: "https://omp.example.com/assets/opaque.js" });
		expect(w.cacheStore.get(ASSETS)?.has("/assets/missing.js")).toBe(false);
		expect(w.cacheStore.get(ASSETS)?.has("/assets/opaque.js")).toBe(false);

		await dispatchFetch(w, { url: "https://omp.example.com/", mode: "navigate" });
		expect(w.cacheStore.has(ASSETS)).toBe(false);
	});

	test("the PDF viewer's files, the manifest and the icons come from the cache and are fetched again behind it", async () => {
		let version = "1";
		const w = await loadCaching({ fetchImpl: async () => mockResponse(`wasm v${version}`) });
		const url = "https://omp.example.com/pdfjs/wasm/openjpeg.wasm";
		expect((await dispatchFetch(w, { url })).response?.body).toBe("wasm v1");
		version = "2";
		expect((await dispatchFetch(w, { url })).response?.body).toBe("wasm v1");
		expect((await dispatchFetch(w, { url })).response?.body).toBe("wasm v2");
		await dispatchFetch(w, { url: "https://omp.example.com/manifest.webmanifest" });
		expect(w.cacheStore.get(SHELL)?.has("/manifest.webmanifest")).toBe(true);
	});

	test("a new worker takes over at once and deletes the caches of the version before", async () => {
		const w = load({
			initialCaches: {
				"ompw-shell-v1": { "/__app_shell__": mockResponse("<html>old</html>") },
				"ompw-assets-v1": { "/assets/a.js": mockResponse("old") },
				"unrelated-cache": { "/keep": mockResponse("keep") },
			},
		});
		await fire(w, "install");
		expect(w.skipped).toBe(1);
		await fire(w, "activate");
		expect(w.claimed).toBe(1);
		expect([...w.cacheStore.keys()]).toEqual(["unrelated-cache"]);
	});

	test("pushsubscriptionchange only tells the open pages: the worker subscribes nothing and sends nothing", async () => {
		const w = load({ windows: ["https://omp.example.com/#/"] });
		await fire(w, "pushsubscriptionchange", {
			oldSubscription: { options: { applicationServerKey: new Uint8Array([1, 2, 3]) } },
		});
		expect(w.posted).toEqual([{ to: "https://omp.example.com/#/", message: { type: "ompw-push-change" } }]);
		expect(w.subscribed).toBe(0);
		expect(w.fetches).toHaveLength(0);
	});
});

describe("what it shows", () => {
	test("a notification of ours: its title and words, one per conversation, with the icon", async () => {
		const w = load();
		await push(w, json(payload()));
		expect(w.shown).toHaveLength(1);
		expect(w.shown[0].title).toBe("Fixing the build");
		expect(w.shown[0].options).toMatchObject({
			body: "Finished",
			tag: "omp-live-1",
			renotify: true,
			icon: "/icon-192.png",
		});
	});

	test("what a click opens is the page's own address of the conversation, and the worker and shared/push.ts agree on it", async () => {
		for (const p of [
			payload(),
			payload({ file: null }),
			payload({ file: null, liveId: null, kind: "test" }),
			payload({ file: "/a b/ü/c#d?e.jsonl" }),
		]) {
			const w = load();
			await push(w, json(p));
			expect(w.shown[0].options.data.hash).toBe(openHash(p));
		}
		expect(openHash(payload())).toBe(`#/s/${encodeURIComponent(payload().file as string)}`);
		expect(openHash(payload({ file: null }))).toBe("#/live/live-1");
		expect(openHash(payload({ file: null, liveId: null }))).toBe("#/");
	});

	test("a message that is no notification of ours still shows one (a browser revokes a push that shows nothing), one that names nothing", async () => {
		for (const bad of [
			none,
			broken,
			json({ v: 2 }),
			json({ v: 1, kind: "x", title: "t", body: "b", liveId: null, file: null }),
			json([]),
		]) {
			const w = load();
			await push(w, bad);
			expect(w.shown).toHaveLength(1);
			expect(w.shown[0].title).toBe("omp");
			expect(w.shown[0].options.tag).toBe("omp");
			expect(w.shown[0].options.data.hash).toBe("#/");
		}
		const zh = load({ language: "zh-CN" });
		await push(zh, none);
		expect(zh.shown[0].options.body).toBe("有对话需要你");
	});

	test("the worker's idea of a payload is the page's", () => {
		const good = payload();
		expect(isPushPayload(good)).toBe(true);
		for (const bad of [
			{ ...good, v: 2 },
			{ ...good, kind: "x" },
			{ ...good, title: 1 },
			{ ...good, liveId: undefined },
			null,
			"x",
		]) {
			expect(isPushPayload(bad)).toBe(false);
		}
	});
});

describe("a click", () => {
	test("brings a window of the app forward and tells it where to go; with none open it opens one on the conversation", async () => {
		const hash = openHash(payload());
		const open = load({ windows: ["https://other.example/", "https://omp.example.com/#/settings"] });
		await click(open, hash);
		expect(open.closed).toBe(1);
		expect(open.focused).toEqual(["https://omp.example.com/#/settings"]);
		expect(open.posted).toEqual([{ to: "https://omp.example.com/#/settings", message: { type: "ompw-open", hash } }]);
		expect(open.opened).toEqual([]);
		const none = load({ windows: ["https://other.example/"] });
		await click(none, hash);
		expect(none.opened).toEqual([`/${hash}`]);
		expect(none.posted).toEqual([]);
	});

	test("a notification with no address (or a strange one) opens the app, not nowhere", async () => {
		const w = load();
		await click(w, undefined);
		await click(w, 5);
		expect(w.opened).toEqual(["/#/", "/#/"]);
	});
});

describe("the manifest and the icons", () => {
	const manifest = JSON.parse(readFileSync(join(PUBLIC, "manifest.webmanifest"), "utf8"));

	test("it makes an installable app of the whole origin", () => {
		expect(manifest).toMatchObject({ start_url: "/", scope: "/", display: "standalone", name: "omp" });
		expect(manifest.short_name.length).toBeGreaterThan(0);
		expect(manifest.id).toBe("/");
	});

	test("every icon it names is there, as large as it says, and a maskable one is among them", () => {
		const purposes = new Set<string>();
		const sizes = new Set<string>();
		for (const icon of manifest.icons) {
			const file = join(PUBLIC, icon.src.slice(1));
			expect(statSync(file).size).toBeGreaterThan(1000);
			const png = readFileSync(file);
			expect(png.subarray(1, 4).toString()).toBe("PNG");
			const [w, h] = icon.sizes.split("x").map(Number);
			expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([w, h]);
			purposes.add(icon.purpose);
			sizes.add(icon.sizes);
		}
		expect([...purposes].sort()).toEqual(["any", "maskable"]);
		expect(sizes.has("192x192") && sizes.has("512x512")).toBe(true);
	});

	test("iOS's own icon is 180 px, and the page links the manifest with its credentials (Cloudflare Access wants its cookie)", () => {
		const png = readFileSync(join(PUBLIC, "apple-touch-icon.png"));
		expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([180, 180]);
		const html = readFileSync(join(import.meta.dirname, "../../web/index.html"), "utf8");
		expect(html).toContain('rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials"');
		expect(html).toContain('rel="apple-touch-icon" href="/apple-touch-icon.png"');
	});
});
