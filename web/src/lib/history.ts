import {
	type FamilyStats,
	PATH_ABOVE_PROMPTS,
	type PathAbove,
	type SessionEntry,
	type SessionFileData,
	type VersionGroup,
} from "@shared/protocol.ts";
import { type Answer, entriesAfter } from "./answer.ts";
import type { HistoryRequest } from "./api.ts";
import { appended, extension, track } from "./lineage.ts";
import { messageOf } from "./messages.ts";
import { promptsOf } from "./recall.ts";
import { isPrompt, isUserCommand } from "./turns.ts";

/**
 * What the page holds of a conversation's history: one stretch of one path of its tree (see `FamilyViewKind`), the
 * conversation's other members by name, and what the rest of the path leaves. A conversation opens on the stretch at the
 * end of its path. Pages join at either end; the other end can be let go without losing the return to the latest page.
 */

export interface Held {
	/** The conversation's canonical path. */
	file: string;
	/** The leaf this was asked for: null is the file's last entry. A different branch is another stretch (another `Held`). */
	asked: string | null;
	/** The conversation's files with what a list of them needs; the entries of the file shown are not here but in `entries`. */
	members: SessionFileData[];
	/** The stretch, oldest first: each entry is the parent of the next. */
	entries: SessionEntry[];
	/** The entry the path leads to (the last of the stretch unless `later`), and the file's last entry. */
	leaf: string | null;
	head: string | null;
	/** The path goes on above the first entry / below the last one, to `leaf`. */
	earlier: boolean;
	later: boolean;
	/** Only while short of the end: one bounded window of this same file and branch, itself at the end. */
	latest: Held | null;
	/** What the path above the first entry leaves. */
	above: PathAbove;
	/** What the whole path to `leaf` leaves (null: the server did not say): what a stretch that stops short of it does not show. */
	end: Pick<PathAbove, "carry"> | null;
	/** What the path to the file's last entry leaves, when the leaf is another entry (null: the same as `end`, or not said). */
	headEnd: Pick<PathAbove, "carry"> | null;
	/** The other versions of the entries, by the parent they share. */
	versions: VersionGroup[];
	/** How many entries the file has, and what all of them add up to (null until asked, or not needed: see `needsStats`). */
	total: number;
	stats: FamilyStats | null;
}

export const NO_ABOVE: PathAbove = { carry: [], prompts: [] };

const viewed = (a: { file: string; members: SessionFileData[] }): SessionFileData | undefined =>
	a.members.find((m) => m.file === a.file);

/** The held stretch from a first answer. */
export function heldFrom(a: Answer, asked: string | null): Held {
	const own = viewed(a);
	return {
		file: a.file,
		asked,
		members: a.members,
		entries: own?.entries ?? [],
		leaf: a.view.leaf,
		head: a.view.head,
		earlier: a.view.earlier,
		later: a.view.later,
		latest: null,
		above: a.view.above ?? NO_ABOVE,
		end: a.view.end ?? null,
		headEnd: a.view.headEnd ?? null,
		versions: a.view.versions,
		total: own?.total ?? own?.entries.length ?? 0,
		stats: null,
	};
}

/** Version groups of both, by parent: each group's entries and leads are those of both (the later answer's leads win). */
export function mergeVersions(a: VersionGroup[], b: VersionGroup[]): VersionGroup[] {
	if (!b.length) return a;
	if (!a.length) return b;
	const byParent = new Map<string | null, VersionGroup>(a.map((g) => [g.parent, g]));
	for (const g of b) {
		const known = byParent.get(g.parent);
		if (!known) {
			byParent.set(g.parent, g);
			continue;
		}
		const ids = new Set(known.entries.map((e) => e.id));
		byParent.set(g.parent, {
			parent: g.parent,
			entries: [...known.entries, ...g.entries.filter((e) => !ids.has(e.id))],
			leads: { ...known.leads, ...g.leads },
		});
	}
	return [...byParent.values()];
}

/**
 * The stretch with an older page put above it. `page` is the answer to `before` the first entry: it ends at that entry's
 * parent. Null when it does not join (the file was rewritten meanwhile): the caller asks for the end again.
 */
export function withEarlier(held: Held, page: Answer): Held | null {
	const own = viewed(page);
	const first = held.entries[0];
	if (!own || !first || held.file !== page.file) return null;
	const last = own.entries.at(-1);
	if (!last || last.id !== first.parentId) return null;
	return {
		...held,
		entries: own.entries.concat(held.entries),
		earlier: page.view.earlier,
		above: page.view.above ?? NO_ABOVE,
		versions: mergeVersions(page.view.versions, held.versions),
	};
}

