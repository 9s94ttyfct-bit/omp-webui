import { describe, expect, test } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { isPushPayload, openHash, type PushPayload } from "../../shared/push.ts";

/**
 * The service worker is a plain file in `web/public` (it is not built, and the page's code does not import it), so the page's
 * rules are held to it here: what it may do (almost nothing), what it shows, and where a click goes.
 */

const PUBLIC = join(import.meta.dirname, "../../web/public");
const source = readFileSync(join(PUBLIC, "sw.js"), "utf8");
/** The worker's code, its comments taken out (they say what it does not do). */
const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

interface Shown {
	title: string;
	options: { body: string; tag: string; renotify: boolean; icon: string; data: { hash: string } };
}
interface MockResponse {
	ok: boolean;
	status: number;
	type?: string;
	body?: string;
	clone: () => MockResponse;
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
	subscribedWith: unknown[];
}

function mockResponse(body = "", init: { status?: number; type?: string } = {}): MockResponse {
	const status = init.status ?? 200;
	const res: MockResponse = {
		ok: status >= 200 && status < 300,
		status,
		type: init.type ?? "basic",
		body,
		clone: () => mockResponse(body, { status, type: init.type }),
	};
	return res;
}

/** The worker's code run against a stand-in of the service worker's global scope. */
function load(
	options: {
		windows?: string[];
		language?: string;
		origin?: string;
		initialCaches?: Record<string, Record<string, MockResponse>>;
		fetchImpl?: (url: string, init?: Record<string, unknown>) => Promise<MockResponse>;
		renewedSub?: { toJSON: () => Record<string, unknown> };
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
		subscribedWith: [],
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
		match: async (key: string) => {
			for (const map of cacheStore.values()) {
				const hit = map.get(key);
				if (hit) return hit;
			}
			return undefined;
		},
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
				subscribe: async (opts: unknown) => {
					w.subscribedWith.push(opts);
					return options.renewedSub ?? { toJSON: () => ({ endpoint: "https://push.example/new" }) };
				},
			},
		},
	};
	vm.runInNewContext(source, { self, URL, encodeURIComponent, caches, fetch });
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
	request: { url: string; method?: string; mode?: string; accept?: string },
): Promise<{ responded: boolean; response?: MockResponse }> {
	let promise: Promise<MockResponse> | null = null;
	w.listeners.fetch({
		request: {
			url: request.url,
			method: request.method ?? "GET",
			mode: request.mode ?? "same-origin",
			headers: { get: (name: string) => (name.toLowerCase() === "accept" ? (request.accept ?? "") : null) },
		},
		respondWith: (p: Promise<MockResponse>) => {
			promise = p;
		},
	});
	if (!promise) return { responded: false };
	return { responded: true, response: await promise };
}

