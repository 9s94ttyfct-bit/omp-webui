import { expect, test } from "bun:test";
import { QueueImages } from "../../server/omp/queue-images.ts";
import type { Queue } from "../../web/src/lib/compact-queue.ts";

const image = (data: string) => ({ type: "image", mimeType: "image/png", data });
const update = (queue: QueueImages, steering: string[], followUp: string[], liveSteered = 0) =>
	queue.update({ type: "queue_update", steering, followUp, liveSteered }).pictures as Queue["pictures"];

test("an unqueued send cannot lend a later message its pictures; a preview belongs to one process and one queue position", () => {
	const queue = new QueueImages();
	const send = (data: string) => queue.begin({ type: "prompt", message: "look", images: [image(data)] });
	send("refused")?.();
	expect(update(queue, [], ["look"])).toBeUndefined();
	const admitted = send("second");
	const ids = update(queue, [], ["look", "look"]);
	admitted?.();
	expect(ids?.followUp?.[0]).toBeNull();
	const id = ids?.followUp?.[1]?.[0] as string;
	expect(queue.image(id)).toEqual(image("second"));
	expect(new QueueImages().image(id)).toBeUndefined();
	expect(queue.picturesFor({ steering: [], followUp: ["look", "different"] })).toBeUndefined();
	expect(update(queue, [], ["look"])?.followUp).toEqual([[id]]);
	queue.clear();
	expect(queue.image(id)).toBeUndefined();
});

test("identical steers keep the picture already taken by omp and the last one when the first editable copy is withdrawn", () => {
	const queue = new QueueImages();
	const texts: string[] = [];
	const ids: string[] = [];
	for (const data of ["taken", "withdrawn", "waiting"]) {
		const done = queue.begin({ type: "steer", message: "same", images: [image(data)] });
		texts.push("same");
		const pictures = update(queue, [...texts], [], 1);
		done?.();
		ids.push(pictures?.steering?.at(-1)?.[0] as string);
	}
	expect(update(queue, ["same", "same"], [], 1)?.steering).toEqual([[ids[0]], [ids[2]]]);
	expect(queue.image(ids[1])).toBeUndefined();
	expect(queue.image(ids[2])).toEqual(image("waiting"));
	expect(update(queue, ["same"], [])?.steering).toEqual([[ids[2]]]);
	expect(queue.image(ids[0])).toBeUndefined();
	update(queue, [], []);
	expect(queue.image(ids[2])).toBeUndefined();
});
