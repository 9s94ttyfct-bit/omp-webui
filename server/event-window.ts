import type { EventCursor, OmpFrame } from "../shared/protocol.ts";

/** Only reconstructible, side-effect-free deltas can cross a reattach. Anything else is a snapshot barrier. */
const replayable = new Set(["message_update", "tool_execution_update", "queue_update", "subagent_progress"]);

export class EventWindow {
	private epoch: string = crypto.randomUUID();
	private seq = 0;
	private bytes = 0;
	private events: string[] = [];

	constructor(
		private readonly limit = 512,
		private readonly maxBytes = 1024 * 1024,
	) {}

	cursor(): EventCursor {
		return { epoch: this.epoch, seq: this.seq };
	}

	invalidate(): void {
		this.epoch = crypto.randomUUID();
		this.events.length = this.bytes = 0;
	}

	/** One serialization for the replay window and all subscribed sockets. */
	add(message: { frame: OmpFrame; [key: string]: unknown }): string {
		const text = JSON.stringify({ ...message, seq: ++this.seq });
		if (!replayable.has(message.frame.type) || text.length > this.maxBytes) {
			this.events.length = this.bytes = 0;
			return text;
		}
		this.events.push(text);
		this.bytes += Buffer.byteLength(text);
		while (this.bytes > this.maxBytes || this.events.length > this.limit)
			this.bytes -= Buffer.byteLength(this.events.shift() as string);
		return text;
	}

	since(cursor?: EventCursor): string[] | null {
		if (!cursor || cursor.epoch !== this.epoch || !Number.isSafeInteger(cursor.seq)) return null;
		const missing = this.seq - cursor.seq;
		if (missing < 0 || missing > this.events.length) return null;
		return this.events.slice(this.events.length - missing);
	}
}
