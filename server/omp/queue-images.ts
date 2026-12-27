import type { HeldPrompt, QueueImageIds } from "../../shared/compact-queue.ts";
import { isRecord } from "../../shared/guards.ts";
import type { OmpFrame } from "../../shared/protocol.ts";

// Pages get opaque ids, not a second copy of every picture on every queue update. An id is useful only while
// the image still belongs to this live queue. Do not add it to the prompt sent to omp or to a parked record.
const ids = new WeakMap<object, string>();

export function queueImageIds(rows: HeldPrompt[]): QueueImageIds | undefined {
	if (!rows.some((row) => row.images?.length)) return undefined;
	return rows.map(({ images }) =>
		images?.length
			? images.map((image) => {
					let id = ids.get(image);
					if (!id) {
						id = crypto.randomUUID();
						ids.set(image, id);
					}
					return id;
				})
			: null,
	);
}

export function queueImage(rows: HeldPrompt[], id: string): Record<string, unknown> | undefined {
	for (const row of rows) {
		const image = row.images?.find((item) => ids.get(item) === id);
		if (image) return image;
	}
}

type Lane = "steering" | "followUp";

/** omp reports only text in queue_update and get_state. Pair a new entry with the command being admitted;
 * looking at a picture must never take a message out of omp's queue. The queues belong to one Live, not one tab. */
export class QueueImages {
	private readonly pending = new Set<{ lane: Lane; prompt: HeldPrompt }>();
	private steering: HeldPrompt[] = [];
	private followUp: HeldPrompt[] = [];
	private locked = 0;
	private snapshot?: OmpFrame;

	/** Admission emits queue_update before the command completes. A refused or immediately delivered prompt leaves no preview. */
	begin(command: Record<string, unknown>): (() => void) | undefined {
		const { type, message } = command;
		if (typeof message !== "string") return;
		let lane: Lane;
		let prompt: HeldPrompt;
		if (type === "promote_queued_message") {
			const promoted = this.followUp.find((row) => row.message === message);
			if (!promoted) return;
			lane = "steering";
			prompt = promoted;
		} else if (type === "prompt" || type === "steer" || type === "follow_up") {
			lane = type === "steer" || command.streamingBehavior === "steer" ? "steering" : "followUp";
			const images = Array.isArray(command.images) ? command.images.filter(isRecord) : undefined;
			prompt = images?.length ? { message, images } : { message };
		} else return;
		const item = { lane, prompt };
		this.pending.add(item);
		return () => this.pending.delete(item);
	}

	private admit(lane: Lane, message: string): HeldPrompt {
		for (const item of this.pending) {
			if (item.lane !== lane) continue;
			const { prompt } = item;
			if (prompt.message !== message && !(prompt.images && !prompt.message && message === "[Image]")) continue;
			this.pending.delete(item);
			return { message, images: prompt.images };
		}
		return { message };
	}

	private reconcile(lane: Lane, texts: string[], locked: number): HeldPrompt[] {
		const old = this[lane];
		// Additions go to the tail. A removal takes the FIRST matching occurrence, so match survivors from the
		// right, except for the prefix already sent into a running response (which cannot be removed).
		if (texts.length >= old.length && old.every((row, i) => row.message === texts[i])) {
			if (texts.length === old.length) return old;
			return texts.map((text, i) => old[i] ?? this.admit(lane, text));
		}
		let prefix = 0;
		while (prefix < locked && prefix < texts.length && old[prefix]?.message === texts[prefix]) prefix++;
		const next = old.slice(0, prefix);
		let end = old.length;
		for (let i = texts.length - 1; i >= prefix; i--) {
			const text = texts[i];
			let j = end - 1;
			while (j >= prefix && old[j].message !== text) j--;
			if (j >= prefix) {
				next[i] = old[j];
				end = j;
			} else next[i] = this.admit(lane, text);
		}
		return next;
	}

	update(frame: OmpFrame): OmpFrame {
		const locked = typeof frame.liveSteered === "number" ? frame.liveSteered : 0;
		this.steering = this.reconcile(
			"steering",
			Array.isArray(frame.steering) ? frame.steering : [],
			Math.min(this.locked, locked),
		);
		this.followUp = this.reconcile("followUp", Array.isArray(frame.followUp) ? frame.followUp : [], 0);
		this.locked = locked;
		const steering = queueImageIds(this.steering);
		const followUp = queueImageIds(this.followUp);
		this.snapshot = steering || followUp ? { ...frame, pictures: { steering, followUp } } : undefined;
		return this.snapshot ?? frame;
	}

	/** A refresh may have raced a newer frame. Never put the pictures of a different queue onto it. */
	picturesFor(queue: Record<string, unknown>): unknown {
		if (!this.snapshot) return;
		for (const lane of ["steering", "followUp"] as const) {
			const texts = queue[lane];
			if (
				!Array.isArray(texts) ||
				texts.length !== this[lane].length ||
				this[lane].some((row, i) => row.message !== texts[i])
			)
				return;
		}
		return this.snapshot.pictures;
	}

	/** An attaching page cannot ask a paused process for its queue. */
	replay(): OmpFrame | undefined {
		return this.snapshot;
	}

	image(id: string) {
		return queueImage(this.steering, id) ?? queueImage(this.followUp, id);
	}

	clear(): void {
		this.steering = [];
		this.followUp = [];
		this.pending.clear();
		this.snapshot = undefined;
		this.locked = 0;
	}
}
