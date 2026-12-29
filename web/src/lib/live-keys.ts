import type { SessionEntry } from "@shared/protocol.ts";
import type { OverlayMessage } from "../store/live.ts";
import { hasSavedMessage, messageIdentity, messageOf } from "./messages.ts";

/** Draw only what this path does not already show, even if its saved row arrived before the stream's end frame. */
export function pendingMessages(overlay: OverlayMessage[], path: SessionEntry[]): OverlayMessage[] {
	let pending: OverlayMessage[] | undefined;
	for (let i = 0; i < overlay.length; i++) {
		const o = overlay[i];
		if (hasSavedMessage(path, o.message)) pending ??= overlay.slice(0, i);
		else pending?.push(o);
	}
	return pending ?? overlay;
}

/**
 * A message streams as an overlay row and, once omp saves it, is a row of the saved transcript: to the reader the same
 * message. React tells rows apart by their key, so the saved row must carry the key the streamed one had, or its DOM is
 * torn down and built anew (the text fades in from nothing, a thinking block the reader opened closes, a selection is
 * lost). omp gives the saved message the `timestamp` it streamed with; that is how the two are matched.
 */

/** The claims kept: a claim is dropped only long after its message was saved, when nothing of it is on screen. */
const MAX_CLAIMS = 5000;

export class LiveKeys {
	/** Only one saved row can inherit a given stream's key. */
	private readonly claimed = new Map<number | string, { key: string; entryId?: string }>();

	/** The key of the row that streams `o`. */
	overlay(o: OverlayMessage): string {
		return `live:${o.messageId}`;
	}

	/** Remember the streamed messages on screen: the saved entry that replaces one is drawn under its key. */
	note(overlay: readonly OverlayMessage[]): void {
		for (const o of overlay) {
			const id = o.message.role === "assistant" ? messageIdentity(o.message) : undefined;
			if (id === undefined) continue;
			const key = this.overlay(o);
			if (this.claimed.get(id)?.key === key) continue;
			// As the arguments finish streaming, the call id replaces a provisional time-based claim.
			const at = o.message.timestamp;
			if (typeof id === "string" && at !== undefined && this.claimed.get(at)?.key === key) this.claimed.delete(at);
			// Re-inserted, so the newest claims are the last to go.
			this.claimed.delete(id);
			this.claimed.set(id, { key });
		}
		for (const id of this.claimed.keys()) {
			if (this.claimed.size <= MAX_CLAIMS) break;
			this.claimed.delete(id);
		}
	}

	/** The key of the row that draws a saved entry: its own id, or that of the streamed message it replaced. */
	entry(e: SessionEntry): string {
		const m = messageOf(e);
		const id = m?.role === "assistant" ? messageIdentity(m) : undefined;
		const claim = id === undefined ? undefined : this.claimed.get(id);
		if (!claim) return e.id;
		claim.entryId ??= e.id;
		return claim.entryId === e.id ? claim.key : e.id;
	}
}
