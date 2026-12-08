import "./browser-globals.ts";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { MAX_SHARE_BYTES, shareDownload } from "../../web/src/lib/save-share.ts";
import { useApp } from "../../web/src/store/app.ts";
import { installGlobals, restoreGlobals } from "./browser-globals.ts";

beforeAll(installGlobals);
afterAll(restoreGlobals);

/**
 * Saving in an iPhone Home Screen app holds the file in the page until the share sheet has it (`save-share.ts`): a file
 * larger than `MAX_SHARE_BYTES` (a migration archive) is refused before it is read, and never reaches the sheet.
 */

const realFetch = globalThis.fetch;
let shared: unknown[];
let cancelled: boolean;

beforeEach(() => {
	useApp.setState({ toasts: [] });
	shared = [];
	cancelled = false;
	Object.defineProperty(globalThis.navigator, "canShare", { value: () => true, configurable: true });
	Object.defineProperty(globalThis.navigator, "share", {
		value: async (d: unknown) => void shared.push(d),
		configurable: true,
	});
});

afterEach(() => {
	globalThis.fetch = realFetch;
});

const answer = (headers: Record<string, string>, text = "hello") =>
	new Response(
		new ReadableStream<Uint8Array>({
			start(c) {
				c.enqueue(new TextEncoder().encode(text));
			},
			cancel() {
				cancelled = true;
			},
		}),
		{ headers },
	);

test("a file that says it is larger than the limit is let go unread, and the person is told to use Safari", async () => {
	globalThis.fetch = (async () => answer({ "content-length": String(MAX_SHARE_BYTES + 1) })) as unknown as typeof fetch;
	await shareDownload("/api/folder/download?path=big.zip", "big.zip");
	expect(shared).toEqual([]);
	expect(cancelled).toBe(true);
	expect(useApp.getState().toasts.map((t) => t.level)).toEqual(["error"]);
	expect(useApp.getState().toasts[0].text).toContain("Safari");
});

test("a file within the limit goes to the share sheet with its name and bytes", async () => {
	globalThis.fetch = (async () =>
		new Response("hello", { headers: { "content-type": "text/markdown" } })) as unknown as typeof fetch;
	await shareDownload("/api/folder/download?path=README.md", "README.md");
	expect(shared).toHaveLength(1);
	const [file] = (shared[0] as { files: File[] }).files;
	expect(file.name).toBe("README.md");
	expect(await file.text()).toBe("hello");
	expect(useApp.getState().toasts).toEqual([]);
});
