import { ChevronRight, CircleAlert, OctagonAlert, Wrench } from "lucide-react";
import type { ReactNode } from "react";
import "../i18n/later.ts";
import { useT } from "../i18n/index.ts";
import { answeredAsk } from "../lib/answered-ask.ts";
import { fmtDuration } from "../lib/format.ts";
import { LiveKeys } from "../lib/live-keys.ts";
import { type AgentMessage, blocks, messageOf, type ToolResults, textOf } from "../lib/messages.ts";
import { blockerCount, isPinned } from "../lib/notices.ts";
import { unresolvedStop } from "../lib/retry.ts";
import type { AgentTurn } from "../lib/turns.ts";
import type { OverlayMessage, ToolExec } from "../store/live.ts";
import { AskExchange } from "./AskExchange.tsx";
import { changedTools, EntryNote, type MessageActions, MessageRow, sameToolState, TurnFooter } from "./Message.tsx";
import { cx } from "./ui.tsx";

/** Collapse a finished turn's intermediate work once it has this many steps and tool calls. */
const MIN_STEPS = 3;
const MIN_TOOL_CALLS = 2;

const NO_OVERLAY: readonly OverlayMessage[] = [];
/** No streamed message was noted: every saved row is keyed by its own id. */
const NO_KEYS = new LiveKeys();

interface WorkStats {
	toolCalls: number;
	/** Tool calls that ended in an error. */
	failed: number;
	/** Notes the advisor marked as blocking. */
	blockers: number;
	/** How the turn's last step ended when it failed or was interrupted (that step stays on screen, apart from the folded ones). */
	ended: "error" | "aborted" | null;
	byTool: [string, number][];
	durationMs: number;
}

/**
 * How a step left its turn unfinished: it failed or was stopped, or a tool call of it was never answered (omp was killed
 * while the tool ran). Null for one that ended as steps do.
 */
function unfinished(
	m: AgentMessage,
	toolResults: ToolResults,
	tools: Record<string, ToolExec>,
): "error" | "aborted" | null {
	const unanswered = blocks(m).some((b) => b.type === "toolCall" && b.id && !toolResults.get(b.id) && !tools[b.id]);
	return unresolvedStop(m) ?? (unanswered ? "aborted" : null);
}

/**
 * What the folded steps did: the tool calls of every step before the answer, or before the step the turn ended on when
 * that one is kept (`tail`: its index, or -1; `ended`: how it ended), except the answer's own, which are on screen.
 */
function workStats(
	turn: AgentTurn,
	answer: number,
	tail: number,
	ended: WorkStats["ended"],
	toolResults: ToolResults,
	tools: Record<string, ToolExec>,
): WorkStats {
	const counts = new Map<string, number>();
	let toolCalls = 0;
	let failed = 0;
	const before = tail >= 0 ? tail : answer;
	for (let i = 0; i < before; i++) {
		if (i === answer) continue;
		const m = turn.messages[i];
		for (const b of blocks(m)) {
			if (b.type !== "toolCall") continue;
			toolCalls++;
			// The verdict the tool card shows: the saved result, else the live one.
			if (b.id && (toolResults.get(b.id)?.isError ?? tools[b.id]?.isError)) failed++;
			const name = b.name ?? "tool";
			counts.set(name, (counts.get(name) ?? 0) + 1);
		}
	}
	// The turn's own clock: notices announced live carry this browser's.
	const stamped = turn.rows.filter((e) => e.type !== "live_notice");
	const first = stamped[0]?.timestamp;
	const last = stamped.at(-1)?.timestamp;
	return {
		toolCalls,
		failed,
		blockers: blockerCount(turn.rows),
		ended,
		byTool: [...counts.entries()].sort((a, b) => b[1] - a[1]),
		durationMs: first && last ? Math.max(0, Date.parse(last) - Date.parse(first)) : 0,
	};
}

/** Index (in turn.messages) of the message holding the final answer: the last one with text. */
function answerIndex(messages: AgentMessage[]): number {
	for (let i = messages.length - 1; i >= 0; i--) if (textOf(messages[i]).trim()) return i;
	return messages.length - 1;
}

/** Whether nothing is running that could still start or answer a saved step's tool calls: its turn is not streaming, or a later step followed. */
function idleRow(live: boolean, row: { id: string }, turn: AgentTurn): boolean {
	return !live || row.id !== turn.entries.at(-1)?.id;
}

