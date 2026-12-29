import type { ClientMessage } from "@shared/protocol.ts";
import { create } from "zustand";
import { t } from "../i18n/index.ts";
import { useApp } from "../store/app.ts";
import type { UploadReading } from "./chat-upload.ts";
import { randomId } from "./random-id.ts";
import { remoteSample } from "./remote-sync.ts";
import { ReplyError, socket } from "./ws.ts";

export type Send = Omit<Extract<ClientMessage, { t: "rpc" }>, "req">;
export interface Delivery {
	scope: string;
	id: string;
	liveId: string;
	file: string | null;
	at: number;
	text: string;
	images: { type: "image"; mimeType: string; data: string }[];
}
export interface Row extends Delivery {
	upload?: UploadReading;
	phase: "sending" | "checking" | "unknown" | "refused" | "handed";
}
export const useDeliveries = create<readonly Row[]>(() => []);
useDeliveries.subscribe((rows) => {
	let pending = 0;
	for (const row of rows) if (row.phase === "unknown" || row.phase === "checking") pending++;
	remoteSample({ pending });
});
let scope = "";
const active = new Set<string>();
const interrupted = new Set<string>();
const watches = new Map<string, ReturnType<typeof setTimeout>>();

/** The pipe accepted the command, but the final result will arrive on a connection we no longer have. */
export function watchHandoff(id: string): void {
	if (active.has(id)) interrupted.add(id);
}

function recheck(row: Row, delay: number): void {
	clearTimeout(watches.get(row.id));
	watches.set(
		row.id,
		setTimeout(() => {
			watches.delete(row.id);
			if (useDeliveries.getState().some((r) => r.id === row.id)) void checkDelivery(row, Math.min(delay * 2, 30_000));
		}, delay),
	);
}
const maxAge = 7 * 86_400_000;
let database: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
	database ??= new Promise((resolve, reject) => {
		const req = indexedDB.open("ompw-outbox", 1);
		req.onupgradeneeded = () => {
			const store = req.result.createObjectStore("sends", { keyPath: "id" });
			store.createIndex("scope", "scope");
			store.createIndex("at", "at");
		};
		req.onerror = () => reject(req.error);
		req.onsuccess = () => {
			req.result.onversionchange = () => {
				req.result.close();
				database = undefined;
			};
			resolve(req.result);
		};
	});
	return database;
}

async function change(fn: (store: IDBObjectStore) => void): Promise<void> {
	const db = await open();
	return new Promise((resolve, reject) => {
		const tx = db.transaction("sends", "readwrite");
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject(tx.error);
		fn(tx.objectStore("sends"));
	});
}

function patch(id: string, data: Partial<Row>): void {
	useDeliveries.setState((rows) => rows.map((row) => (row.id === id ? { ...row, ...data } : row)), true);
}

export function removeDelivery(id: string): void {
	clearTimeout(watches.get(id));
	watches.delete(id);
	useDeliveries.setState((rows) => rows.filter((row) => row.id !== id), true);
	void change((store) => store.delete(id)).catch(() => useApp.getState().toast("warning", t("common.outboxStorage")));
}

/** Observing another tab's attempt must never fence a send which is still uploading there. */
export async function checkDelivery(row: Row, delay = 2000): Promise<void> {
	if (row.scope !== scope || active.has(row.id) || !socket.connected) return;
	if (row.phase !== "handed") patch(row.id, { phase: "checking" });
	const result = await socket
		.request<boolean | "handed" | null>({ t: "send_status", liveId: row.liveId, sendId: row.id, observe: true })
		.catch(() => null);
	if (scope !== row.scope || active.has(row.id)) return;
	if (result === true) removeDelivery(row.id);
	else if (result === "handed" && Date.now() - row.at < 300_000) {
		patch(row.id, { phase: "handed" });
		recheck({ ...row, phase: "handed" }, delay);
	} else patch(row.id, { phase: result === false ? "refused" : "unknown" });
}

export function deliveryPhase(id: string, phase: Row["phase"]): void {
	if (active.has(id)) patch(id, { phase });
}

/** Only this signed-in host's partition is read. Reload/reconnect queries IDs, never replays commands. */
export async function recoverDeliveries(owner: string): Promise<void> {
	if (scope !== owner) {
		for (const row of useDeliveries.getState()) row.upload?.cancel();
		for (const timer of watches.values()) clearTimeout(timer);
		watches.clear();
		scope = owner;
		useDeliveries.setState([], true);
	}
	if (!owner) return;
	let found: Delivery[] = [];
	try {
		await change((store) => {
			const expired = store.index("at").openKeyCursor(IDBKeyRange.upperBound(Date.now() - maxAge));
			expired.onsuccess = () => {
				const cursor = expired.result;
				if (!cursor) return;
				store.delete(cursor.primaryKey);
				cursor.continue();
			};
			const req = store.index("scope").getAll(owner);
			req.onsuccess = () => {
				found = req.result;
			};
		});
	} catch {
		// A send will surface unavailable storage before putting any message on the wire.
		return;
	}
	if (scope !== owner) return;
	for (const delivery of found) {
		if (active.has(delivery.id) || delivery.at <= Date.now() - maxAge) continue;
		const row: Row = { ...delivery, phase: "unknown" };
		if (!useDeliveries.getState().some((r) => r.id === delivery.id))
			useDeliveries.setState((rows) => [...rows, row], true);
		void checkDelivery(row);
	}
}

export async function deliver<T>(
	owner: string,
	msg: Send,
	submit: (message: Send) => Promise<T>,
	upload: boolean,
): Promise<T> {
	const { liveId, command } = msg;
	const id = msg.sendId ?? randomId();
	const file = useApp.getState().lives[liveId]?.info.sessionFile ?? null;
	const delivery: Delivery = {
		scope: owner,
		id,
		liveId,
		file,
		at: Date.now(),
		text: String(command.message ?? command.objective ?? ""),
		images: Array.isArray(command.images) ? command.images : [],
	};
	active.add(id);
	useDeliveries.setState((rows) => [...rows, { ...delivery, phase: "sending" }], true);
	let pending = false;
	try {
		try {
			await change((store) => store.add(delivery));
		} catch {
			throw new Error(t("common.outboxStorage"));
		}
		if (owner !== scope || !socket.connected) throw new Error(t("common.connectionLost"));
		let prepared: Send = { ...msg, sendId: id, deliveryScope: owner };
		if (upload && (delivery.images.length || delivery.text.includes("<file name=") || delivery.text.length > 32_768)) {
			const { uploadChat } = await import("./chat-upload.ts");
			prepared = await uploadChat(prepared, delivery, (reading) => patch(id, { upload: reading }));
			patch(id, { upload: undefined });
			if (owner !== scope || !socket.connected) throw new Error(t("common.connectionLost"));
		}
		return await submit(prepared);
	} catch (e) {
		if (e instanceof ReplyError && e.code === "send-unconfirmed") {
			pending = true;
			patch(id, { phase: "unknown" });
		}
		throw e;
	} finally {
		active.delete(id);
		if (interrupted.delete(id)) {
			patch(id, { phase: "handed" });
			if (socket.connected) recheck({ ...delivery, phase: "handed" }, 1500);
		} else if (!pending) removeDelivery(id);
	}
}
