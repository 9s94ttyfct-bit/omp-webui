import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Answer } from "../../web/src/lib/answer.ts";
import {
	clearOfflineCache,
	getCachedConversation,
	getCachedSessions,
	MAX_CACHED_CONVERSATIONS,
	offlineCacheStats,
	peekCachedConversation,
	putCachedConversation,
	putCachedSessions,
	setOfflineDbFactoryForTest,
	updateCachedStats,
} from "../../web/src/lib/offline-cache.ts";
import {
	OFFLINE_CACHE_KEY,
	offlineCacheEnabled,
	setOfflineCacheEnabled,
	settleOfflineCacheDefault,
} from "../../web/src/lib/offline-settings.ts";

interface StoreDef {
	keyPath: string;
	rows: Map<string, Record<string, unknown>>;
	indexes: Map<string, string>;
}

/** Minimal synchronous-scheduling in-memory IDBFactory sufficient for offline-cache tests. */
function createMemoryIdb(): IDBFactory {
	const stores = new Map<string, StoreDef>();

	const makeRequest = <T>(run: () => T, onDone?: () => void): IDBRequest<T> => {
		const req = {
			result: undefined as unknown as T,
			error: null as DOMException | null,
			onsuccess: null as ((ev: Event) => void) | null,
			onerror: null as ((ev: Event) => void) | null,
		};
		queueMicrotask(() => {
			try {
				req.result = run();
				req.onsuccess?.({} as Event);
				onDone?.();
			} catch (err) {
				req.error = err as DOMException;
				req.onerror?.({} as Event);
				onDone?.();
			}
		});
		return req as unknown as IDBRequest<T>;
	};

	const wrapStore = (def: StoreDef, scheduleTxDone: () => void): IDBObjectStore => {
		const store = {
			get: (key: string) => makeRequest(() => def.rows.get(key), scheduleTxDone),
			put: (val: Record<string, unknown>) =>
				makeRequest(() => {
					const k = String(val[def.keyPath]);
					def.rows.set(k, val);
					return k;
				}, scheduleTxDone),
			count: () => makeRequest(() => def.rows.size, scheduleTxDone),
			clear: () => {
				def.rows.clear();
				scheduleTxDone();
			},
			createIndex: (name: string, keyPath: string) => {
				def.indexes.set(name, keyPath);
				return {};
			},
			index: (name: string) => {
				const field = def.indexes.get(name) ?? def.keyPath;
				return {
					openCursor: () => {
						const entries = [...def.rows.entries()].sort((a, b) => Number(a[1][field] ?? 0) - Number(b[1][field] ?? 0));
						let idx = 0;
						const cursorReq = {
							result: null as unknown as IDBCursorWithValue | null,
							onsuccess: null as ((ev: Event) => void) | null,
							onerror: null as ((ev: Event) => void) | null,
						};
						const emitNext = () => {
							queueMicrotask(() => {
								if (idx >= entries.length) {
									cursorReq.result = null;
									cursorReq.onsuccess?.({} as Event);
									scheduleTxDone();
									return;
								}
								const [key, value] = entries[idx];
								cursorReq.result = {
									key,
									value,
									delete: () => {
										def.rows.delete(key);
									},
									continue: () => {
										idx++;
										emitNext();
									},
								} as unknown as IDBCursorWithValue;
								cursorReq.onsuccess?.({} as Event);
							});
						};
						emitNext();
						return cursorReq as unknown as IDBRequest<IDBCursorWithValue | null>;
					},
				};
			},
		};
		return store as unknown as IDBObjectStore;
	};

	const db = {
		objectStoreNames: { contains: (name: string) => stores.has(name) },
		createObjectStore: (name: string, opts: { keyPath: string }) => {
			const def: StoreDef = { keyPath: opts.keyPath, rows: new Map(), indexes: new Map() };
			stores.set(name, def);
			return wrapStore(def, () => {});
		},
		close: () => {},
		onversionchange: null,
		transaction: () => {
			let pendingTimer: ReturnType<typeof setTimeout> | null = null;
			const tx = {
				oncomplete: null as (() => void) | null,
				onabort: null as (() => void) | null,
				onerror: null as (() => void) | null,
				objectStore: (name: string) => {
					const def = stores.get(name);
					if (!def) throw new Error(`Missing store ${name}`);
					return wrapStore(def, scheduleTxDone);
				},
			};
			const scheduleTxDone = () => {
				if (pendingTimer) clearTimeout(pendingTimer);
				pendingTimer = setTimeout(() => {
					tx.oncomplete?.();
				}, 0);
			};
			scheduleTxDone();
			return tx as unknown as IDBTransaction;
		},
	};

	return {
		open: () => {
			const openReq = {
				result: db as unknown as IDBDatabase,
				onupgradeneeded: null as ((ev: IDBVersionChangeEvent) => void) | null,
				onsuccess: null as ((ev: Event) => void) | null,
				onerror: null as ((ev: Event) => void) | null,
				onblocked: null as ((ev: Event) => void) | null,
			};
			queueMicrotask(() => {
				if (stores.size === 0) openReq.onupgradeneeded?.({} as IDBVersionChangeEvent);
				openReq.onsuccess?.({} as Event);
			});
			return openReq as unknown as IDBOpenDBRequest;
		},
		/** The database goes whole: what `clearOfflineCache` asks, so that a browser with the cache off holds none. */
		deleteDatabase: () => {
			const req = { onsuccess: null as (() => void) | null, onerror: null, onblocked: null };
			queueMicrotask(() => {
				stores.clear();
				req.onsuccess?.();
			});
			return req as unknown as IDBOpenDBRequest;
		},
	} as unknown as IDBFactory;
}

