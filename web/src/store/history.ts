import type { SessionEntry, SessionFileData } from "@shared/protocol.ts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t } from "../i18n/index.ts";
import type { Answer } from "../lib/answer.ts";
import { ApiError, api, type CacheHint, type HistoryRequest, interrupted, syncRead } from "../lib/api.ts";
import type { Extras } from "../lib/family.ts";
import {
	figuresOf,
	type Held,
	heldFrom,
	leadsOf,
	membersOf,
	needsStats,
	refreshed,
	StatsAsks,
	trimmedLater,
	versionEntries,
	wantsStats,
	withEarlier,
	withLater,
	withStats,
} from "../lib/history.ts";
import { offlineCacheEnabled } from "../lib/offline-settings.ts";
import type { Reading } from "../lib/reading.ts";
import { remoteState } from "../lib/remote-sync.ts";
import { inRemoteShell } from "../lib/shell-notify.ts";
import { noteSavedEntries, useApp } from "./app.ts";
import { forgetVisits, lastVisit } from "./remote-history.ts";

/**
 * What a conversation's page holds of its history, and how it gets more. A conversation opens on the end of its path (the
 * server answers a window of it, see `FamilyViewKind`); the reader going up asks for the page above, a search hit far back
 * for the window around it, and the file changing under a page that shows it for the end again, which is put where it
 * belongs: the pages already loaded stay.
 */

export interface HistoryOptions {
	/** The conversation's file, as the page names it; null: none yet (a new chat). */
	file: string | null;
	/** The leaf of the branch on screen, when it is not the file's last entry. */
	leaf: string | null;
	/** Open around this entry rather than on the end (a search hit, a link to a message). */
	at?: string | null;
	/** An entry the reader was at (Back): the end is shown, and when this entry is not in it, the window around it. */
	resume?: string | null;
	/** The file is one omp named and has not written: nothing is on disk to ask for. */
	unwritten: boolean;
	/** A process of this page runs on the file: a file the server no longer finds is an empty history, not an error. */
	missingOk: boolean;
	/**
	 * Changes when a file of the family did: the end is asked for again. Null while the session list that names the family's
	 * files has not loaded: its arrival is not a change (the end asked for at the start is as current as the list).
	 */
	refetchKey: string | null;
	/** Bumped by Retry. */
	attempt: number;
	/** The entries of a process of this page on the file (omp's own, which go on past the stretch): the figures of the whole file are added to them. */
	process?: SessionEntry[];
}

export interface History {
	/** A remote window's previous place in the held stretch, unless navigation specified another target. */
	reading?: Reading;
	/** The remote host cannot be reached. The held messages are available for reading only. */
	unsynced: boolean;
	/** The files of the family, the one shown with the stretch held; null until the first window arrived, empty when there is no file. */
	members: SessionFileData[] | null;
	/** What the tree holds besides the files' entries: the other versions of the entries, and where they lead. */
	extras: Extras;
	held: Held | null;
	/** The conversation's canonical path, once known. */
	canonical: string | null;
	/** The entry that ends what is shown: the leaf, or the last entry of a stretch that stops short of it. */
	shown: string | null;
	/** The entries the figures of the whole file are added to: those of a process of this page on the file when it has any, else the stretch's. */
	figureEntries: SessionEntry[];
	/** The branch the window asked for around an entry (`at`) is on, when it is not the file's last: the page shows that branch. */
	adopted: string | null;
	earlier: boolean;
	later: boolean;
	/** A page is on its way above / below the stretch; `first`: the walk to the start of the conversation is going on. */
	loading: { earlier: boolean; later: boolean; first: boolean };
	error: string | null;
	/** The error is the server not finding the conversation's file at all (deleted or moved): asking again cannot help. */
	gone: boolean;
	/** The page above the stretch; resolves with whether one was added. */
	loadEarlier(): Promise<boolean>;
	/** The page below it; resolves with whether one was added. */
	loadLater(): Promise<boolean>;
	/** Everything above the stretch, a page at a time; resolves with whether the start of the conversation was reached. */
	loadFirst(): Promise<boolean>;
	/** The end of the path again, in place of a stretch that stops short of it. */
	showLatest(): Promise<void>;
	/**
	 * The window around an entry in place of the stretch; null when the file has no such entry. Resolves with where the path
	 * leads, and whether the window holds the entry.
	 */
	focus(id: string): Promise<{ leaf: string | null; head: string | null; holds: boolean } | null>;
}