/** Whether a step before the answer holds thinking the reader would not see in a folded turn. */
function thinksBeforeAnswer(turn: AgentTurn, answerId: string | undefined): boolean {
	return turn.rows.some((e) => {
		const m = messageOf(e);
		return (
			e.id !== answerId &&
			m !== null &&
			blocks(m).some((b) => b.type === "thinking" && !b.narration && b.thinking?.trim())
		);
	});
}

interface TurnBlockProps {
	turn: AgentTurn;
	toolResults: ToolResults;
	tools: Record<string, ToolExec>;
	actions: MessageActions;
	/** The turn is still streaming (no collapse, no footer). */
	live: boolean;
	overlay?: readonly OverlayMessage[];
	keys?: LiveKeys;
	/** Transcript owns which steps intersect the viewport. A standalone turn draws the whole group. */
	view?: {
		layout: TurnLayout;
		toggle(): void;
		render(draw: (index: number) => ReactNode): ReactNode;
	};
}

/**
 * A turn is drawn again when it changed, or when the saved result or live state of one of its own tool calls did: the
 * maps of every tool in the conversation are new objects whenever any of them moves (see `sameRow`).
 */
export function sameTurn(a: TurnBlockProps, b: TurnBlockProps): boolean {
	if (
		a.turn !== b.turn ||
		a.actions !== b.actions ||
		a.live !== b.live ||
		a.overlay !== b.overlay ||
		a.keys !== b.keys ||
		a.view !== b.view
	)
		return false;
	if (a.toolResults === b.toolResults && a.tools === b.tools) return true;
	// The tools that moved (a handful), and whether one of them is a call of this turn: not a look at every call of it.
	const changed = changedTools(a, b);
	if (changed === null) return sameToolState(a, b, b.turn.messages);
	for (const id of changed) if (b.turn.toolIds.has(id)) return false;
	return true;
}

export interface TurnLayout {
	rows: AgentTurn["rows"];
	stats: WorkStats | null;
	expanded: boolean;
	foldedAsks?: Map<string, ReactNode[]>;
}

/** Work out the fold once, not once per measured step. An active turn needs no scan of its previous messages. */
export function describeTurn(
	turn: AgentTurn,
	live: boolean,
	toolResults: ToolResults,
	tools: Record<string, ToolExec>,
	chosen: boolean | null,
	keepThinkingOpen: boolean,
): TurnLayout {
	if (live || turn.entries.length < MIN_STEPS) return { rows: turn.rows, stats: null, expanded: true };
	const answer = answerIndex(turn.messages);
	const answerEntry = turn.entries[answer];
	// A turn whose last step failed, was stopped, or left tool calls unanswered has no text to be the answer after it: how
	// it ended is what it ended with, and that step stays on screen (with its Retry or Continue) when the steps fold.
	const last = turn.messages.length - 1;
	const ended = last > answer ? unfinished(turn.messages[last], toolResults, tools) : null;
	const failed = ended ? last : -1;
	const failedEntry = failed >= 0 ? turn.entries[failed] : undefined;
	const stats = answer > 0 ? workStats(turn, answer, failed, ended, toolResults, tools) : null;
	if (!stats || stats.toolCalls < MIN_TOOL_CALLS) return { rows: turn.rows, stats: null, expanded: true };
	const expanded = chosen ?? (keepThinkingOpen && thinksBeforeAnswer(turn, answerEntry?.id));
	// Keep the answer and pinned notices whole. In otherwise folded steps, show only the questions the person answered.
	// A whole step already draws its own exchanges, so the two paths never draw the same ask together.
	let foldedAsks: Map<string, ReactNode[]> | undefined;
	const visibleRows = !expanded
		? turn.rows.filter((e) => {
				if (e.id === answerEntry?.id || e.id === failedEntry?.id || isPinned(e)) return true;
				const m = messageOf(e);
				if (m?.role !== "assistant") return false;
				let exchanges: ReactNode[] | undefined;
				for (const b of blocks(m)) {
					if (b.type !== "toolCall" || b.name !== "ask" || !b.id) continue;
					const { exchange } = answeredAsk(b.arguments, toolResults.get(b.id), tools[b.id]);
					if (!exchange) continue;
					exchanges ??= [];
					exchanges.push(<AskExchange key={b.id} exchange={exchange} />);
				}
				if (!exchanges) return false;
				foldedAsks ??= new Map();
				foldedAsks.set(e.id, exchanges);
				return true;
			})
		: turn.rows;

	return { rows: visibleRows, stats, expanded, foldedAsks };
}

