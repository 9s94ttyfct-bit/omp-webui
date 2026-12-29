import { createHash } from "node:crypto";

interface Key {
	who: string;
	live: string;
	send: string;
}
interface Piece {
	index: number;
	size: number;
	mime: string;
	offset: number;
}
interface Part {
	mime: string;
	bytes: Buffer;
	received: number;
	digest?: string;
}
interface Batch {
	parts: Map<number, Part>;
	images: number;
	expiry: NodeJS.Timeout;
}
const MiB = 1024 * 1024;
const timeout = 10 * 60_000;
const keyOf = (key: Key) => JSON.stringify([key.who, key.live, key.send]);

/** Ephemeral prompt data, never a filesystem write. Bound reservations before allocating any buffers. */
export class ChatUploads {
	private readonly batches = new Map<string, Batch>();
	private bytes = 0;
	private reading = 0;

	async handle(req: Request, url: URL, key: Key): Promise<Response> {
		if (!/^[a-f0-9-]{36}$/i.test(key.send)) return new Response(null, { status: 400 });
		if (req.method === "DELETE") {
			this.discard(key);
			return new Response(null, { status: 204 });
		}
		if (req.method !== "POST") return new Response(null, { status: 405 });
		const length = Number(req.headers.get("content-length"));
		if (!Number.isSafeInteger(length) || length <= 0 || length > 2 * MiB) return new Response(null, { status: 413 });
		if (this.reading >= 8) return new Response(null, { status: 429 });
		this.reading++;
		try {
			const params = url.searchParams;
			const body = Buffer.from(await req.arrayBuffer());
			return Response.json(
				this.put(
					key,
					{
						index: Number(params.get("index")),
						size: Number(params.get("size")),
						mime: params.get("mime") ?? "",
						offset: Number(params.get("offset")),
					},
					body,
				),
			);
		} catch (error) {
			if (error instanceof RangeError) return new Response(null, { status: 429 });
			return new Response(null, { status: 400 });
		} finally {
			this.reading--;
		}
	}

	put(key: Key, { index, size, mime, offset }: Piece, body: Buffer): { received: number; digest?: string } {
		const text = mime === "text/plain";
		if (
			![index, size, offset].every(Number.isSafeInteger) ||
			index < 0 ||
			index >= 128 ||
			!body.length ||
			offset < 0 ||
			offset + body.length > size ||
			size > (text ? 2 : 8) * MiB ||
			(text ? index !== 0 : !/^image\/[\w.+-]{1,64}$/i.test(mime))
		)
			throw new Error("Invalid attachment");
		const id = keyOf(key);
		let batch = this.batches.get(id);
		let part = batch?.parts.get(index);
		if (!part) {
			if (offset || index !== (batch?.parts.size ?? 0) || (!text && (batch?.images ?? 0) + size > 20 * MiB))
				throw new Error("Invalid attachment order or size");
			if (this.bytes + size > 96 * MiB || (!batch && this.batches.size >= 64))
				throw new RangeError("Attachment capacity");
			if (!batch) {
				batch = { parts: new Map(), images: 0, expiry: setTimeout(() => this.discard(key), timeout).unref() };
				this.batches.set(id, batch);
			}
			part = { mime, bytes: Buffer.allocUnsafe(size), received: 0 };
			batch.parts.set(index, part);
			if (!text) batch.images += size;
			this.bytes += size;
		}
		if (size !== part.bytes.length || mime !== part.mime || offset > part.received) throw new Error("Bad offset");
		if (offset === part.received) {
			body.copy(part.bytes, offset);
			part.received += body.length;
		} else if (
			offset + body.length > part.received ||
			!part.bytes.subarray(offset, offset + body.length).equals(body)
		) {
			throw new Error("Different attachment");
		}
		batch?.expiry.refresh();
		if (part.received === size)
			part.digest ??= createHash("sha256").update(mime).update("\0").update(part.bytes).digest("hex");
		return { received: part.received, digest: part.digest };
	}

	take(key: Key, refs: string[]): Record<string, unknown> {
		const batch = this.batches.get(keyOf(key));
		if (!batch || !Array.isArray(refs) || batch.parts.size !== refs.length) throw new Error("Missing attachment");
		const images = [];
		let message: string | undefined;
		for (const [index, { mime, bytes, received, digest }] of batch.parts) {
			if (received !== bytes.length || !digest || digest !== refs[index]) throw new Error("Incomplete attachment");
			if (mime === "text/plain") message = bytes.toString("utf8");
			else images.push({ type: "image", mimeType: mime, data: bytes.toString("base64") });
		}
		this.discard(key);
		return { ...(images.length && { images }), ...(message !== undefined && { message }) };
	}

	discard(key: Key): void {
		const id = keyOf(key);
		const batch = this.batches.get(id);
		if (!batch) return;
		clearTimeout(batch.expiry);
		for (const part of batch.parts.values()) this.bytes -= part.bytes.length;
		this.batches.delete(id);
	}
}
