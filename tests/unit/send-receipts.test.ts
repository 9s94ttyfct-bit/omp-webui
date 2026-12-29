import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SendReceipts } from "../../server/send-receipts.ts";

test("a reconnect during admission waits for the hand-off and cannot read another sender's receipt", async () => {
	const receipts = new SendReceipts();
	const id = crypto.randomUUID();
	const record = receipts.begin(id, "L1", "local");
	const checking = receipts.lookup(id, "L1", "local");
	expect(receipts.lookup(id, "L1", "network")).toBeNull();
	expect(receipts.lookup(id, "L2", "local")).toBeNull();
	expect(() => receipts.begin(id, "L1", "local")).toThrow("Duplicate send");
	record(true);
	expect(await checking).toBe(true);
	// An explicit refusal from omp after the write is authoritative for the next reconnect.
	record(false);
	expect(await receipts.lookup(id, "L1", "local")).toBe(false);
});

test("a pipe handoff is not a final answer for a recovering outbox", async () => {
	const receipts = new SendReceipts();
	const id = crypto.randomUUID();
	const record = receipts.begin(id, "L", "one");
	record("handed");
	expect(await receipts.lookup(id, "L", "one")).toBe(true);
	expect(receipts.inspect(id, "L", "one")).toBe("handed");
	record(false);
	expect(receipts.inspect(id, "L", "one")).toBe(false);
	receipts.close();
});

test("a restart retains handoff, refusal and ambiguous admission without permitting another turn", async () => {
	const dir = mkdtempSync(join(tmpdir(), "omp-delivery-"));
	const file = join(dir, "receipts.sqlite");
	const done = crypto.randomUUID();
	const failed = crypto.randomUUID();
	const interrupted = crypto.randomUUID();
	try {
		const before = new SendReceipts(file);
		before.begin(done, "L", "me", "a")(true);
		before.begin(failed, "L", "me", "b")(false);
		before.begin(interrupted, "L", "me", "c");
		const scope = before.scope("me");
		before.close();
		const after = new SendReceipts(file);
		expect(after.scope("me")).toBe(scope);
		expect(after.scope("you")).not.toBe(scope);
		expect(await after.lookup(done, "L", "me")).toBe(true);
		expect(await after.lookup(failed, "L", "me")).toBe(false);
		expect(await after.lookup(interrupted, "L", "me")).toBeNull();
		expect(after.previous(done, "L", "me", "a")).toBe(true);
		expect(after.previous(interrupted, "L", "me", "c")).toBeNull();
		expect(() => after.previous(done, "L", "me", "b")).toThrow();
		expect(() => after.previous(done, "L", "you", "a")).toThrow();
		expect(() => after.begin(interrupted, "L", "me")).toThrow();
		const unused = crypto.randomUUID();
		expect(after.inspect(unused, "L", "me")).toBeNull();
		after.begin(unused, "L", "me")(true);
		expect(after.inspect(unused, "L", "me")).toBe(true);
		after.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("an upload still draining after the draft was returned cannot start a late turn", () => {
	const receipts = new SendReceipts();
	const id = crypto.randomUUID();
	expect(receipts.lookup(id, "L1", "local")).toBeNull();
	expect(() => receipts.begin(id, "L1", "local")).toThrow("Duplicate send");
	const next = crypto.randomUUID();
	receipts.begin(next, "L1", "local")(true);
	expect(receipts.lookup(next, "L1", "local")).toBe(true);
});
