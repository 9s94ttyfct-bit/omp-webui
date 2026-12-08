import type { ChatProject } from "@shared/chat-projects.ts";
import type { FamilyStats, SessionSummary } from "@shared/protocol.ts";
import type { Answer } from "./answer.ts";

export const OFFLINE_DB_NAME = "ompw-offline-v1";
const OFFLINE_DB_VERSION = 1;
const META_STORE = "meta";
const CONVERSATIONS_STORE = "conversations";
export const MAX_CACHED_CONVERSATIONS = 20;

export interface CachedSessionsSnapshot {
	key: "sessions";
	cursor: string | null;
	sessions: SessionSummary[];
	pins: string[];
	archived: string[];
	chatProjects: ChatProject[];
	chatProjectsExcluded: string[];
	chatProjectsProblem: string | null;
	savedAt: number;
}

export interface CachedConversation {
	key: string;
	file: string;
	leaf: string | null;
	etag: string | null;
	answer: Answer;
	stats: FamilyStats | null;
	cachedAt: number;
	lastAccessedAt: number;
}

export interface OfflineCacheStats {
	conversations: number;
	limit: number;
	hasSessions: boolean;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
let dbFactoryOverride: IDBFactory | null = null;

/** Test hook to swap in an in-memory IDBFactory implementation and reset the cached connection. */
export function setOfflineDbFactoryForTest(factory: IDBFactory | null): void {
	dbFactoryOverride = factory;
	dbPromise = null;
}

export function conversationCacheKey(file: string, leaf?: string | null): string {
	return `${file}\0${leaf ?? ""}`;
}

function getIdbFactory(): IDBFactory | null {
	if (dbFactoryOverride) return dbFactoryOverride;
	try {
		return typeof indexedDB === "undefined" ? null : indexedDB;
	} catch {
		return null;
	}
}

function openDb(): Promise<IDBDatabase | null> {
	if (dbPromise) return dbPromise;
	const idb = getIdbFactory();
	if (!idb) return Promise.resolve(null);
	dbPromise = new Promise((resolve) => {
		try {
			const req = idb.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
			req.onupgradeneeded = () => {
				const db = req.result;
				if (!db.objectStoreNames.contains(META_STORE)) {
					db.createObjectStore(META_STORE, { keyPath: "key" });
				}
				if (!db.objectStoreNames.contains(CONVERSATIONS_STORE)) {
					const store = db.createObjectStore(CONVERSATIONS_STORE, { keyPath: "key" });
					store.createIndex("byAccessed", "lastAccessedAt", { unique: false });
				}
			};
			req.onsuccess = () => {
				const db = req.result;
				db.onversionchange = () => {
					db.close();
					dbPromise = null;
				};
				resolve(db);
			};
			req.onerror = () => {
				dbPromise = null;
				resolve(null);
			};
			req.onblocked = () => {
				dbPromise = null;
				resolve(null);
			};
		} catch {
			dbPromise = null;
			resolve(null);
		}
	});
	return dbPromise;
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
	});
}

function txDone(tx: IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
		tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction error"));
	});
}

export async function getCachedSessions(): Promise<CachedSessionsSnapshot | null> {
	const db = await openDb();
	if (!db) return null;
	try {
		const tx = db.transaction(META_STORE, "readonly");
		const row = (await reqPromise(tx.objectStore(META_STORE).get("sessions"))) as CachedSessionsSnapshot | undefined;
		return row ?? null;
	} catch {
		return null;
	}
}

export async function putCachedSessions(snapshot: Omit<CachedSessionsSnapshot, "key" | "savedAt">): Promise<void> {
	const db = await openDb();
	if (!db) return;
	try {
		const tx = db.transaction(META_STORE, "readwrite");
		tx.objectStore(META_STORE).put({
			key: "sessions",
			...snapshot,
			savedAt: Date.now(),
		} satisfies CachedSessionsSnapshot);
		await txDone(tx);
	} catch {
		// Ignore quota / IDB write errors.
	}
}

/** The kept end of a conversation the page opens: reading it counts as using it, so it is the last to be let go. */
export async function getCachedConversation(file: string, leaf?: string | null): Promise<CachedConversation | null> {
	const db = await openDb();
	if (!db) return null;
	const key = conversationCacheKey(file, leaf);
	try {
		const tx = db.transaction(CONVERSATIONS_STORE, "readwrite");
		const store = tx.objectStore(CONVERSATIONS_STORE);
		const row = (await reqPromise(store.get(key))) as CachedConversation | undefined;
		if (!row) return null;
		const touched: CachedConversation = { ...row, lastAccessedAt: Date.now() };
		store.put(touched);
		await txDone(tx);
		return touched;
	} catch {
		return null;
	}
}

