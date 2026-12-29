import * as Popover from "@radix-ui/react-popover";
import { hasTextFiles } from "@shared/attachment.ts";
import { goalHeld } from "@shared/goal.ts";
import { runsLocal } from "@shared/offline.ts";
import type { OpenTarget, PathAbove, SessionEntry, SessionFileData } from "@shared/protocol.ts";
import {
	ArrowDown,
	Download,
	FolderGit2,
	FolderOpen,
	Layers,
	MoreHorizontal,
	PanelRight,
	Pencil,
	SlidersHorizontal,
	Target,
} from "lucide-react";
import {
	lazy,
	type ReactNode,
	Suspense,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import "../i18n/later.ts";
import { t as translate, useT } from "../i18n/index.ts";
import { blobBase64, controls, downloadExport, ownerPage, sessionActions } from "../lib/api.ts";
import { unarchiveOnSend } from "../lib/archive.ts";
import { useShownRepo } from "../lib/attention.ts";
import { conversationBusy } from "../lib/busy.ts";
import { askChangeFolder } from "../lib/change-folder.ts";
import { useChatBottom } from "../lib/chat-bottom.ts";
import { loadCommandNotes } from "../lib/command-notes.ts";
import { withHeldFollowUps } from "../lib/compact-queue.ts";
import { prependDraft } from "../lib/drafts.ts";
import { errorText } from "../lib/error-text.ts";
import { destinationFor, FamilyBuilder, familySignature, unwrittenOwnFile } from "../lib/family.ts";
import { useFollowEnd } from "../lib/follow-end.ts";
import { fmtCost, fmtCostExact, fmtInt, fmtTokens, shortPath } from "../lib/format.ts";
import {
	createGoal,
	goalWait,
	guidedGoalActive,
	pendingProposal,
	startGuidedGoal,
	useGoalRequest,
} from "../lib/goal.ts";
import { loadGuardDecisions } from "../lib/guard-decisions.ts";
import { Carried, figuresOf, joinPrompts, NO_ABOVE, needsStats } from "../lib/history.ts";
import { attachedBytes, MAX_TOTAL_IMAGE_BYTES } from "../lib/images.ts";
import { endedWell } from "../lib/live-motion.ts";
import { openLoaded } from "../lib/loaded.ts";
import { MdOpenContext } from "../lib/md-open.ts";
import { useFitSteps } from "../lib/media.ts";
import { messageOf, type PromptImage, promptImages, roleOf, textOf } from "../lib/messages.ts";
import { useModelCatalog, useStartConfig } from "../lib/model-config.ts";
import { namedFrom, selectedThinking } from "../lib/models.ts";
import { providersUsed } from "../lib/quota.ts";
import { randomId } from "../lib/random-id.ts";
import { placeAnchor, type Reading, readAnchor, registerReader } from "../lib/reading.ts";
import { promptsOf } from "../lib/recall.ts";
import { interruptedTail, retryableTail } from "../lib/retry.ts";
import { useSavedApproval } from "../lib/saved-approval.ts";
import { savedGoal } from "../lib/saved-goal.ts";
import { savedSettings } from "../lib/session-settings.ts";
import { inRemoteShell } from "../lib/shell-notify.ts";
import { matches, typingInField } from "../lib/shortcuts.ts";
import { isCommand } from "../lib/slash.ts";
import type { StartLive } from "../lib/start-live.ts";
import { type HeaderStep, headerSteps, type StatusFold } from "../lib/status-line.ts";
import { stopTurn, type Withdrawn } from "../lib/stop.ts";
import { isWorking } from "../lib/subagents.ts";
import type { HeaderUsage } from "../lib/totals.ts";
import { PathTracker } from "../lib/tree.ts";
import { recallable, userParts } from "../lib/user-message.ts";
import { ReplyError, socket } from "../lib/ws.ts";
import { openAgentForToolCall, useConversationTotals } from "../store/agents.ts";
import {
	abortBash,
	continueConversation,
	denyPendingApprovals,
	dismissOverlays,
	liveFor,
	NO_BASH,
	openLive,
	readCommands,
	refreshEntries,
	refreshState,
	runBash,
	setPaused,
	useApp,
} from "../store/app.ts";
import { closeBig, useBig } from "../store/big.ts";
import { useGit } from "../store/git.ts";
import { conversationOf, useGuard } from "../store/guard.ts";
import { useHistory } from "../store/history.ts";
import { isApproval, type LiveState, type OverlayMessage, type SlashCommand } from "../store/live.ts";
import { useMdEditor } from "../store/md-editor.ts";
import { rememberVisit } from "../store/remote-history.ts";
import { clearGoal, conversationKey, showGoal } from "../store/shown-goal.ts";
import { ApprovalPicker } from "./ApprovalPicker.tsx";
import { ArchivedMark } from "./ArchivedMark.tsx";
import { ChatStatus, StatusMenuRows } from "./ChatStatus.tsx";
import { CompletionContext } from "./CompletingField.tsx";
import { Composer, type ComposerDraft, type ComposerHandle, type ImageAttachment, type SendMode } from "./Composer.tsx";
import { ComposerMore } from "./ComposerMore.tsx";
import { ErrorBoundary, ErrorScreen } from "./ErrorBoundary.tsx";
import { DownloadStrip } from "./files/DownloadItem.tsx";
import { GoalBar, GoalDialog } from "./Goal.tsx";
import { GuidedGoalBar } from "./GuidedGoal.tsx";
import { IsolatedBadge } from "./IsolatedBadge.tsx";
import { JobsBlock } from "./JobsBlock.tsx";
import { LiveCelebration } from "./LiveCelebration.tsx";
import { LoadError } from "./LoadError.tsx";
import { LoadedDialog } from "./LoadedPanel.tsx";
import type { MessageActions } from "./Message.tsx";
import { ModeBadge } from "./ModeBadge.tsx";
import { ModelPicker, ThinkingPicker } from "./ModelPicker.tsx";
import { PausedBanner, usePausedFocus } from "./PausedBanner.tsx";
import { PendingCommands } from "./PendingCommands.tsx";
import { PlanBadge } from "./PlanBadge.tsx";
import { PresetPicker } from "./PresetPicker.tsx";
import { Quota } from "./Quota.tsx";
import { ResumeFolderDialog } from "./ResumeFolderDialog.tsx";
import { ResumeModelDialog } from "./ResumeModelDialog.tsx";
import { RetryStatus } from "./RetryStatus.tsx";
import { RightPanel } from "./RightPanel.tsx";
import { SessionControls, type SessionControlsHandle } from "./SessionControls.tsx";
import { StopConfirm, StoppingNote, useStopConfirm } from "./StopConfirm.tsx";
import { TodoStrip } from "./TodoStrip.tsx";
import { Transcript, type TranscriptHandle } from "./Transcript.tsx";
import { UIRequests } from "./UIRequests.tsx";
import { UsageSplit } from "./UsageSplit.tsx";
import { Button, cx, IconButton, Modal, PathTail, Spinner, Tip } from "./ui.tsx";

// No reviewer model could be reached ("Guard dangerous commands"): the strip that says so, with its strings, is a chunk of its own.
const GuardNotice = lazy(() => import("./GuardNotice.tsx"));
// Its omp runs without the gate, so the guard does not look at its risky calls: the strip that says so, and opens it again, is another.
const GuardUngated = lazy(() => import("./GuardUngated.tsx"));
// The guard's switch beside This session (v0.12.2): Off for this conversation alone and back; a chunk of its own, with the guard's strings.
const GuardToggle = lazy(() => import("./GuardToggle.tsx"));
// A conversation started from Settings › Ask agent for help: its badge, the time its access has left with Revoke now, and
// the security changes waiting for an Allow. A chunk of its own, with its strings; other conversations never load it.
const SettingsHelpBar = lazy(() => import("./SettingsHelp.tsx").then((m) => ({ default: m.SettingsHelpBar })));
// A file, or a file's change, opened large over the conversation's column (#635): the Files tab's own chunk, loaded when
// something is opened large and not before.
const BigView = lazy(() => import("./BigView.tsx"));
// A Markdown file open over the whole window, its source beside its rendering: the editor, its renderer and CodeMirror are a
// chunk of their own, loaded when a file is first opened in it (Mermaid and KaTeX later still, when a file needs them).
const MdEditor = lazy(() => import("./md/MdEditor.tsx"));
// The switch for unattended mode (#646) and the chip with the number of questions waiting: a chunk of its own, with its strings.
const UnattendedToggle = lazy(() => import("./UnattendedToggle.tsx"));
// The isolated environment's switch, in the header (`ChatHeader`) or its menu.
const HeaderIsolation = lazy(() => import("./HeaderIsolation.tsx"));
// Quick prompts (#659) and the built-in Soft stop (#658): a chunk of its own with its strings, edited in Settings.
const QuickPromptMenu = lazy(() => import("./QuickPromptMenu.tsx"));

interface Props {
	file: string | null;
	liveId: string | null;
	/** Branch leaf to show instead of the file's latest entry. */
	initialLeaf?: string;
	/** Entry to reveal (switching to its branch if needed), scroll to and highlight. */
	focus?: string;
	/** When `focus` was asked for: picking the same search hit again is a new request for the same entry. */
	focusAt?: number;
	/** Where the reader was in this conversation when they left it (Back): the messages shown, and the place in them. */
	reading?: Reading;
}

/** What the header shows of a conversation: everything it used, and each side's share when it has subagents. */
type Usage = HeaderUsage;

/** No streaming messages. A constant, not a new `[]` per render: the scroll effect lists it, and a new one runs it. */
const NO_OVERLAY: OverlayMessage[] = [];
const READ_ONLY_ACTIONS: MessageActions = {};
/** No family loaded yet, no entries yet: one array each, so that what is derived from them is not derived again for a new `[]`. */
const NO_FAMILY: SessionFileData[] = [];
const NO_ENTRIES: SessionEntry[] = [];
const NO_PROVIDERS: string[] = [];

/** What shows while the large view's chunk is on its way: the column stays covered, and nothing of the conversation shows under it. */
function BigFallback() {
	return (
		<div className="absolute inset-0 z-10 flex items-center justify-center bg-bg" data-testid="big-fallback">
			<Spinner />
		</div>
	);
}

/**
 * Input, output, cache and cost of a conversation: the cost chip's tooltip, and what the phone menu lists. The tooltip is
 * where the exact cost belongs (`exactCost`); the menu writes it as every other cost is, the exact one in its title.
 */
function UsageBreakdown({ usage, className, exactCost }: { usage: Usage; className?: string; exactCost?: boolean }) {
	const t = useT();
	return (
		<div className={cx("font-mono", className)}>
			<div>{t("chat.usageInput", { n: fmtInt(usage.input) })}</div>
			<div>{t("chat.usageOutput", { n: fmtInt(usage.output) })}</div>
			<div>{t("chat.usageCacheRead", { n: fmtInt(usage.cacheRead) })}</div>
			<div>{t("chat.usageCacheWrite", { n: fmtInt(usage.cacheWrite) })}</div>
			<div title={exactCost ? undefined : fmtCostExact(usage.cost)}>
				{t("chat.usageCost", { cost: exactCost ? fmtCostExact(usage.cost) : fmtCost(usage.cost) })}
			</div>
			{usage.partial ? <div className="font-sans">{t("chat.usagePartial")}</div> : null}
			{usage.split ? <UsageSplit split={usage.split} /> : null}
		</div>
	);
}

/**
 * Tokens and cost so far. With `tip` (on the header, where the breakdown is not listed beside it) it is a button: hovering
 * it shows the breakdown, and pressing or tapping it opens the same breakdown, so a keyboard and a touch screen reach it.
 */
function SessionCost({ usage, tip }: { usage: Usage; tip: boolean }) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const className = "shrink-0 whitespace-nowrap rounded-md bg-bg-soft px-2 py-1 text-xs tabular-nums text-muted";
	const data = {
		"data-testid": "session-cost",
		"data-cost": usage.cost,
		"data-partial": usage.partial ? "" : undefined,
	};
	const text = t("chat.sessionCost", {
		tokens: `${usage.partial ? "≥" : ""}${fmtTokens(usage.input + usage.output + usage.cacheRead + usage.cacheWrite + usage.pending)}`,
		cost: `${usage.partial ? "≥" : ""}${fmtCost(usage.cost)}`,
	});
	if (!tip)
		return (
			<span className={cx(className, "cursor-default")} {...data}>
				{text}
			</span>
		);
	return (
		<Popover.Root open={open} onOpenChange={setOpen}>
			{/* The tooltip stays shut while the same breakdown is open below the chip. */}
			<Tip label={<UsageBreakdown usage={usage} exactCost />} closed={open}>
				<Popover.Trigger asChild>
					<button type="button" className={cx(className, "hover:text-fg")} {...data}>
						{text}
					</button>
				</Popover.Trigger>
			</Tip>
			<Popover.Portal>
				<Popover.Content
					sideOffset={6}
					collisionPadding={8}
					className="z-50 max-w-[min(32rem,calc(100vw-2rem))] rounded-md border border-border bg-surface px-2 py-1 text-xs text-fg shadow-lg outline-none"
					data-testid="session-cost-breakdown"
				>
					<UsageBreakdown usage={usage} exactCost />
				</Popover.Content>
			</Popover.Portal>
		</Popover.Root>
	);
}