const sampleAnswer = (file: string, leaf = "leaf-1"): Answer => ({
	file,
	members: [{ file, header: null, entries: [], subagents: [], advisors: [] }],
	view: { kind: "tail", earlier: false, later: false, head: leaf, leaf, versions: [] },
});

describe("offline cache settings", () => {
	const origWindow = globalThis.window;
	const origLocalStorage = globalThis.localStorage;
	const store = new Map<string, string>();

	beforeEach(() => {
		store.clear();
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: {
				getItem: (k: string) => store.get(k) ?? null,
				setItem: (k: string, v: string) => void store.set(k, v),
				removeItem: (k: string) => void store.delete(k),
			},
		});
	});

	afterEach(() => {
		Object.defineProperty(globalThis, "window", { configurable: true, value: origWindow });
		Object.defineProperty(globalThis, "localStorage", { configurable: true, value: origLocalStorage });
	});

	test("defaults on in standalone PWA mode and off in regular browser tabs", () => {
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				matchMedia: () => ({ matches: true }),
				navigator: {},
				addEventListener: () => {},
			},
		});
		expect(offlineCacheEnabled()).toBe(true);

		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				matchMedia: () => ({ matches: false }),
				navigator: { standalone: false },
				addEventListener: () => {},
			},
		});
		expect(offlineCacheEnabled()).toBe(false);

		setOfflineCacheEnabled(true);
		expect(store.get(OFFLINE_CACHE_KEY)).toBe("on");
		expect(offlineCacheEnabled()).toBe(true);
	});

	test("the installed app writes its default down, so a tab sharing its storage says the same; a tab writes nothing", () => {
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { matchMedia: () => ({ matches: false }), navigator: {}, addEventListener: () => {} },
		});
		settleOfflineCacheDefault();
		expect(store.has(OFFLINE_CACHE_KEY)).toBe(false);
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { matchMedia: () => ({ matches: true }), navigator: {}, addEventListener: () => {} },
		});
		settleOfflineCacheDefault();
		expect(store.get(OFFLINE_CACHE_KEY)).toBe("on");
		// A choice made before is the person's, and stays.
		store.set(OFFLINE_CACHE_KEY, "off");
		settleOfflineCacheDefault();
		expect(store.get(OFFLINE_CACHE_KEY)).toBe("off");
	});
});

