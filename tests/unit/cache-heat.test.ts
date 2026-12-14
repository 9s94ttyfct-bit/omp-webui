import { describe, expect, test } from "bun:test";
import type { SessionEntry } from "../../shared/protocol.ts";
import { cacheHeat, fmtLeft, heatAt } from "../../web/src/lib/cache-heat.ts";

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);

let n = 0;
function reply(
	at: number,
	usage: Record<string, unknown>,
	extra: Record<string, unknown> = {},
	provider = "anthropic",
): SessionEntry {
	n++;
	return {
		type: "message",
		id: `e${n}`,
		parentId: null,
		timestamp: new Date(at).toISOString(),
		message: { role: "assistant", provider, model: "m", usage, stopReason: "stop", completedAt: at, ...extra },
	};
}

function must<T>(v: T | null | undefined): T {
	if (v === null || v === undefined) throw new Error("expected a value");
	return v;
}

const read = { input: 10, cacheRead: 900, cacheWrite: 0, output: 5 };

describe("cacheHeat", () => {
	test("the entry's life is what omp recorded of the cache written, even by an earlier request that only read since", () => {
		const entries = [
			reply(T0, { input: 10, cacheRead: 0, cacheWrite: 900, cttl: { ephemeral1h: 900 } }),
			reply(T0 + 10 * MIN, read),
		];
		const heat = cacheHeat(entries);
		expect(heat).toMatchObject({ usedAt: T0 + 10 * MIN, by: "request", ttlMs: 60 * MIN });
		expect(heat?.hit).toEqual({ read: 900, prompt: 910 });
		expect(heatAt(must(heat), T0 + 40 * MIN)).toEqual({ state: "hot", leftMs: 30 * MIN });
	});

	test("a prompt with a 5-minute entry anywhere in it goes cold after five minutes", () => {
		const heat = cacheHeat([reply(T0, { ...read, cacheWrite: 50, cttl: { ephemeral1h: 900, ephemeral5m: 50 } })]);
		expect(heat?.ttlMs).toBe(5 * MIN);
		expect(heatAt(must(heat), T0 + 4.5 * MIN)?.state).toBe("cooling");
		expect(heatAt(must(heat), T0 + 5 * MIN)).toEqual({ state: "cold", leftMs: 0 });
	});

	test("a failed or stopped request does not count as a use of the cache", () => {
		const entries = [
			reply(T0, read),
			reply(T0 + 3 * MIN, read, { stopReason: "error" }),
			reply(T0 + 4 * MIN, read, { stopReason: "aborted" }),
		];
		expect(cacheHeat(entries)?.usedAt).toBe(T0);
	});

	test("another provider's earlier record does not decide this provider's entry", () => {
		const entries = [
			reply(T0, { ...read, cttl: { ephemeral1h: 900 } }, {}, "amazon-bedrock"),
			reply(T0 + MIN, read, {}, "anthropic"),
		];
		expect(cacheHeat(entries)).toMatchObject({ provider: "anthropic", ttlMs: 5 * MIN });
	});

	test("a later warming refresh of the same provider restarts the count, with the life it wrote", () => {
		const entries = [reply(T0, read)];
		const heat = cacheHeat(entries, { at: T0 + 4 * MIN, provider: "anthropic", model: "m", ttl: "1h" });
		expect(heat).toMatchObject({ usedAt: T0 + 4 * MIN, by: "refresh", ttlMs: 60 * MIN });
		// The hit rate stays the last request's.
		expect(heat?.hit).toEqual({ read: 900, prompt: 910 });
		// An older refresh, or another provider's, changes nothing.
		expect(cacheHeat(entries, { at: T0 - MIN, provider: "anthropic", model: "m" })?.by).toBe("request");
		expect(cacheHeat(entries, { at: T0 + MIN, provider: "openai", model: "m" })?.by).toBe("request");
	});

	test("a provider whose cache life is not known has a hit rate and no countdown", () => {
		const heat = cacheHeat([reply(T0, read, {}, "ollama")]);
		expect(heat?.ttlMs).toBeNull();
		expect(heatAt(must(heat), T0)).toBeNull();
		expect(heat?.hit).toEqual({ read: 900, prompt: 910 });
	});

	test("nothing has used the cache yet: no estimate", () => {
		expect(cacheHeat([])).toBeNull();
	});
});

test("fmtLeft rounds up, so 0:00 shows only once the time is up", () => {
	expect(fmtLeft(187_001)).toBe("3:08");
	expect(fmtLeft(60 * MIN)).toBe("60:00");
	expect(fmtLeft(1)).toBe("0:01");
	expect(fmtLeft(0)).toBe("0:00");
});