/** The stretch with a later page put below it (the answer to `after` the last entry); null when it does not join. */
export function withLater(held: Held, page: Answer): Held | null {
	const own = viewed(page);
	const last = held.entries.at(-1);
	const first = own?.entries[0];
	if (!own || !last || !first || first.parentId !== last.id) return null;
	// An after-page proves continuity only to the leaf it named. Neither edge owns the file's metadata.
	if (page.file !== held.file || page.view.leaf !== held.leaf) return null;
	return {
		...held,
		entries: held.entries.concat(own.entries),
		later: page.view.later,
		latest: page.view.later ? held.latest : null,
		versions: mergeVersions(page.view.versions, held.versions),
	};
}

/** Keep the window being read and advance its destination. A tail is never linked to another tail. */
function detached(held: Held, next: Held): Held {
	const toLast = held.asked === null;
	return {
		...held,
		latest: next,
		later: true,
		members: next.members,
		head: next.head,
		total: next.total,
		versions: mergeVersions(held.versions, versionsIn(next.versions, held.entries)),
		leaf: toLast ? next.leaf : held.leaf,
		end: toLast ? next.end : held.end,
		headEnd: next.headEnd,
	};
}

/** An overlapping tail replaces only the shared suffix. A reader can also outlive an entire window of growth. */
export function refreshed(held: Held, fresh: Answer, readingHistory = false): Held {
	if (held.file !== fresh.file || (held.asked !== null && held.asked !== fresh.view.leaf)) return held;
	return joinTail(held, heldFrom(fresh, held.asked), readingHistory);
}

function joinTail(held: Held, next: Held, reading: boolean): Held {
	if (held.later) return detached(held, next);
	const first = next.entries[0];
	const last = held.entries.at(-1);
	if (!first || !last) return next;
	const adjoining = first.parentId === last.id;
	if (reading && !adjoining && last.id !== next.leaf && !next.entries.some((e) => e.id === last.id))
		return detached(held, next);
	const at = adjoining ? held.entries.length : held.entries.findIndex((e) => e.id === first.id);
	if (at < 0) return next;
	// The reader could be anywhere in the current window; don't trim their end under them on an ordinary append.
	if (reading && at + next.entries.length > MAX_HELD_ENTRIES && next.leaf !== held.leaf) return detached(held, next);
	const joined = {
		...next,
		entries: at > 0 ? held.entries.slice(0, at).concat(next.entries) : next.entries,
		earlier: at > 0 ? held.earlier : next.earlier,
		above: at > 0 ? held.above : next.above,
		versions: mergeVersions(held.versions, next.versions),
		stats: held.stats,
	};
	return reading ? joined : trimmedEarlier(joined);
}

/** Keep the turn at the cut whole when possible. A turn bigger than two windows is split as on the server. */
export const MAX_HELD_ENTRIES = 1200;

function cutAt(entries: SessionEntry[], max: number, keepStart: boolean): number {
	const n = entries.length;
	const edge = keepStart ? n : 0;
	const start = keepStart ? max : n - max;
	let assistant: number | undefined;
	for (let i = start; i !== edge && Math.abs(i - start) <= max; i += keepStart ? 1 : -1) {
		const m = messageOf(entries[i]);
		if (!m) continue;
		if (isPrompt(m) || isUserCommand(m)) return i;
		if (m.role === "assistant") assistant ??= i;
	}
	return n <= 2 * max ? edge : (assistant ?? start);
}

/** A version of the first entry can have its parent just outside the retained window. */
function versionsIn(versions: VersionGroup[], entries: SessionEntry[]): VersionGroup[] {
	if (!versions.length) return versions;
	const kept = new Set(entries.map((e) => e.id));
	const parent = entries[0]?.parentId;
	return versions.filter((g) => g.parent === parent || (g.parent !== null && kept.has(g.parent)));
}

/** Paging up: let go of the far end, retaining just one snapshot for a direct return. */
export function trimmedLater(held: Held, max = MAX_HELD_ENTRIES): Held {
	if (held.entries.length <= max) return held;
	const cut = cutAt(held.entries, max, true);
	if (cut === held.entries.length) return held;
	const entries = held.entries.slice(0, cut);
	return {
		...held,
		entries,
		later: true,
		latest: held.later ? held.latest : trimmedEarlier(held, max),
		versions: versionsIn(held.versions, entries),
	};
}

