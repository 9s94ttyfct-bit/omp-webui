import { expect, test } from "bun:test";
import { remotePath } from "../../web/src/lib/remote-path.ts";

test("control and attachment requests cannot follow a suggested destination, downgrade or navigate off origin", () => {
	const path = remotePath(new URL("https://mac.example:8443/?host=untrusted.example#/chat"));
	expect(path.control).toBe("wss://mac.example:8443/ws");
	expect(path.data("/api/chat-upload?send=x")).toBe("https://mac.example:8443/api/chat-upload?send=x");
	for (const target of [
		"http://mac.example:8443/api/x",
		"//other.example/api/x",
		"/api/../other",
		"/\\other.example/api/x",
		"https://other.example/",
	]) {
		expect(() => path.data(target)).toThrow();
	}
	expect(remotePath(new URL("http://127.0.0.1:3210")).control).toBe("ws://127.0.0.1:3210/ws");
	expect(() => remotePath(new URL("file:///tmp/other"))).toThrow();
});
