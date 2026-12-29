import type { SessionEntry } from "@shared/protocol.ts";
import { type Range, useVirtualizer } from "@tanstack/react-virtual";
import {
	Fragment,
	memo,
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { LiveKeys } from "../lib/live-keys.ts";
import { messageOf, type ToolResults } from "../lib/messages.ts";
import { siblingsOf, type TreeIndex } from "../lib/tree.ts";
import type { AgentTurn, Segment } from "../lib/turns.ts";
import { visibleRange, WHOLE_TRANSCRIPT } from "../lib/virtual-range.ts";
import { useApp } from "../store/app.ts";
import type { OverlayMessage, ToolExec } from "../store/live.ts";
import { AgentTurnBlock, describeTurn, sameTurn, type TurnLayout, WorkSummary } from "./AgentTurn.tsx";
import { ErrorBoundary, MessageFailed } from "./ErrorBoundary.tsx";
import { EntryNote, type MessageActions, MessageRow } from "./Message.tsx";
import { RowScope, RowStateProvider } from "./RowState.tsx";

interface Shared {
	toolResults: ToolResults;
	tools: Record<string, ToolExec>;
	actions: MessageActions;
}

interface Props extends Shared {
	scroller: RefObject<HTMLDivElement | null>;
	header: ReactNode;
	segments: Segment[];
	names: readonly string[];
	start: number;
	end: number;
	idx: TreeIndex;
	keys: LiveKeys;
	streaming: boolean;
	overlay: OverlayMessage[];
	following: boolean;
	jumpToStart: boolean;
	/** A search or restoration target must be mounted before the parent positions the view. */
	target: string | null;
	restoring: boolean;
}

const NO_TURN: AgentTurn = { rows: [], entries: [], messages: [], toolIds: new Set() };
const NO_OVERLAY: OverlayMessage[] = [];

const Prompt = memo(function Prompt({ entry, idx, ...shared }: Shared & { entry: SessionEntry; idx: TreeIndex }) {
	const message = messageOf(entry);
	if (!message) return <EntryNote entry={entry} />;
	const list = siblingsOf(idx, entry);
	const siblings = list.length > 1 ? { list, index: list.findIndex((e) => e.id === entry.id) } : undefined;
	return <MessageRow entry={entry} message={message} siblings={siblings} {...shared} />;
});

interface Group {
	name: string;
	key: string;
	turn: AgentTurn;
	layout: TurnLayout;
	start: number;
	live: boolean;
}

interface Block {
	key: string;
	id: string;
	group?: Group;
	prompt?: SessionEntry;
}

interface Fold {
	props: Shared & { turn: AgentTurn; live: boolean };
	choice: boolean | null;
	layout: TurnLayout;
	keep: boolean;
}

/** A turn keeps its fold, footer and React identity. Its steps, not the potentially enormous turn, are measured. */
function useBlocks(props: Props) {
	const { segments, names, start, end, keys, streaming, toolResults, tools, actions, target, following, restoring } =
		props;
	const keepThinking = useApp((s) => s.keepThinkingOpen);
	const [choices, setChoices] = useState(() => new Map<string, boolean>());
	const choose = useCallback((key: string, expanded: boolean) => {
		setChoices((old) => (old.get(key) === expanded ? old : new Map(old).set(key, expanded)));
	}, []);
	const focus = useMemo(() => {
		if (!target) return null;
		for (let i = start; i < end; i++) {
			const s = segments[i];
			if (s.kind === "turn" && s.turn.rows.some((r) => r.id === target)) {
				if (restoring && s.turn.entries.at(-1)?.id === target) return null;
				return names[i];
			}
		}
		return null;
	}, [segments, start, end, names, target, restoring]);
	useLayoutEffect(() => {
		if (focus) choose(focus, true);
	}, [focus, choose]);

	// Ending a run cannot fold the step the reader is looking at. Manual choices win even after a remount.
	const held = useRef(new Set<string>()).current;
	const last = segments[end - 1];
	if (following) held.clear();
	if (streaming && last?.kind === "turn") held.add(names[end - 1]);
	const keepOpen = following ? null : held;
	const previous = useRef(new Map<string, Fold>());
	// A tool progress event changes the maps for the entire session. Only a change to a fold
	// can change the list of measured rows. In particular, never re-index a running turn here.
	const folds = useMemo(() => {
		const next = new Map<string, Fold>();
		let changed = false;
		for (let i = start; i < end; i++) {
			const s = segments[i];
			if (s.kind === "prompt") continue;
			const name = names[i];
			const turn = s.turn;
			const live = i === end - 1 && streaming;
			const choice = focus === name ? true : (choices.get(name) ?? (keepOpen?.has(name) ? true : null));
			const before = previous.current.get(name);
			const input = { turn, live, tools, toolResults, actions };
			const layout =
				before &&
				before.choice === choice &&
				before.keep === keepThinking &&
				((live && before.props.live && before.props.turn === turn) || sameTurn(before.props, input))
					? before.layout
					: describeTurn(turn, live, toolResults, tools, choice, keepThinking);
			if (layout !== before?.layout) changed = true;
			next.set(name, { props: input, choice, layout, keep: keepThinking });
		}
		if (changed || next.size !== previous.current.size) previous.current = next;
		return previous.current;
	}, [segments, names, start, end, streaming, tools, toolResults, actions, focus, choices, keepOpen, keepThinking]);
	const model = useMemo(() => {
		const blocks: Block[] = [];
		let tail: Group | undefined;
		for (let i = start; i < end; i++) {
			const s = segments[i];
			if (s.kind === "prompt") {
				blocks.push({ id: s.entry.id, key: s.entry.id, prompt: s.entry });
				continue;
			}
			const name = names[i];
			const turn = s.turn;
			const first = turn.rows[0];
			const last = i === end - 1;
			const {
				layout,
				props: { live },
			} = folds.get(name) as Fold;
			const group: Group = {
				name,
				key: name === first.id ? keys.entry(first) : name,
				turn,
				layout,
				live,
				start: blocks.length,
			};
			// When a page joins the head of an open turn, the summary is still at index 0 but
			// the first visible step moved. Treat that leading control as part of the header so
			// the virtualizer anchors the step, not the control, even at scrollTop === 0.
			if (layout.stats) {
				if (blocks.length === 0) group.start = -1;
				else blocks.push({ id: name, key: `work:${name}`, group });
			}
			for (const row of layout.rows) blocks.push({ id: row.id, key: keys.entry(row), group });
			if (last) tail = group;
		}
		return { blocks, tail };
	}, [segments, names, start, end, keys, folds]);
	return { ...model, choose };
}

const rowOf = (node: Node | null) =>
	(node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>("[data-row-key]");

/** Keep explicit interactions mounted even if they are far from the viewport. No per-scroll scan of the history. */
function useRange(
	scroller: Props["scroller"],
	blocks: Block[],
	pending: string[],
	target: string | null,
	following: boolean,
) {
	const [pins, setPins] = useState(() => new Set<string>());
	const onPin = useCallback((key: string, pinned: boolean) => {
		setPins((old) => {
			if (old.has(key) === pinned) return old;
			const next = new Set(old);
			if (pinned) next.add(key);
			else next.delete(key);
			return next;
		});
	}, []);
	const focused = useRef<string | null>(null);
	const selected = useRef<[string, string] | null>(null);
	useEffect(() => {
		const el = scroller.current;
		if (!el) return;
		const key = (n: Node | null) => {
			const row = rowOf(n);
			return row && el.contains(row) ? (row.dataset.rowKey ?? null) : null;
		};
		const focus = () => {
			focused.current = key(document.activeElement);
		};
		const selection = () => {
			const s = document.getSelection();
			const a = s && !s.isCollapsed ? key(s.anchorNode) : null;
			const b = s && !s.isCollapsed ? key(s.focusNode) : null;
			selected.current = a && b ? [a, b] : null;
		};
		document.addEventListener("focusin", focus);
		document.addEventListener("focusout", focus);
		document.addEventListener("selectionchange", selection);
		return () => {
			document.removeEventListener("focusin", focus);
			document.removeEventListener("focusout", focus);
			document.removeEventListener("selectionchange", selection);
		};
	}, [scroller]);
	const rangeExtractor = useMemo(() => {
		const targetIndex = target
			? blocks.findIndex((b, i) => b.id === target && (!b.group?.layout.stats || i !== b.group.start))
			: -1;
		let positions: Map<string, number> | undefined;
		const index = (id: string) => {
			if (!positions) {
				positions = new Map();
				for (let i = 0; i < blocks.length; i++) positions.set(blocks[i].key, i);
				for (let i = 0; i < pending.length; i++) positions.set(pending[i], blocks.length + i);
			}
			return positions.get(id) ?? -1;
		};
		return (range: Range) => {
			const extra = Array.from(pins, index);
			if (targetIndex >= 0) {
				for (
					let i = Math.max(0, targetIndex - range.overscan);
					i <= Math.min(targetIndex + range.overscan, range.count - 1);
					i++
				)
					extra.push(i);
			}
			if (focused.current) extra.push(index(focused.current));
			// Before the first scroll event, measure the destination, not a disjoint set at
			// the start whose removal would be mistaken for a scroll away from the tail.
			if (following && range.endIndex + range.overscan < range.count - 1) {
				range = { ...range, startIndex: Math.max(0, range.count - 12), endIndex: range.count - 1 };
			}
			const a = selected.current ? index(selected.current[0]) : -1;
			const b = selected.current ? index(selected.current[1]) : -1;
			return visibleRange(range, extra, a < 0 || b < 0 ? null : [a, b]);
		};
	}, [blocks, pending, target, pins, following]);
	return { onPin, rangeExtractor };
}

/** Rows use normal flow, with spacers only for unmounted intervals. A picture changing height inside a mounted
 * row moves the next row in the same layout, without waiting for a React render or disturbing text selection. */
export function VirtualMessages(props: Props) {
	const { scroller, header, idx, keys, overlay, actions, tools, toolResults, target, following } = props;
	const { blocks, tail, choose } = useBlocks(props);
	const order = useRef<string[]>([]);
	if (overlay.length !== order.current.length || overlay.some((o, i) => keys.overlay(o) !== order.current[i])) {
		order.current = overlay.map((o) => keys.overlay(o));
	}
	const pending = order.current;
	const { jumpToStart } = props;
	const { onPin, rangeExtractor } = useRange(
		scroller,
		blocks,
		pending,
		jumpToStart ? (blocks[0]?.id ?? null) : target,
		following,
	);
	const leading = blocks[0]?.group;
	const prelude = useRef<HTMLDivElement>(null);
	const [paddingStart, setPaddingStart] = useState(24);
	useLayoutEffect(() => {
		const el = prelude.current;
		if (!el) return;
		const measure = () => setPaddingStart(el.offsetHeight);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, []);
	const getItemKey = useCallback((i: number) => blocks[i]?.key ?? pending[i - blocks.length], [blocks, pending]);
	const count = blocks.length + pending.length;
	// At scrollTop 0 the first message can start a whole header below the fold. Newly
	// inserted rows above that message must be compensated even inside that interval.
	const head = blocks[0]?.key;
	const prepend = useRef({ head, before: 0, header: paddingStart });
	if (head !== prepend.current.head) {
		const previous = prepend.current.head;
		prepend.current = {
			head,
			before: previous && !following ? blocks.findIndex((b) => b.key === previous) : 0,
			header: paddingStart,
		};
	}
	const list = useVirtualizer<HTMLDivElement, HTMLDivElement>({
		count,
		getItemKey,
		getScrollElement: () =>
			scroller.current ?? prelude.current?.closest<HTMLDivElement>('[data-testid="transcript"]') ?? null,
		estimateSize: (i) => (blocks[i]?.prompt ? 96 : 108),
		initialRect: { width: 0, height: 800 },
		anchorTo: following || jumpToStart ? "start" : "end",
		measureElement: (el, entry) => entry?.borderBoxSize[0]?.blockSize ?? el.getBoundingClientRect().height,
		// Only the chat's follow controller can decide whether the end of this slice is the actual end.
		scrollEndThreshold: -1,
		paddingStart,
		overscan: 9,
		rangeExtractor,
	});
	// A raw scrollTop write would leave the virtualizer compensating for rows above
	// the *old* viewport until the browser delivers the next scroll event.
	useLayoutEffect(() => {
		if (jumpToStart) list.scrollToOffset(0);
	}, [jumpToStart, list]);
	list.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, v) =>
		!following &&
		!jumpToStart &&
		(item.end <= (v.scrollOffset ?? 0) + 1 ||
			(item.index < prepend.current.before &&
				!v.itemSizeCache.has(item.key) &&
				item.end <= (v.scrollOffset ?? 0) + prepend.current.header + 1));
	// The page controls and leading summary can disappear in the same frame that newly
	// inserted rows are measured. Apply their delta after the list's own adjustment, not
	// from a competing ResizeObserver callback whose write would be overwritten.
	const measuredHeader = useRef<number | null>(null);
	useLayoutEffect(() => {
		const previous = measuredHeader.current;
		measuredHeader.current = paddingStart;
		const view = scroller.current;
		if (previous !== null && !following && view && view.scrollTop > 0 && previous !== paddingStart) {
			view.scrollTop += paddingStart - previous;
		}
	}, [paddingStart, following, scroller]);
	const items = list.getVirtualItems();
	const pendingGroup: Group | undefined = pending.length
		? (tail ?? {
				name: pending[0],
				key: pending[0],
				start: blocks.length,
				turn: NO_TURN,
				live: props.streaming,
				layout: { rows: NO_TURN.rows, expanded: true, stats: null },
			})
		: undefined;
	const groupAt = (i: number) => (i < blocks.length ? blocks[i].group : i < count ? pendingGroup : undefined);
	const render = (at: number, body: ReactNode) => {
		const item = items[at];
		const i = item.index;
		const block = blocks[i];
		const group = groupAt(i);
		const gap = item.start - (items[at - 1]?.end ?? paddingStart);
		const summary = Boolean(group?.layout.stats && i === group.start);
		// Preserve unmeasured overscan above the fold until the observer accounts for it.
		// A jump to the end can mount and drop that overscan within a single frame. A
		// transient shrink clamps scrollTop even when ResizeObserver sees no net change.
		const measuring =
			!list.itemSizeCache.has(item.key) &&
			(following
				? item.end <= (list.scrollOffset ?? 0) + 1
				: i < prepend.current.before && item.end <= (list.scrollOffset ?? 0) + prepend.current.header + 1);
		return (
			<Fragment key={item.key}>
				{gap !== 0 ? <div aria-hidden style={gap > 0 ? { height: gap } : { marginTop: gap }} /> : null}
				<div style={measuring ? { height: item.size } : undefined}>
					<div
						data-index={i}
						data-row-key={item.key}
						data-segment={summary ? undefined : block?.id}
						ref={list.measureElement}
						className="flex min-w-0 flex-col gap-2"
						style={{ paddingBottom: group && groupAt(i + 1) === group ? 8 : 20 }}
					>
						<RowScope id={String(item.key)}>{body}</RowScope>
					</div>
				</div>
			</Fragment>
		);
	};
	const groups: ReactNode[] = [];
	for (let at = 0; at < items.length; ) {
		const first = at;
		const i = items[at++].index;
		const group = groupAt(i);
		if (!group) {
			const entry = blocks[i].prompt as SessionEntry;
			groups.push(
				render(
					first,
					<ErrorBoundary resetKey={entry} fallback={(e) => <MessageFailed error={e} />}>
						<Prompt entry={entry} idx={idx} actions={actions} tools={tools} toolResults={toolResults} />
					</ErrorBoundary>,
				),
			);
			continue;
		}
		while (at < items.length && groupAt(items[at].index) === group) at++;
		const end = at;
		groups.push(
			<ErrorBoundary key={`turn:${group.key}`} resetKey={group.turn} fallback={(e) => <MessageFailed error={e} />}>
				<AgentTurnBlock
					turn={group.turn}
					actions={actions}
					tools={tools}
					toolResults={toolResults}
					live={group.live}
					overlay={group === pendingGroup ? overlay : NO_OVERLAY}
					view={{
						layout: group.layout,
						toggle: () => choose(group.name, !group.layout.expanded),
						render: (draw) => {
							const shown: ReactNode[] = [];
							for (let j = first; j < end; j++) shown.push(render(j, draw(items[j].index - group.start)));
							return shown;
						},
					}}
				/>
			</ErrorBoundary>,
		);
	}
	const below = list.getTotalSize() - (items.at(-1)?.end ?? paddingStart);
	return (
		<RowStateProvider onPin={onPin}>
			<div style={{ height: paddingStart }}>
				<div ref={prelude}>
					{header}
					{leading?.start === -1 ? (
						<div className="pb-2">
							<WorkSummary layout={leading.layout} toggle={() => choose(leading.name, !leading.layout.expanded)} />
						</div>
					) : null}
				</div>
			</div>
			<div data-virtual-history={count > WHOLE_TRANSCRIPT || undefined}>
				{groups}
				{below > 0 ? <div aria-hidden style={{ height: below }} /> : null}
			</div>
		</RowStateProvider>
	);
}