/** `after` carries no PathAbove. Fold the discarded prefix into the same small summary as the server. */
function afterPrefix(above: PathAbove, prefix: SessionEntry[]): PathAbove {
	const carry: SessionEntry[] = [];
	let assistant = -1;
	for (let i = prefix.length - 1; i >= -above.carry.length; i--) {
		const e = i >= 0 ? prefix[i] : above.carry[above.carry.length + i];
		if (e.type === "message") {
			if (assistant >= 0 || carry.some((c) => c.type === "model_change")) continue;
			const m = messageOf(e);
			if (m?.role === "assistant" && m.provider && m.model) {
				assistant = carry.length;
				const { type, id, parentId, timestamp } = e;
				carry.push({ type, id, parentId, timestamp, message: { role: m.role, provider: m.provider, model: m.model } });
			}
			continue;
		}
		if (e.type !== "mode_change" && e.type !== "thinking_level_change" && e.type !== "model_change") continue;
		if (e.type === "model_change" && ((e.role !== undefined && e.role !== "default") || !e.model)) continue;
		if (!carry.some((c) => c.type === e.type)) carry.push(e);
	}
	if (assistant >= 0 && carry.some((c) => c.type === "model_change")) carry.splice(assistant, 1);
	const prompts = joinPrompts(above.prompts, promptsOf(prefix));
	return {
		carry: carry.reverse(),
		prompts: prompts.length > PATH_ABOVE_PROMPTS ? prompts.slice(-PATH_ABOVE_PROMPTS) : prompts,
	};
}

/** Paging down or following the tail: let go of the far beginning, leaving the next `before` cursor intact. */
export function trimmedEarlier(held: Held, max = MAX_HELD_ENTRIES): Held {
	if (held.entries.length <= max) return held;
	let cut = cutAt(held.entries, max, false);
	// Version groups skip extension bookkeeping. Keep the path to the effective parent
	// of the first retained prompt, so its siblings remain discoverable.
	while (cut && held.entries[cut - 1].type === "custom") cut--;
	if (!cut) return held;
	const entries = held.entries.slice(cut);
	return {
		...held,
		entries,
		earlier: true,
		above: afterPrefix(held.above, held.entries.slice(0, cut)),
		versions: versionsIn(held.versions, entries),
	};
}

type Direction = "earlier" | "later" | "first";
type Flight = { current(): boolean; result: Promise<boolean> };

interface PageSource {
	current(): Held | null;
	read(file: string, request: HistoryRequest, signal: AbortSignal): Promise<Answer>;
	commit(held: Held, replaced: boolean): void;
	failed(file: string, error: unknown): void;
	loading(state: Record<Direction, boolean>): void;
	recheck(): void;
}

/** An answer for the right file may still be for a different branch, even if the cursor ids are identical. */
function latestOf(held: Held): Held | null {
	const end = held.later ? held.latest : held;
	if (!end || end.later || end.file !== held.file || end.asked !== held.asked || end.leaf !== held.leaf) return null;
	return end.head === held.head && end.total === held.total ? end : null;
}

/**
 * One set of requests per open history. The generation belongs to the navigation, not to a particular render:
 * a newer tail may land while an earlier page is on its way, without invalidating a still-useful prepend.
 */
export class HistoryPages {
	private generation = new AbortController();
	private flights: Partial<Record<Direction, Flight>> = {};
	private replacing: AbortSignal | null = null;

	constructor(private readonly source: PageSource) {}

	invalidate(): void {
		this.generation.abort();
		this.generation = new AbortController();
		this.replacing = null;
		if (this.flights.earlier || this.flights.later || this.flights.first) {
			this.flights = {};
			this.loading();
		}
	}

	private loading(): void {
		const { earlier, later, first } = this.flights;
		this.source.loading({ earlier: !!earlier, later: !!later, first: !!first });
	}

	loadEarlier = () => this.page("earlier");
	loadLater = () => this.page("later");
	loadFirst = () => this.page("first");

