import { en } from "../i18n/files.ts";
import { registerStrings, t } from "../i18n/index.ts";
import { useApp } from "../store/app.ts";
import { formatBytes } from "./app-update.ts";
import { shareCounter, useDownloads } from "./download-progress.ts";

/**
 * Saving a file in an iPhone or iPad Home Screen app (`homeScreenApp` in save.ts): the share sheet, whose *Save to Files*
 * and *Open in…* do what a download does, over the app, which stays where it was. iOS opens the sheet only shortly after
 * a tap: a file that took longer to come is offered on a toast, whose button is that tap.
 */
registerStrings("files", en);

const toast = (...args: Parameters<ReturnType<typeof useApp.getState>["toast"]>) => useApp.getState().toast(...args);

/**
 * The most a file offered this way may hold: it is in the page's memory until the sheet has it, and an iPhone's page is
 * ended well before a migration archive's gigabytes. A larger one is for Safari, where a download goes to the disk.
 */
export const MAX_SHARE_BYTES = 512 * 1024 * 1024;

/** Fetch the file at `url` (a download the Transfer list follows by its `progress` name) and offer it as `name`. */
export async function shareDownload(url: string, name: string): Promise<void> {
	const counter = shareCounter(url);
	let file: File;
	try {
		const res = await fetch(url);
		if (!res.ok || !res.body) throw new Error(res.statusText || `HTTP ${res.status}`);
		// A size said up front (a file, a migration archive) is checked before anything is read; a ZIP says none, and is
		// counted as it comes, so that one too large is let go before it fills the page.
		if (Number(res.headers.get("content-length")) > MAX_SHARE_BYTES) {
			await res.body.cancel().catch(() => {});
			toast("error", t("files.shareTooLarge", { name, size: formatBytes(MAX_SHARE_BYTES) }));
			return;
		}
		const reader = res.body.getReader();
		const chunks: Uint8Array<ArrayBuffer>[] = [];
		let size = 0;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.length;
			if (counter) counter.sent = size;
			if (size > MAX_SHARE_BYTES) {
				await reader.cancel().catch(() => {});
				toast("error", t("files.shareTooLarge", { name, size: formatBytes(MAX_SHARE_BYTES) }));
				return;
			}
			chunks.push(value);
		}
		file = new File(chunks, name, { type: res.headers.get("content-type") ?? "" });
		if (counter) counter.state = "ok";
	} catch (e) {
		// Stopped from the Transfer list: its row says so already.
		const id = new URL(url, location.href).searchParams.get("progress");
		if (id && useDownloads.getState().rows.some((r) => r.id === id && r.state === "aborted")) return;
		toast("error", t("files.shareFailed", { name, reason: e instanceof Error ? e.message : String(e) }));
		return;
	} finally {
		if (counter?.state === "running") counter.state = "failed";
	}
	await shareFile(file, name);
}

/** Offer `blob` as the file `name` on the share sheet. */
export async function shareFile(blob: Blob, name: string): Promise<void> {
	const file = blob instanceof File && blob.name === name ? blob : new File([blob], name, { type: blob.type });
	if (!navigator.canShare?.({ files: [file] })) {
		toast("error", t("files.shareUnsupported", { name }));
		return;
	}
	await offer(file, true);
}

async function offer(file: File, first: boolean): Promise<void> {
	try {
		await navigator.share({ files: [file] });
	} catch (e) {
		const why = e instanceof Error ? e.name : "";
		// The person closed the sheet.
		if (why === "AbortError") return;
		// Too long after the tap that asked for it: the toast's button asks again, with a tap of its own.
		if (why === "NotAllowedError" && first) {
			toast("info", t("files.shareReady", { name: file.name }), {
				label: t("files.shareSave"),
				run: () => void offer(file, false),
			});
			return;
		}
		toast("error", t("files.shareFailed", { name: file.name, reason: e instanceof Error ? e.message : String(e) }));
	}
}
