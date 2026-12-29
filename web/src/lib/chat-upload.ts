import { CSRF_HEADER } from "@shared/transfer.ts";
import { t } from "../i18n/index.ts";
import type { Delivery, Send } from "./delivery.ts";
import { base64Bytes } from "./images.ts";
import { remotePath } from "./remote-path.ts";
import { remoteUpload } from "./remote-sync.ts";
import { waitFor } from "./transfer-api.ts";
import { backoffMs, isRetryable, MAX_TRIES, retryAfterMs } from "./transfer-plan.ts";
import { ReplyError } from "./ws.ts";

export interface UploadReading {
	sent: number;
	total: number;
	rate: number;
	cancel: () => void;
}

const pieceBytes = 2 * 1024 * 1024;

/** Use the already prepared image bytes, not the original file. Never send a command until every piece is confirmed. */
export async function uploadChat(
	msg: Send,
	delivery: Delivery,
	progress: (reading: UploadReading) => void,
): Promise<Send> {
	const { id, liveId, images, text } = delivery;
	const message =
		typeof msg.command.message === "string" && (text.includes("<file name=") || text.length > 32_768)
			? new Blob([text])
			: null;
	if (!message && !images.length) return msg;
	const url = remotePath().data(`/api/chat-upload?${new URLSearchParams({ live: liveId, send: id })}`);
	const headers = { [CSRF_HEADER]: "1", "x-omp-scope": delivery.scope, "content-type": "application/octet-stream" };
	const refs: string[] = [];
	const total = images.reduce((sum, image) => sum + base64Bytes(image.data), message?.size ?? 0);
	const controller = new AbortController();
	const { signal } = controller;
	const cancel = () => controller.abort();
	const started = performance.now();
	let sent = 0;
	let last = 0;
	let index = 0;
	const report = (n: number) => {
		if (n < last) return;
		last = n;
		const time = performance.now() - started;
		const rate = time > 200 ? (n * 1000) / time : 0;
		if (rate) remoteUpload(controller, rate);
		progress({ sent: n, total, rate, cancel });
	};
	const put = async (blob: Blob, mime: string) => {
		let offset = 0;
		while (offset < blob.size) {
			const body = blob.slice(offset, offset + (sent + offset === 0 ? 256 * 1024 : pieceBytes));
			const piece = `${url}&index=${index}&size=${blob.size}&mime=${encodeURIComponent(mime)}&offset=${offset}`;
			for (let attempt = 1; ; attempt++) {
				const reply = await fetch(piece, {
					method: "POST",
					headers,
					body,
					mode: "same-origin",
					redirect: "error",
					signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
				}).catch(() => null);
				signal.throwIfAborted();
				const part = reply?.ok ? await reply.json().catch(() => null) : null;
				if (part?.received === offset + body.size) {
					if (part.received === blob.size) {
						if (typeof part.digest !== "string") throw new Error(t("common.uploadInterrupted"));
						refs.push(part.digest);
					}
					break;
				}
				if (attempt >= MAX_TRIES || !isRetryable(reply?.ok ? 0 : (reply?.status ?? 0)))
					throw new Error(t("common.uploadInterrupted"));
				await waitFor(backoffMs(attempt, retryAfterMs(reply?.headers.get("retry-after") ?? null)), signal);
			}
			offset += body.size;
			report(sent + offset);
		}
		index++;
		sent += blob.size;
	};
	try {
		report(0);
		if (message) await put(message, "text/plain");
		for (const image of images) {
			signal.throwIfAborted();
			const raw = atob(image.data);
			const bytes = new Uint8Array(raw.length);
			for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
			await put(new Blob([bytes]), image.mimeType || "image/unknown");
		}
		signal.throwIfAborted();
		const command = { ...msg.command };
		if (message) delete command.message;
		delete command.images;
		return { ...msg, command, attachments: refs };
	} catch (e) {
		void fetch(url, { method: "DELETE", headers, redirect: "error", mode: "same-origin" }).catch(() => {});
		if (signal.aborted) throw new ReplyError(t("common.uploadCancelled"), "send-cancelled");
		throw e;
	} finally {
		remoteUpload(controller, null);
	}
}