/**
 * What the header has no room for, behind one button: the readouts and buttons that sit beside the title when the chat
 * column has room for them (`HEADER_STEPS`: Rename, Export, Loaded, the cost, Goal, the isolated environment's switch,
 * This session), and what the status line under the composer has put here (`status`, `StatusMenuRows`). It lists exactly
 * those: what is still on the header or the line is not repeated here. The context share is never among them: the status
 * line keeps it (#454).
 */
function HeaderMenu({
	folded,
	usage,
	controls,
	onRename,
	onExport,
	onGoal,
	hasGoal,
	onLoaded,
	isolation,
	status,
}: {
	/** What the header has put in the menu. */
	folded: ReadonlySet<HeaderStep>;
	usage: Usage;
	/** What the gear opens: the process's settings, which it starts omp for when none runs (see `StartLive`). */
	controls: { live: LiveState | undefined; start: StartLive } | undefined;
	onRename: (() => void) | undefined;
	onExport: (() => void) | undefined;
	onGoal: () => void;
	/** A goal exists: the row shows it instead of offering to set one. */
	hasGoal: boolean;
	onLoaded: () => void;
	/** The isolated environment's switch as a row, when the header has put it here. */
	isolation: ReactNode;
	/** The status line's items it has put in the menu, or nothing. */
	status: ReactNode;
}) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const after = useRef<(() => void) | null>(null);
	const menu = useRef<HTMLDivElement>(null);
	// The session panel opens from the menu's button once the menu has closed, not beside it (it would sit behind the panel).
	const button = useRef<HTMLSpanElement>(null);
	const panel = useRef<SessionControlsHandle>(null);
	const row = "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-sm hover:bg-hover";
	/**
	 * Close the menu, then open a dialog: once Radix has given focus back to the menu button, so the dialog
	 * remembers it as its opener and returns focus there.
	 */
	const afterClose = (action: () => void) => {
		after.current = action;
		setOpen(false);
	};
	const session = folded.has("session") ? controls : undefined;
	const rename = folded.has("rename") ? onRename : undefined;
	const exportHtml = folded.has("export") ? onExport : undefined;
	const figures = folded.has("cost") || session !== undefined || status !== null;
	const actions = rename || exportHtml || folded.has("goal") || folded.has("loaded") || isolation;
	return (
		<Popover.Root open={open} onOpenChange={setOpen}>
			<span ref={button} className="inline-flex shrink-0">
				<Popover.Trigger asChild>
					<IconButton label={t("chat.moreActions")} active={open} data-testid="chat-more">
						<MoreHorizontal size={16} />
					</IconButton>
				</Popover.Trigger>
			</span>
			<Popover.Portal>
				<Popover.Content
					align="end"
					sideOffset={6}
					collisionPadding={8}
					ref={menu}
					aria-label={t("chat.moreActions")}
					className="z-50 w-72 max-w-[calc(100vw-1rem)] rounded-2xl border border-border bg-surface p-2 shadow-2xl outline-none"
					data-testid="chat-more-panel"
					// Focus the menu itself: its first button would open its tooltip over the figures. Tab reaches the buttons.
					onOpenAutoFocus={(e) => {
						e.preventDefault();
						menu.current?.focus();
					}}
					onCloseAutoFocus={() => {
						const action = after.current;
						after.current = null;
						if (action) setTimeout(action, 0);
					}}
				>
					{figures ? (
						<div className="space-y-2 px-2 pt-1 pb-2">
							<div className="flex items-center justify-between">
								<div className="text-sm font-semibold">{t("panel.controlsTitle")}</div>
								{session ? (
									<IconButton
										label={t("panel.controlsTrigger")}
										data-testid="session-controls"
										onClick={() => afterClose(() => panel.current?.open())}
									>
										<SlidersHorizontal size={16} />
									</IconButton>
								) : null}
							</div>
							{folded.has("cost") ? (
								<>
									<SessionCost usage={usage} tip={false} />
									<UsageBreakdown usage={usage} className="grid grid-cols-2 gap-x-3 text-xs text-muted" />
								</>
							) : null}
							{status}
						</div>
					) : null}
					{actions ? (
						<div className={cx(figures && "border-t border-border pt-1")}>
							{rename ? (
								<button type="button" className={row} onClick={() => afterClose(rename)}>
									<Pencil size={15} /> {t("common.rename")}
								</button>
							) : null}
							{exportHtml ? (
								<button
									type="button"
									className={row}
									data-testid="export-html"
									onClick={() => {
										setOpen(false);
										exportHtml();
									}}
								>
									<Download size={15} /> {t("chat.exportHtml")}
								</button>
							) : null}
							{folded.has("goal") ? (
								<button type="button" className={row} data-testid="open-goal" onClick={() => afterClose(onGoal)}>
									<Target size={15} /> {t(hasGoal ? "chat.showGoal" : "chat.setGoal")}
								</button>
							) : null}
							{folded.has("loaded") ? (
								<button type="button" className={row} data-testid="open-loaded" onClick={() => afterClose(onLoaded)}>
									<Layers size={15} /> {t("loaded.title")}
								</button>
							) : null}
							{isolation}
						</div>
					) : null}
				</Popover.Content>
			</Popover.Portal>
			{session ? <SessionControls ref={panel} anchor={button} live={session.live} start={session.start} /> : null}
		</Popover.Root>
	);
}

/** The least of the title the header keeps beside its readouts and buttons, until nothing else can give way. */
const TITLE_MIN_PX = 160;

/** How much the header's quota says: its own provider's meter and the providers' names, the figures, or each figure alone. */
type QuotaForm = "full" | "short" | "terse";

/**
 * The chat's header: the title, and beside it as many of its readouts and buttons as its column has room for. What does
 * not fit gives way one at a time (`HEADER_STEPS`), into the menu at its end (`HeaderMenu`), which is there while it holds
 * anything: what the header put there, or what the status line did (`statusFolds`).
 */
function ChatHeader({
	title,
	quota,
	quotaForms,
	usage,
	onRename,
	onExport,
	controls,
	guard,
	goal,
	onLoaded,
	panelToggle,
	isolation,
	status,
	statusInMenu,
	holds,
}: {
	/** The title with its folder under it; `rename` with its Rename button, `floor` the least room its words keep. */
	title: (rename: boolean, floor: number | undefined) => ReactNode;
	quota: (form: QuotaForm) => ReactNode;
	/** The quota's shorter forms that say less than the one before (`quota-short`, `quota-terse`). */
	quotaForms: { short: boolean; terse: boolean };
	usage: Usage;
	onRename: (() => void) | undefined;
	onExport: (() => void) | undefined;
	controls: { live: LiveState | undefined; start: StartLive } | undefined;
	/** The guard's switch, for a conversation whose process has a guard. */
	guard: ReactNode;
	goal: { held: boolean; expanded: boolean; toggle: () => void; open: () => void };
	onLoaded: () => void;
	/** The conversation's running process, whose folder's isolated environment the header switches. */
	isolation: LiveState | undefined;
	panelToggle: ReactNode;
	/** The status line's items in the menu (`StatusMenuRows`), and whether there are any. */
	status: ReactNode;
	statusInMenu: boolean;
	/** What the header holds besides its steps (the title, the folder): a change of it measures the header afresh. */
	holds: string;
}) {
	const t = useT();
	const steps = headerSteps({
		rename: onRename !== undefined,
		export: onExport !== undefined,
		session: controls !== undefined,
		isolation: isolation !== undefined,
		quotaShort: quotaForms.short,
		quotaTerse: quotaForms.terse,
	});
	const [bar, setBar] = useState<HTMLElement | null>(null);
	const taken = useFitSteps(bar, steps.length, JSON.stringify([steps, statusInMenu, guard !== null, holds]));
	const off = new Set(steps.slice(0, taken));
	const menu = statusInMenu || steps.slice(0, taken).some((s) => s !== "quota-short" && s !== "quota-terse");
	const sessionShown = controls !== undefined && !off.has("session");
	// The guard's switch sits beside This session, or beside the menu that holds it. Beside This session its place is held
	// while its chunk loads, and while no process runs, so that the buttons beside it do not move by its width when the
	// conversation starts or ends; beside the menu there is no room to hold for it, and the menu does not move either way.
	const guardSlot = <span aria-hidden className="h-8 w-8 shrink-0" data-testid="guard-toggle-slot" />;
	return (
		<header ref={setBar} className="flex h-13 shrink-0 items-center gap-2 border-b border-border px-4">
			{title(!off.has("rename") && onRename !== undefined, taken < steps.length ? TITLE_MIN_PX : undefined)}
			<div className="flex shrink-0 items-center gap-2">
				{off.has("cost") ? null : <SessionCost usage={usage} tip />}
				{quota(off.has("quota-terse") ? "terse" : off.has("quota-short") ? "short" : "full")}
				{onExport && !off.has("export") ? (
					<IconButton label={t("chat.exportHtml")} data-testid="export-html" onClick={onExport}>
						<Download size={16} />
					</IconButton>
				) : null}
				{/* The isolated environment's switch before the guard's, which stays beside This session. */}
				{isolation && !off.has("isolation") ? (
					<Suspense fallback={null}>
						<HeaderIsolation live={isolation} />
					</Suspense>
				) : null}
				{off.has("session") ? null : (guard ?? guardSlot)}
				{sessionShown ? <SessionControls live={controls.live} start={controls.start} /> : null}
				{off.has("goal") ? null : (
					<IconButton
						label={t(goal.held ? "chat.showGoal" : "chat.setGoal")}
						active={goal.expanded}
						aria-expanded={goal.held ? goal.expanded : undefined}
						onClick={goal.toggle}
						data-testid="open-goal"
					>
						<Target size={16} />
					</IconButton>
				)}
				{off.has("loaded") ? null : (
					<IconButton label={t("loaded.title")} onClick={onLoaded} data-testid="open-loaded">
						<Layers size={16} />
					</IconButton>
				)}
				{panelToggle}
				{off.has("session") ? guard : null}
				{menu ? (
					<HeaderMenu
						folded={off}
						usage={usage}
						controls={controls}
						onRename={onRename}
						onExport={onExport}
						onGoal={goal.open}
						hasGoal={goal.held}
						onLoaded={onLoaded}
						isolation={
							isolation && off.has("isolation") ? (
								<Suspense fallback={null}>
									<HeaderIsolation live={isolation} inMenu />
								</Suspense>
							) : null
						}
						status={statusInMenu ? status : null}
					/>
				) : null}
			</div>
		</header>
	);
}

/**
 * The images of a prompt entry as `prompt` takes them, for sending the prompt again (Edit, Regenerate).
 * Loaded before anything is branched, so a failure leaves the conversation as it was.
 */
async function attachmentsOf(entry: SessionEntry): Promise<PromptImage[]> {
	const m = messageOf(entry);
	if (!m) return [];
	let images: PromptImage[];
	try {
		images = await promptImages(m, blobBase64);
	} catch (e) {
		throw new Error(translate("chat.errImageLoad", { error: (e as Error).message }));
	}
	// The server drops a WebSocket message that is too large; say so instead of losing the connection.
	if (attachedBytes(images) > MAX_TOTAL_IMAGE_BYTES)
		throw new Error(translate("chat.errImagesTooLarge", { mb: MAX_TOTAL_IMAGE_BYTES / (1024 * 1024) }));
	return images;
}