describe("offline IndexedDB cache", () => {
	beforeEach(() => {
		setOfflineDbFactoryForTest(createMemoryIdb());
	});

	afterEach(() => {
		setOfflineDbFactoryForTest(null);
	});

	test("stores sessions metadata snapshot and retrieves it intact", async () => {
		await putCachedSessions({
			cursor: "cur-42",
			sessions: [
				{
					file: "/s/a.jsonl",
					id: "a",
					title: "Session A",
					preview: "hello",
					cwd: "/tmp",
					project: "proj",
					createdAt: "2026-01-01T00:00:00Z",
					modifiedAt: 1000,
					size: 10,
					messageCount: 2,
					userMessageCount: 1,
					parentSession: null,
					models: ["claude"],
					usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, requests: 1, cost: 0 },
					subagentUsage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, requests: 0, cost: 0 },
					subagentCount: 0,
					advisorUsage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, requests: 0, cost: 0 },
				},
			],
			pins: ["/s/a.jsonl"],
			archived: [],
			chatProjects: [],
			chatProjectsExcluded: [],
			chatProjectsProblem: null,
		});
		const got = await getCachedSessions();
		expect(got?.cursor).toBe("cur-42");
		expect(got?.sessions).toHaveLength(1);
		expect(got?.pins).toEqual(["/s/a.jsonl"]);
	});

	test("enforces 20-conversation LRU limit, touches on read, updates stats, and clears cleanly", async () => {
		for (let i = 0; i < MAX_CACHED_CONVERSATIONS + 3; i++) {
			await putCachedConversation({
				file: `/s/${i}.jsonl`,
				etag: `"e-${i}"`,
				answer: sampleAnswer(`/s/${i}.jsonl`),
			});
			await new Promise((r) => setTimeout(r, 2));
		}

		const stats = await offlineCacheStats();
		expect(stats.conversations).toBe(MAX_CACHED_CONVERSATIONS);
		expect(stats.limit).toBe(20);

		// Oldest 3 (0, 1, 2) should have been evicted.
		expect(await getCachedConversation("/s/0.jsonl")).toBeNull();
		expect(await getCachedConversation("/s/2.jsonl")).toBeNull();
		expect(await getCachedConversation("/s/3.jsonl")).not.toBeNull();

		// Reading `/s/3.jsonl` refreshed its LRU timestamp so inserting 1 more should evict `/s/4.jsonl`, not `/s/3.jsonl`.
		await new Promise((r) => setTimeout(r, 2));
		await putCachedConversation({
			file: "/s/newest.jsonl",
			etag: '"e-new"',
			answer: sampleAnswer("/s/newest.jsonl"),
		});
		expect(await getCachedConversation("/s/4.jsonl")).toBeNull();
		expect(await getCachedConversation("/s/3.jsonl")).not.toBeNull();

		await updateCachedStats("/s/newest.jsonl", {
			through: "leaf-1",
			usage: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, cost: 0.01 },
			byModel: [],
			clock: { total: 1000, start: null, end: 2000 },
		});
		const withStats = await getCachedConversation("/s/newest.jsonl");
		expect(withStats?.stats?.through).toBe("leaf-1");

		await clearOfflineCache();
		expect((await offlineCacheStats()).conversations).toBe(0);
		expect((await offlineCacheStats()).hasSessions).toBe(false);
	});

	test("what the prefetch reads and keeps does not rank it above the conversations that were opened", async () => {
		for (let i = 0; i < MAX_CACHED_CONVERSATIONS; i++) {
			await putCachedConversation({ file: `/s/${i}.jsonl`, etag: `"e-${i}"`, answer: sampleAnswer(`/s/${i}.jsonl`) });
			await new Promise((r) => setTimeout(r, 2));
		}
		// The prefetch peeks at the oldest one and keeps a new one: neither counts as opened.
		expect(await peekCachedConversation("/s/0.jsonl")).not.toBeNull();
		await putCachedConversation({
			file: "/s/warm.jsonl",
			etag: '"w"',
			answer: sampleAnswer("/s/warm.jsonl"),
			touch: false,
		});
		// Over the limit, the least recently opened goes: the warmed one, not a conversation the reader opened.
		expect(await peekCachedConversation("/s/warm.jsonl")).toBeNull();
		expect(await peekCachedConversation("/s/0.jsonl")).not.toBeNull();
		await putCachedConversation({ file: "/s/new.jsonl", etag: '"n"', answer: sampleAnswer("/s/new.jsonl") });
		expect(await peekCachedConversation("/s/0.jsonl")).toBeNull();
	});
});
