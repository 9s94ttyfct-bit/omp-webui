import { expect, test } from "bun:test";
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

test("an upload still draining after the draft was returned cannot start a late turn", () => {
	const receipts = new SendReceipts();
	const id = crypto.randomUUID();
	expect(receipts.lookup(id, "L1", "local")).toBeNull();
	expect(() => receipts.begin(id, "L1", "local")).toThrow("Duplicate send");
	const next = crypto.randomUUID();
	receipts.begin(next, "L1", "local")(true);
	expect(receipts.lookup(next, "L1", "local")).toBe(true);
});