/** Asked at the moment of an action, from the store: the render it was clicked in can be a state behind. */
function assertIdle(id: string): void {
	const s = useApp.getState();
	if (conversationBusy(s.lives[id], s.bash[id] ?? NO_BASH)) throw new Error(translate("chat.errBusyBranch"));
}

/**
 * Send an edited prompt. A command omp runs without the model (`agentInvoked: false`) streams nothing, so the entries it
 * wrote are fetched, as the composer's send does.
 */
async function promptAgain(id: string, text: string, images: PromptImage[]): Promise<void> {
	const r = await socket.rpc<{ agentInvoked?: boolean } | undefined>(id, { type: "prompt", message: text, images });
	if (r && r.agentInvoked === false && text.startsWith("/")) void refreshEntries(id);
}

/** No commands yet (the conversation has no omp running): one array, so that what is drawn from it can tell nothing changed. */
const NO_COMMANDS: SlashCommand[] = [];

/**
 * The conversation as it is kept as a branch beside it, and the process back on the conversation's own file at `entryId`
 * (a reply: after it; a prompt: just before it, as omp's `navigate_tree` moves): omp's fork of the whole session makes the
 * copy and moves the process there, `switch_session` brings it back, `navigate_tree` moves its leaf.
 */
async function keepAsBranchAndGoTo(id: string, entryId: string): Promise<void> {
	const main = useApp.getState().lives[id]?.info.sessionFile;
	if (!main) throw new Error(translate("chat.errNoFileYet"));
	const forked = await socket.act<{ cancelled?: boolean }>(id, { type: "fork" });
	if (forked?.cancelled) throw new Error(translate("chat.errForkCancelled"));
	await socket.act(id, { type: "switch_session", sessionPath: main });
	await socket.act(id, { type: "navigate_tree", entryId });
}

/**
 * Text (and pictures, and attached text files) put back in the composer: what a branch that was made, a prompt that was
 * refused and a queue withdrawn by Stop would lose. The files' blocks leave the text and come back as attachments.
 */
function toDraft(text: string, images: PromptImage[]): ComposerDraft {
	const { typed, files } = userParts(text);
	return {
		text: typed,
		images: images.map((img) => ({ ...img, name: "image", id: randomId() })),
		files: files.map(({ name, bytes, text }) => ({ type: "text", name, bytes, text, id: randomId() })),
		nonce: Date.now(),
	};
}

