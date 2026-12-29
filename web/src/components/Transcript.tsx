import type { SessionEntry } from "@shared/protocol.ts";
import { CircleAlert } from "lucide-react";
import {
	type ReactNode,
	type Ref,
	type RefCallback,
	type RefObject,
	Suspense,
	useCallback,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import "../i18n/later.ts";
import { useT } from "../i18n/index.ts";
import { type Heading, watchHandScroll } from "../lib/hand-scroll.ts";
import { lazyChunk } from "../lib/lazy-chunk.ts";
import { LiveKeys, pendingMessages } from "../lib/live-keys.ts";
import type { ToolResults } from "../lib/messages.ts";
import { type CommandNote, ircKey, ircMode, type LiveNotice } from "../lib/notices.ts";
import { toastQuestionDropped } from "../lib/question-dropped.ts";
import type { ReadingWindow } from "../lib/reading.ts";
import type { TreeIndex } from "../lib/tree.ts";
import { Segmenter } from "../lib/turns.ts";
import type { LiveState, OverlayMessage, ToolExec } from "../store/live.ts";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { ExitNotice } from "./ExitNotice.tsx";
import { type MessageActions, TypingDots } from "./Message.tsx";
import { QuestionDroppedNote, SleptNote } from "./NoticeRows.tsx";
import { RestartNote } from "./RestartNotes.tsx";
import { LiveTurnStats } from "./TurnStats.tsx";
import { Spinner } from "./ui.tsx";
import { VirtualMessages } from "./VirtualMessages.tsx";

// A conversation held at its provider's quota floor (#652) says so in a chunk of its own, fetched when the first one is.
const { Chunk: QuotaHoldNote, retry: retryQuotaHoldNote } = lazyChunk(() => import("./QuotaHoldNote.tsx"));

// How much held history is reachable at either boundary. VirtualMessages mounts only the viewport within it.
const INITIAL_SEGMENTS = 30;
const EARLIER_STEP = 30;
const LATER_STEP = 30;
const FOCUS_CONTEXT = 3;
const FOCUS_AFTER = 30;
const PREFETCH_SEGMENTS = 60;
/** How near the top (or the bottom) of the messages the reader is when the next ones are brought in, in pixels. */
const NEAR_EDGE_PX = 600;

const NO_TOOLS: Record<string, ToolExec> = {};
const NO_OVERLAY: OverlayMessage[] = [];
const NO_NOTICES: LiveNotice[] = [];
const NO_COMMAND_NOTES: CommandNote[] = [];

/** What the transcript asks of the history it shows a stretch of (see `store/history.ts`). */
export interface HistoryControls {
	/** There is history above / below the messages held. */
	earlier: boolean;
	later: boolean;
	loading: { earlier: boolean; later: boolean; first: boolean };
	/** Each resolves with whether a page was added (`loadFirst`: whether the start was reached). */
	loadEarlier(): Promise<boolean>;
	loadLater(): Promise<boolean>;
	loadFirst(): Promise<boolean>;
}

interface Props {
	/** The scroll container this renders in: showing earlier messages keeps what the reader was looking at in place. */
	scroller: RefObject<HTMLDivElement | null>;
	/** The branch on screen, root to leaf. */
	path: SessionEntry[];
	/** The whole family's tree: it knows each message's other versions. */
	idx: TreeIndex;
	toolResults: ToolResults;
	live: LiveState | undefined;
	streaming: boolean;
	actions: MessageActions;
	/** An entry to reveal (a search hit): its message is shown even when it is among the earlier ones. */
	focusId: string | null;
	restoreId: string | null;
	following: boolean;
	onBrowse(): void;
	cancelReturn(): void;
	/** The conversation has a file; without one (a new chat) an empty transcript says how to start. */
	hasFile: boolean;
	/** What commands printed in this conversation: shown where each was run. */
	commandNotes?: CommandNote[];
	/** What goes above the messages: a failed load, "viewing an earlier branch". */
	before?: ReactNode;
	/**
	 * Start the conversation's omp again, now that it has ended (see `ExitNotice`): null when the conversation has no
	 * file to resume, and so nothing to reopen.
	 */
	onReopen?: (() => Promise<void>) | null;
	/** The messages to start with, as a view left earlier had them (see `lib/reading.ts`); the latest ones when absent. */
	restore?: ReadingWindow;
	/** The history the messages are a stretch of; none: they are all there is. */
	history?: HistoryControls;
	ref?: Ref<TranscriptHandle>;
}

export interface TranscriptHandle {
	/** The latest message is among those shown (a window around a search hit may end before it). */
	endShown(): boolean;
	/** Show the latest messages instead of a window that ends before them. */
	showLatest(): void;
	/** The messages shown now. */
	window(): ReadingWindow;
}

/**
 * A button at an end of the messages goes when that end is reached ("Show earlier messages" at the first message). What
 * held the keyboard focus gives it to the message that is now at that end, instead of letting it fall to the page, so that
 * a reader who pages with the keyboard goes on from where they are. `into` is the ref the page reads the element by.
 */
function useEdgeHandoff(
	into: { current: HTMLDivElement | null },
	content: RefObject<HTMLElement | null>,
	last: boolean,
): RefCallback<HTMLDivElement> {
	const lost = useRef<"keyboard" | "pointer" | null>(null);
	const ref = useCallback(
		(el: HTMLDivElement | null) => {
			// Detached: the focus is still in it here, and gone to the page a moment later.
			if (!el && into.current?.contains(document.activeElement)) {
				lost.current = document.activeElement?.matches(":focus-visible") ? "keyboard" : "pointer";
			}
			into.current = el;
		},
		[into],
	);
	useLayoutEffect(() => {
		if (!lost.current) return;
		const keyboard = lost.current === "keyboard";
		lost.current = null;
		const focus = () => {
			if (document.activeElement && document.activeElement !== document.body) return;
			const messages = content.current?.querySelectorAll<HTMLElement>("[data-entry-id]");
			const target = messages?.[last ? messages.length - 1 : 0];
			if (!target) return;
			target.tabIndex = -1;
			target.focus({ preventScroll: true });
		};
		const view = content.current?.parentElement;
		if (keyboard && view) {
			view.scrollTop = last ? view.scrollHeight : 0;
			requestAnimationFrame(focus);
		} else focus();
	});
	return ref;
}

export function Transcript({
	scroller,
	path,
	idx,
	toolResults,
	live,
	streaming,
	actions,
	focusId,
	restoreId,
	following,
	onBrowse,
	cancelReturn,
	hasFile,
	commandNotes = NO_COMMAND_NOTES,
	before,
	onReopen = null,
	restore,
	history,
	ref,
}: Props) {
	const t = useT();
	const liveNotices = live?.notices ?? NO_NOTICES;
	// Rows announced while omp worked and what commands printed, in the order they came.
	const notices = useMemo(
		() => (commandNotes.length ? [...liveNotices, ...commandNotes].sort((a, b) => a.at - b.at) : liveNotices),
		[liveNotices, commandNotes],
	);
	// IRC messages still arriving: a live card for one of them gives way to the message itself.
	const streamedIrc = (live?.overlay ?? NO_OVERLAY)
		.flatMap((o) =>
			ircMode(o.message.customType) ? [ircKey(o.message.customType, o.message.details, o.message.timestamp)] : [],
		)
		.join("\n");
	// The list goes on from where it was as entries are added (see `Segmenter`); the turns that are what they were stay the objects they were.
	const segmenter = useMemo(() => new Segmenter(), []);
	const segments = useMemo(
		() => segmenter.update(path, idx, notices, streamedIrc ? streamedIrc.split("\n") : []),
		[segmenter, path, idx, notices, streamedIrc],
	);
	const { keys, positions } = segmenter;
	const target = focusId ?? restoreId;
	const focusAt = useMemo(
		() =>
			target
				? segments.findIndex((s) =>
						s.kind === "prompt" ? s.entry.id === target : s.turn.rows.some((e) => e.id === target),
					)
				: -1,
		[segments, target],
	);

	// The messages shown, by key (a branch switch or a new message must not move them): `from` is the first (null shows
	// from the start; undefined is before the first render) and `to` the last (null shows through the latest). A key
	// that is not on the branch on screen any more starts over.
	const revealFor = useRef<string | null>(null);
	const [from, setFrom] = useState<string | null | undefined>(restore?.from);
	const [to, setTo] = useState<string | null>(restore?.to ?? null);
	const total = keys.length;
	const placed = from === null ? 0 : from === undefined ? undefined : positions.get(from);
	const placedTo = to === null ? undefined : positions.get(to);
	const earlierMore = history?.earlier ?? false;
	const laterMore = history?.later ?? false;
	const loadingEarlier = history?.loading.earlier ?? false;
	const loadingLater = history?.loading.later ?? false;
	const loadingFirst = history?.loading.first ?? false;
	let end = placedTo === undefined ? total : placedTo + 1;
	// Paging down can retire the old first message. Keep the common part, not an unrelated slice at the tail.
	let start = placed ?? (placedTo !== undefined && from !== undefined ? 0 : Math.max(0, end - INITIAL_SEGMENTS));
	if (start >= end) start = Math.max(0, end - INITIAL_SEGMENTS);
	// Commit the newly joined steps and the prompts above them in a single prepend.
	// Two successive shifts before measurement would lose the original first step.
	const revealing = !!revealFor.current && start > 0 && keys[start] === revealFor.current;
	if (revealing) start = Math.max(0, start - EARLIER_STEP);
	// A hit outside the reachable slice brings its own context, not the entire intervening history.
	if (focusAt >= 0 && (focusAt < start || focusAt >= end)) {
		start = Math.max(0, focusAt - FOCUS_CONTEXT);
		end = Math.min(total, focusAt + FOCUS_AFTER + 1);
	}
	// A page above the first message (or below the last) that is still to come must not show itself when it does: the
	// messages shown are named by their keys, and the first one is not "the start" while there is more above it.
	const wantedFrom = start === 0 && (!earlierMore || total === 0) ? null : keys[start];
	const wantedTo = end >= total && (!laterMore || total === 0) ? null : keys[end - 1];
	if (wantedFrom !== from && (placed === undefined || start !== placed)) setFrom(wantedFrom);
	if (wantedTo !== to) setTo(wantedTo);

	const content = useRef<HTMLDivElement>(null);
	const revealAfter = useRef<string | null>(null);
	const firstWanted = useRef(false);
	const toTop = useRef(false);
	const forgetEdges = useCallback(() => {
		revealFor.current = null;
		revealAfter.current = null;
		firstWanted.current = false;
		toTop.current = false;
	}, []);
	useLayoutEffect(() => {
		if (focusId) forgetEdges();
	}, [focusId, forgetEdges]);
	const endShown = end >= total && !laterMore;
	// When the running indicators disappear, do not let the browser clamp a reader a few
	// pixels from the end back into follow mode. Release their space on the next return.
	const footer = useRef<HTMLDivElement>(null);
	const statusSpace = useRef(0);
	useLayoutEffect(() => {
		if (following || !endShown) statusSpace.current = 0;
		else if (streaming && footer.current) statusSpace.current = footer.current.offsetHeight;
	});
	useImperativeHandle(
		ref,
		() => ({
			endShown: () => endShown,
			showLatest: () => {
				forgetEdges();
				if (endShown) return;
				setFrom(undefined);
				setTo(null);
			},
			window: () => ({ from: wantedFrom, to: wantedTo }),
		}),
		[endShown, wantedFrom, wantedTo, forgetEdges],
	);

	// Measure one page round trip and use recent scroll speed for the next reveal distance.
	const latency = useRef(200);
	const fetchPage = (which: "earlier" | "later") => {
		if (!history || history.loading[which]) return;
		const since = performance.now();
		const request = which === "earlier" ? history.loadEarlier() : history.loadLater();
		void request.then((added) => {
			if (added) latency.current = Math.min(1000, performance.now() - since);
			else if (which === "earlier") revealFor.current = null;
			else revealAfter.current = null;
		});
	};
	const showEarlier = () => {
		const next = Math.max(0, start - EARLIER_STEP);
		const revealed = next === 0 && !earlierMore ? null : (keys[next] ?? null);
		setFrom(revealed);
		if (earlierMore && next < PREFETCH_SEGMENTS) fetchPage("earlier");
	};
	const loadEarlierAndReveal = () => {
		revealFor.current = keys[0] ?? null;
		fetchPage("earlier");
	};
	useLayoutEffect(() => {
		if (revealFor.current && keys[start] !== revealFor.current) revealFor.current = null;
	});
	// A conversation of thousands of messages is not read back thirty at a time: the first ones are one click away.
	const jumpToFirst = () => {
		toTop.current = true;
		setFrom(null);
		setTo(total > INITIAL_SEGMENTS ? keys[INITIAL_SEGMENTS - 1] : null);
	};
	/** The way to the first message is being loaded: the jump is made when the start of the conversation is held. */
	const showFirst = () => {
		onBrowse();
		forgetEdges();
		if (!earlierMore) return jumpToFirst();
		firstWanted.current = true;
		void history?.loadFirst().then((reached) => {
			if (!reached) firstWanted.current = false;
		});
	};
	useLayoutEffect(() => {
		if (!firstWanted.current || earlierMore) return;
		firstWanted.current = false;
		jumpToFirst();
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: the window moving is the trigger.
	useLayoutEffect(() => {
		if (!toTop.current) return;
		toTop.current = false;
		if (scroller.current) scroller.current.scrollTop = 0;
	}, [start, end, scroller]);
	// Later messages are added below the reader, which moves nothing.
	const showLater = () => {
		const next = Math.min(total, end + LATER_STEP);
		setTo(next >= total && !laterMore ? null : keys[next - 1]);
		if (laterMore && total - next < PREFETCH_SEGMENTS) fetchPage("later");
	};
	const loadLaterAndReveal = () => {
		revealAfter.current = keys[total - 1] ?? null;
		fetchPage("later");
	};
	useLayoutEffect(() => {
		const last = revealAfter.current;
		if (last === null || (positions.get(last) ?? total - 1) >= total - 1) return;
		revealAfter.current = null;
		showLater();
	});
	const topEdge = useRef<HTMLDivElement | null>(null);
	const bottomEdge = useRef<HTMLDivElement | null>(null);
	const topHandoff = useEdgeHandoff(topEdge, content, false);
	const bottomHandoff = useEdgeHandoff(bottomEdge, content, true);
	const aboveMore = start > 0 || earlierMore;
	const belowMore = end < total || laterMore;
	const earlier = () => {
		onBrowse();
		revealAfter.current = null;
		if (start > 0) showEarlier();
		else loadEarlierAndReveal();
	};
	const later = () => {
		onBrowse();
		revealFor.current = null;
		if (end < total) showLater();
		else loadLaterAndReveal();
	};
	// A completed request, a Tab onto a button or a programmatic jump must not request another page.
	const edges = useRef({ aboveMore, belowMore, earlier, later, start, end });
	edges.current = { aboveMore, belowMore, earlier, later, start, end };
	useEffect(() => {
		const el = scroller.current;
		if (!el) return;
		let hand = false;
		let direction: Heading = null;
		let frame = 0;
		let previous = el.scrollTop;
		let at = performance.now();
		let asked: string | null = null;
		const check = () => {
			frame = 0;
			if (!hand) return;
			const now = performance.now();
			const top = el.scrollTop;
			const delta = top - previous;
			const speed = Math.abs(delta) / Math.max(16, now - at);
			at = now;
			previous = top;
			const near = Math.max(NEAR_EDGE_PX, Math.min(2 * el.clientHeight, speed * latency.current));
			const edge = edges.current;
			const way = direction ?? (delta < 0 ? "up" : "down");
			const up = way === "up";
			const distance = up ? top : el.scrollHeight - top - el.clientHeight;
			if (distance > near || !(up ? edge.aboveMore : edge.belowMore)) {
				asked = null;
				return;
			}
			const id = `${way}:${up ? edge.start : edge.end}`;
			if (asked === id) return;
			asked = id;
			if (up) edge.earlier();
			else edge.later();
		};
		const schedule = () => {
			if (hand && !frame) frame = requestAnimationFrame(check);
		};
		const watching = watchHandScroll(el, (moving, heading) => {
			hand = moving;
			direction = heading;
			asked = null;
			if (!moving) return;
			cancelReturn();
			if (heading === "up") revealAfter.current = null;
			else if (heading === "down") revealFor.current = null;
			schedule();
		});
		el.addEventListener("scroll", schedule, { passive: true });
		return () => {
			watching.stop();
			el.removeEventListener("scroll", schedule);
			cancelAnimationFrame(frame);
		};
	}, [scroller, cancelReturn]);

	// A question the list could not keep (#650) is said in the conversation: the row below (and, for a page that is not
	// showing it, the toast of `lib/question-dropped.ts`). One toast per drop, whichever page is on screen.
	const dropped = live?.info.questionDropped;
	useEffect(() => {
		if (dropped) toastQuestionDropped(dropped);
	}, [dropped]);

	const tools = live?.tools ?? NO_TOOLS;
	const overlay = live?.overlay ?? NO_OVERLAY;
	const pendingOverlay = useMemo(
		() => (endShown ? pendingMessages(overlay, path) : NO_OVERLAY),
		[overlay, path, endShown],
	);
	// A streamed message and the entry omp saves for it are one row (see `LiveKeys`): noted before the rows are keyed.
	const liveKeys = useMemo(() => new LiveKeys(), []);
	liveKeys.note(overlay);
	return (
		// Short of the latest message, "Scroll to bottom" floats over the bottom of the view: "Show later messages" stays above it.
		<div
			ref={content}
			className={`mx-auto flex max-w-3xl flex-col px-4 [overflow-anchor:none] sm:px-6 ${endShown ? "pb-1" : "pb-20"}`}
		>
			<VirtualMessages
				scroller={scroller}
				header={
					<div className="flex flex-col gap-5 pt-6 not-empty:pb-5">
						{before}
						{aboveMore ? (
							<div ref={topHandoff} className="flex flex-wrap items-center justify-center gap-2">
								<button
									type="button"
									data-testid="show-earlier"
									className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-xs text-muted hover:bg-hover hover:text-fg"
									aria-busy={start === 0 && loadingEarlier}
									onClick={earlier}
								>
									{start > 0 ? (
										t("chat.showEarlier", { n: start })
									) : loadingEarlier ? (
										<>
											<Spinner size={12} /> {t("chat.loadingHistory")}
										</>
									) : (
										t("chat.loadEarlier")
									)}
								</button>
								{start > EARLIER_STEP || earlierMore ? (
									<button
										type="button"
										data-testid="show-first"
										className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-xs text-muted hover:bg-hover hover:text-fg"
										aria-busy={loadingFirst}
										onClick={showFirst}
									>
										{loadingFirst ? <Spinner size={12} /> : null}
										{t("chat.showFirst")}
									</button>
								) : null}
							</div>
						) : null}
					</div>
				}
				segments={segments}
				names={keys}
				start={start}
				end={end}
				idx={idx}
				keys={liveKeys}
				actions={actions}
				tools={tools}
				toolResults={toolResults}
				overlay={pendingOverlay}
				streaming={endShown && streaming}
				following={following && endShown}
				target={target}
				restoring={!focusId && !!restoreId}
			/>
			<div
				ref={footer}
				className="flex flex-col gap-5 not-empty:pb-5"
				style={{ minHeight: endShown && !following && !streaming ? statusSpace.current : undefined }}
			>
				{endShown && streaming && !pendingOverlay.some((o) => !o.ended) ? <TypingDots /> : null}
				{endShown && streaming && live ? <LiveTurnStats live={live} /> : null}
				{belowMore ? (
					<div ref={bottomHandoff} className="flex justify-center">
						<button
							type="button"
							data-testid="show-later"
							className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-xs text-muted hover:bg-hover hover:text-fg"
							aria-busy={end >= total && loadingLater}
							onClick={later}
						>
							{end < total ? (
								t("chat.showLater", { n: total - end })
							) : loadingLater ? (
								<>
									<Spinner size={12} /> {t("chat.loadingHistory")}
								</>
							) : (
								t("chat.loadLater")
							)}
						</button>
					</div>
				) : null}
				{endShown && live?.lastError ? (
					<div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm text-danger">
						<CircleAlert size={16} className="mt-0.5 shrink-0" /> {live.lastError}
					</div>
				) : null}
				{endShown && live?.info.slept ? <SleptNote note={live.info.slept} /> : null}
				{endShown && live?.info.questionDropped ? <QuestionDroppedNote note={live.info.questionDropped} /> : null}
				{endShown && live && !live.exited ? <RestartNote info={live.info} /> : null}
				{endShown && live?.info.quotaHold ? (
					// A chunk that is gone leaves the line out (the page stays); it is asked for again when the state changes.
					<ErrorBoundary fallback={() => null} resetKey={live.info.quotaHold.state} onError={retryQuotaHoldNote}>
						<Suspense fallback={null}>
							<QuotaHoldNote liveId={live.info.liveId} hold={live.info.quotaHold} />
						</Suspense>
					</ErrorBoundary>
				) : null}
				{endShown && live?.exited ? <ExitNotice live={live} onReopen={onReopen} /> : null}
				{!hasFile && !segments.length && !pendingOverlay.length ? (
					<div className="py-16 text-center text-sm text-muted">{t("chat.emptyStart")}</div>
				) : null}
			</div>
		</div>
	);
}
