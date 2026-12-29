import { expect, test } from "bun:test";
import { ChatUploads } from "../../server/chat-uploads.ts";

const send = crypto.randomUUID();
const key = { who: "one", live: "L", send };
const part = { index: 0, size: 4, mime: "image/png", offset: 0 };

test("a lost reply only repeats its piece; the original sender alone can consume the complete ordered images once", () => {
	const uploads = new ChatUploads();
	const body = Buffer.from("ab");
	expect(uploads.put(key, part, body).received).toBe(2);
	expect(uploads.put(key, part, body).received).toBe(2);
	expect(() => uploads.put(key, part, Buffer.from("xy"))).toThrow();
	expect(() => uploads.take(key, ["missing"])).toThrow();
	const final = uploads.put(key, { ...part, offset: 2 }, Buffer.from("cd"));
	expect(final.received).toBe(4);
	const refs = [String(final.digest)];
	expect(() => uploads.take({ ...key, who: "someone else" }, refs)).toThrow();
	expect(() => uploads.take({ ...key, live: "another" }, refs)).toThrow();
	expect(() => uploads.take(key, ["different"])).toThrow();
	expect(uploads.take(key, refs)).toEqual({ images: [{ type: "image", mimeType: "image/png", data: "YWJjZA==" }] });
	expect(() => uploads.take(key, refs)).toThrow();
});

test("a hole, oversize image or cancelled upload cannot become a prompt", () => {
	const uploads = new ChatUploads();
	expect(() => uploads.put(key, { ...part, offset: 1 }, Buffer.from("a"))).toThrow();
	expect(() => uploads.put(key, { ...part, size: 8 * 1024 * 1024 + 1 }, Buffer.from("a"))).toThrow();
	const file = uploads.put(key, { ...part, mime: "text/plain", size: 3 }, Buffer.from("文"));
	expect(uploads.take(key, [String(file.digest)])).toEqual({ message: "文" });
	const image = uploads.put(key, part, Buffer.from("abcd"));
	uploads.discard(key);
	expect(() => uploads.take(key, [String(image.digest)])).toThrow();
});