/**
 * The kept end of a conversation, read without counting as a use: what the prefetch asks before it refreshes one, so that a
 * conversation it only warmed is not ranked as opened (and kept over one that was).
 */
export async function peekCachedConversation(file: string, leaf?: string | null): Promise<CachedConversation | null> {
	const db = await openDb();
	if (!db) return null;
	try {
		const tx = db.transaction(CONVERSATIONS_STORE, "readonly");
		const row = (await reqPromise(tx.objectStore(CONVERSATIONS_STORE).get(conversationCacheKey(file, leaf)))) as
			| CachedConversation
			| undefined;
		return row ?? null;
	} catch {
		return null;
	}
}

async function evictOldestIfOverLimit(store: IDBObjectStore): Promise<void> {
	const count = await reqPromise(store.count());
	let excess = count - MAX_CACHED_CONVERSATIONS;
	if (excess <= 0) return;
	const index = store.index("byAccessed");
	await new Promise<void>((resolve, reject) => {
		const cursorReq = index.openCursor(null, "next");
		cursorReq.onsuccess = () => {
			const cursor = cursorReq.result;
			if (!cursor || excess <= 0) {
				resolve();
				return;
			}
			excess--;
			cursor.delete();
			cursor.continue();
		};
		cursorReq.onerror = () => reject(cursorReq.error ?? new Error("Cursor failed"));
	});
}

/**
 * Keep the end of a conversation. `touch`: it was opened (the default), so it is the last to be let go; the prefetch passes
 * false and the entry keeps the rank it had (a new one ranks as the least recently used).
 */
export async function putCachedConversation(entry: {
	file: string;
	leaf?: string | null;
	etag: string | null;
	answer: Answer;
	stats?: FamilyStats | null;
	touch?: boolean;
}): Promise<void> {
	const db = await openDb();
	if (!db) return;
	const key = conversationCacheKey(entry.file, entry.leaf);
	const now = Date.now();
	try {
		const tx = db.transaction(CONVERSATIONS_STORE, "readwrite");
		const store = tx.objectStore(CONVERSATIONS_STORE);
		const existing = (await reqPromise(store.get(key))) as CachedConversation | undefined;
		const record: CachedConversation = {
			key,
			file: entry.file,
			leaf: entry.leaf ?? null,
			etag: entry.etag,
			answer: entry.answer,
			stats: entry.stats !== undefined ? entry.stats : (existing?.stats ?? null),
			cachedAt: now,
			lastAccessedAt: entry.touch === false ? (existing?.lastAccessedAt ?? 0) : now,
		};
		await reqPromise(store.put(record));
		await evictOldestIfOverLimit(store);
		await txDone(tx);
	} catch {
		// Ignore quota / IDB write errors.
	}
}

export async function updateCachedStats(file: string, stats: FamilyStats, leaf?: string | null): Promise<void> {
	const db = await openDb();
	if (!db) return;
	const key = conversationCacheKey(file, leaf);
	try {
		const tx = db.transaction(CONVERSATIONS_STORE, "readwrite");
		const store = tx.objectStore(CONVERSATIONS_STORE);
		const existing = (await reqPromise(store.get(key))) as CachedConversation | undefined;
		if (!existing) return;
		await reqPromise(store.put({ ...existing, stats }));
		await txDone(tx);
	} catch {
		// Ignore quota / IDB write errors.
	}
}

export async function offlineCacheStats(): Promise<OfflineCacheStats> {
	const db = await openDb();
	if (!db) return { conversations: 0, limit: MAX_CACHED_CONVERSATIONS, hasSessions: false };
	try {
		const tx = db.transaction([META_STORE, CONVERSATIONS_STORE], "readonly");
		const [hasSessions, conversations] = await Promise.all([
			reqPromise(tx.objectStore(META_STORE).get("sessions")).then(Boolean),
			reqPromise(tx.objectStore(CONVERSATIONS_STORE).count()),
		]);
		return { conversations, limit: MAX_CACHED_CONVERSATIONS, hasSessions };
	} catch {
		return { conversations: 0, limit: MAX_CACHED_CONVERSATIONS, hasSessions: false };
	}
}

/**
 * Delete everything kept: the database itself goes, so that a browser whose cache was switched off holds not even an empty
 * one. A page of another tab that has it open closes it when asked (`onversionchange` in `openDb`).
 */
export async function clearOfflineCache(): Promise<void> {
	const idb = getIdbFactory();
	if (!idb) return;
	const open = dbPromise;
	dbPromise = null;
	(await open)?.close();
	await new Promise<void>((resolve) => {
		try {
			const req = idb.deleteDatabase(OFFLINE_DB_NAME);
			// Blocked: another tab has it open and is closing it; the deletion goes on when it has.
			req.onsuccess = req.onerror = req.onblocked = () => resolve();
		} catch {
			resolve();
		}
	});
}