	private page(which: Direction): Promise<boolean> {
		const running = this.flights[which];
		if (running?.current()) return running.result;
		const held = this.source.current();
		if (!held) return Promise.resolve(false);
		if (which === "first") this.invalidate();
		else if (this.flights.first || (this.replacing && !this.replacing.aborted)) return Promise.resolve(false);
		const up = which !== "later";
		const edge = up ? held.entries[0] : held.entries.at(-1);
		if (!edge || !(up ? held.earlier : held.later)) return Promise.resolve(which === "first" && !held.earlier);
		const { signal } = this.generation;
		let recovering: Held | null = null;
		const current = (): boolean => {
			if (signal.aborted || this.flights[which]?.current !== current) return false;
			const now = this.source.current();
			if (!now || now.file !== held.file || now.asked !== held.asked) return false;
			if (recovering) return recovering.members === now.members && recovering.entries === now.entries;
			if (which === "first") return true;
			return up
				? now.entries[0]?.id === edge.id
				: now.later && now.entries.at(-1)?.id === edge.id && now.leaf === held.leaf;
		};
		const ask = async (): Promise<boolean> => {
			// A walk to the beginning advances a private bounded window, publishing once, never a half-finished walk.
			let draft = held;
			do {
				const request: HistoryRequest = up
					? { kind: "before", at: draft.entries[0].id }
					: { kind: "after", at: edge.id, leaf: held.leaf };
				const answer = await this.source.read(held.file, request, signal);
				if (!current() || answer.file !== held.file || (!up && answer.view.leaf !== held.leaf)) return false;
				const now = this.source.current() as Held;
				const base = which === "first" ? draft : now;
				const joined = up ? withEarlier(base, answer) : withLater(base, answer);
				if (!joined) {
					// The file was rewritten. The recovery read is still an edge request, not a new user navigation.
					if (now.members !== held.members) return false;
					recovering = now;
					const end = await this.source.read(held.file, { kind: "tail", leaf: held.asked }, signal);
					if (current() && end.file === held.file && end.view.leaf === (held.asked ?? end.view.head)) {
						this.invalidate();
						this.source.commit(heldFrom(end, held.asked), true);
					}
					return false;
				}
				draft = up ? trimmedLater(joined) : trimmedEarlier(joined);
			} while (which === "first" && draft.earlier);
			const now = this.source.current() as Held;
			if (which === "first" && now !== held) {
				const tail = latestOf(now);
				if (tail) draft = joinTail(draft, tail, true);
				draft = { ...draft, stats: now.stats };
			}
			this.source.commit(draft, false);
			return true;
		};
		const result = ask()
			.catch((e) => {
				if (current()) this.source.failed(held.file, e);
				return false;
			})
			.finally(() => {
				if (this.flights[which]?.result !== result) return;
				delete this.flights[which];
				this.loading();
			});
		this.flights[which] = { current, result };
		this.loading();
		return result;
	}

	showLatest = async (signal?: AbortSignal): Promise<boolean> => {
		const held = this.source.current();
		if (!held || signal?.aborted) return false;
		if (!held.later) {
			this.invalidate();
			return true;
		}
		return (await this.replace(held, { kind: "tail", leaf: held.asked }, signal)) !== null;
	};

	focus = async (id: string) => {
		const held = this.source.current();
		if (!held) return null;
		const next = await this.replace(held, { kind: "around", at: id, leaf: held.asked });
		return next ? { leaf: next.leaf, head: next.head, holds: next.entries.some((e) => e.id === id) } : null;
	};

	private async replace(
		held: Held,
		request: Extract<HistoryRequest, { kind: "tail" | "around" }>,
		cancel?: AbortSignal,
	): Promise<Held | null> {
		this.invalidate();
		const generation = this.generation;
		const signal = cancel ? AbortSignal.any([generation.signal, cancel]) : generation.signal;
		this.replacing = signal;
		const cached = request.kind === "tail" ? latestOf(held) : null;
		try {
			// Even a local return observes cancellation before committing. Revalidate it without blocking the jump.
			const answer = await (cached ?? this.source.read(held.file, request, signal));
			const now = this.source.current();
			if (signal.aborted || !now || now.file !== held.file || now.asked !== held.asked || answer.file !== held.file)
				return null;
			let next: Held;
			if (request.kind === "tail") {
				next = "view" in answer ? heldFrom(answer, held.asked) : answer;
				if (next.later || next.leaf !== (held.asked ?? next.head)) return null;
				// A background refresh can finish while the foreground request is in flight.
				if (now.latest !== held.latest) {
					const refresh = latestOf(now);
					if (refresh && refresh.total >= next.total) next = refresh;
				}
				if (now.stats) next = withStats(next, now.stats);
			} else {
				if (!("view" in answer)) return null;
				const { leaf, head } = answer.view;
				const branch = leaf === held.asked || leaf !== head ? leaf : null;
				next = heldFrom(answer, branch);
				if (branch === now.asked) {
					const end = latestOf(now);
					if (end && now.members !== held.members && end.total >= next.total) next = joinTail(next, end, true);
					else if (end && next.later && end.leaf === leaf && end.head === head) next = detached(next, end);
				}
			}
			this.source.commit(next, true);
			if (cached) this.source.recheck();
			return next;
		} catch (e) {
			if (!signal.aborted) this.source.failed(held.file, e);
			return null;
		} finally {
			if (generation === this.generation) this.replacing = null;
		}
	}
}

