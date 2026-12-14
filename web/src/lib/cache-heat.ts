import type { LiveInfo, SessionEntry } from "@shared/protocol.ts";
import { type AgentMessage, messageOf, type Usage } from "./messages.ts";

/**
 * Whether the provider still holds the conversation's prompt cache: an estimate, from when the cache was last used (the
 * last request that finished, or a refresh of omp's cache warming) and how long the provider keeps an entry. Providers
 * say neither when an entry goes nor whether the next request will find it: a change of model or of the prompt's start
 * misses it however recent, and a provider may drop it early. The last request's hit rate is what did happen.
 */

const MINUTE = 60_000;

/** How long a provider keeps an entry when omp's record of the request does not say (`usage.cttl`): their documented short default. */
const DEFAULT_TTL_MS: Record<string, number> = {
	anthropic: 5 * MINUTE,
	"amazon-bedrock": 5 * MINUTE,
	openai: 5 * MINUTE,
	"openai-codex": 5 * MINUTE,
	"azure-openai-responses": 5 * MINUTE,
};

/** The last minute of an entry's life, in which the line says it is about to go. */
export const COOLING_MS = MINUTE;

export interface CacheHeat {
	/** When the cache was last used, on omp's clock (ms since the epoch). */
	usedAt: number;
	/** What used it last: a request of the conversation's, or a refresh of omp's cache warming. */
	by: "request" | "refresh";
	provider: string;
	/** How long the provider keeps the entry after `usedAt`; null when that is not known (no countdown then). */
	ttlMs: number | null;
	/** Of the last finished request's prompt, the tokens read from the cache; null when no request had a prompt. */
	hit: { read: number; prompt: number } | null;
}

/** omp's record of how long the cache written by a request lives (Anthropic: `cache_control` ttl), in ms; null: it does not say. */
function writtenTtl(usage: Usage | undefined): number | null {
	const cttl = (usage as { cttl?: { ephemeral5m?: number; ephemeral1h?: number } } | undefined)?.cttl;
	if (!cttl || typeof cttl !== "object") return null;
	// A prompt can hold both: the short entry goes first, and with it the hit on what follows it.
	if ((cttl.ephemeral5m ?? 0) > 0) return 5 * MINUTE;
	if ((cttl.ephemeral1h ?? 0) > 0) return 60 * MINUTE;
	return null;
}

function promptTokens(u: Usage): number {
	return (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
}

/** When a finished request ended, on omp's clock. */
function endedAt(m: AgentMessage, e: SessionEntry): number | null {
	if (typeof m.completedAt === "number") return m.completedAt;
	if (typeof m.timestamp === "number") return m.timestamp + (typeof m.duration === "number" ? m.duration : 0);
	const at = Date.parse(e.timestamp);
	return Number.isNaN(at) ? null : at;
}

/**
 * The cache's state as `entries` (the conversation's saved entries, oldest first) and the last warming refresh omp told
 * of leave it; null when nothing has used it yet.
 */
export function cacheHeat(entries: readonly SessionEntry[], refresh?: LiveInfo["cacheRefresh"]): CacheHeat | null {
	let last: { at: number; provider: string; usage: Usage } | null = null;
	let ttl: number | null = null;
	for (let i = entries.length - 1; i >= 0; i--) {
		const e = entries[i];
		const m = messageOf(e);
		if (m?.role !== "assistant" || !m.usage || !m.provider) continue;
		if (!last) {
			// A request that failed or was stopped says nothing of the cache.
			if (m.stopReason === "error" || m.stopReason === "aborted" || promptTokens(m.usage) <= 0) continue;
			const at = endedAt(m, e);
			if (at === null) continue;
			last = { at, provider: m.provider, usage: m.usage };
		}
		if (m.provider !== last.provider) break;
		ttl = writtenTtl(m.usage);
		// The latest record that says how long the entry lives decides: one that only read the cache does not say.
		if (ttl !== null) break;
	}
	const useRefresh = refresh && (!last || (refresh.provider === last.provider && refresh.at > last.at));
	if (!last && !useRefresh) return null;
	const provider = useRefresh ? refresh.provider : (last?.provider ?? "");
	const refreshTtl = useRefresh && refresh.ttl ? (refresh.ttl === "1h" ? 60 * MINUTE : 5 * MINUTE) : null;
	const prompt = last ? promptTokens(last.usage) : 0;
	return {
		usedAt: useRefresh ? refresh.at : (last?.at ?? 0),
		by: useRefresh ? "refresh" : "request",
		provider,
		ttlMs: refreshTtl ?? ttl ?? DEFAULT_TTL_MS[provider] ?? null,
		hit: last && prompt > 0 ? { read: last.usage.cacheRead ?? 0, prompt } : null,
	};
}

export type HeatState = "hot" | "cooling" | "cold";

/** Hot, in its last minute, or past its time, at `now` on omp's clock; null when how long the entry lives is not known. */
export function heatAt(heat: CacheHeat, now: number): { state: HeatState; leftMs: number } | null {
	if (heat.ttlMs === null) return null;
	const leftMs = heat.usedAt + heat.ttlMs - now;
	return { state: leftMs <= 0 ? "cold" : leftMs <= COOLING_MS ? "cooling" : "hot", leftMs: Math.max(0, leftMs) };
}

/** `3:07`, `59:59`: minutes and seconds left, rounded up so that it reads 0:00 only once the time is up. */
export function fmtLeft(ms: number): string {
	const s = Math.ceil(ms / 1000);
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