export function ChatView({ file, liveId: liveIdProp, initialLeaf, focus, focusAt, reading }: Props) {
	const t = useT();
	const setView = useApp((s) => s.setView);
	const toast = useApp((s) => s.toast);
	const meta = useApp((s) => s.meta);
	const sessions = useApp((s) => s.sessions);
	const panelOpen = useApp((s) => s.panelOpen);
	const swipeMount = useApp((s) => s.swipeMount);
	const set = useApp((s) => s.set);
	const archived = useApp((s) => s.archived);
	// The process of the conversation on screen: the one named, else the one running its file. Only its own changes
	// redraw this view: a frame of another conversation's process is none of its business.
	const live: LiveState | undefined = useApp(
		(s) =>
			(liveIdProp ? s.lives[liveIdProp] : undefined) ??
			(file ? Object.values(s.lives).find((l) => !l.info.exited && l.info.sessionFile === file) : undefined),
	);
	const liveId = live && !live.info.exited ? live.info.liveId : null;
	const currentFile = live?.info.sessionFile ?? file;
	// What commands printed here: the process's list while this page has one for it, else what this browser kept of the file.
	const noLive = live === undefined;
	const savedNotes = useMemo(() => (noLive ? loadCommandNotes(currentFile) : []), [noLive, currentFile]);
	const commandNotes = live?.commandOutput ?? savedNotes;
	const [attempt, setAttempt] = useState(0);
	// The branch leaf being viewed, scoped to the file it belongs to (resets when the file changes).
	const [pinned, setPinned] = useState<{ file: string | null; leaf: string } | null>(
		initialLeaf ? { file, leaf: initialLeaf } : null,
	);
	const viewLeaf = pinned && pinned.file === currentFile ? pinned.leaf : null;
	const setViewLeaf = useCallback(
		(leaf: string | null) => setPinned(leaf ? { file: currentFile, leaf } : null),
		[currentFile],
	);
	const [busy, setBusy] = useState(false);
	const [renaming, setRenaming] = useState<string | null>(null);
	const [goalOpen, setGoalOpen] = useState(false);
	const [goalMode, setGoalMode] = useState<"guided" | "direct">("guided");
	/** The goal whose details the bar shows (a goal omp holds is shown, not offered again: see `openGoal`). */
	const [expandedGoal, setExpandedGoal] = useState<string | null>(null);
	const heldGoalId = useRef<string | null>(null);
	const openGoal = useCallback((mode: "guided" | "direct" = "guided") => {
		if (heldGoalId.current) {
			setExpandedGoal(heldGoalId.current);
			return;
		}
		setGoalMode(mode);
		setGoalOpen(true);
	}, []);
	useGoalRequest(openGoal);
	const [draft, setDraft] = useState<ComposerDraft | null>(null);
	// What goes back to the composer: a Stop is answered once the turn is over, seconds later, and the person may have left
	// the conversation by then (this view is another one's then). It goes to the draft kept for this conversation instead,
	// in front of what was typed: there when they come back (see `lib/drafts.ts`).
	const mounted = useRef(true);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);
	const draftKey = useRef<string | null | undefined>(null);
	draftKey.current = currentFile ?? liveIdProp;
	const giveBack = useCallback((back: ComposerDraft) => {
		if (mounted.current) setDraft(back);
		else if (draftKey.current)
			prependDraft(draftKey.current, { text: back.text, images: back.images ?? [], files: back.files });
	}, []);
	const summary = sessions.find((s) => s.file === currentFile);
	const isArchived = currentFile !== null && archived.includes(currentFile);
	// What the status line under the composer has put elsewhere for want of room (`ChatStatus`): the header shows it then.
	const [statusFolds, setStatusFolds] = useState<readonly StatusFold[]>([]);
	const onStatusFolds = useCallback(
		(folds: StatusFold[]) => setStatusFolds((was) => (was.join() === folds.join() ? was : folds)),
		[],
	);
	// A file, or a file's change, open large over this column (`BigView`): the panel opens it, and it is kept for this
	// conversation alone — the key the panel's tree is kept under (see `store/big.ts`).
	const chatKey = currentFile ?? liveId ?? "";
	const big = useBig((s) => (s.chatKey === chatKey ? s.target : null));
	// The Markdown editor, kept for this conversation as the large view is (see `store/md-editor.ts`), and what a path in its
	// messages (or a Markdown file of its folder) opens it with.
	const mdPath = useMdEditor((s) => (s.target?.chatKey === chatKey ? s.target.path : null));
	const folderScope = useMemo(() => ({ live: liveId, file: currentFile }), [liveId, currentFile]);
	const cwd = live?.info.cwd ?? summary?.cwd;
	const mdOpen = useMemo(() => ({ scope: folderScope, chatKey, base: "", cwd }), [folderScope, chatKey, cwd]);
	// What an earlier prompt being edited completes from: omp's commands, and the folder for `@file`.
	const liveCommands = live?.commands;
	const completionSource = useMemo(() => ({ commands: liveCommands ?? NO_COMMANDS, cwd }), [liveCommands, cwd]);

	// Load the lineage family when the file changes, or a conversation of the family does (a branch is written or removed,
	// another omp process appends to one): not for a write anywhere else, nor to the live file, whose entries arrive here.
	// And not for a file omp has named but not written yet (a new chat before its first assistant message): the server
	// answers 404, so the page waits until the session list holds the file, which changes `familyKey`.
	const fromLive = Boolean(live?.info.sessionFile) && live?.info.sessionFile === currentFile;
	const sessionsLoaded = useApp((s) => s.sessionsLoaded);
	const unwritten = useMemo(
		() => currentFile !== null && unwrittenOwnFile(sessions, sessionsLoaded, currentFile, fromLive),
		[sessions, sessionsLoaded, currentFile, fromLive],
	);
	const familyKey = useMemo(
		() => (currentFile ? familySignature(sessions, currentFile, fromLive ? currentFile : null) : ""),
		[sessions, currentFile, fromLive],
	);
	// The history: the end of the conversation's path, and the pages above or below it as the reader goes there (see
	// `store/history.ts`). A conversation opens on its end; the entry a search hit or Back names opens its window instead.
	// The family is asked for again when a conversation of it changed or joined it (`familyKey`), and when Retry says so.
	const { following, atEnd: atBottom, setAtEnd: setAtBottom, pin, scrolled, settle } = useFollowEnd();
	const [focusId, setFocusId] = useState(focus ?? null);
	const hist = useHistory({
		file: currentFile,
		readingHistory: !atBottom || !!focusId,
		leaf: viewLeaf,
		at: focus ?? null,
		resume: reading?.anchor?.segment ?? null,
		unwritten,
		missingOk: fromLive,
		refetchKey: sessionsLoaded ? familyKey : null,
		attempt,
		process: live?.entries,
	});
	const restore = reading ?? hist.reading;
	const readOnly = hist.unsynced;
	const family = hist.members;
	const loadError = hist.error;
	// A window opened around an entry on another branch than the file's last: that branch is the one on screen.
	const adopted = hist.adopted;
	useEffect(() => {
		if (adopted) setViewLeaf(adopted);
	}, [adopted, setViewLeaf]);
	// The URL named the file through a symlink: continue under omp's canonical path.
	useEffect(() => {
		if (hist.canonical && currentFile && hist.canonical !== currentFile && !liveId)
			setView({ kind: "chat", file: hist.canonical, liveId: null }, { replace: true });
	}, [hist.canonical, currentFile, liveId, setView]);

	// What "Guard dangerous commands" decided about this conversation's calls (and its branches'), so that the cards of calls
	// decided before this page opened it show their verdict; the decisions that come while it is open arrive on the socket.
	// They are asked for by transcript file, which is all a decision names: no transcript is read for it.
	const guardRefused = useApp((s) => s.meta !== null && !ownerPage(s.meta));
	useEffect(() => {
		loadGuardDecisions(currentFile, guardRefused);
		for (const member of family ?? []) loadGuardDecisions(member.file, guardRefused);
	}, [family, currentFile, guardRefused]);
	// No reviewer could be reached in this conversation: the strip that says so is drawn here, and in none that it is not about.
	const guardHomes = useMemo(
		() => [
			...new Set([currentFile, ...(family ?? []).map((m) => m.file)].flatMap((f) => (f ? [conversationOf(f)] : []))),
		],
		[family, currentFile],
	);
	const guardUnavailable = useGuard((s) => guardHomes.some((h) => h in s.unavailable));

	// The family goes on from where it was as the live file grows (see `FamilyBuilder`), and so do the paths drawn from it.
	const familyBuilder = useMemo(() => new FamilyBuilder(), []);
	const fam = useMemo(
		() =>
			familyBuilder.update(
				family ?? NO_FAMILY,
				live?.info.sessionFile ?? null,
				live?.entries ?? NO_ENTRIES,
				hist.extras,
			),
		[familyBuilder, family, live?.info.sessionFile, live?.entries, hist.extras],
	);
	const savedHead = currentFile ? (fam.headOf.get(currentFile) ?? null) : null;
	// A reconnect can send an older suffix than the saved window. FamilyBuilder kept the saved
	// descendant in that case. A process deliberately viewing a different leaf still owns its branch.
	const savedAhead = savedHead && savedHead === hist.held?.head && live?.leafId === live?.entries.at(-1)?.id;
	const headLeaf = savedAhead ? savedHead : (live?.leafId ?? savedHead);
	// What is shown ends at the leaf asked for, or the file's last entry; a stretch that stops short of it (the window around
	// a search hit) ends where it does; a leaf that is not held yet (another branch is on its way) leaves the old one.
	const wanted = viewLeaf ?? headLeaf;
	const leaf = hist.later ? hist.shown : wanted && fam.idx.byId.has(wanted) ? wanted : (hist.shown ?? wanted);
	const atHead = !hist.later && (!viewLeaf || viewLeaf === headLeaf) && leaf === headLeaf;
	const pathTracker = useMemo(() => new PathTracker(), []);
	const path = useMemo(() => pathTracker.path(fam.idx, leaf), [pathTracker, fam, leaf]);
	// What the entries above the stretch leave, for what is read from the whole path (the goal, the model, the providers).
	const above: PathAbove = hist.held?.above ?? NO_ABOVE;
	const carried = useMemo(() => new Carried(), []);
	const wholePath = useMemo(() => carried.derive(above.carry, path), [carried, above.carry, path]);
	// What the controls show of the conversation (the goal, the model, the thinking level) is what the path ends with: a stretch
	// that stops short of its leaf says so by what the server says the path leaves (`end`), not by its own last entries.
	const endCarry = hist.later ? (hist.held?.end?.carry ?? null) : null;
	// The running omp's goal, none included: a transcript read short of its end (a window, a stretch) can still show a goal omp
	// completed or dropped since, which nothing could then drop. Before omp runs here (a goal set in the terminal), the one the
	// transcript leaves.
	const fromFile = useMemo(() => savedGoal(endCarry ?? wholePath), [endCarry, wholePath]);
	const goalHere = liveId ? (live?.goal ?? null) : fromFile;
	const goalOpenNow = goalHeld(goalHere);
	// Where a goal exists the Goal control shows it (the bar, opened in place) instead of offering to create one.
	heldGoalId.current = goalOpenNow && goalHere ? goalHere.id : null;
	const goalExpanded = Boolean(goalHere && goalOpenNow && goalHere.id === expandedGoal);
	const toggleGoal = () => {
		if (goalHere && goalOpenNow) setExpandedGoal(goalExpanded ? null : goalHere.id);
		else openGoal();
	};
	const toolResults = fam.toolResults;
	// What the chip's figures are added to: the process's entries when this page has any, else the stretch's (the history asks
	// for the figures of the whole file until they join these, `useHistory`).
	const fileEntries = hist.figureEntries;
	// What the server adds the whole file up to, when the page holds only a part of it: the cost, the time worked, the models.
	// A stretch that stops short of the end is inside them, and so is added nothing (see `figuresOf`).
	const held = hist.held;
	const figures = useMemo(() => (held ? figuresOf(held, fileEntries) : null), [held, fileEntries]);
	// Everything the conversation used: its own requests, its subagents' and its advisors' (`totals.main` / `.subagents` / `.advisor`).
	const totals = useConversationTotals(currentFile, live, fileEntries, figures);
	// Until the figures of the whole file have arrived (or when they could not be had) the chip adds up what the page holds, and says so.
	const partial = Boolean(held && needsStats(held) && !figures);
	const usage: Usage = useMemo(() => (partial ? { ...totals.usage, partial } : totals.usage), [totals.usage, partial]);
	const streaming = Boolean(live?.streaming);
	// What waits for the end of the turn behind a queued compact is the server's (see `LiveInfo.compactQueued`), and is shown with omp's own queue.
	const queue = useMemo(
		() => withHeldFollowUps(live?.queue, live?.info.compactQueued),
		[live?.queue, live?.info.compactQueued],
	);
	// A queued compact ended (see `LiveInfo.compactEnded`): the compaction is in the transcript now, and this page says how it went.
	// What it finds when it mounts, or when it moves to another conversation, ended before it looked and is not said again.
	// It is read from the process shown, ended too: one that ends on its own gives back what was held behind its compact (#398).
	const compactEnded = live?.info.compactEnded;
	const shownLiveId = live?.info.liveId ?? null;
	const endedSeen = useRef<{ liveId: string | null; at: number | undefined } | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `compactEnded` is read through its `at`.
	useEffect(() => {
		const at = compactEnded?.at;
		const seen = endedSeen.current;
		endedSeen.current = { liveId: shownLiveId, at };
		if (!shownLiveId || !compactEnded || seen?.liveId !== shownLiveId || seen.at === at) return;
		if (liveId) {
			void refreshEntries(liveId);
			void refreshState(liveId);
		}
		void import("../lib/queued-compact.ts").then((m) =>
			m.noteQueuedCompactEnd(compactEnded, toast, (text, images) => giveBack(toDraft(text, images))),
		);
	}, [shownLiveId, liveId, compactEnded?.at, toast, giveBack]);
	// A tool approval waits: a message typed now denies it, and the composer says so before the user sends one.
	const approvalPending = Boolean(live?.uiRequests.some(isApproval));
	/** Any request omp waits on: it is on the screen above the composer, which is what the bottom block makes room for. */
	const asking = Boolean(live?.uiRequests.length);
	const overlay = live?.overlay ?? NO_OVERLAY;

	// The one answer to "does this conversation hold a goal": the header's control, the ⋯ menu's row and the command
	// palette's entry read it, so they cannot offer a goal omp would refuse (see `store/shown-goal.ts`). It is
	// published for the conversation on screen, and taken back when the page leaves it.
	const goalKey = conversationKey(currentFile, live);
	useEffect(() => {
		showGoal(goalHere, goalKey);
		return () => clearGoal(goalKey);
	}, [goalHere, goalKey]);

	// ------------------------------------------------------------------ actions

	const [modelPrompt, setModelPrompt] = useState<{ reason: string; resolve: (model: string | null) => void } | null>(
		null,
	);
	const [folderPrompt, setFolderPrompt] = useState<{
		reason: string;
		start: string;
		resolve: (folder: string | null) => void;
	} | null>(null);
	const deadCwd = live?.info.cwd;
	/** Start omp from the conversation's saved file, and show the conversation on the process that resumed it. */
	const resumeLive = useCallback(async (): Promise<string> => {
		if (!currentFile) throw new Error(translate("chat.errNoSession"));
		// The exited process's cwd lets the server start over if its session file was never written.
		let target: OpenTarget & { kind: "resume" } = { kind: "resume", sessionFile: currentFile, cwd: deadCwd };
		let id: string | undefined;
		while (id === undefined) {
			try {
				id = await openLive(target);
			} catch (e) {
				const message = (e as Error).message;
				// The folder the conversation ran in is gone: omp's tools would run wherever it is started, so ask where.
				if (
					e instanceof ReplyError &&
					(e.code === "sessionFolderGone" || e.code === "sessionFolderUnknown") &&
					target.folder === undefined
				) {
					const choice = Promise.withResolvers<string | null>();
					setFolderPrompt({ reason: errorText(e), start: String(e.params?.nearest ?? ""), resolve: choice.resolve });
					const folder = await choice.promise;
					setFolderPrompt(null);
					if (!folder) throw new Error(translate("chat.errResumeCancelled"));
					target = { ...target, folder };
				} else if (/Could not restore model/i.test(message) && target.model === undefined) {
					// omp refuses to resume when the saved model can't be restored; let the user pick another.
					const choice = Promise.withResolvers<string | null>();
					setModelPrompt({ reason: message.replace(/^.*?error:\s*/i, ""), resolve: choice.resolve });
					const model = await choice.promise;
					setModelPrompt(null);
					if (!model) throw new Error(translate("chat.errResumeCancelled"));
					target = { ...target, model };
				} else throw e;
			}
		}
		const file = useApp.getState().lives[id]?.info.sessionFile ?? currentFile;
		// Resuming can take seconds; if the user moved on meanwhile, don't pull them back.
		const now = useApp.getState().view;
		const stillHere =
			now.kind === "chat" &&
			((now.file !== null && now.file === currentFile) || (liveIdProp !== null && now.liveId === liveIdProp));
		if (stillHere) setView({ kind: "chat", file, liveId: id });
		return id;
	}, [liveIdProp, currentFile, deadCwd, setView]);
	const ensureLive = useCallback(async (): Promise<string> => liveId ?? (await resumeLive()), [liveId, resumeLive]);

	/**
	 * Open the conversation again, now that its omp has ended: the same file is resumed in a new process, which is
	 * what sending a message would do anyway, but said outright (#472). A failure is a toast, not a dead button.
	 */
	const reopen = useCallback(async (): Promise<void> => {
		try {
			await resumeLive();
		} catch (e) {
			// The failure is told here, where it can be read; it is not raised again, so that the page has no
			// unhandled rejection besides the toast (#516).
			toast("error", translate("chat.endedReopenFailed", { error: (e as Error).message }));
		}
	}, [resumeLive, toast]);

	/** Run an action with the busy state; errors become a toast. Resolves to whether it succeeded. */
	const run = useCallback(
		async (label: string, fn: () => Promise<void>): Promise<boolean> => {
			setBusy(true);
			try {
				await fn();
				return true;
			} catch (e) {
				if (e instanceof ReplyError && e.code === "send-unconfirmed") {
					toast("warning", e.message);
					return true; // In the outbox. Returning false would give the user a second copy to send.
				}
				if (e instanceof ReplyError && e.code === "send-cancelled") toast("info", e.message);
				else toast("error", translate("chat.runError", { label, error: (e as Error).message }));
				return false;
			} finally {
				setBusy(false);
			}
		},
		[toast],
	);

	/**
	 * Start this conversation's omp anew from its saved file, for what omp reads only at startup (its MCP servers).
	 * Only while it is idle: the server refuses otherwise, and nothing is cut off. Resolves to whether it restarted.
	 */
	const restartOmp = useCallback(async (): Promise<boolean> => {
		if (!liveId) return false;
		return run(translate("chat.errRestart"), async () => {
			await controls.endIfIdle(liveId);
			await resumeLive();
		});
	}, [liveId, run, resumeLive]);

	/**
	 * Start omp for a click on a control (the pickers, the session settings, the Ask tab) where none runs: one start at a
	 * time, so a double click, or two controls clicked in a row, share it. Resolves to the process's id, or null when it
	 * did not start (the toast says why) or the user declined to choose another model for it.
	 */
	const starting = useRef<Promise<string | null> | null>(null);
	const startLive = useCallback((): Promise<string | null> => {
		starting.current ??= (async () => {
			let id: string | null = null;
			await run(translate("chat.errResume"), async () => {
				id = await ensureLive();
			});
			return id;
		})().finally(() => {
			starting.current = null;
		});
		return starting.current;
	}, [run, ensureLive]);
	// What a conversation without a running omp shows in its controls: what its transcript and the server leave.
	const headTracker = useMemo(() => new PathTracker(), []);
	const headCarried = useMemo(() => new Carried(), []);
	const headEndCarry = viewLeaf && viewLeaf !== headLeaf ? (hist.held?.headEnd?.carry ?? null) : null;
	const headPath = useMemo(() => {
		const carry = headEndCarry ?? endCarry;
		if (carry) return carry;
		if (headLeaf === leaf || !headLeaf || !fam.idx.byId.has(headLeaf)) return wholePath;
		return headCarried.derive(above.carry, headTracker.path(fam.idx, headLeaf));
	}, [headTracker, headCarried, fam, headLeaf, leaf, wholePath, above.carry, endCarry, headEndCarry]);
	const saved = useMemo(() => savedSettings(headPath), [headPath]);
	// A saved conversation's model is its provider and id: its name comes from the catalog, so the picker reads the same
	// before and after omp starts. The catalog is only asked for when there is a name to find.
	const needsName = !live?.state?.model && saved.model !== undefined && !saved.model.name;
	const catalog = useModelCatalog(needsName);
	const savedNamed = useMemo(() => (saved.model ? namedFrom(saved.model, catalog) : undefined), [saved.model, catalog]);
	const shownModel = live?.state?.model ?? savedNamed;
	const thinking = selectedThinking(live, saved.thinking, useStartConfig(live));
	const savedApproval = useSavedApproval(currentFile, !liveId);
	/** The controls that need omp can be used: omp runs, or can be started from the conversation's file. */
	const canAct = Boolean(liveId || currentFile);
	const retryCommands = liveId && live?.commandLoad === "failed" ? () => readCommands(liveId, true) : undefined;
	const loadCommands = !liveId && currentFile ? startLive : retryCommands;

	/** Make the process's leaf match what the user is looking at before continuing. */
	const alignLeaf = useCallback(
		async (id: string) => {
			if (!viewLeaf || viewLeaf === headLeaf) return;
			const lastMsg = [...path].reverse().find((e) => e.type === "message");
			if (lastMsg) await socket.rpc(id, { type: "fork", entryId: lastMsg.id });
			setViewLeaf(null);
		},
		[viewLeaf, headLeaf, path, setViewLeaf],
	);

	const bash = useApp((s) => (liveId ? (s.bash[liveId] ?? NO_BASH) : NO_BASH));
	const bashRunning = bash.length > 0;
	// A subagent that works keeps the conversation busy after the turn that started it is over (a wait for a provider's usage
	// limit lasts for hours): Stop ends it too, so it is offered for it.
	const subagentsWorking = useMemo(
		() => Object.values(live?.subagents ?? {}).some((s) => isWorking(s.status)),
		[live?.subagents],
	);
	const paused = Boolean(live?.info.pausedAt);
	// Pausing takes the Pause button away and puts the banner up, so focus goes to Resume; resuming goes back to the composer.
	const resumeButton = useRef<HTMLButtonElement>(null);
	const composer = useRef<ComposerHandle>(null);
	usePausedFocus(liveId, paused, resumeButton, composer);
	const chatBottom = useChatBottom();
	const scroller = useRef<HTMLDivElement>(null);
	const transcript = useRef<TranscriptHandle>(null);
	const returning = useRef<AbortController | null>(null);
	const [jump, setJump] = useState<"idle" | "loading" | "ready" | "error">("idle");
	const cancelReturn = useCallback(() => {
		returning.current?.abort();
		returning.current = null;
		setJump("idle");
	}, []);
	const browse = useCallback(() => {
		cancelReturn();
		setAtBottom(false);
	}, [cancelReturn, setAtBottom]);
	// A destination change retires a pending jump even when the view component survives (a fork).
	// biome-ignore lint/correctness/useExhaustiveDependencies: destination identity is the cancellation boundary.
	useLayoutEffect(() => {
		cancelReturn();
		return () => returning.current?.abort();
	}, [currentFile, viewLeaf, cancelReturn]);
	const showLatest = hist.showLatest;
	const needsTail = hist.later;
	/** Sending is independent of fetching. Pin only after the actual end is reachable in a committed render. */
	const pinToBottom = useCallback(() => {
		if (returning.current) return;
		setFocusId(null);
		if (!needsTail) {
			// Supersede an outstanding search or walk to the start even while the old end is visible.
			void showLatest();
			transcript.current?.showLatest();
			setJump("ready");
			return;
		}
		const request = new AbortController();
		returning.current = request;
		setJump("loading");
		void showLatest(request.signal).then((ok) => {
			if (request.signal.aborted || returning.current !== request) return;
			returning.current = null;
			if (!ok) {
				setJump("error");
				return;
			}
			transcript.current?.showLatest();
			setJump("ready");
		});
	}, [needsTail, showLatest]);
	const send = useCallback(
		async (text: string, images: ImageAttachment[], mode: SendMode): Promise<boolean> => {
			// The message and the reply that follow it belong on screen, however far up the reader was.
			pinToBottom();
			// The composer gets its draft back when this resolves false.
			return run(translate("chat.errSend"), async () => {
				const id = await ensureLive();
				unarchiveOnSend(useApp.getState().lives[id]?.info.sessionFile);
				// Sending to a paused conversation continues it first.
				if (useApp.getState().lives[id]?.info.pausedAt) await setPaused(id, false);
				// A !command always runs as a command, whatever the mode: omp would send it to the model as text otherwise.
				// With pictures or attached text files it is a message (omp's bash takes neither).
				const withFiles = hasTextFiles(text);
				if (text.startsWith("!") && !images.length && !withFiles) {
					await alignLeaf(id);
					// Runs in the background: the composer stays usable and Stop cancels it. `!!` keeps it out of the context.
					runBash(id, text);
					return;
				}
				const imgs = images.map(({ type, data, mimeType }) => ({ type, data, mimeType }));
				// omp holds a message behind an open tool approval and the turn stalls, so the approval is denied once the
				// message is on its way, as the terminal does. The denial comes after the send: a send that failed was no
				// message, and denying then would be a denial the user never asked for.
				// A slash command is not that message: omp runs it at once and the approval stays.
				const denies = mode !== "normal" && !isCommand(text, imgs.length > 0 || withFiles, live?.commands ?? []);
				if (mode === "steer") await socket.rpc(id, { type: "steer", message: text, images: imgs });
				else if (mode === "followUp")
					await socket.rpc(id, { type: "prompt", message: text, images: imgs, streamingBehavior: "followUp" });
				else {
					await alignLeaf(id);
					// To follow up: omp starts a turn with it while it is idle, and queues it behind a turn another page started a
					// moment before, which a prompt that says nothing of queueing is refused for (#394).
					const r = await socket.rpc<{ agentInvoked?: boolean } | undefined>(id, {
						type: "prompt",
						message: text,
						images: imgs,
						streamingBehavior: "followUp",
					});
					if (r && r.agentInvoked === false && text.startsWith("/")) void refreshEntries(id);
				}
				if (denies) denyPendingApprovals(id);
			});
		},
		[ensureLive, alignLeaf, run, pinToBottom, live?.commands],
	);

	// Stop was pressed and the conversation has not stopped yet (see `stopAll`): for which conversation, and for the page.
	const stoppingFor = useRef<string | null>(null);
	const [stopping, setStopping] = useState(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: another conversation is another Stop.
	useEffect(() => {
		stoppingFor.current = null;
		setStopping(false);
	}, [liveId]);

	/** Stop like the TUI's Esc: withdraw queued input into the composer, then abort (no turn starts from the old queue). */
	const stop = useCallback(
		async (id: string) => {
			// What the page shows as queued: if omp has to be ended, what it held of it goes with it, and is put back from here.
			const queued = useApp.getState().lives[id]?.queue;
			try {
				const r = await stopTurn((command) => socket.stop(id, command));
				// A press that joined a Stop another page ran is told how it went, not what came back of the queue: that page puts it in
				// its message box, and two boxes would hold the same text.
				// What the server held behind a queued compact comes back with the rest (`r.followUp`): after a Stop that had to end omp too.
				const items: Withdrawn[] = r?.joined
					? []
					: r?.ended
						? [
								...[...(queued?.steering.slice(queued.liveSteered ?? 0) ?? []), ...(queued?.followUp ?? [])].map(
									(text) => ({ text }),
								),
								...(r.followUp ?? []),
							]
						: [...(r?.steering ?? []), ...(r?.followUp ?? [])];
				if (!items.length) return;
				giveBack(
					toDraft(
						items.map((w) => w.text).join("\n\n"),
						items.flatMap((w) => w.images ?? []),
					),
				);
				if (r?.truncated) toast("warning", translate("chat.toastQueueTruncated"));
			} catch (e) {
				toast("error", translate("chat.errStop", { error: (e as Error).message }));
			}
		},
		[toast, giveBack],
	);

	/**
	 * Edit a queued message. omp has no edit command: the message is withdrawn (with its images) and the new text queued
	 * again as the same kind, so it goes to the end of that queue. Already delivered, it is left alone. Whenever the edit
	 * does not end up in the queue (omp had taken the message, or withdrawing or queueing it failed), the edited text comes
	 * back in the composer rather than being lost.
	 */
	const editQueued = useCallback(
		async (text: string, queue: "steering" | "followUp", next: string) => {
			if (!liveId) return;
			let taken: { removed?: boolean; images?: PromptImage[]; imagesDropped?: boolean } | undefined;
			try {
				taken = await socket.act(liveId, { type: "remove_queued_message", message: text, queue });
			} catch (e) {
				toast("error", translate("chat.errQueueEdit", { error: (e as Error).message }));
				giveBack(toDraft(next, []));
				return;
			}
			if (!taken?.removed) {
				toast("info", translate("chat.queueEditGone"));
				giveBack(toDraft(next, []));
				return;
			}
			const images = taken.images ?? [];
			try {
				await socket.act(liveId, {
					type: "prompt",
					message: next,
					...(images.length ? { images } : {}),
					streamingBehavior: queue === "steering" ? "steer" : "followUp",
				});
			} catch (e) {
				if (e instanceof ReplyError && e.code === "send-unconfirmed") {
					toast("warning", e.message);
					return;
				}
				if (e instanceof ReplyError && e.code === "send-cancelled") toast("info", e.message);
				else toast("error", translate("chat.errQueueEdit", { error: (e as Error).message }));
				giveBack(toDraft(next, images));
				return;
			}
			if (taken.imagesDropped) toast("warning", translate("chat.queueEditImagesDropped"));
		},
		[liveId, toast, giveBack],
	);

	/**
	 * Stop whatever is running. A paused conversation has to run again to take the abort, so the resume goes out first
	 * and the abort right behind it, without waiting for the reply: little of what was frozen runs in between. The server
	 * carries the stop through (`Live.stop`): it answers when the conversation has stopped, or when omp did not stop in
	 * time and its process was ended. Until then another press is the same press: nothing more is sent.
	 */
	const stopAll = useCallback(() => {
		if (!liveId || stoppingFor.current === liveId) return;
		stoppingFor.current = liveId;
		setStopping(true);
		if (paused)
			void setPaused(liveId, false).catch((e) => toast("error", translate("chat.errPause", { error: e.message })));
		const stopping = bashRunning
			? abortBash(liveId).catch((e) => toast("error", translate("chat.errStop", { error: (e as Error).message })))
			: stop(liveId);
		void stopping.finally(() => {
			if (stoppingFor.current !== liveId) return;
			stoppingFor.current = null;
			setStopping(false);
		});
	}, [liveId, paused, bashRunning, stop, toast]);

	// Esc asks before it stops the reply (`useStopConfirm`): the first one shows the question, a second within a few
	// seconds stops. It works wherever focus is, as the Stop button's tip says (the composer, and the banner of a paused
	// conversation, call `escapeStop` themselves). It is not for a text field, nor while a dialog, menu, list or the
	// sidebar's selection is open: that is what the key closes first (omp's request card is none of those). The Stop button stops at once.
	const running = Boolean(liveId) && (streaming || bashRunning);
	const confirmStop = useStopConfirm(running, liveId, stopAll);
	const pressStop = confirmStop.press;
	const escapeStop = useCallback(() => {
		// An overlay opened this very moment takes this Escape, before it has registered as the top layer (#605).
		if (dismissOverlays()) return;
		const inPrompt = Boolean(document.activeElement?.closest("[data-stop-confirm]"));
		pressStop();
		// The question's own buttons go with it: focus goes back to the message box rather than to nowhere.
		if (inPrompt) composer.current?.focus();
	}, [pressStop]);
	useEffect(() => {
		if (!running || readOnly) return;
		const onKey = (e: KeyboardEvent) => {
			if (!matches("stop", e) || e.defaultPrevented || e.repeat) return;
			if (typingInField(e.target)) return;
			// A dialog, menu or list takes Esc to close itself. The card in which omp asks for an approval or an answer is a
			// `role="dialog"` too, but it is no overlay: it closes with its choices, and it is the moment the person most wants to
			// stop the reply (#278).
			if (
				document.querySelector(
					'[role="dialog"]:not([data-testid="ui-request"]), [role="alertdialog"], [role="menu"], [role="listbox"], [data-testid="selection-bar"]',
				)
			)
				return;
			e.preventDefault();
			escapeStop();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [running, escapeStop, readOnly]);

	const navigateTo = useCallback(
		(dest: { file: string; leaf: string }) => {
			if (dest.file === currentFile) {
				setViewLeaf(dest.leaf === headLeaf ? null : dest.leaf);
			} else {
				const existing = liveFor(dest.file);
				const head = fam.headOf.get(dest.file);
				setView({
					kind: "chat",
					file: dest.file,
					liveId: existing?.info.liveId ?? null,
					leaf: head === dest.leaf ? undefined : dest.leaf,
				});
			}
		},
		[currentFile, headLeaf, fam, setView, setViewLeaf],
	);

	// Retry belongs to the failure that ends the latest branch, while nothing else is going on.
	// A stretch that stops short of the path's end does not hold the failure that ends it: the end of the stretch is none.
	const midPath = hist.later || Boolean(viewLeaf && viewLeaf !== headLeaf);
	const retryEntryId = midPath ? null : retryableTail(path);
	const retryWaiting = live?.retry?.phase === "waiting";
	const retry = useMemo(
		() =>
			retryEntryId && !streaming && !bashRunning && !retryWaiting
				? { entryId: retryEntryId, run: () => void send("/retry", [], "normal") }
				: undefined,
		[retryEntryId, streaming, bashRunning, retryWaiting, send],
	);
	// A conversation that ends in tool calls nobody answered (omp was killed while they ran) has nothing for `/retry` to
	// redo; a message goes on from there, so what is offered is Continue.
	const resumeEntryId = midPath
		? null
		: interruptedTail(path, fam.toolResults, live && !live.info.exited ? live.tools : undefined);
	// While the page does not know whether a process runs the conversation (it is loaded, and connecting, or asking the
	// server), a call nobody answered may be one that is being run: it is not shown as stopped until the page knows, or
	// has waited long enough (`FIND_MS`) (#598).
	const finding = useApp((s) => Boolean(currentFile && s.finding[currentFile]));
	const maybeRunning = !live && finding && resumeEntryId !== null;
	const resume = useMemo(
		() =>
			resumeEntryId && !streaming && !maybeRunning && !bashRunning && !retryWaiting
				? { entryId: resumeEntryId, run: () => void send("continue", [], "normal") }
				: undefined,
		[resumeEntryId, streaming, maybeRunning, bashRunning, retryWaiting, send],
	);
	/** What was sent in this conversation, for Up and Down in the composer (a message's attached files are not recalled). */
	const history = useMemo(() => recallable(joinPrompts(above.prompts, promptsOf(path))), [above.prompts, path]);

	// While omp replies or runs a command, a prompt cannot be sent again: Edit, Regenerate and Branch are not offered.
	const working = conversationBusy(live, bash);

	// What the actions use of the render they run in is read when one is clicked: the actions stay one object, so no row
	// on screen is drawn again because an entry was added (the path, the family and the callbacks are new then).
	const used = { fam, currentFile, ensureLive, path, run, toast, navigateTo, setViewLeaf };
	const latest = useRef(used);
	latest.current = used;
	const actions: MessageActions = useMemo(
		() => ({
			edit: working
				? undefined
				: (entry, text) => {
						const { fam, currentFile, ensureLive, run, setViewLeaf } = latest.current;
						void run(translate("chat.errEdit"), async () => {
							let images: PromptImage[] = [];
							try {
								const owner = destinationFor(fam, entry.id, currentFile)?.file ?? currentFile;
								if (owner !== currentFile) throw new Error(translate("chat.errOpenBranch"));
								images = await attachmentsOf(entry);
								const id = await ensureLive();
								await continueConversation(id);
								assertIdle(id);
								await socket.rpc(id, { type: "branch", entryId: entry.id });
								setViewLeaf(null);
								await promptAgain(id, text, images);
							} catch (e) {
								// The edit exists nowhere else: it goes back to the composer instead of vanishing with the error.
								giveBack(toDraft(text, images));
								throw e;
							}
						});
					},
			regenerate: working
				? undefined
				: (entry) => {
						const { ensureLive, path, run, setViewLeaf } = latest.current;
						void run(translate("chat.errRegenerate"), async () => {
							const i = path.findIndex((e) => e.id === entry.id);
							const user = [...path.slice(0, i)].reverse().find((e) => roleOf(e) === "user");
							if (!user) throw new Error(translate("chat.errNoPrompt"));
							const m = messageOf(user);
							const text = m ? textOf(m) : "";
							const images = await attachmentsOf(user);
							let branched = false;
							try {
								const id = await ensureLive();
								// Sending the prompt again continues a paused conversation, as sending does.
								await continueConversation(id);
								assertIdle(id);
								await socket.rpc(id, { type: "branch", entryId: user.id });
								branched = true;
								setViewLeaf(null);
								await socket.rpc(id, { type: "prompt", message: text, images });
							} catch (e) {
								// Once branched, the conversation on screen is a new file without this prompt: the prompt goes back to the composer.
								if (branched) giveBack(toDraft(text, images));
								throw e;
							}
						});
					},
			fork: working
				? undefined
				: (entry) => {
						const { ensureLive, run, setViewLeaf, toast } = latest.current;
						void run(translate("chat.errBranch"), async () => {
							const id = await ensureLive();
							assertIdle(id);
							await socket.act(id, { type: "fork", entryId: entry.id });
							setViewLeaf(null);
							toast("success", translate("chat.toastBranched"));
						});
					},
			continueFrom: working
				? undefined
				: (entry) => {
						const { ensureLive, run, setViewLeaf, toast } = latest.current;
						void run(translate("chat.errContinueHere"), async () => {
							const id = await ensureLive();
							assertIdle(id);
							await keepAsBranchAndGoTo(id, entry.id);
							setViewLeaf(null);
							await refreshEntries(id);
							toast("success", translate("chat.toastContinuedHere"));
						});
					},
			editHere: working
				? undefined
				: (entry, text) => {
						const { fam, currentFile, ensureLive, run, setViewLeaf } = latest.current;
						void run(translate("chat.errEdit"), async () => {
							let images: PromptImage[] = [];
							try {
								const owner = destinationFor(fam, entry.id, currentFile)?.file ?? currentFile;
								if (owner !== currentFile) throw new Error(translate("chat.errOpenBranch"));
								images = await attachmentsOf(entry);
								const id = await ensureLive();
								await continueConversation(id);
								assertIdle(id);
								// A move to a prompt goes to just before it: the edit is sent where the prompt was, as another version of it.
								await keepAsBranchAndGoTo(id, entry.id);
								setViewLeaf(null);
								await promptAgain(id, text, images);
							} catch (e) {
								// The edit exists nowhere else: it goes back to the composer instead of vanishing with the error.
								giveBack(toDraft(text, images));
								throw e;
							}
						});
					},
			switchSibling: (_from, to) => {
				const { fam, currentFile, navigateTo } = latest.current;
				const dest = destinationFor(fam, to.id, currentFile);
				if (dest) navigateTo(dest);
			},
			openSubagent: (toolCallId) => openAgentForToolCall(toolCallId, [...latest.current.fam.idx.byId.values()]),
			retry,
			resume,
			paused,
		}),
		[working, retry, resume, paused, giveBack],
	);

	// ------------------------------------------------------------------ scrolling

	const scrolledFor = useRef<string | null | undefined>(undefined);
	/** Where Back puts the reader, until the transcript has been drawn once. */
	const resuming = useRef(restore?.anchor ?? null);
	// Returning, restoring and following are mutually exclusive. The measured list handles all subsequent
	// height corrections above a reader; neither ResizeObserver nor a delayed network answer owns intent.
	useLayoutEffect(() => {
		const el = scroller.current;
		const shown = transcript.current;
		if (!el || !shown || (!path.length && !overlay.length)) return;
		const fresh = scrolledFor.current !== currentFile;
		scrolledFor.current = currentFile;
		const back = resuming.current;
		resuming.current = null;
		if (jump === "ready") {
			if (!shown.endShown()) {
				shown.showLatest();
				return;
			}
			// The following range mounts the actual last rows. Wait for that commit:
			// pinning against estimates can land several rows short in WebKit.
			if (!atBottom) {
				setAtBottom(true);
				return;
			}
			setJump("idle");
			pin(el);
			return;
		}
		if (jump !== "idle") return;
		if (fresh && back && placeAnchor(el, back)) {
			setAtBottom(false);
			return;
		}
		if (focusId || !shown.endShown()) {
			if (following.current) setAtBottom(false);
			return;
		}
		// ResizeObserver handles later size changes. An unrelated render between a
		// wheel event and its scroll event must never overwrite the reader's movement.
		if (fresh) {
			setAtBottom(true);
			pin(el);
		}
	});
	const lastSeen = useRef(headLeaf);
	if ((atBottom && atHead) || !lastSeen.current) lastSeen.current = headLeaf;
	const latestLabel =
		jump === "loading"
			? t("chat.latestLoading")
			: jump === "error"
				? t("chat.latestRetry")
				: !viewLeaf && streaming
					? t("chat.latestStreaming")
					: !viewLeaf && headLeaf && lastSeen.current && lastSeen.current !== headLeaf
						? t("chat.latestNew")
						: null;
	// The layout around the transcript changes with what is going on (the line under the message box is two lines of
	// disclaimer on a phone, one of "Working…" while a message is on its way), and the browser cuts the view's position
	// back each time the view gets taller: noted after every render, while the layout is that, so that the scroll event a
	// frame later is not taken for the reader going up when the layout is the old one again (see `settledPlace`).
	useLayoutEffect(() => {
		if (scroller.current) settle(scroller.current);
	});
	// Capture the reading and the stretch in the same layout, before navigation replaces either.
	useLayoutEffect(
		() =>
			registerReader(() => {
				const el = scroller.current;
				const shown = transcript.current;
				if (!el || !shown || !el.firstElementChild?.childElementCount) return null;
				const atEnd = following.current && shown.endShown();
				const place = { window: shown.window(), anchor: atEnd ? null : readAnchor(el) };
				if (inRemoteShell() && held && held.file === currentFile && held.asked === viewLeaf) rememberVisit(held, place);
				return place;
			}),
		[following, held, currentFile, viewLeaf],
	);

	// Reveal a focused entry (from search): show its branch, then scroll to it and flash it.
	const focusHistory = hist.focus;
	// The same hit picked again names the same entry: `focusAt` is what tells a new request from the old one.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `focusAt` is the trigger.
	useEffect(() => {
		if (focus) {
			browse();
			setFocusId(focus);
		}
	}, [focus, focusAt, browse]);
	/** The entry that is flashing and when it stops: asked for again, it flashes for a fresh 2.5 s. */
	const flash = useRef<{ el: HTMLElement; timer: number } | null>(null);
	/** The entry whose window is on its way: the page asks for it once. */
	const focusing = useRef<string | null>(null);
	useLayoutEffect(() => {
		if (focusing.current !== focusId) focusing.current = null;
	}, [focusId]);
	useEffect(() => {
		if (!focusId || !family) return;
		if (!fam.idx.byId.has(focusId)) {
			// A hit among the history the page does not hold: the window around it takes the place of what is held.
			if (focusing.current === focusId) return;
			focusing.current = focusId;
			void focusHistory(focusId).then((where) => {
				if (focusing.current !== focusId) return;
				focusing.current = null;
				// No window, or one that does not hold the entry either: there is nothing more to ask for.
				if (!where?.holds) setFocusId(null);
				else setViewLeaf(where.leaf === viewLeaf || where.leaf !== where.head ? where.leaf : null);
			});
			return;
		}
		if (!path.some((e) => e.id === focusId)) {
			const dest = destinationFor(fam, focusId, currentFile);
			if (dest?.file === currentFile) setViewLeaf(dest.leaf === headLeaf ? null : dest.leaf);
			else if (dest) setView({ kind: "chat", file: dest.file, liveId: null, leaf: dest.leaf, focus: focusId });
			return;
		}
		let release = 0;
		const raf = requestAnimationFrame(() => {
			const el = scroller.current?.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(focusId)}"]`);
			if (!el) return;
			el.scrollIntoView({ block: "center" });
			// The scroll event that says so comes after the re-render below, which would stick to the bottom again.
			setAtBottom(false);
			if (flash.current) {
				clearTimeout(flash.current.timer);
				delete flash.current.el.dataset.focused;
			}
			el.dataset.focused = "true";
			flash.current = {
				el,
				timer: window.setTimeout(() => {
					delete el.dataset.focused;
					flash.current = null;
				}, 2500),
			};
			// The virtual range catches up on the scroll event. Keep the highlighted node
			// mounted until then so it is not replaced between scrollIntoView and paint.
			release = requestAnimationFrame(() => setFocusId(null));
		});
		return () => {
			cancelAnimationFrame(raf);
			cancelAnimationFrame(release);
		};
	}, [focusId, family, fam, path, currentFile, headLeaf, focusHistory, viewLeaf, setViewLeaf, setView, setAtBottom]);

	// ------------------------------------------------------------------ render

	const title =
		live?.state?.sessionName ||
		summary?.title ||
		summary?.preview ||
		(currentFile ? t("chat.untitledSession") : t("chat.newConversation"));
	// The tab's title names the folder's repository (see `tabTitle`), as git reports it to the status line.
	const repoName = useGit((s) => (cwd ? s.byCwd[cwd]?.git?.repo : undefined)) ?? null;
	useEffect(() => {
		useShownRepo.setState({ repo: repoName });
		return () => useShownRepo.setState({ repo: null });
	}, [repoName]);

	const ready = !currentFile || family !== null;
	// The scroller's size and its content's change without a render (a picture decodes, a long draft makes the composer
	// taller and the transcript shorter): while the reader is at the end, the end stays in view.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `ready` is the trigger — the scroller exists once it is true.
	useEffect(() => {
		const el = scroller.current;
		const content = el?.firstElementChild;
		if (!el || !content) return;
		const keepEnd = new ResizeObserver(() => {
			if (following.current && transcript.current?.endShown()) pin(el);
		});
		keepEnd.observe(el);
		keepEnd.observe(content);
		return () => keepEnd.disconnect();
	}, [ready, pin, following]);
	const retryLoad = () => setAttempt((n) => n + 1);
	const loadErrorBox = !loadError ? null : hist.gone ? (
		<LoadError title={t("chat.goneTitle")} error={t("chat.goneHint")} />
	) : (
		<LoadError title={t("chat.loadErrorTitle")} error={loadError} onRetry={retryLoad} />
	);
	const exportHtml = () => {
		if (currentFile) void downloadExport(currentFile).catch((e) => toast("error", e.message));
	};
	// Long titles and paths end in an ellipsis; hovering shows them in full.
	// The status line under the composer shows the folder while it has room for it, so the header names the folder's
	// repository then and the path is not said twice. A folder outside git has no repository, and a line that has put the
	// folder out for want of room has no other place for the path: the header shows the path then.
	const repoInHeader = !statusFolds.includes("cwd") && repoName !== null;
	const titleBlock = (rename: boolean, floor?: number) => (
		<div className="min-w-0 flex-1">
			<div className="flex items-center gap-2">
				<h1 className="truncate text-sm font-semibold" data-testid="chat-title" title={title} data-fit-min={floor}>
					{title}
				</h1>
				<ModeBadge info={live?.info} />
				{live?.planMode && !live.exited ? <PlanBadge /> : null}
				<IsolatedBadge info={live?.info} />
				{rename ? (
					<IconButton label={t("common.rename")} size="xs" onClick={() => setRenaming(title)}>
						<Pencil size={12} />
					</IconButton>
				) : null}
			</div>
			{cwd || isArchived ? (
				<div className="flex min-w-0 items-center gap-1.5 text-xs text-faint">
					{isArchived && currentFile ? <ArchivedMark file={currentFile} /> : null}
					{cwd ? (
						// Like the folder on the status line, it is the way to another folder (`ChangeFolderDialog`); not while a turn runs.
						<button
							type="button"
							className="flex min-w-0 items-center gap-1.5 rounded-sm hover:text-fg disabled:hover:text-inherit pointer-coarse:min-h-6"
							title={t("shell.changeFolderStatus", { folder: cwd })}
							disabled={streaming || readOnly}
							onClick={() => askChangeFolder({ file: currentFile, liveId, cwd })}
							data-testid="chat-cwd-change"
						>
							{repoInHeader ? (
								<FolderGit2 size={11} className="shrink-0" aria-hidden />
							) : (
								<FolderOpen size={11} className="shrink-0" aria-hidden />
							)}
							{repoInHeader ? (
								<span className="truncate" data-testid="chat-cwd" data-repo="">
									{repoName}
								</span>
							) : (
								<PathTail path={shortPath(cwd, meta?.home)} data-testid="chat-cwd" />
							)}
						</button>
					) : null}
				</div>
			) : null}
		</div>
	);
	const panelToggle = (
		<IconButton
			label={t("chat.toggleSidePanel")}
			active={panelOpen}
			onClick={() => set({ panelOpen: !panelOpen })}
			data-testid="toggle-panel"
		>
			<PanelRight size={16} />
		</IconButton>
	);
	// A conversation spends the quota of every provider it has used, not only its current model's; a saved one has no
	// running omp, so its transcript says which. One on a local server spends only that server's.
	const currentProvider = live?.state?.model?.provider;
	const local = runsLocal(live?.info);
	// A page that holds only the end of the conversation reads the providers of the rest from the session list.
	const olderProviders = useMemo(
		() => (hist.earlier ? [...new Set((summary?.models ?? []).map((m) => m.split("/")[0]))] : NO_PROVIDERS),
		[hist.earlier, summary?.models],
	);
	// What its subagents and advisors spent, from their own transcripts (the guard's reviewer is in the conversation's).
	const ownFile = fam.files.find((f) => f.file === currentFile);
	const helperProviders = useMemo(() => {
		const seen = new Set<string>();
		for (const t of [...(ownFile?.subagents ?? []), ...(ownFile?.advisors ?? [])])
			for (const p of t.providers ?? []) seen.add(p);
		return [...seen];
	}, [ownFile?.subagents, ownFile?.advisors]);
	const quotaProviders = useMemo(
		() => providersUsed(wholePath, currentProvider, local, olderProviders, helperProviders),
		[wholePath, currentProvider, local, olderProviders, helperProviders],
	);
	// The header shows the provider's remaining quota, not the context share: the composer already shows the context
	// (#454). The conversation's own model gets a meter and the window's reset; the other providers it has used get
	// their figure alone, so a mixed conversation still fits. Where the header is short of room it says less (`QuotaForm`).
	const ownQuota = currentProvider !== undefined && quotaProviders.includes(currentProvider);
	const quota = (form: QuotaForm) =>
		quotaProviders.length ? (
			<div className="flex shrink-0 items-center gap-2 whitespace-nowrap" data-testid="quota-pills">
				{quotaProviders.map((p) => {
					const own = p === currentProvider;
					return (
						<Quota
							key={p}
							provider={p}
							active={own && (streaming || bashRunning)}
							variant={own && form === "full" ? "bar" : "pill"}
							model={own ? live?.state?.model?.id : null}
							showName={quotaProviders.length > 1 && form === "full"}
							terse={quotaProviders.length > 1 && form === "terse"}
							file={currentFile}
						/>
					);
				})}
			</div>
		) : null;
	// The guard's switch, for a conversation whose process has a guard (`LiveInfo.guard`); its place is held while its
	// chunk loads (see `ChatHeader`, which holds it while no process runs too).
	const guardToggle =
		liveId && live?.info.guard ? (
			<Suspense fallback={<span aria-hidden className="h-8 w-8 shrink-0" data-testid="guard-toggle-slot" />}>
				<GuardToggle liveId={liveId} />
			</Suspense>
		) : null;

	// Until the transcript is here there is a spinner, or the reason it failed with a Retry. The cost, Export, Goal
	// and the composer would only act on a conversation that is not on screen yet, so they wait too.
	if (!ready) {
		return (
			<div className="relative flex h-full min-w-0 flex-1">
				<div className="flex h-full min-w-0 flex-1 flex-col">
					<header className="flex h-13 shrink-0 items-center gap-2 border-b border-border px-4">
						{titleBlock(false)}
					</header>
					<div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
						{loadErrorBox ? (
							loadErrorBox
						) : (
							<div className="flex justify-center py-10" data-testid="chat-loading">
								<Spinner />
							</div>
						)}
					</div>
				</div>
			</div>
		);
	}

	return (
		<MdOpenContext.Provider value={mdOpen}>
			<div className="relative flex h-full min-w-0 flex-1">
				{/* The large view covers this column, not the panel: the file it shows is opened from the panel, which stays usable. */}
				<div className="relative flex min-w-0 flex-1">
					<div className={cx("flex h-full min-w-0 flex-1 flex-col", big && "invisible")}>
						{readOnly ? (
							<header className="flex h-13 shrink-0 items-center gap-3 border-b border-border px-4">
								{titleBlock(false)}
								<span className="text-xs text-warning" role="status" data-testid="history-unsynced">
									{t("chat.remoteUnsynced")}
								</span>
								<button type="button" className="text-xs underline" onClick={retryLoad}>
									{t("common.retry")}
								</button>
							</header>
						) : (
							<ChatHeader
								title={titleBlock}
								quota={quota}
								quotaForms={{ short: ownQuota || quotaProviders.length > 1, terse: quotaProviders.length > 1 }}
								usage={usage}
								onRename={currentFile ? () => setRenaming(title) : undefined}
								onExport={currentFile ? exportHtml : undefined}
								controls={canAct ? { live, start: startLive } : undefined}
								guard={guardToggle}
								isolation={
									canAct && live && !live.info.exited && meta?.capabilities?.isolatedEnvironment ? live : undefined
								}
								goal={{ held: goalOpenNow, expanded: goalExpanded, toggle: toggleGoal, open: () => openGoal() }}
								onLoaded={openLoaded}
								panelToggle={panelToggle}
								status={<StatusMenuRows live={live} entries={fileEntries} stats={figures} folds={statusFolds} />}
								statusInMenu={statusFolds.includes("time") || statusFolds.includes("goal")}
								holds={JSON.stringify([
									title,
									repoInHeader ? repoName : cwd,
									isArchived,
									live?.planMode,
									live?.info.mode,
								])}
							/>
						)}
						{meta?.remote || inRemoteShell() ? <DownloadStrip chatKey={chatKey} /> : null}
						{guardUnavailable ? (
							<Suspense fallback={null}>
								<GuardNotice homes={guardHomes} />
							</Suspense>
						) : null}
						{cwd && meta?.settingsHelpFolder === cwd ? (
							<Suspense fallback={null}>
								<SettingsHelpBar liveId={live?.info.liveId ?? null} />
							</Suspense>
						) : null}
						{liveId && live?.info.ungated ? (
							<Suspense fallback={null}>
								<GuardUngated liveId={liveId} kind={live.info.ungated} onReopen={currentFile ? reopen : null} />
							</Suspense>
						) : null}

						{/* On a phone the button below is a strip under the transcript, not a button over it: the text it floated on was unreadable. */}
						<div className="relative min-h-0 flex-1 max-sm:flex max-sm:flex-col">
							<div
								ref={scroller}
								className="h-full overflow-y-auto max-sm:h-auto max-sm:min-h-0 max-sm:flex-1"
								data-testid="transcript"
								// Whether the reader follows the end: a finished turn folds under a reader who does (see `AgentTurnBlock`).
								data-following={atBottom}
								onScroll={(e) => {
									// The end is where the reader follows it from: not the bottom of a window that stops short of it.
									scrolled(e.currentTarget, transcript.current?.endShown() !== false);
								}}
							>
								<CompletionContext.Provider value={completionSource}>
									<Transcript
										ref={transcript}
										scroller={scroller}
										path={path}
										idx={fam.idx}
										toolResults={toolResults}
										live={atHead ? live : undefined}
										streaming={atHead && (streaming || maybeRunning)}
										actions={readOnly ? READ_ONLY_ACTIONS : actions}
										focusId={focusId}
										restoreId={resuming.current?.segment ?? null}
										following={atBottom && !resuming.current && !focusId}
										onBrowse={browse}
										cancelReturn={cancelReturn}
										hasFile={Boolean(currentFile)}
										commandNotes={commandNotes}
										onReopen={currentFile && !readOnly ? reopen : null}
										restore={restore?.window}
										history={hist}
										before={
											<>
												{loadErrorBox}
												{viewLeaf && viewLeaf !== headLeaf ? (
													<div className="rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-xs text-fg">
														{t("chat.viewingEarlier")}{" "}
														<button type="button" className="underline" onClick={() => setViewLeaf(null)}>
															{t("chat.backToLatest")}
														</button>
													</div>
												) : null}
											</>
										}
									/>
								</CompletionContext.Provider>
							</div>
							{!atBottom || jump === "loading" || jump === "error" ? (
								<button
									type="button"
									aria-label={t("chat.scrollToBottom")}
									aria-busy={jump === "loading"}
									disabled={jump === "loading"}
									className={cx(
										"absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center justify-center gap-1.5 rounded-full border border-border bg-surface p-2 text-xs text-muted shadow-lg hover:text-fg max-sm:static max-sm:h-9 max-sm:w-full max-sm:shrink-0 max-sm:translate-x-0 max-sm:rounded-none max-sm:border-x-0 max-sm:border-b-0 max-sm:p-0 max-sm:shadow-none",
										latestLabel && "px-3 text-fg",
										jump === "error" && "text-danger",
									)}
									onClick={pinToBottom}
								>
									{jump === "loading" ? <Spinner size={16} /> : <ArrowDown size={16} />}
									<span aria-live="polite" className={latestLabel ? undefined : "sm:hidden"}>
										{latestLabel ?? t("chat.scrollToBottom")}
									</span>
								</button>
							) : null}
							{/* Live animations: a burst over the end of the transcript when a turn or a goal ends well. */}
							{live ? (
								<LiveCelebration
									liveId={live.info.liveId}
									streaming={live.streaming}
									continuing={live.continuing}
									goalId={live.goal?.id ?? null}
									goalStatus={live.goal?.status ?? null}
									well={endedWell(live)}
								/>
							) : null}
						</div>

						{/*
						 * The bottom block never takes more than the window gives it, nor more than the keyboard leaves of it (`--vvh`,
						 * see `useChatBottom`). The transcript gives way first; past that the jobs list and a tool approval do, each
						 * scrolling inside itself, so that the approval's choices and the composer stay on the screen. In a short window
						 * (`data-short`) a waiting request keeps only itself and the message box (index.css), and with no keyboard
						 * the request comes first: the block scrolls to the message box.
						 */}
						<div
							ref={chatBottom}
							inert={readOnly}
							className="flex max-h-[var(--vvh,none)] min-h-0 flex-col px-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 [&[data-keyboard]]:pb-2 [&[data-short]:not([data-keyboard])]:overflow-y-auto [&[data-short]:not([data-keyboard])]:overscroll-contain"
							data-chat-bottom
							data-asking={asking || undefined}
						>
							<div className="mx-auto flex min-h-0 w-full max-w-3xl flex-col">
								{goalHere && goalOpenNow ? (
									<GoalBar
										liveId={liveId}
										goal={goalHere}
										working={streaming}
										waiting={goalWait(live)}
										expanded={goalExpanded}
										onExpandedChange={(open) => setExpandedGoal(open ? goalHere.id : null)}
										ensureLive={ensureLive}
									/>
								) : null}
								{live ? <TodoStrip live={live} /> : null}
								{live && liveId && guidedGoalActive(live) && !pendingProposal(live) ? (
									<GuidedGoalBar live={live} />
								) : null}
								{live ? <UIRequests live={live} /> : null}
								{live ? <JobsBlock live={live} /> : null}
								<GoalDialog
									open={goalOpen}
									onOpenChange={setGoalOpen}
									initialMode={goalMode}
									onGuided={async (rough) => {
										const ok = await run(translate("chat.errGoal"), async () => {
											const id = await ensureLive();
											const target = useApp.getState().lives[id];
											if (goalOpenNow || goalHeld(target?.goal)) throw new Error(translate("panel.goalActive"));
											// One interview at a time: a second would only confuse the model and leave the bar showing the first.
											if (guidedGoalActive(target)) throw new Error(translate("panel.guidedActive"));
											// Starting the interview is sending a message: it wakes an archived or paused conversation too.
											unarchiveOnSend(target?.info.sessionFile);
											if (target?.info.pausedAt) await setPaused(id, false);
											await alignLeaf(id);
											await startGuidedGoal(id, rough, { queue: Boolean(target?.streaming) });
										});
										if (ok) setGoalOpen(false);
										return ok;
									}}
									onCreate={async (objective, budget) => {
										const ok = await run(translate("chat.errGoal"), async () => {
											const id = await ensureLive();
											// omp refuses a second goal (`A goal is already active`) with a message about a goal the page may not show.
											if (goalOpenNow || goalHeld(useApp.getState().lives[id]?.goal))
												throw new Error(translate("panel.goalActive"));
											await createGoal(id, objective, budget);
										});
										if (ok) setGoalOpen(false);
										return ok;
									}}
								/>
								{live && Object.keys(live.statuses).length ? (
									<div className="mb-1.5 flex flex-wrap gap-3 text-xs text-faint">
										{Object.entries(live.statuses).map(([k, v]) => (
											<span key={k}>{v}</span>
										))}
									</div>
								) : null}
								{live ? <RetryStatus live={live} /> : null}
								{/* `data-keep`: Stop and Resume stay while a request waits in a short window (index.css). */}
								{liveId ? (
									<div data-keep>
										<PendingCommands liveId={liveId} onStop={stopAll} />
									</div>
								) : null}
								{liveId && live?.info.pausedAt ? (
									<div data-keep>
										<PausedBanner
											since={live.info.pausedAt}
											commands={bash.map((r) => r.command)}
											resumeRef={resumeButton}
											onStop={stopAll}
											onStopKey={escapeStop}
											onResume={() =>
												void setPaused(liveId, false).catch((e) =>
													toast("error", translate("chat.errPause", { error: e.message })),
												)
											}
										/>
									</div>
								) : null}
								{stopping ? (
									<div data-keep>
										<StoppingNote />
									</div>
								) : null}
								{/* The question the first Esc asks; `data-keep`: it stays while a request waits in a short window (index.css). */}
								<div data-keep>
									<StopConfirm
										armed={confirmStop.armed}
										onStop={() => {
											confirmStop.cancel();
											stopAll();
										}}
										onCancel={confirmStop.cancel}
										returnFocus={composer}
									/>
								</div>
								{/* `data-keep`: in a short window the block keeps the message box (index.css), unless a field of the request has the keyboard. */}
								<div data-keep data-composer>
									<Composer
										ref={composer}
										history={history}
										draftKey={currentFile ?? liveIdProp}
										commands={liveId && live ? live.commands : NO_COMMANDS}
										commandLoad={liveId ? live?.commandLoad : busy ? "loading" : undefined}
										onLoadCommands={loadCommands}
										onLoaded={openLoaded}
										cwd={cwd}
										predictLive={liveId}
										uploadScope={liveId || currentFile ? { live: liveId, file: currentFile } : null}
										streaming={streaming || bashRunning}
										paused={Boolean(live?.info.pausedAt)}
										approvalPending={approvalPending}
										retryWait={live?.retry?.phase === "waiting" && !live.retry.resumed}
										onPause={
											liveId
												? () =>
														void setPaused(liveId, true).catch((e) =>
															toast("error", translate("chat.errPause", { error: e.message })),
														)
												: undefined
										}
										disabled={busy || readOnly}
										queue={queue}
										onSend={send}
										draft={draft}
										onAbort={stopAll}
										stoppable={subagentsWorking}
										stopping={stopping}
										onStopKey={escapeStop}
										onRemoveQueued={(text, queue) =>
											liveId &&
											void socket
												.act(liveId, { type: "remove_queued_message", message: text, queue })
												.catch((e) => toast("error", e.message))
										}
										onPromoteQueued={(text) =>
											liveId &&
											void socket
												.act(liveId, { type: "promote_queued_message", message: text })
												// A message sent now is a message like any other: omp holds it behind an open tool approval, so
												// the approval is denied once the message is on its way.
												.then(() => denyPendingApprovals(liveId))
												.catch((e) => toast("error", e.message))
										}
										onEditQueued={liveId ? editQueued : undefined}
										footer={({ typing }) =>
											liveId || currentFile ? (
												<>
													<PresetPicker
														liveId={liveId}
														folder={cwd}
														file={currentFile}
														saved={saved}
														start={startLive}
													/>
													<ModelPicker liveId={liveId} current={shownModel} start={startLive} />
													{/* Where they do not fit on the row with their names these are behind "⋯" (C1): the model, permission mode, unattended mode and Attach stay in the row. */}
													<ComposerMore>
														<ThinkingPicker
															liveId={liveId}
															level={thinking.selected}
															resolved={thinking.resolved}
															current={shownModel}
															start={startLive}
														/>
														{/* A message sent while omp asks for an approval denies it: no one-tap send then, the approval is answered first (and a phone's row of controls keeps its room for the choices). */}
														{approvalPending ? null : (
															<Suspense fallback={null}>
																<QuickPromptMenu
																	liveId={liveId}
																	streaming={streaming}
																	onSend={send}
																	ensureLive={ensureLive}
																	hidden={typing}
																/>
															</Suspense>
														)}
													</ComposerMore>
													<ApprovalPicker liveId={liveId} saved={savedApproval} start={startLive} />
													<Suspense fallback={null}>
														<UnattendedToggle liveId={liveId} file={currentFile} start={startLive} />
													</Suspense>
												</>
											) : null
										}
									/>
								</div>
								<ChatStatus
									live={live}
									entries={fileEntries}
									stats={figures}
									cwd={cwd}
									file={currentFile}
									cost={{ main: totals.main.cost, subagents: totals.subagents.cost, advisor: totals.advisor.cost }}
									agentsRunning={totals.subagents.running}
									savedThinking={saved.thinking}
									onFolds={onStatusFolds}
								/>
								{/* The disclaimer and "Working…" are left out on a phone: the stop button and the reply's own progress say it is working, and the two lines are the conversation's. */}
								<p className="mt-1.5 text-center text-xs text-faint max-sm:hidden">
									{busy ? t("chat.working") : t("chat.disclaimer")}
								</p>
							</div>
						</div>
						<LoadedDialog live={live} file={currentFile} onRestart={restartOmp} />
						<ResumeModelDialog prompt={modelPrompt} />
						<ResumeFolderDialog prompt={folderPrompt} />
						<Modal open={renaming !== null} onOpenChange={(o) => !o && setRenaming(null)} title={t("chat.renameTitle")}>
							<form
								onSubmit={(e) => {
									e.preventDefault();
									const name = renaming?.trim();
									setRenaming(null);
									if (name && currentFile) {
										// A running omp renames its own conversation; without one the server does it through a short-lived one.
										const renamed = liveId
											? socket.act(liveId, { type: "set_session_name", name })
											: sessionActions.rename(currentFile, name);
										void renamed
											// set_session_name emits no frames: refresh the header's state ourselves.
											.then(() =>
												Promise.all([liveId ? refreshState(liveId, true) : null, useApp.getState().loadSessions()]),
											)
											.catch((err) => toast("error", err.message));
									}
								}}
							>
								<input
									aria-label={t("chat.renameLabel")}
									className="w-full rounded-lg border border-border bg-bg-soft px-3 py-2 text-sm outline-none focus:border-faint"
									value={renaming ?? ""}
									onChange={(e) => setRenaming(e.target.value)}
									// biome-ignore lint/a11y/noAutofocus: dialog primary field
									autoFocus
								/>
								<div className="mt-3 flex justify-end gap-2">
									<Button variant="ghost" onClick={() => setRenaming(null)}>
										{t("common.cancel")}
									</Button>
									<Button variant="primary" type="submit">
										{t("common.save")}
									</Button>
								</div>
							</form>
						</Modal>
					</div>
					{big ? (
						// The conversation's own column under it is hidden, not unmounted: its place, its draft and the panel stay.
						<ErrorBoundary
							resetKey={`${currentFile ?? ""}\u0000${big.kind}\u0000${big.path}`}
							fallback={(error) => (
								<div className="absolute inset-0 z-10 bg-bg">
									<ErrorScreen error={error} />
								</div>
							)}
						>
							<Suspense fallback={<BigFallback />}>
								<BigView scope={folderScope} target={big} onClose={closeBig} />
							</Suspense>
						</ErrorBoundary>
					) : null}
				</div>
				{!readOnly && (panelOpen || swipeMount === "panel") ? (
					<RightPanel
						live={live}
						file={currentFile}
						family={fam}
						entries={path}
						onClose={() => set({ panelOpen: false })}
						onNavigate={(f) => setView({ kind: "chat", file: f, liveId: liveFor(f)?.info.liveId ?? null })}
						start={startLive}
						figures={figures}
						totals={totals}
						dragged={!panelOpen}
					/>
				) : null}
				{mdPath !== null ? (
					// Over the whole window (a portal): a chunk that is gone shows the Reload screen in its place.
					<ErrorBoundary
						resetKey={`${chatKey}\u0000${mdPath}`}
						fallback={(error) => (
							<div className="fixed inset-0 z-40 bg-bg">
								<ErrorScreen error={error} />
							</div>
						)}
					>
						<Suspense
							fallback={
								<div className="fixed inset-0 z-40 flex items-center justify-center bg-bg" data-testid="md-fallback">
									<Spinner />
								</div>
							}
						>
							<MdEditor scope={folderScope} chatKey={chatKey} path={mdPath} />
						</Suspense>
					</ErrorBoundary>
				) : null}
			</div>
		</MdOpenContext.Provider>
	);
}