/** The held stretch with `stats` of the file. */
export function withStats(held: Held, stats: FamilyStats): Held {
	return { ...held, stats };
}

/**
 * Whether the figures that add up the whole file (cost, time worked, the models) cannot be taken from the stretch held: it
 * does not hold every entry of the file. A file whose entries are all held (a short conversation, no other branch in it) is added up here.
 */
export function needsStats(held: Held): boolean {
	return held.total > held.entries.length;
}

/**
 * Whether the figures of the file are to be asked for: the stretch cannot add them up (`needsStats`) and has none, or has
 * the ones of the file as it was (they end at an entry that is not the file's last any more), or has some that do not join
 * `entries` (see `figuresOf`) and so cannot be used (#711): the file went on between the window the page asked for and the
 * figures, or the entries it adds them to are a process's, which do not hold the entry the figures end at. `entries` are the
 * ones the page adds the figures to; by default the stretch's.
 */
export function wantsStats(held: Held, entries: readonly SessionEntry[] = held.entries): boolean {
	return (
		needsStats(held) && (held.stats === null || held.stats.through !== held.head || figuresOf(held, entries) === null)
	);
}

/** The wait before the first of the figures' asks that follow a miss (a request that failed, or an answer the page could not use). */
export const STATS_RETRY_MS = 1_000;
/** The longest wait between asks. */
export const STATS_RETRY_CAP_MS = 15_000;
/** How many misses in a row the page waits out before it leaves the figures alone, until what it holds changes. */
export const STATS_MISSES_MAX = 8;

/** How long to wait before asking for the figures again after `misses` misses in a row: none before the first ask, then twice as long each time, to a cap. */
export function statsDelay(misses: number): number {
	return misses <= 0 ? 0 : Math.min(STATS_RETRY_CAP_MS, STATS_RETRY_MS * 2 ** (misses - 1));
}

/** What the page wants of the figures (`StatsAsks.want`): the question (`key`), the stretch it is of, and the file. */
export interface StatsWanted {
	key: string;
	stretch: string;
	file: string;
}

/**
 * The asks for the figures of the whole file (#711), one at a time. The next is due a delay after the last one went out
 * (`STATS_RETRY_MS` at least, more after misses: `statsDelay`), not after the last change of what the page holds: a busy
 * run changes that several times a second, and a wait that started again at each change never ended. For the same reason
 * an ask on its way is not given up when what the page holds changes: its answer is used unless another file is on screen
 * (`land` says), and once it is in, the page is asked about again if it wants something else by then. A request that
 * failed is a miss and is tried again; an answer that cannot be used is a miss that waits for a new question.
 */
export class StatsAsks {
	private wanted: StatsWanted | null = null;
	private stretch = "";
	private misses = 0;
	/** When the last ask went out (0: never). */
	private at = 0;
	/** The question of the ask on its way. */
	private flying: string | null = null;
	private timer: ReturnType<typeof setTimeout> | undefined;
	private stopped = false;

	constructor(
		private readonly fetch: (file: string) => Promise<FamilyStats>,
		/** Puts the figures of `file` into what the page holds; false: they cannot be used (a miss). */
		private readonly land: (file: string, stats: FamilyStats) => boolean,
	) {}

	/** What the page wants now; null: nothing. Called whenever it changes. */
	want(wanted: StatsWanted | null): void {
		this.wanted = wanted;
		if (!wanted) this.misses = 0;
		// Another stretch (another file, or the file grown past it) is a new question: what the last one met does not count.
		else if (wanted.stretch !== this.stretch) {
			this.stretch = wanted.stretch;
			this.misses = 0;
		}
		this.schedule();
	}

	/** The page is gone: nothing more is asked, and what comes back is not used. */
	stop(): void {
		this.stopped = true;
		clearTimeout(this.timer);
	}