describe("what the worker may do", () => {
	test("it only registers expected lifecycle, push, message, and static fetch listeners (no XHR/IndexedDB/localStorage)", () => {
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

	test("fetch strictly bypasses APIs, WebSocket, browser-engine, token URLs, non-GET, and cross-origin requests", async () => {
		const w = load();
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

	test("navigation requests use Network-First, keep App Shell fallback for offline launch, and never cache 401", async () => {
		let failNetwork = false;
		let status = 200;
		const w = load({
			fetchImpl: async () => {
				if (failNetwork) throw new Error("offline");
				return mockResponse(`<html>status=${status}</html>`, { status });
			},
		});

		const live = await dispatchFetch(w, { url: "https://omp.example.com/", mode: "navigate" });
		expect(live.responded).toBe(true);
		expect(live.response?.body).toBe("<html>status=200</html>");
		expect(w.cacheStore.get("ompw-shell-v1")?.get("/__app_shell__")?.body).toBe("<html>status=200</html>");

		status = 401;
		const locked = await dispatchFetch(w, { url: "https://omp.example.com/", mode: "navigate" });
		expect(locked.response?.status).toBe(401);
		expect(w.cacheStore.get("ompw-shell-v1")?.get("/__app_shell__")?.body).toBe("<html>status=200</html>");

		failNetwork = true;
		const offline = await dispatchFetch(w, { url: "https://omp.example.com/#/s/chat", mode: "navigate" });
		expect(offline.response?.status).toBe(200);
		expect(offline.response?.body).toBe("<html>status=200</html>");
	});

	test("static assets use Cache-First, never cache 404 or opaque responses, and clear on message", async () => {
		const w = load({
			fetchImpl: async (url) => {
				if (url.endsWith("/missing.js")) return mockResponse("not found", { status: 404 });
				if (url.endsWith("/opaque.js")) return mockResponse("opaque", { status: 200, type: "opaque" });
				return mockResponse("console.log('bundle')");
			},
		});

		const first = await dispatchFetch(w, { url: "https://omp.example.com/assets/app-abc123.js" });
		expect(first.response?.body).toBe("console.log('bundle')");
		expect(w.fetches).toHaveLength(1);

		const second = await dispatchFetch(w, { url: "https://omp.example.com/assets/app-abc123.js" });
		expect(second.response?.body).toBe("console.log('bundle')");
		expect(w.fetches).toHaveLength(1);

		await dispatchFetch(w, { url: "https://omp.example.com/assets/missing.js" });
		await dispatchFetch(w, { url: "https://omp.example.com/assets/opaque.js" });
		expect(w.cacheStore.get("ompw-assets-v1")?.has("/assets/missing.js")).toBe(false);
		expect(w.cacheStore.get("ompw-assets-v1")?.has("/assets/opaque.js")).toBe(false);

		const waits: Promise<unknown>[] = [];
		w.listeners.message({
			data: { type: "ompw-clear-cache" },
			waitUntil: (p: Promise<unknown>) => waits.push(p),
		});
		await Promise.all(waits);
		expect(w.cacheStore.has("ompw-assets-v1")).toBe(false);
		expect(w.cacheStore.has("ompw-shell-v1")).toBe(false);
	});

	test("a new worker takes over at once, precaches icons, and cleans old ompw-* caches on activate", async () => {
		const w = load({
			initialCaches: {
				"ompw-shell-v0": { "/__app_shell__": mockResponse("old") },
				"unrelated-cache": { "/keep": mockResponse("keep") },
			},
			fetchImpl: async (url) => {
				if (url.includes("apple-touch-icon")) throw new Error("optional missing");
				return mockResponse("asset");
			},
		});
		const installWaits: Promise<unknown>[] = [];
		w.listeners.install({ waitUntil: (p: Promise<unknown>) => installWaits.push(p) });
		expect(w.skipped).toBe(1);
		await Promise.all(installWaits);
		expect(w.cacheStore.get("ompw-shell-v1")?.has("/icon-192.png")).toBe(true);

		const waits: Promise<unknown>[] = [];
		w.listeners.activate({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
		await Promise.all(waits);
		expect(w.claimed).toBe(1);
		expect(w.cacheStore.has("ompw-shell-v0")).toBe(false);
		expect(w.cacheStore.has("unrelated-cache")).toBe(true);
	});

	test("pushsubscriptionchange notifies open windows and renews subscription when key is present", async () => {
		const w = load({ windows: ["https://omp.example.com/#/"] });
		const waits: Promise<unknown>[] = [];
		w.listeners.pushsubscriptionchange({
			oldSubscription: { options: { applicationServerKey: new Uint8Array([1, 2, 3]) } },
			waitUntil: (p: Promise<unknown>) => waits.push(p),
		});
		await Promise.all(waits);
		expect(w.posted).toContainEqual({
			to: "https://omp.example.com/#/",
			message: { type: "ompw-push-change" },
		});
		expect(w.subscribedWith).toHaveLength(1);
		expect(w.fetches).toContainEqual({
			url: "/api/push/subscribe",
			init: expect.objectContaining({ method: "POST" }),
		});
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