export function WorkSummary({ layout, toggle }: { layout: TurnLayout; toggle?: () => void }) {
	const t = useT();
	const { stats, expanded } = layout;
	if (!stats) return null;
	return (
		<button
			type="button"
			data-testid="work-summary"
			aria-expanded={expanded}
			onClick={toggle}
			className="flex w-fit items-center gap-2 rounded-lg px-2 py-1 text-xs text-muted hover:bg-hover hover:text-fg"
		>
			<ChevronRight size={13} className={cx("transition-transform", expanded && "rotate-90")} />
			<Wrench size={13} />
			<span>
				{stats.durationMs ? t("chat.turnWorkedFor", { duration: fmtDuration(stats.durationMs) }) : ""}
				{t(stats.toolCalls === 1 ? "chat.turnToolCall" : "chat.turnToolCalls", { n: stats.toolCalls })}
				{stats.failed ? (
					<>
						{" · "}
						<span className="text-danger" data-testid="work-failed">
							<CircleAlert size={13} className="mr-1 inline align-text-bottom" aria-hidden />
							{t("chat.turnFailed", { n: stats.failed })}
						</span>
					</>
				) : null}
				{stats.ended ? (
					<>
						{" · "}
						<span className="text-danger" data-testid="work-ended">
							<CircleAlert size={13} className="mr-1 inline align-text-bottom" aria-hidden />
							{t(stats.ended === "aborted" ? "chat.turnEndedAborted" : "chat.turnEndedError")}
						</span>
					</>
				) : null}
				{stats.blockers ? (
					<>
						{" · "}
						<span className="text-danger" data-testid="work-blockers">
							<OctagonAlert size={13} className="mr-1 inline align-text-bottom" aria-hidden />
							{t(stats.blockers === 1 ? "chat.turnBlocker" : "chat.turnBlockers", { n: stats.blockers })}
						</span>
					</>
				) : null}
			</span>
			<span className="text-faint">{stats.byTool.map(([n, c]) => `${c} ${n}`).join(" · ")}</span>
		</button>
	);
}

export function AgentTurnBlock({
	turn,
	toolResults,
	tools,
	actions,
	live,
	overlay = NO_OVERLAY,
	keys = NO_KEYS,
	view,
}: TurnBlockProps) {
	const layout = view?.layout ?? describeTurn(turn, live, toolResults, tools, null, false);
	const { stats, rows, foldedAsks } = layout;
	const draw = (index: number) => {
		if (stats && index === 0) return <WorkSummary layout={layout} toggle={view?.toggle} />;
		const at = index - Number(!!stats);
		const entry = rows[at];
		const pending = overlay[at - rows.length];
		const asks = entry && foldedAsks?.get(entry.id);
		const message = entry ? messageOf(entry) : pending?.message;
		const body = asks ? (
			<div data-entry-id={entry.id}>{asks}</div>
		) : message ? (
			<MessageRow
				entry={entry ?? null}
				message={message}
				toolResults={toolResults}
				tools={tools}
				actions={actions}
				streaming={pending && !pending.ended}
				idle={entry ? idleRow(live, entry, turn) : !live}
				readOnly={!entry}
			/>
		) : (
			<EntryNote entry={entry} />
		);
		return (
			<>
				{body}
				{at === rows.length + overlay.length - 1 && turn.entries.length > 0 && !live ? (
					<TurnFooter entries={turn.entries} messages={turn.messages} actions={actions} siblings={turn.siblings} />
				) : null}
			</>
		);
	};
	return (
		<div data-testid="agent-turn">
			{view
				? view.render(draw)
				: Array.from({ length: Number(!!stats) + rows.length + overlay.length }, (_, i) => {
						const at = i - Number(!!stats);
						const key = at < 0 ? "summary" : rows[at] ? keys.entry(rows[at]) : keys.overlay(overlay[at - rows.length]);
						return <div key={key}>{draw(i)}</div>;
					})}
		</div>
	);
}