	private schedule(): void {
		clearTimeout(this.timer);
		this.timer = undefined;
		const wanted = this.wanted;
		if (this.stopped || !wanted || this.flying !== null || this.misses >= STATS_MISSES_MAX) return;
		const wait = this.at
			? this.at + Math.max(STATS_RETRY_MS, statsDelay(this.misses)) - Date.now()
			: statsDelay(this.misses);
		if (wait > 0) this.timer = setTimeout(() => this.ask(wanted), wait);
		else this.ask(wanted);
	}

	private ask(wanted: StatsWanted): void {
		this.timer = undefined;
		this.at = Date.now();
		this.flying = wanted.key;
		this.fetch(wanted.file).then(
			(stats) => {
				this.flying = null;
				if (this.stopped) return;
				// Another file is on screen: these figures are not its, and say nothing of its own.
				if (this.wanted?.file === wanted.file) this.misses = this.land(wanted.file, stats) ? 0 : this.misses + 1;
				// The page wants something else by now: that is asked about (an unusable answer to the same question waits).
				if (this.wanted && this.wanted.key !== wanted.key) this.schedule();
			},
			() => {
				this.flying = null;
				if (this.stopped) return;
				this.misses++;
				this.schedule();
			},
		);
	}
}

/**
 * The server's figures of the file, for adding `entries` to them (`sumEntries`, `usageByModel`, `activeMs`): the entries the page
 * has of the file, which are the stretch's own or those of a process on it. Null where the page adds up by itself or cannot use them:
 * the stretch holds the whole file, they are not there yet, or they end at an entry `entries` does not hold.
 *
 * A stretch that stops short of the file's end holds only entries the figures include, whichever they are: they say so by
 * ending at its last entry, so that nothing is added to them. Those are not the entries of a process on the file, which go on
 * to the end.
 */
export function figuresOf(held: Held, entries: readonly SessionEntry[]): FamilyStats | null {
	const stats = held.stats;
	if (!needsStats(held) || !stats) return null;
	// A stretch of another branch than the file's last holds nothing the figures do not include either (they are of the whole file).
	if ((held.later || held.leaf !== held.head) && entries === held.entries)
		return { ...stats, through: entries.at(-1)?.id ?? null };
	return entriesAfter(entries, stats.through) === null ? null : stats;
}

/** The files of the family as the tree is built from them: the viewed file with the stretch, the others as they were sent. */
export function membersOf(held: Held): SessionFileData[] {
	return held.members.map((m) => (m.file === held.file ? { ...m, entries: held.entries } : m));
}

/** The entries of the other versions, once each: what the tree needs besides the stretch. */
export function versionEntries(held: Held): SessionEntry[] {
	const seen = new Set(held.entries.map((e) => e.id));
	const out: SessionEntry[] = [];
	for (const g of held.versions) {
		for (const e of g.entries) {
			if (seen.has(e.id)) continue;
			seen.add(e.id);
			out.push(e);
		}
	}
	return out;
}

/** Where each version leads (see `VersionGroup.leads`), by the entry that starts it. */
export function leadsOf(held: Held): Map<string, { leaf: string; files: string[] }> {
	const out = new Map<string, { leaf: string; files: string[] }>();
	for (const g of held.versions) for (const [id, lead] of Object.entries(g.leads)) out.set(id, lead);
	return out;
}

/**
 * The path with what lies above it in front, for what is derived from the whole path (the goal, the model, the providers).
 * Made by `appended` where the path only grew, so that what is derived from it goes on from where it was (see `lineage.ts`);
 * with nothing above, the path itself.
 */
export class Carried {
	private last: { above: readonly SessionEntry[]; path: SessionEntry[]; out: SessionEntry[] } | null = null;

	derive(above: readonly SessionEntry[], path: SessionEntry[]): SessionEntry[] {
		if (!above.length) {
			// Nothing above (the start of the conversation was reached): what was kept of a longer path is let go.
			this.last = null;
			return path;
		}
		const last = this.last;
		if (last && last.above === above) {
			const from = extension(last.path, path);
			if (from !== null) {
				const out = from === path.length ? last.out : appended(last.out, path.slice(from));
				this.last = { above, path, out };
				return out;
			}
		}
		const out = above.concat(path);
		track(out);
		this.last = { above, path, out };
		return out;
	}
}

/** The prompts above and those of the path, a repeat in a row once (as `promptsOf` reads them). */
export function joinPrompts(above: readonly string[], path: readonly string[]): string[] {
	if (!above.length) return path.slice();
	if (!path.length) return above.slice();
	return above.at(-1) === path[0] ? [...above, ...path.slice(1)] : [...above, ...path];
}