const NO_MEMBERS: SessionFileData[] = [];
const NO_EXTRAS: Extras = { entries: [], leads: new Map() };
const NO_ENTRIES: SessionEntry[] = [];
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * What a failed question for the end of a conversation does to the page. `hydrated`: what the page shows is the copy this device
 * kept (the offline cache), not an answer of the server's. `empty`: a live conversation's file the server no longer has is an
 * empty history. `cached`: the server could not be reached (not an answer of its own), so the kept copy stays, said to be one,
 * with Retry. `drop`: the server refused this page (401), so the kept copy goes and the error stays. `error`: the error, with
 * Retry, over whatever the page held, as without the cache.
 */
export function endFailure(
	e: unknown,
	{ missingOk, hydrated }: { missingOk: boolean; hydrated: boolean },
): "empty" | "cached" | "drop" | "error" {
	if (missingOk && e instanceof ApiError && e.status === 404) return "empty";
	if (!hydrated) return "error";
	if (!(e instanceof ApiError)) return "cached";
	return e.status === 401 ? "drop" : "error";
}

export function useHistory(opts: HistoryOptions): History {
	const { file, leaf, unwritten, missingOk, refetchKey, attempt } = opts;
	const remote = inRemoteShell();
	const disconnected = useApp((s) => !s.connected || !s.online);
	const syncSignal = useApp((s) => s.syncSignal);
	// Synchronous, before the first render: even one layout without members shows the loading screen.
	const visit = remote && file && !unwritten && !opts.at ? lastVisit(file, leaf) : undefined;
	const [held, setHeld] = useState<Held | null>(() =>
		visit && (!opts.resume || visit.held.entries.some((e) => e.id === opts.resume)) ? visit.held : null,
	);
	const [misses, setMisses] = useState(0);
	const [retry, setRetry] = useState(0);
	useEffect(() => {
		// HTTP can lose its route even while the socket works, including in an installed web app.
		if (disconnected || !file || !misses) return;
		const timer = setTimeout(() => setRetry((n) => n + 1), Math.min(30_000, 1000 * 2 ** (misses - 1)));
		return () => clearTimeout(timer);
	}, [disconnected, file, misses]);
	const [empty, setEmpty] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [gone, setGone] = useState(false);
	const [adopted, setAdopted] = useState<string | null>(null);
	const [loading, setLoading] = useState({ earlier: false, later: false, first: false });
	const heldRef = useRef<Held | null>(held);
	/** What the held stretch was asked for: when this is still the page's file and leaf, a new window need not be asked for. */
	const askedFor = useRef<{ file: string; leaf: string | null } | null>(null);
	/** Bumped when the conversation or the branch on screen changes, or a stretch is replaced: answers to older questions are dropped. */
	const epoch = useRef(0);
	/** The page on its way at each end, and the walk to the start: a question for what is already being asked shares its answer. */
	const flight = useRef<{
		earlier: Promise<boolean> | null;
		later: Promise<boolean> | null;
		first: Promise<boolean> | null;
	}>({
		earlier: null,
		later: null,
		first: null,
	});
	const lastAnswer = useRef<Answer | null>(null);
	const first = useRef(opts.at ?? null);
	const resume = useRef(opts.at ? null : (opts.resume ?? null));
	/** `focus`, for the effect that asks for the end first and the window around `resume` when the end does not have it. */
	const focusRef = useRef<(id: string) => Promise<unknown>>(async () => null);
	/** The triggers of the last asking: a branch the page was moved to by a window it holds is not a reason to ask again. */
	const triggers = useRef({ refetchKey, attempt, retry, syncSignal });
	/**
	 * The newest question for the end: an answer is used only while it is still the newest one. A question that is already on
	 * its way is the answer to a trigger that repeats (the session list arriving while the end is being fetched changes
	 * the effect's inputs and asks for nothing new), so it is not asked again and not dropped for it.
	 */
	const newest = useRef(0);
	const pending = useRef(false);
	// An old chat can finish a read after navigation. It no longer owns the window's status.
	const reporting = useRef(false);
	useEffect(() => {
		if (!remote) return;
		reporting.current = true;
		return () => {
			reporting.current = false;
			remoteState("history", "connected");
		};
	}, [remote]);
	/** Whether a missing file was an empty history when the question on its way was asked: a change of that asks again. */
	const askedMissing = useRef(missingOk);

	const commit = useCallback((next: Held | null) => {
		heldRef.current = next;
		setHeld(next);
	}, []);

	// A refusal applies to the file, not just to the requested page. Invalidate even after navigation.
	const refused = useCallback(
		(path: string, e: unknown) => {
			if (!remote || !(e instanceof ApiError) || e.code === "unknown_entry" || ![401, 403, 404].includes(e.status))
				return false;
			forgetVisits(path);
			if (heldRef.current?.file === path) {
				epoch.current++;
				lastAnswer.current = null;
				commit(null);
				setMisses(0);
				setError(messageOf(e));
				setGone(e.status === 404);
			}
			return true;
		},
		[remote, commit],
	);

	// The end of the path (or the window around `at` the first time): when the conversation, the branch or the family changes.
	useEffect(() => {
		if (remote && (!file || unwritten)) remoteState("history", "connected");
		if (!file) {
			newest.current++;
			pending.current = false;
			commit(null);
			setEmpty(true);
			return;
		}
		if (unwritten) {
			newest.current++;
			pending.current = false;
			commit(null);
			setEmpty(true);
			setError(null);
			return;
		}
		const same = askedFor.current?.file === file && askedFor.current.leaf === leaf;
		const asked =
			(triggers.current.refetchKey !== null && triggers.current.refetchKey !== refetchKey) ||
			triggers.current.attempt !== attempt ||
			triggers.current.retry !== retry ||
			triggers.current.syncSignal !== syncSignal;
		triggers.current = { refetchKey, attempt, retry, syncSignal };
		// The branch was reached through a window the page holds (a search hit on another branch): it is what is shown.
		// And the end that is on its way for this file and branch is the answer to this trigger too.
		if (same && !asked && (heldRef.current || (pending.current && askedMissing.current === missingOk))) return;
		const mine = same ? epoch.current : ++epoch.current;
		askedFor.current = { file, leaf };
		const token = ++newest.current;
		pending.current = true;
		askedMissing.current = missingOk;
		const around = !same && first.current ? first.current : null;
		first.current = null;
		let hydratedAnswer: Answer | null = null;
		const ask = async (signal: AbortSignal): Promise<Answer> => {
			if (around) {
				try {
					return await api.history(file, { kind: "around", at: around, leaf }, signal);
				} catch (e) {
					// The entry is not in the file any more: the end is what there is to show.
					if (!(e instanceof ApiError && e.code === "unknown_entry")) throw e;
				}
			}
			let cacheHint: CacheHint | undefined;
			if (offlineCacheEnabled()) {
				const { getCachedConversation, putCachedConversation } = await import("../lib/offline-cache.ts");
				// A wake revalidates the end already on screen. Do not wait on (or replace it with) an older IDB copy.
				const cached = same ? null : await getCachedConversation(file, leaf);
				signal.throwIfAborted();
				if (token !== newest.current || mine !== epoch.current) {
					throw new DOMException("Aborted", "AbortError");
				}
				if (cached && (heldRef.current?.file !== file || heldRef.current.asked !== leaf)) {
					hydratedAnswer = cached.answer;
					lastAnswer.current = cached.answer;
					const hydrated = heldFrom(cached.answer, leaf);
					commit(cached.stats ? withStats(hydrated, cached.stats) : hydrated);
					setError(null);
				}
				cacheHint = {
					knownEtag: cached?.etag ?? null,
					cachedAnswer: cached?.answer ?? null,
					onNetworkAnswer: (etag, answer) => {
						if (offlineCacheEnabled()) void putCachedConversation({ file, leaf, etag, answer });
					},
				};
			}
			return api.history(file, { kind: "tail", leaf }, signal, cacheHint);
		};
		if (remote) remoteState("history", "syncing");
		let delayed = false;
		syncRead(syncSignal, ask)
			.then((answer) => {
				if (syncSignal.aborted || token !== newest.current || mine !== epoch.current) return;
				// The same answer again (a 304 or IDB-hydrated 304): nothing changed, nothing is drawn again.
				const current = heldRef.current;
				setMisses(0);
				setError(null);
				if ((same || answer === hydratedAnswer) && answer === lastAnswer.current && current?.file === file) return;
				lastAnswer.current = answer;
				// The window around an entry on another branch than the file's last: that branch is what the page shows.
				const onBranch = answer.view.kind === "around" && answer.view.leaf !== answer.view.head;
				const next =
					current && current.file === answer.file && current.asked === leaf
						? refreshed(current, answer)
						: heldFrom(answer, onBranch ? answer.view.leaf : leaf);
				if (onBranch && answer.view.leaf !== leaf) {
					askedFor.current = { file, leaf: answer.view.leaf };
					setAdopted(answer.view.leaf);
				}
				commit(next);
				// Back to a place above the end: the window around it comes in place of the end.
				const back = resume.current;
				resume.current = null;
				if (back && !next.entries.some((e) => e.id === back)) void focusRef.current(back);
			})
			.catch((e) => {
				if (remote && e instanceof ApiError && (e.status === 403 || e.status === 404) && e.code !== "unknown_entry")
					forgetVisits(file);
				if (syncSignal.aborted || token !== newest.current || mine !== epoch.current) return;
				delayed = !(missingOk && e instanceof ApiError && e.status === 404);
				if (interrupted(e)) {
					setMisses((n) => n + 1);
					if (!hydratedAnswer && heldRef.current?.file === file && heldRef.current.asked === leaf) return;
				} else {
					setMisses(0);
					if (remote) {
						lastAnswer.current = null;
						commit(null);
					}
				}
				const hydrated = hydratedAnswer !== null && heldRef.current?.file === file;
				switch (endFailure(e, { missingOk, hydrated })) {
					case "empty":
						// A live conversation's file that the session list holds but the server no longer finds (deleted under it):
						// show the live transcript instead of an error.
						commit(null);
						setEmpty(true);
						setError(null);
						return;
					case "cached":
						setError(t("shell.historyCachedCopy", { error: messageOf(e) }));
						setGone(false);
						return;
					case "drop":
						lastAnswer.current = null;
						commit(null);
						break;
				}
				setError(messageOf(e));
				setGone(e instanceof ApiError && e.status === 404);
			})
			.finally(() => {
				if (token !== newest.current) return;
				pending.current = false;
				if (reporting.current && !syncSignal.aborted) remoteState("history", delayed ? "delayed" : "connected");
			});
	}, [file, leaf, refetchKey, unwritten, missingOk, attempt, retry, syncSignal, remote, commit]);

	// The entries the figures of the file are added to: a process's when the page has any (it holds what the file has beyond
	// the stretch), else the stretch's. The header's chip adds them up the same way (`figuresOf`), and uses what is here.
	const processEntries = opts.process;
	const figureEntries = useMemo(
		() => (processEntries?.length ? processEntries : (held?.entries ?? NO_ENTRIES)),
		[processEntries, held?.entries],
	);
	const figureEntriesRef = useRef(figureEntries);
	figureEntriesRef.current = figureEntries;
	// What adds up the whole file is asked for when the page holds only a part of it, and kept asked for until the page can use
	// it (#711): when the file grew past the figures it has, and when the figures it has are of no use to it: the request failed,
	// or the answer ends at an entry that `figureEntries` does not hold (the file went on between the page's window and the
	// figures, or a process's entries replaced the stretch). Without this the chip stayed at "≥" until the stretch's last entry
	// or size changed, which those of a conversation that is running here never do.
	const wanting = useMemo(() => held !== null && wantsStats(held, figureEntries), [held, figureEntries]);
	const unusable = useMemo(
		() => held !== null && needsStats(held) && held.stats !== null && figuresOf(held, figureEntries) === null,
		[held, figureEntries],
	);
	const statsFor = held && wanting ? `${held.file}\0${held.head}\0${held.total}` : null;
	// Figures that cannot be used are asked for again when what they or the page end at changes: not while neither does.
	const statsKey =
		statsFor === null ? null : `${statsFor}\0${unusable ? `${held?.stats?.through}\0${figureEntries.at(-1)?.id}` : ""}`;
	const [asks] = useState(
		() =>
			new StatsAsks(
				(file) =>
					api.historyStats(file).catch((e) => {
						refused(file, e);
						throw e;
					}),
				(file, stats) => {
					const now = heldRef.current;
					if (!now || now.file !== file) return false;
					const next = withStats(now, stats);
					commit(next);
					if (offlineCacheEnabled())
						void import("../lib/offline-cache.ts").then((m) => m.updateCachedStats(file, stats, now.asked));
					return figuresOf(next, figureEntriesRef.current) !== null;
				},
			),
	);
	useEffect(() => () => asks.stop(), [asks]);
	const statsFile = held?.file;
	useEffect(() => {
		asks.want(statsKey && statsFor && statsFile ? { key: statsKey, stretch: statsFor, file: statsFile } : null);
	}, [asks, statsKey, statsFor, statsFile]);

	// A process that starts on this file continues from the end of the stretch instead of fetching the file over the socket.
	useEffect(() => {
		if (held && !held.later && held.head !== null && held.leaf === held.head) noteSavedEntries(held.file, held.entries);
	}, [held]);

	/**
	 * Ask for one page and put it where it belongs; a page that does not join what is held means the file moved: the end is
	 * asked for again. Resolves with whether the page was added. A page already on its way is the answer to this question
	 * too: the caller gets that one's. `trim`: let go of what the page makes more than the page keeps (`trimmedLater`).
	 */
	const page = useCallback(
		(which: "earlier" | "later", trim = true): Promise<boolean> => {
			const running = flight.current[which];
			if (running) return running;
			const current = heldRef.current;
			if (!current) return Promise.resolve(false);
			const edge = which === "earlier" ? current.entries[0] : current.entries.at(-1);
			if (!edge || !(which === "earlier" ? current.earlier : current.later)) return Promise.resolve(false);
			const req: HistoryRequest =
				which === "earlier" ? { kind: "before", at: edge.id } : { kind: "after", at: edge.id, leaf: current.leaf };
			const mine = epoch.current;
			setLoading((s) => ({ ...s, [which]: true }));
			const ask = async (): Promise<boolean> => {
				try {
					const answer = await api.history(current.file, req);
					const now = heldRef.current;
					if (mine !== epoch.current || !now) return false;
					const edgeNow = which === "earlier" ? now.entries[0] : now.entries.at(-1);
					// What is held changed while the page was on its way (the end the other page let go of was this page's edge,
					// or the end was asked for again): the page was for a stretch that is not held, and the file did not move.
					if (edgeNow?.id !== edge.id) return false;
					const joined = which === "earlier" ? withEarlier(now, answer) : withLater(now, answer);
					if (joined) {
						commit(trim && which === "earlier" ? trimmedLater(joined) : joined);
						// A page that failed before is not the state of the conversation now.
						setError(null);
						return true;
					}
					const end = await api.history(now.file, { kind: "tail", leaf: now.asked });
					if (mine === epoch.current) {
						commit(heldFrom(end, now.asked));
						setError(null);
					}
					return false;
				} catch (e) {
					if (!refused(current.file, e) && mine === epoch.current) {
						if (remote && interrupted(e)) setMisses((n) => n + 1);
						else setError(messageOf(e));
						setGone(false);
					}
					return false;
				} finally {
					flight.current[which] = null;
					setLoading((s) => ({ ...s, [which]: false }));
				}
			};
			const run = ask();
			flight.current[which] = run;
			return run;
		},
		[commit, refused, remote],
	);
	const loadEarlier = useCallback(() => page("earlier"), [page]);
	const loadLater = useCallback(() => page("later"), [page]);

	/**
	 * Every page above the stretch, one after another, and the walk is one: a second question while it goes on is its answer.
	 * Nothing is let go on the way (the page shows the messages it showed until the walk is over, and then the first ones);
	 * the end furthest from them is let go when it has reached the start.
	 */
	const loadFirst = useCallback((): Promise<boolean> => {
		const running = flight.current.first;
		if (running) return running;
		const mine = epoch.current;
		setLoading((s) => ({ ...s, first: true }));
		const walk = async (): Promise<boolean> => {
			try {
				// A page that did not come (an error, the file moved) ends the walk.
				while (mine === epoch.current && heldRef.current?.earlier) if (!(await page("earlier", false))) return false;
				const now = heldRef.current;
				if (mine !== epoch.current || now === null) return false;
				commit(trimmedLater(now));
				return true;
			} finally {
				flight.current.first = null;
				setLoading((s) => ({ ...s, first: false }));
			}
		};
		const run = walk();
		flight.current.first = run;
		return run;
	}, [page, commit]);

	const replace = useCallback(
		async (req: HistoryRequest, asked: string | null): Promise<Held | null> => {
			const current = heldRef.current;
			if (!current) return null;
			const mine = ++epoch.current;
			try {
				const answer = await api.history(current.file, req);
				if (mine !== epoch.current) return null;
				const resolved = answer.view.leaf === answer.view.head ? null : answer.view.leaf;
				const next = heldFrom(answer, req.kind === "around" ? resolved : asked);
				askedFor.current = { file: askedFor.current?.file ?? current.file, leaf: next.asked };
				commit(next);
				setError(null);
				return next;
			} catch (e) {
				if (refused(current.file, e) || mine !== epoch.current) return null;
				if (!(e instanceof ApiError && e.code === "unknown_entry")) {
					if (remote && interrupted(e)) setMisses((n) => n + 1);
					else setError(messageOf(e));
					setGone(false);
				}
				return null;
			}
		},
		[commit, refused, remote],
	);
	const showLatest = useCallback(async (): Promise<void> => {
		const current = heldRef.current;
		if (current?.later) await replace({ kind: "tail", leaf: current.asked }, current.asked);
	}, [replace]);
	const focus = useCallback(
		async (id: string) => {
			const next = await replace({ kind: "around", at: id, leaf: null }, null);
			return next ? { leaf: next.leaf, head: next.head, holds: next.entries.some((e) => e.id === id) } : null;
		},
		[replace],
	);

	focusRef.current = focus;

	const members = useMemo(() => (held ? membersOf(held) : empty ? NO_MEMBERS : null), [held, empty]);
	const extras = useMemo<Extras>(
		() => (held?.versions.length ? { entries: versionEntries(held), leads: leadsOf(held) } : NO_EXTRAS),
		[held],
	);
	const last = held?.entries.at(-1)?.id ?? null;
	return {
		reading: visit?.reading,
		unsynced: remote && held !== null && (disconnected || misses > 0),
		members,
		extras,
		held,
		canonical: held?.file ?? null,
		figureEntries,
		shown: held ? (held.later ? last : held.leaf) : null,
		adopted,
		earlier: held?.earlier ?? false,
		later: held?.later ?? false,
		loading,
		error,
		gone: error !== null && gone,
		loadEarlier,
		loadLater,
		loadFirst,
		showLatest,
		focus,
	};
}
