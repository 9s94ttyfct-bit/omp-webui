// A Bun older than the one that runs omp-webui from source is refused first, by name (`bun-version.ts`).
import "./bun-floor.ts";
// `omp-webui-server --ompw-relay …` is a relay (see omp/relay.ts), not a server: it never gets past this import.
import "./omp/relay-main.ts";
import { timingSafeEqual } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readSync, realpathSync, statfsSync, statSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { type ApprovalMode, approvalModeNeeds, isApprovalMode } from "../shared/approval.ts";
import { factsOf, noticeLang, working } from "../shared/attention.ts";
import { chatProjectOfScope } from "../shared/chat-projects.ts";
import { CI_SCOPES } from "../shared/ci.ts";
import { compactAtOf } from "../shared/compact-at.ts";
import { type DeletePreviewAnswer, type TrashPick, trashPicksOf } from "../shared/delete-cleanup.ts";
import { type ErrorInfo, errorInfoOf } from "../shared/error-info.ts";
import { ISSUE_FILTERS } from "../shared/github.ts";
import {
	applyGuardOverridePatch,
	FOLLOW_GLOBAL_GUARD,
	GUARD_BYS,
	GUARD_OUTCOMES,
	type GuardConfig,
	GuardConfigError,
	parseGuardOverridePatch,
	reviewerSelectors,
} from "../shared/guard.ts";
import { GUARD_DEFAULTS, type GuardRules } from "../shared/guard-policy.ts";
import { isRecord } from "../shared/guards.ts";
import {
	GUIDANCE_MAX,
	guidanceProblemText,
	parseSessionGuidance,
	type SessionGuidance,
} from "../shared/model-guidance.ts";
import { isMode } from "../shared/offline.ts";
import { isDevicePref, PREF, pageSnapshot, perDevice, type StoreSnapshot } from "../shared/prefs.ts";
import { type ClientMessage, type LiveAttached, MAX_WS_MESSAGE_BYTES, type ServerMessage } from "../shared/protocol.ts";
import { PUSH_API } from "../shared/push.ts";
import { REMOTE_SHELL_OFF } from "../shared/remote.ts";
import { REMOTE_COPY_ROUTE } from "../shared/remote-copy.ts";
import { replyMessages } from "../shared/reply-parts.ts";
import { slimAnswer } from "../shared/slim.ts";
import { concurrencyOf } from "../shared/subagent-concurrency.ts";
import { answerMessage, cleanAnswer, instructionProblemText } from "../shared/unattended.ts";
import type { Conversations } from "../shared/update.ts";
import type { UploadFailure } from "../shared/upload.ts";
import { DEFAULT_USAGE_RANGE, isUsageRange } from "../shared/usage-range.ts";
import { Auth } from "./auth.ts";
import type { CefLink } from "./browser/cef.ts";
import { cdpPath, engineHere, LazyBrowser } from "./browser/lazy.ts";
import type { ProxyConnection } from "./browser/proxy.ts";
import type { ScreenClient } from "./browser/screen.ts";
import { ChatProjectError, ChatProjectStore } from "./chat-projects.ts";
import { ChatUploads } from "./chat-uploads.ts";
import { compressResponse, serveStatic } from "./compress.ts";
import { loadConfig } from "./config.ts";
import { guardAgainstStrayErrors } from "./crash-guard.ts";
import { contentSecurityPolicy, indexScriptHashes } from "./csp.ts";
import { buildRows, projectSubfolders, type RowPlan } from "./disk-space/rows.ts";
import { DiskSpace } from "./disk-space/scan.ts";
import { FamilyCache } from "./family.ts";
import { osUser, RepoVisibility } from "./feedback.ts";
import { LazyFolder, reserveFromEnv } from "./folder-lazy.ts";
import type { GhIssues } from "./gh-issues.ts";
import type { GhRuns } from "./gh-runs.ts";
import { LazyGit } from "./git-lazy.ts";
import { GuardLog, GuardSettings } from "./guard.ts";
import { BenchBusy, defaultPlaces, GuardBench } from "./guard-bench.ts";
import { ompReviewer } from "./guard-reviewer.ts";
import { parseViewRequest } from "./history-request.ts";
import { HostSampler, MIN_BACKGROUND_MS, MIN_LIVE_MS, paceFrom } from "./host.ts";
import { systemReader } from "./host-read.ts";
import {
	apiPorts,
	forgetServer,
	knownDataDirs,
	recordServer,
	runningServerPorts,
	stopStaleServer,
} from "./instance.ts";
import { ISOLATION_SUPPORTED, IsolationError, isolationState, setIsolated } from "./isolated-env.ts";
import { FINISH_WAIT_MS, heldByImport, type Live, LivePool, type Subscriber, stopKindOf } from "./live.ts";
import { LOGIN_START_PATH, LoginStart } from "./login-start.ts";
import {
	boundHosts,
	isServedHost,
	listenOnLoopback,
	loopbackRequiredByApp,
	needsLoopbackListener,
} from "./loopback-listener.ts";
import type { MemoryService } from "./memory/routes.ts";
import type { MigrateService } from "./migrate/service.ts";
import { sweepMigrateDir } from "./migrate/sweep.ts";
import { createModeApi, ModeService } from "./offline/index.ts";
import { readAdvisorDefault } from "./omp/advisor.ts";
import { ApprovalStore, sessionKey } from "./omp/approval.ts";
import { BtwForks, sweepForkDir } from "./omp/btw-fork.ts";
import { cliHelp, cliInventory, isCommandName, ompVersion, resetCliInventory } from "./omp/cli.ts";
import { configureCompactAt, readCompactDefaults } from "./omp/compact-at.ts";
import { CompactStepService } from "./omp/compact-step/service.ts";
import { ConfigRead } from "./omp/config-read.ts";
import { watchOmpConfig } from "./omp/config-watch.ts";
import { ompDirs } from "./omp/dirs.ts";
import { DocsToolService } from "./omp/docs-tool/install.ts";
import { gatePaths, installGate } from "./omp/gate/install.ts";
import { GATE_HANDLER_MS } from "./omp/gate/state.ts";
import type { GuidanceConflictCheck } from "./omp/guidance/conflict-check.ts";
import { liveGuidanceOf } from "./omp/guidance/hooks.ts";
import { GuidanceService } from "./omp/guidance/service.ts";
import { GuidanceStoreError } from "./omp/guidance/store.ts";
import { OmpLifecycle } from "./omp/lifecycle.ts";
import { collectLoaded, commandHasName } from "./omp/loaded.ts";
import { importLoginEnv } from "./omp/login-env.ts";
import { handleModelConfig } from "./omp/model-config.ts";
import { availableModels } from "./omp/models.ts";
import { autoResumeIn, writeOverlay } from "./omp/overlay.ts";
import type { PluginsDeps } from "./omp/plugins.ts";
import { QuotaFloorService } from "./omp/quota-floor/service.ts";
import { FloorError } from "./omp/quota-floor/store.ts";
import { RestartCoordinator } from "./omp/restart/coordinator.ts";
import { RestartService } from "./omp/restart/install.ts";
import { autoResumeFolder, resumedSessions } from "./omp/resumed.ts";
import { configureConcurrency, readConcurrencyDefault } from "./omp/subagent-concurrency.ts";
import { QuestionError } from "./omp/unattended/questions.ts";
import { UnattendedService } from "./omp/unattended/service.ts";
import { InstructionError } from "./omp/unattended/store.ts";
import { platform } from "./platform/index.ts";
import { PrefsError, UiPrefs } from "./prefs.ts";
import { PtyManager, terminalDir } from "./pty.ts";
import type { PushHub } from "./push/hub.ts";
import type { RemoteIdentity } from "./remote-auth.ts";
import { onAccessExpiry, remotePingMs } from "./remote-keepalive.ts";
import { LazyRemote } from "./remote-lazy.ts";
import type { RemoteFiles } from "./remote-run/files.ts";
import { RemoteRun, RemoteRunError } from "./remote-run/service.ts";
import { RemoteSignIns } from "./remote-run/sign-ins.ts";
import { SavedMacs, savedMacsPath } from "./saved-macs.ts";
import type { SemanticService } from "./semantic/service.ts";
import { fingerprint, SendReceipts } from "./send-receipts.ts";
import {
	ListPref,
	SessionActions,
	SessionBusyError,
	SessionOpenElsewhereError,
	type SessionTarget,
} from "./sessions/actions.ts";
import { type CleanupTarget, DeleteCleanup } from "./sessions/cleanup.ts";
import { protectedReason } from "./sessions/cleanup-rules.ts";
import { realOf, sizeOf } from "./sessions/cleanup-scan.ts";
import { SessionPins } from "./sessions/pins.ts";
import { SessionRoots } from "./sessions/roots.ts";
import { SessionStore } from "./sessions/store.ts";
import { SettingsCatalog } from "./settings-help/catalog.ts";
import { handleSettingsHelp } from "./settings-help/routes.ts";
import { SettingsHelp } from "./settings-help/service.ts";
import { NOTIFY_EVENTS_PATH, SHELL_EVENTS_PATH, ShellEvents } from "./shell-events.ts";
import { KeepAwake, SleepDetector, spawnCaffeinate, workingIds } from "./sleep.ts";
import { isOwnerPage, isOwnerRoute, isThisComputer } from "./this-computer.ts";
import { inlineTouchIcon } from "./touch-icon.ts";
import type { TransferEnv } from "./transfer-core.ts";
import type { AppUpdater, InstallTarget } from "./update/service.ts";
import { APP_VERSION } from "./version.ts";
import { WorkerDeadlineError } from "./worker-deadline.ts";
import { WsOutbox } from "./ws-out.ts";

/**
 * The commands that carry a message to a conversation's agent, or start its work: whoever sends one drives its turn (see
 * `Live.noteOrigin`). `goal` is one only as `create` and `resume` (a goal's turns run on by themselves), see `drivesTurn`.
 */
const DRIVING: Record<string, true> = {
	prompt: true,
	steer: true,
	follow_up: true,
	abort_and_prompt: true,
	steer_subagent: true,
};
const GOAL_DRIVING: Record<string, true> = { create: true, resume: true };

function drivesTurn(command: { type?: unknown; op?: unknown }): boolean {
	if (typeof command.type !== "string") return false;
	if (command.type === "goal") return typeof command.op === "string" && Object.hasOwn(GOAL_DRIVING, command.op);
	return Object.hasOwn(DRIVING, command.type);
}

/**
 * Why a message from a page may not start or steer this conversation's turn, or null when it may. `remote`: the page came in
 * through the tunnel or over the network, and then "Confirm risky commands from remote pages" asks about its risky calls; a
 * page on this computer takes the turn back (see `Live.noteOrigin`). `owner`: the page is the person's own (`isOwnerPage`);
 * one that holds only the token has its turn locked while shells are off for remote pages. The one rule for every message
 * a page sends, the composer's and an answer to a question of unattended mode (#646) alike: a message is a message.
 *
 * The guard is the gate's, which only a process that started with it has. One this server started without it (its own flags
 * rule the check out, or the check could not start) is not given a turn at all, for what it would run cannot be looked at.
 * One this server took over (`inherited`: it was started before, by an older version or by a server that is gone) is not
 * refused: that would strand every paused or waiting conversation after an update, and its turn would run unguarded
 * anyway; its page says so (`LiveInfo.ungated`). A locked turn is the exception: it is the gate's or nobody's.
 */
function turnRefusal(live: Live, remote: boolean, owner: boolean): string | null {
	if ((live.effectiveGuard()?.config ?? guardSettings.get()).mode !== "off" && live.ungated === "chosen")
		return "Guard dangerous commands is on for this conversation (Settings › Safety, or This session), but its omp started without the check that does it (its own flags rule the check out, or the check could not start). Open it again, and it will be covered, or turn the guard off in Settings › Safety (or in This session, for this conversation alone).";
	// Asking is the gate's, which only a process that started with it has: another is not given a remote page's turn.
	if (remote && remoteAuth.confirmRisky() && !live.gated)
		return "Confirm risky commands from remote pages is on, but this conversation's omp started without the check that does it (it was already running before this version, its own flags rule the check out, or the check could not start). Continue it on this computer, or open it again there, and it will be covered.";
	// So is the lock of a page that holds only the token while shells are off for such pages.
	if (!owner && !remoteAuth.remoteShell() && !live.gated)
		return "Shells are off for remote pages, and this conversation's omp started without the check that keeps such a page's turn from changing this computer's settings (it was already running before this version, its own flags rule the check out, or the check could not start). Continue it on this computer, or from a page signed in through Cloudflare Access.";
	// A word the gate may not have is not one a remote page's turn starts with.
	if (!live.noteOrigin(remote, owner) && (remote || !owner))
		return "Confirm risky commands from remote pages could not be told to this conversation's omp, so the message was not sent. Try again, or continue on this computer.";
	return null;
}

/**
 * The omp flags a new conversation of a page that holds only the token may be started with while shells are off for such
 * pages: models, thinking, the tools and helpers omp has, limits. None loads code, reads a file, changes where omp keeps
 * its data or writes one.
 */
const TOKEN_PAGE_FLAGS: ReadonlySet<string> = new Set([
	"--model",
	"--smol",
	"--slow",
	"--plan",
	"--models",
	"--thinking",
	"--service-tier",
	"--hide-thinking",
	"--external-thinking",
	"--advisor",
	"--prewalk",
	"--no-prewalk",
	"--prewalk-into",
	"--plan-yolo",
	"--plan-yolo-into",
	"--tools",
	"--no-tools",
	"--no-lsp",
	"--no-pty",
	"--no-judge",
	"--no-spotlight",
	"--offline",
	"--no-skills",
	"--skills",
	"--no-rules",
	"--no-context-files",
	"--no-title",
	"--no-session",
	"--max-time",
	"--warn-cost",
	"--max-cost",
]);

/**
 * The commands omp runs itself (`get_available_commands`, `source: "builtin"`) that a page that holds only the token may
 * send while shells are off for such pages, with the subcommands it may give (none listed: any). They show or tune this
 * conversation. Every other one runs a command, writes a file, installs code or reaches outside the conversation (`/mcp
 * add`, `/plugins`, `/marketplace install`, `/ssh add`, `/memory`, `/share`, `/commit`, `/move`, …), and omp runs a slash
 * command with no model and no tool call, so the gate never sees it (#213). Skills and `file` prompts are model prompts
 * (their turn is gated); `extension` and `custom` commands run code and are refused too.
 */
const TOKEN_PAGE_COMMANDS: ReadonlyMap<string, ReadonlySet<string> | null> = new Map<
	string,
	ReadonlySet<string> | null
>([
	["model", null],
	["switch", null],
	["fast", null],
	["slow", null],
	["effort", null],
	["extended-context", null],
	["skillful", null],
	["advisor", new Set(["on", "off", "status"])],
	["modelpreset", new Set(["list", "switch"])],
	["usage", null],
	["changelog", null],
	["tools", null],
	["context", null],
	["jobs", null],
	["dump", null],
	["dirs", null],
	["session", new Set(["info"])],
	["todo", new Set(["edit", "copy", "expand", "collapse", "append", "start", "done", "drop", "rm"])],
	["compact", null],
	["shake", null],
	["handoff", null],
	["fresh", null],
	["retry", null],
	["rename", null],
	["pin", null],
	["unpin", null],
	["force", null],
	["forget-approvals", null],
	// Legacy canonical commands only. Aliases of the newer `/reload` are owner-only.
	["reload-plugins", null],
	["refresh", null],
	["mcp", new Set(["list", "resources", "prompts", "notifications", "help"])],
	["plugins", new Set(["list"])],
	["marketplace", new Set(["list", "installed", "discover", "help"])],
	["ssh", new Set(["list", "help"])],
]);

/** The name and the first argument of a slash command at the start of `text`, or null when it is no command line. */
function slashLine(text: string): { name: string; sub: string } | null {
	const m = /^\s*\/(\S+)(?:\s+(\S+))?/.exec(text);
	return m ? { name: m[1], sub: m[2] ?? "" } : null;
}

const EXPORT_REFUSED = "Only a page on this computer, or one signed in through Cloudflare Access, may export this way";
const RELOAD_REFUSED = "Only a page on this computer, or one signed in through Cloudflare Access, may use /reload";

/**
 * Why a message of a page that is not the person's own may not go to the conversation's omp, or null when it may: the
 * slash commands omp runs itself. `/export` can write anywhere, and the newer `/reload` can change context sources,
 * including in subagents. Both are owner-only, aliases included, even with shells on. Other commands follow
 * `TOKEN_PAGE_COMMANDS` while shells are off. A name absent from omp's list is a message for the model instead.
 */
async function tokenPageCommandRefusal(
	live: Live,
	command: { type?: unknown; message?: unknown },
): Promise<string | null> {
	if (typeof command.message !== "string") return null;
	const line = slashLine(command.message);
	if (!line) return null;
	const name = line.name.toLowerCase();
	if (name === "export") return EXPORT_REFUSED;
	if (name === "reload") return RELOAD_REFUSED;
	const shell = remoteAuth.remoteShell();
	const refused = `${REMOTE_SHELL_OFF}: /${line.name}`;
	const catalog = await live.rpc({ type: "get_available_commands" }, { user: true }).catch(() => null);
	const list = catalog?.success && isRecord(catalog.data) ? catalog.data.commands : null;
	if (!Array.isArray(list)) return shell ? `Could not verify /${line.name} in omp's command list` : refused;
	let entry: Record<string, unknown> | undefined;
	for (const c of list) {
		const matches = commandHasName(c, line.name);
		if (!matches && (name === line.name || !commandHasName(c, name))) continue;
		if (c.source === "builtin") {
			if (c.name === "reload") return RELOAD_REFUSED;
			if (c.name === "export") return EXPORT_REFUSED;
		}
		if (matches) entry ??= c;
	}
	if (shell || !entry || entry.source === "skill" || entry.source === "file") return null;
	if (entry.source !== "builtin" || typeof entry.name !== "string") return refused;
	if (!TOKEN_PAGE_COMMANDS.has(entry.name)) return refused;
	const subs = TOKEN_PAGE_COMMANDS.get(entry.name);
	return !subs || line.sub === "" || subs.has(line.sub) ? null : `${refused} ${line.sub}`;
}

const SERVER_VERSION = APP_VERSION;
// The macOS app names the user's login shell: its environment (`PATH` first) is what omp and its tools run in, as
// they do in a terminal; a Finder launch has none of it. A shell that does not answer in time leaves the server's own.
const loginShell = process.env.OMP_WEBUI_LOGIN_SHELL || null;
if (loginShell && !(await importLoginEnv(loginShell)))
	console.warn("omp-webui: the login shell did not answer; PATH is the app's");
const cfg = loadConfig();

// The pages' sockets and what is said to all of them come before the lifecycle: `omp.init()` takes over an install or
// update that ended while no server ran, and announcing how it ended reaches `broadcastAll` before anything below it
// exists (a `const` below `await omp.init()` is not initialized yet, and the server ended with a ReferenceError, again
// at every later start: #310).
interface WsData {
	kind: "page";
	sub: Subscriber;
	attached: Set<string>;
	/** What is sent to this page, in order and never dropped (see `WsOutbox`); set when the socket opens. */
	out: WsOutbox | null;
	/** Set by the close handler; an `open` that finishes afterwards must not subscribe the dead socket. */
	closed: boolean;
	/** Who the page is, when it came in through the public hostname (see `RemoteAuth`); null for any other. */
	remote: RemoteIdentity | null;
	/**
	 * Whether the page is on this computer (see `isThisComputer`): its socket is a loopback one and nothing a proxy adds is
	 * on it. A page that is not (the tunnel's, or one on the network the server listens on) is treated as a remote page
	 * wherever the conversations are concerned, and is told nothing that is for the person at this computer.
	 */
	local: boolean;
	/** Stops watching the Access deadline when a remote page's socket closes (see `watchAccess`). */
	cancelExpiry?: () => void;
	/** Pings a remote page's socket so that Cloudflare's idle limit does not cut it (see `remote-keepalive.ts`). */
	ping: NodeJS.Timeout | undefined;
}

/**
 * A conversation's CDP connection to the built-in browser (`/browser-cdp/<token>/devtools/…`, see `CdpProxy`): its omp on
 * this computer, not a page. `target`: a page's own endpoint; null for the browser's.
 */
interface CdpWsData {
	kind: "cdp";
	owner: string;
	target: string | null;
	out: WsOutbox | null;
	conn: ProxyConnection | null;
}

/**
 * A Browser tab's socket (`/ws/browser`, see `ScreenHub`): a page let in as `/ws` is. Its messages wait in `inbox` until
 * the browser service is made.
 */
interface ScreenWsData {
	kind: "screen";
	remote: RemoteIdentity | null;
	/** The page is on this computer (`onThisComputer`). */
	local: boolean;
	out: WsOutbox | null;
	client: ScreenClient | null;
	inbox: string[];
	closed: boolean;
	cancelExpiry?: () => void;
	ping: NodeJS.Timeout | undefined;
}

/**
 * The Mac app's connection on `/browser-engine` (its CEF is the built-in browser's engine, see server/browser/cef.ts):
 * the app on this computer, with its own token, and no page.
 */
interface EngineWsData {
	kind: "engine";
	out: WsOutbox | null;
	link: CefLink | null;
}

type SocketData = WsData | CdpWsData | ScreenWsData | EngineWsData;

/** The token the Mac app started this server with (`OMP_WEBUI_TOKEN`), whatever `OMP_WEBUI_AUTH` says. */
function isAppToken(offered: string | null): boolean {
	const token = process.env.OMP_WEBUI_TOKEN;
	if (!token || !offered) return false;
	const a = Buffer.from(offered);
	const b = Buffer.from(token);
	return a.length === b.length && timingSafeEqual(a, b);
}

const sockets = new Set<Bun.ServerWebSocket<WsData>>();
/** The Browser tabs' sockets (`/ws/browser`): a remote one is closed with the pages when remote access changes. */
const screenSockets = new Set<Bun.ServerWebSocket<ScreenWsData>>();
const broadcastAll = (msg: ServerMessage) => {
	const text = JSON.stringify(msg);
	for (const ws of sockets) ws.data.out?.send(text);
};

// omp may be missing, or installed while this runs: the lifecycle finds it, installs it, keeps it up to date.
// What holds its location (`approval`, `pool`, `ptys`) is declared below and told through `activate`.
const omp = new OmpLifecycle(
	cfg,
	{
		busy() {
			const held = { working: 0, asking: 0, paused: 0 };
			for (const l of pool.list()) if (!l.exited && l.holding) held[l.holding]++;
			return held;
		},
		async activate(bin) {
			approval.setBin(bin);
			ptys.setBin(bin);
			pool.setOverlay(await writeOverlay(bin, cfg.dataDir).catch(() => null));
			resetCliInventory();
			version = await ompVersion(bin).catch(() => "unknown");
			return version;
		},
		broadcast: (msg) => broadcastAll(msg),
	},
	{
		// `OMP_WEBUI_UPDATE_CHECK=off`: no look-ups for a newer omp on their own (Settings can still ask).
		checkEnabled: process.env.OMP_WEBUI_UPDATE_CHECK !== "off",
		checkIntervalMs: Number(process.env.OMP_WEBUI_UPDATE_INTERVAL_MS) || undefined,
		// "Look again" on the first-run screen: a shell file edited since the app started may now put omp on `PATH`.
		refreshEnv: loginShell ? async () => void (await importLoginEnv(loginShell)) : undefined,
	},
);
await omp.init();
// The folders a conversation keeps its transcript in besides omp's own agent directory: the ones the server has
// started omp with `--session-dir` or `--profile`. They are read like the sessions directory, so that those
// conversations are listed, searched and reopened here too.
const sessionRoots = new SessionRoots(cfg.dataDir, homedir(), cfg.agentDir);
const store = new SessionStore(cfg.sessionsDir, join(cfg.dataDir, "index.db"), {}, () => sessionRoots.folders());
const families = new FamilyCache(store);
// Light on a local server resumes a session on a model of its backend whenever the one it recorded is not.
const modes = new ModeService(cfg, async (file) => (await store.get(file))?.models ?? null);
const approval = new ApprovalStore(cfg.ompBin, cfg.dataDir);
// omp's own `retry.waitForUsageReset` is asked for by every page that shows it, and again by each conversation's quota
// popover, on every reconnect: one `omp config get` per state of its config file answers them all (#365).
const ownUsageWait = new ConfigRead(join(cfg.agentDir, "config.yml"), () => approval.configuredUsageWait());
// Likewise omp's own compaction point, which the session panel and Settings show as what "Default" means (#643).
const ownCompactAt = new ConfigRead(join(cfg.agentDir, "config.yml"), () => readCompactDefaults(cfg));
// And omp's own limit of subagents that run at once, which the session panel and Settings show as what "Default" means.
const ownConcurrency = new ConfigRead(join(cfg.agentDir, "config.yml"), () => readConcurrencyDefault(cfg));
// And whether omp's own configuration runs the advisor, which New chat's switch starts at.
const ownAdvisor = new ConfigRead(join(cfg.agentDir, "config.yml"), () => readAdvisorDefault(cfg));
// A migration's uploads and finished exports are for the server that made them: what a crash left is removed.
sweepMigrateDir(cfg.dataDir);
// The copies of conversations a server that was killed left for the side questions it was answering are of no use any more.
sweepForkDir(cfg.dataDir);
/** An import (or its restore) is writing the files conversations run on: none is opened until it has finished. */
let importWriting = false;
const pool = new LivePool(
	cfg,
	omp.ready ? await writeOverlay(cfg.ompBin, cfg.dataDir).catch(() => null) : null,
	modes,
	approval,
	FINISH_WAIT_MS,
	// A conversation started with `--session-dir` or `--profile` keeps its transcript in another folder: the folder
	// is remembered, so that the conversation is listed, searched and reopened like the others.
	(args, cwd) => {
		sessionRoots.note(args, cwd);
	},
	// A conversation in one of those folders is resumed the way it was started: with its own profile, or with the
	// directory it is kept in.
	(file) => sessionRoots.flagsFor(file),
);
pool.setHold(() => importWriting);
// "Confirm risky commands from remote pages" (Settings › Remote access): every conversation's omp starts with the gate,
// an extension that waits for this server's word (`Live.syncRisk`) before it asks about anything. Its files are put in
// place before each process is started (`ensure`), so ones deleted or damaged since are written again; a process whose
// gate could not be put in place starts without it, and `Live.gated` says so: a remote page is refused while the setting is on.
// A reviewer model is asked inside the time omp gives the gate's handler: the overlays of the processes started from now on give it more.
approval.handlerMs = GATE_HANDLER_MS;
const guardSettings = new GuardSettings(cfg.dataDir);
const guardLog = new GuardLog(cfg.dataDir);
/** The guard's reviewer as the server reaches it (`omp -p`): the benchmark asks it, and so does the guidance conflict check. */
const reviewerSource = ompReviewer(cfg.ompBin);
/**
 * The benchmark of the guard (Guard page › Benchmark): the shipped and the person's own cases, judged by the settings as they
 * are now. It runs nothing; the reviewer, when the person asks for it, is asked through `omp -p` (`guard-reviewer.ts`).
 */
const guardBench = new GuardBench({
	config: () => guardSettings.get(),
	rules: () => guardSettings.rules(),
	places: () =>
		defaultPlaces(
			pool.gate?.protect ?? [cfg.dataDir, cfg.agentDir],
			gateApiPorts(),
			gateHosts.length > 0 ? gateHosts : undefined,
		),
	reviewer: reviewerSource,
});
const DEV_PORT = Number(process.env.OMP_WEBUI_DEV_PORT) || null;
/** The address of a network this server is bound to (`OMP_WEBUI_HOST`), as its gates should treat it (see `boundHosts`). */
const gateHosts = boundHosts(cfg.host);
let gatePorts: { at: number; ports: number[] } = { at: 0, ports: [] };
/** What the gates are told of the ports of an omp-webui API (read once a second: the other servers' records are files). */
function gateApiPorts(): number[] | undefined {
	// Not bound yet: not known, and every loopback /api/ asks.
	if (!remotePort) return undefined;
	const now = Date.now();
	if (now - gatePorts.at > 1000 || !gatePorts.ports.includes(remotePort))
		gatePorts = {
			at: now,
			ports: apiPorts(remotePort, cfg.port, DEV_PORT, [
				...runningServerPorts(knownDataDirs()),
				...(loopbackPort ? [loopbackPort] : []),
			]),
		};
	return gatePorts.ports;
}
pool.gate = {
	extension: gatePaths(cfg.dataDir).extension,
	// The data folders of other omp-webui instances hold their sign-in tokens too.
	protect: [...new Set([cfg.dataDir, cfg.agentDir, ...knownDataDirs()])],
	confirm: () => remoteAuth.confirmRisky(),
	// A page that holds only the token, while shells are off for such pages, may not have the agent change what configures
	// this computer: its turn's protected calls are refused, not put to it.
	locks: () => !remoteAuth.remoteShell(),
	// Only an omp-webui's API is protected, not any loopback `/api/`: this server's port once it has bound, and the ports
	// another one may serve on (see `apiPorts`).
	ports: gateApiPorts,
	// And the address of a network the server was bound to (`OMP_WEBUI_HOST`): `/api/` there is this same server's API.
	hosts: () => (gateHosts.length > 0 ? gateHosts : undefined),
	// "Guard dangerous commands" (Settings › Safety): each conversation's gate is told what it says (`Live.guardWord`). The macOS
	// app in the background is somebody to ask when no page is open: it tells the person of the question (`ShellEvents.reaches`).
	guard: {
		config: () => guardSettings.get(),
		rules: () => guardSettings.rules(),
		log: guardLog.file,
		own: [cfg.dataDir],
		reachable: () => shellEvents.reaches(),
	},
	ensure: () => {
		try {
			installGate(cfg.dataDir);
			return true;
		} catch (e) {
			console.warn(`omp-webui: could not set up the gate for risky commands: ${(e as Error).message}`);
			return false;
		}
	},
};
pool.gate.ensure();
// Model guidance (#641): a conversation's main agent can be given standing instructions on how to use models for subagents.
// It reaches omp as a small extension of the server's own (`server/omp/guidance/extension.ts`) that appends the text to the
// main agent's system prompt at each turn; the text is a file of the conversation's, so a change reaches its next turn
// without a restart. The templates the person saves are `<data dir>/model-guidance.json` (they travel with Move to another
// computer), and what each conversation was given is `model-guidance-sessions.json`. The extension is started with every
// process (`LivePool.launchArgs`): a conversation with no guidance has no file, and the handler adds nothing.
const modelGuidance = new GuidanceService(cfg.dataDir);
pool.guidance = modelGuidance;
// Unattended mode (#646): the person goes away, and what needs them is filed as a question instead of blocking the turn. It
// reaches omp as a small extension of the server's own (`server/omp/unattended/extension.ts`, the model guidance's sibling)
// that tells the main agent to file what needs a decision (the tool `file_question`) and to go on with the rest; omp's own
// `ask` dialogs of such a conversation are answered by the server and filed. The questions are `<data dir>/questions.json`,
// what the person set (the instruction, and which conversations are unattended) is `unattended.json`; both travel with Move
// to another computer.
const unattendedMode = new UnattendedService(cfg.dataDir);
pool.unattended = unattendedMode;
unattendedMode.questions.onChange((counts) => broadcastAll({ t: "questions", counts }));
// The quota floor (#652): the person sets, for a provider, the share of a usage window that may be left before the work in
// progress is held; the conversation waits (it is not frozen) after the model request in flight completes, until the window
// resets (`server/omp/quota-floor/`). It reaches omp as an extension of the server's own, the unattended mode's sibling. The
// floors are `<data dir>/quota-floor.json`; they travel with Move to another computer.
// The look at the provider's usage is the one every page's quota pill shares (`omp/usage.ts`, loaded on first use).
const quotaFloor = new QuotaFloorService(cfg.dataDir, async (provider, force) =>
	(await import("./omp/usage.ts")).providerUsage(cfg.ompBin, provider, force),
);
pool.quotaFloor = quotaFloor;
// Compact between two steps (#651): the extension that holds a step boundary while a queued compact waits for one
// (`server/omp/compact-step/`), a sibling of the quota floor's. Nothing of it is the person's to set but the place a compact runs.
pool.compactStep = new CompactStepService(cfg.dataDir);
// The `webui_docs` tool: a read-only extension of the server's own (`server/omp/docs-tool/`) that lets an agent list, search
// and read omp-webui's agent-facing documentation (`docs/agents/`, compiled into the server), so that a question about the app
// is answered from its docs. Nothing of it is the person's to set.
pool.docsTool = new DocsToolService(cfg.dataDir);
// `restart_session`: an extension of the server's own (`server/omp/restart/`) that lets a conversation's main agent end its own
// omp, wedged, and go on in a fresh process; the person's Force restart (This session) takes the same path. The requests are
// `<data dir>/restart/requests/`, so that a server that stops in the middle of one finishes it when it starts again.
const restarts = new RestartCoordinator(new RestartService(cfg.dataDir), pool);
pool.restarts = restarts;
/** The questions being answered now: an answer is sent once, whichever page sent it (two pages cannot both answer one). */
const answering = new Set<string>();
const actions = new SessionActions(
	cfg,
	pool,
	undefined,
	(file) => sessionRoots.flagsFor(file),
	() => version,
);
const pins = new SessionPins(cfg.agentDir, cfg.dataDir, store, actions);
const favoriteModels = new ListPref(cfg.dataDir, "favorite-models");
const archived = new ListPref(cfg.dataDir, "archived");
// The sidebar's projects are the person's, not one page's: a change is said to every page. The conversations are asked for
// once, by the first read, to make projects of the project groups of #636 (`ChatProjectStore.migrate`).
const chatProjects = new ChatProjectStore(
	cfg.dataDir,
	async () => (await store.list()).map((s) => ({ id: s.id, cwd: s.cwd })),
	() => broadcastAll({ t: "chat_projects" }),
);
/**
 * New chats started in a project (`OpenTarget.project`), by their process: the conversation is put in the project when the
 * first message is sent to it (`rpc`), by which time its session id is known and its file is about to be written. A warm-up
 * process that is closed without a message never puts anything in a project.
 */
const projectOfNewChat = new Map<string, string>();
const uiPrefs = new UiPrefs(cfg.dataDir);
// The other Macs this one knows (#628): pages read the list in `/api/meta`, only a page on this computer changes it.
// Run commands on another computer (`server/remote-run/`): the Macs' Cloudflare Access sign-ins, which the macOS app hands over
// (`/api/macs/<id>/sign-in`, kept in memory only), and the conversations the person gave some of them (`remote_run`).
const remoteSignIns = new RemoteSignIns();
const savedMacs = new SavedMacs(
	savedMacsPath(cfg.dataDir),
	() => {
		broadcastAll({ t: "macs_changed" });
		// A Mac renamed: the conversations that have it are told its new name.
		void remoteRun.macsChanged();
	},
	{ signIns: remoteSignIns, removed: (id) => void remoteRun.forget(id) },
);
const remoteRun = new RemoteRun<Live>({
	file: join(cfg.dataDir, "remote-run.json"),
	macs: () => savedMacs.records(),
	signIns: remoteSignIns,
	live: (liveId) => pool.get(liveId),
	lives: () => pool.list().flatMap((l) => pool.get(l.liveId) ?? []),
	heldRemotely,
	announce: (live) => pool.announce(live),
	signedOut: () => broadcastAll({ t: "macs_changed" }),
	// A copy from another computer is never put in or around an omp-webui's data, and leaves what an upload leaves free.
	places: { home: homedir(), dataDirs: [cfg.dataDir, ...knownDataDirs()] },
	reserve: reserveFromEnv(process.env.OMP_WEBUI_TRANSFER_RESERVE_BYTES),
});
pool.remoteRun = remoteRun;
// The archive is kept by file: a conversation moved to another file (`/move`, `/wt`, Change folder) stays archived (#230).
pool.archive = {
	moved(from, to) {
		if (!archived.list().includes(from)) return;
		archived.set([from], false);
		archived.set([to], true);
	},
};
// Side questions (the Ask tab) on the model the person chose for them (`ompw.btwModel`): the server answers those in a process of its own.
const sideQuestions = new BtwForks({
	bin: () => cfg.ompBin,
	dataDir: cfg.dataDir,
	choice: () => uiPrefs.snapshot().values[PREF.btwModel],
	refusal: () => (importWriting ? heldByImport() : null),
});
// Automatic titles (Settings › Conversations): omp makes none in RPC mode, so the server asks for one after a conversation's first
// exchange (`AutoTitle`), with or without a page open. `OMP_WEBUI_AUTO_TITLE=off` stops it whatever Settings says (tests).
pool.autoTitle = () =>
	process.env.OMP_WEBUI_AUTO_TITLE !== "off" && uiPrefs.snapshot().values[PREF.autoTitle] !== "off";
const git = new LazyGit();
/** The Issues tab's reader of GitHub issues (#653), loaded by its first use; one that failed to load is tried again by the next. */
let ghIssues: Promise<GhIssues> | null = null;
const issuesReader = (): Promise<GhIssues> =>
	(ghIssues ??= import("./gh-issues.ts").then(
		(m) => new m.GhIssues(),
		(error: unknown) => {
			ghIssues = null;
			throw error;
		},
	));
/** The CI tab's reader of GitHub Actions runs, likewise; one for the server, so every page shares its looks. */
let ghRuns: Promise<GhRuns> | null = null;
const runsReader = (): Promise<GhRuns> =>
	(ghRuns ??= import("./gh-runs.ts").then(
		(m) => new m.GhRuns(),
		(error: unknown) => {
			ghRuns = null;
			throw error;
		},
	));
const folder = new LazyFolder(() => ({
	logFile: join(cfg.dataDir, "transfers.jsonl"),
	limits: reserveFromEnv(process.env.OMP_WEBUI_TRANSFER_RESERVE_BYTES),
}));
/**
 * The other side of another computer's `remote_copy` (`/api/remote-run/file*`, `server/remote-run/files.ts`), made on the first
 * copy: a server that no computer copies to or from holds none of it. Its copies are logged with the file transfer's.
 */
let remoteFilesLoading: Promise<RemoteFiles> | null = null;
function remoteFiles(): Promise<RemoteFiles> {
	remoteFilesLoading ??= (async () => {
		const [{ RemoteFiles }, { TransferLog }, { DEFAULT_LIMITS }] = await Promise.all([
			import("./remote-run/files.ts"),
			import("./transfer-log.ts"),
			import("./transfer-core.ts"),
		]);
		return new RemoteFiles({
			log: new TransferLog(join(cfg.dataDir, "transfers.jsonl")),
			places: { home: homedir(), dataDirs: [cfg.dataDir, ...knownDataDirs()] },
			reserve: { ...DEFAULT_LIMITS, ...reserveFromEnv(process.env.OMP_WEBUI_TRANSFER_RESERVE_BYTES) },
		});
	})().catch((e: unknown) => {
		remoteFilesLoading = null;
		throw e;
	});
	return remoteFilesLoading;
}
/** The requests of a page on this computer that no tunnel carried (see `isThisComputer`), noted as they come in. */
const onThisComputer = new WeakSet<Request>();
const repoVisibility = new RepoVisibility(process.env.OMP_WEBUI_GITHUB_API);
const auth = new Auth(cfg.dataDir);
// The port the server listens on is known only once it has bound one; the tunnel carries requests to it.
let remotePort = 0;
/** The port of the loopback listener of a server bound to a network address (`0`: it has none); the gates ask about it too. */
let loopbackPort = 0;
/**
 * The conversations a page that is not the person's own (one that holds only the token: on the network, or behind a proxy
 * without Access) has touched (attached to, or sent anything to, answers of omp's approval prompts included), by live id.
 * The tools this server serves a conversation are refused on them (see `RemoteAi.refusal`, `RemoteRun.call`) even after that
 * page has gone: a page could answer omp's approval prompt of a tool call and leave, and the call arrives afterwards. It is
 * lifted by the person's own page (this Mac's, or one signed in through Access) sending the conversation a message, and ends
 * with the process.
 */
const remoteTouched = new Set<string>();
/** Whether a page that is not the person's own is on conversation `liveId`, or has been (`remoteTouched`): its server tools are refused. */
function heldRemotely(liveId: string): boolean {
	return (
		remoteTouched.has(liveId) ||
		[...sockets].some((ws) => !isOwnerPage(ws.data.remote, ws.data.local) && ws.data.attached.has(liveId))
	);
}
/**
 * The Access identity of the page signed in through Cloudflare Access whose message drives conversation `liveId` now, by
 * live id: what the AI help may not shut out without the person's confirmation on the card (#363). A message from this
 * computer's page takes it away; it ends with the process.
 */
const remoteDriver = new Map<string, RemoteIdentity>();
/** Who drives conversation `liveId` from a page signed in through Access, if a page does. */
function drivenBy(liveId: string): RemoteIdentity | null {
	return remoteDriver.get(liveId) ?? null;
}
/** A message that drives conversation `liveId` came from `remote` (null: a page on this computer, or one holding only the token). */
function noteDriver(liveId: string, remote: RemoteIdentity | null): void {
	if (remote) remoteDriver.set(liveId, remote);
	else remoteDriver.delete(liveId);
}
const remoteAuth = new LazyRemote(
	cfg.dataDir,
	broadcastAll,
	cfg.host,
	() => remotePort,
	{
		// "Set up with AI" (Settings › Remote access): a conversation whose tools this server answers (see `RemoteAi`).
		open: async (server, cwd) => (await pool.openServing(cwd, server)).attached(),
		withdraw: (liveId) => pool.get(liveId)?.serveHostTools(null) ?? Promise.resolve(),
		// A page that is not the person's own could answer omp's approval prompts on the conversation: its tools are refused while one is.
		heldRemotely,
		// Whose page signed in through Access drives it: a save or a stop that would shut that page out is refused (#363).
		drivenBy,
	},
	// Shells for remote pages turned off: the terminals they have open end now, not when their pages next close; and every
	// gate is told whether such a page's turn is locked (`Live.syncRisk`), as it is of "Confirm risky commands".
	(config) => {
		if (!config.remoteShell) ptys.killRemoteTerminals();
		pool.syncRisk();
	},
);
const ptys = new PtyManager(cfg.ompBin);
pool.terminalHolds = (file) => ptys.resuming(file);
/**
 * Moving what a deleted conversation left to the Trash (docs/superpowers/specs/2026-11-11-delete-session-folder-design.md):
 * its folder or dependency folders in it, as the delete dialogs offer them. Never the home folder, the system's folders or
 * omp's and omp-webui's data; never a folder anything else works in.
 */
const cleanupProtect = {
	home: realOf(homedir()) ?? homedir(),
	data: [cfg.dataDir, dirname(cfg.agentDir), ...knownDataDirs()].map((d) => realOf(d) ?? d),
};
const deleteCleanup = new DeleteCleanup({
	protect: cleanupProtect,
	trash: platform.trash,
	conversations: async () =>
		(await store.list()).map((s) => ({ file: s.file, cwd: s.cwd, title: s.title ?? (s.preview.slice(0, 60) || s.id) })),
	projectsFolder: async () => new (await import("./projects.ts")).ProjectsFolder(cfg.dataDir, homedir()).info().folder,
	lives: () =>
		pool
			.list()
			.filter((l) => !l.exited)
			.map((l) => ({ file: l.sessionFile, cwd: l.cwd, pid: l.pid })),
	projects: async () =>
		(await chatProjects.list()).projects.flatMap((p) => (p.folder ? [{ name: p.name, folder: p.folder }] : [])),
	terminalPids: () => ptys.pids(),
	ownPids: () => new Set([process.pid, ...pool.pids().relay]),
});
/** The projects folder as the setting has it now (`projects.ts` is loaded on the first use, #585). */
const projectsFolderNow = async (): Promise<string> =>
	new (await import("./projects.ts")).ProjectsFolder(cfg.dataDir, homedir()).info().folder;
/** The Disk space page's rows (`server/disk-space/rows.ts`), from the projects folder and the store's conversations. */
let diskFolder: string | null = null;
async function diskPlan(): Promise<{
	rows: RowPlan[];
	conversations: Map<string, { title: string; modifiedAt: number; size: number }>;
}> {
	const projectsFolder = await projectsFolderNow();
	diskFolder = projectsFolder;
	const sessions = await store.list();
	const titleOf = (s: (typeof sessions)[number]) => s.title ?? (s.preview.slice(0, 60) || s.id);
	const rows = buildRows({
		projectsFolder,
		subfolders: projectSubfolders(projectsFolder),
		conversations: sessions.map((s) => ({ file: s.file, cwd: s.cwd, title: titleOf(s), modifiedAt: s.modifiedAt })),
		realOf,
		isProtected: (real) => protectedReason(real, cleanupProtect) !== null,
	});
	return {
		rows,
		conversations: new Map(
			sessions.map((s) => [s.file, { title: titleOf(s), modifiedAt: s.modifiedAt, size: s.size }]),
		),
	};
}
/** The other rows' folders, real: a folder holding one of them is not moved from the Disk space page. */
const otherRows = (rows: RowPlan[], row: RowPlan): string[] =>
	rows.flatMap((r) => (r !== row && r.real !== null ? [r.real] : []));
/**
 * What the Disk space page shows (docs/superpowers/specs/2026-11-26-disk-space-page-design.md): one background scan at a
 * time, `du` at a lower priority, what it measured kept in the data folder.
 */
const diskSpace = new DiskSpace(join(cfg.dataDir, "disk-space.json"), {
	plan: diskPlan,
	du: async (path, budgetMs) => (existsSync(path) ? sizeOf(path, budgetMs, { nice: true }) : 0),
	fileBytes: (file) => {
		try {
			return statSync(file).size;
		} catch {
			return 0;
		}
	},
	folderMtime: (real) => {
		try {
			return statSync(real).mtimeMs;
		} catch {
			return null;
		}
	},
	now: () => Date.now(),
	// The disk the projects folder is on (the folder above it while it is not made yet).
	free: () => {
		for (const path of diskFolder ? [diskFolder, dirname(diskFolder)] : [])
			try {
				const f = statfsSync(path);
				return { free: f.bavail * f.bsize, total: f.blocks * f.bsize };
			} catch {}
		return null;
	},
});
/**
 * The load of this computer (#613): looked at every few seconds while a page shows the graphs of it and every ten while
 * only the sidebar's line does (or no page at all), so that the history reaches back to when nobody watched. The paces are
 * overridden only by tests (`OMP_WEBUI_HOST_*_MS`).
 */
const host = new HostSampler({
	liveMs: paceFrom(process.env.OMP_WEBUI_HOST_LIVE_MS, 2000, MIN_LIVE_MS),
	backgroundMs: paceFrom(process.env.OMP_WEBUI_HOST_BACKGROUND_MS, 10_000, MIN_BACKGROUND_MS),
	pids: () => pool.pids(),
	// The GPU is looked at through IOKit, in a thread of its own (a driver can hang or fault in it): `OMP_WEBUI_HOST_GPU=0` leaves it out, `1` tries it again
	// after a start that did not get through its first look at it (see `guardedGpu`).
	reader: systemReader({
		gpu: {
			enabled: process.env.OMP_WEBUI_HOST_GPU !== "0",
			retry: process.env.OMP_WEBUI_HOST_GPU === "1",
			markerDir: cfg.dataDir,
		},
		// Every disk's free space is told; the one omp-webui's data is on (`OMP_WEBUI_DATA_DIR`, ~/.omp-webui) is marked.
		disks: { dataPath: cfg.dataDir },
	}),
});
let version = omp.ompVersion ?? "unknown";

/**
 * Why a permission mode is not handed to the omp that runs: it is older than the release that brought the mode in
 * (`approvalModeNeeds`), so it would not run in it while the page showed it (A-001). Null: it may be.
 */
function modeTooNew(mode: ApprovalMode): string | null {
	const needs = approvalModeNeeds(mode, version);
	return needs ? `The permission mode ${mode} needs omp ${needs} or newer; this omp is ${version}` : null;
}

// ------------------------------------------------------------------ the app's own updates (#571)

// What an install replaces: the macOS app bundle (`OMP_WEBUI_APP_BUNDLE`, set by the macOS shell) or the Windows launcher's
// folder (`OMP_WEBUI_APP_FOLDER`, set by `omp-webui.exe`, server/launcher.ts). A server started any other way replaces nothing.
const appTarget: InstallTarget | null = process.env.OMP_WEBUI_APP_BUNDLE
	? { kind: "mac", bundle: process.env.OMP_WEBUI_APP_BUNDLE }
	: process.env.OMP_WEBUI_APP_FOLDER && platform.id === "win32"
		? { kind: "windows", folder: process.env.OMP_WEBUI_APP_FOLDER }
		: null;
const appUpdateApi = process.env.OMP_WEBUI_APP_UPDATE_API || undefined;
// Looking for a release on its own follows `OMP_WEBUI_UPDATE_CHECK=off` (as the look for a newer omp does), unless a test
// names a releases server of its own: that one is meant to be looked at.
const automaticAppUpdates = process.env.OMP_WEBUI_UPDATE_CHECK !== "off" || appUpdateApi !== undefined;
let updater: AppUpdater | null = null;
let loadingUpdater: Promise<AppUpdater> | null = null;

/**
 * What is said to the person's pages (`isOwnerPage`): this computer's, and those signed in through Access (the app's
 * updates, the guard's log, Ask agent for help); a page that holds only the token is told none of it.
 */
function broadcastOwner(msg: ServerMessage): void {
	const text = JSON.stringify(msg);
	for (const ws of sockets) if (isOwnerPage(ws.data.remote, ws.data.local)) ws.data.out?.send(text);
}

/**
 * Tell the pages that may change the guard (`isOwnerPage`) what its settings are now, with `rules`, the Guard page's, when
 * they changed; a page that holds only the token is told nothing of the guard.
 */
function broadcastGuardConfig(config: GuardConfig, rules?: GuardRules): void {
	broadcastOwner({ t: "guard_config", config, ...(rules ? { rules } : {}) });
}

/** Tell every open page what the preferences are now, each as it is given them (`pageSnapshot`: its device's keys or not). */
function broadcastPrefs(snapshot: StoreSnapshot): void {
	const here = JSON.stringify({ t: "prefs", snapshot } satisfies ServerMessage);
	const elsewhere = JSON.stringify({ t: "prefs", snapshot: pageSnapshot(snapshot, false) } satisfies ServerMessage);
	for (const ws of sockets) ws.data.out?.send(ws.data.local ? here : elsewhere);
}

/**
 * The built-in browser (docs/agents/browser.md): its install state goes to every page the server lets in, each told whether
 * it may install, update and clear (this computer, or a verified Access sign-in; see `isOwnerPage`).
 */
const browser = new LazyBrowser({
	dataDir: cfg.dataDir,
	changed(inst) {
		for (const ws of sockets) {
			const state = inst.state(isOwnerPage(ws.data.remote, ws.data.local));
			ws.data.out?.send(JSON.stringify({ t: "browser_state", state } satisfies ServerMessage));
		}
		// Installed (or gone): the conversations' overlays name their endpoints from now on (or no more).
		const installed = inst.state(false).installed?.version ?? null;
		if (installed !== browserInstalled) {
			browserInstalled = installed;
			void pool.syncBrowser();
		}
	},
	requestAppRestart: () => shellEvents.browserRestart(),
	// The app's CEF said hello: the conversations' overlays name their endpoints from now on.
	engineLinked: () => void pool.syncBrowser(),
	browserOff: () => browserOff(),
});
let browserInstalled: string | null = null;
/** Where this server's conversations reach its browser: the loopback address, once the server has bound its port. */
function browserOrigin(): string | null {
	const at = loopbackPort || remotePort;
	return at ? `http://127.0.0.1:${at}` : null;
}
/** Whether the person turned the built-in browser off (Settings › Browser): no conversation gets a browser tool then. */
const browserOff = (): boolean => uiPrefs.snapshot().values[PREF.browser] === "off";
pool.browser = {
	cdpUrlFor: async (owner) => {
		if (browserOff()) return false;
		const origin = browserOrigin();
		return origin && owner !== null ? browser.cdpUrlFor(owner, origin) : null;
	},
	moved: (from, to) => browser.moved(from, to),
};

/** The conversations an update would stop (working, asking) or leave in the background (paused, waiting for a usage limit). */
function conversationsHeld(): Conversations {
	const held: Conversations = { working: 0, asking: 0, paused: 0, waiting: 0 };
	for (const l of pool.list()) {
		if (l.exited) continue;
		if (l.pausedAt !== null) held.paused++;
		else if (l.retry?.usageLimit === true && l.retry.resumed === false) held.waiting++;
		// Held at the quota floor (#652): omp waits in a dialog until the window resets, and the conversation stays across a quit.
		else if (l.quotaHold?.state === "held") held.waiting++;
		else if (l.holding === "asking") held.asking++;
		else if (l.busy) held.working++;
	}
	return held;
}

/** The updater, made on first use: nothing of it is loaded while nobody asks and no timer is due. */
function appUpdater(): Promise<AppUpdater> {
	loadingUpdater ??= import("./update/service.ts")
		.then(({ AppUpdater }) => {
			updater = new AppUpdater({
				dataDir: cfg.dataDir,
				installed: SERVER_VERSION,
				target: appTarget,
				parentPid: cfg.parentPid,
				api: appUpdateApi,
				automatic: automaticAppUpdates,
				autoChecks: () => uiPrefs.snapshot().values[PREF.appUpdateCheck] !== "off",
				autoInstall: () => uiPrefs.snapshot().values[PREF.appAutoUpdate] === "on",
				conversations: conversationsHeld,
				broadcast: (state) => broadcastOwner({ t: "app_update", state }),
				// A tunnel that runs comes back with the next server: the person may be updating from their phone through it.
				beforeHandover: () => remoteAuth.keepThroughRestart(),
				// The Windows launcher is this server: after the handover it ends itself, as a quit of the app would.
				quit: () => void shutdown(),
			});
			return updater;
		})
		.catch((e: unknown) => {
			loadingUpdater = null;
			throw e;
		});
	return loadingUpdater;
}

/** What the Plugins page and the automatic update of plugins and skills read from the rest of the server. */
async function pluginsDeps(allowReload: boolean): Promise<PluginsDeps> {
	const { registryLatest } = await import("./omp/plugin-updates.ts");
	const home = homedir();
	return {
		bin: cfg.ompBin,
		home,
		agentDir: cfg.agentDir,
		neutral: cfg.dataDir,
		pool,
		allowReload,
		held: () => (importWriting ? heldByImport() : null),
		updates: {
			autoOn: () => uiPrefs.snapshot().values[PREF.extensionsAutoUpdate] === "on",
			conversations: conversationsHeld,
			// The folders of the conversations whose project has plugins (`.omp/plugins`) or registry skills of its own.
			folders: async () => {
				const seen = new Set<string>();
				for (const s of await store.list()) if (s.cwd && s.cwd !== home) seen.add(s.cwd);
				return [...seen].filter(
					(d) =>
						existsSync(join(d, ".omp", "plugins", "installed_plugins.json")) ||
						existsSync(join(d, ".omp", "skills.json")),
				);
			},
			npmLatest: registryLatest(),
		},
	};
}

let extensionUpdatesLoaded = false;
/** Plugins and skills updating themselves (`ompw.extensionsAutoUpdate`): loaded only once it is on. */
async function startExtensionUpdates(): Promise<void> {
	if (uiPrefs.snapshot().values[PREF.extensionsAutoUpdate] !== "on" && !extensionUpdatesLoaded) return;
	extensionUpdatesLoaded = true;
	try {
		const { autoUpdates } = await import("./omp/plugins.ts");
		autoUpdates(await pluginsDeps(true));
	} catch (e) {
		console.warn(`omp-webui: plugin updates: ${(e as Error).message}`);
	}
}

/**
 * Sleep (#647): the Mac is kept from going to *idle* sleep while a conversation works, and a sleep it did go through is
 * noticed and said in the transcripts of the conversations it interrupted.
 *
 * - `keepAwake` runs `/usr/bin/caffeinate -i -w <this server's pid>` (`platform.power`) for as long as one conversation is
 *   `awakeWorking` (`workingIds` in `server/sleep.ts`): working as the macOS app's menu bar icon counts it, less a
 *   conversation that waits out a usage limit or is held at the quota floor, which the menu bar still counts. The setting
 *   (`ompw.keepAwake`) turns it off; a system without the `keepAwake` capability has no way to do it, and `/api/meta` says so.
 * - `sleepDetector` reads its clocks once a second and reports a gap of the wall clock that the monotonic one did not
 *   count (see `sleepBetween` in `server/sleep.ts` for why `performance.now` and not `hrtime`), with the conversations
 *   that were working when the machine went away.
 */
const power = platform.power;
const keepAwake = new KeepAwake({
	hold: power ? (pid) => power.keepAwakeArgv(power.keepAwakeBin(process.env), pid) : null,
	spawn: (argv) => spawnCaffeinate(argv, (message) => console.warn(`omp-webui: ${message}`)),
	pid: () => process.pid,
	report: (message) => console.warn(`omp-webui: ${message}`),
});
const sleepDetector = new SleepDetector({
	// Three clocks (`sleepBetween` in `server/sleep.ts`): the wall clock, one that stops across a sleep (`performance.now`),
	// and one that counts through it (`hrtime`, `mach_continuous_time`) — which is what tells a sleep from a moved clock.
	read: () => ({ wall: Date.now(), mono: performance.now(), continuous: Number(process.hrtime.bigint() / 1_000_000n) }),
	working: () => workingIds(pool.list()),
	woke: ({ from, to, working }) => {
		const told = pool.noteSleep(from, to, working);
		console.log(
			`omp-webui: the Mac slept for ${Math.round((to - from) / 60_000)} min; ${told} conversation(s) were interrupted`,
		);
	},
});
/** The setting as it stands: applied to the keeper when it is changed in Settings, and at start. */
function applyKeepAwake(): void {
	keepAwake.setEnabled(uiPrefs.snapshot().values[PREF.keepAwake] !== "off");
}
applyKeepAwake();
sleepDetector.start();
/**
 * The working count, looked at as often as the shell events do and applied to `caffeinate`: a conversation that starts a
 * turn while no app is running is kept awake too, and a browser-only server is the same server.
 *
 * `workingIds`, not `workCounts`: a conversation waiting out a usage limit is counted as working by the menu bar (its turn
 * is open) and must not hold the Mac awake for hours (`awakeWorking` in `server/sleep.ts`).
 */
setInterval(() => {
	const working = workingIds(pool.list()).length > 0;
	keepAwake.setCount(working);
	// Semantic search embeds nothing while a conversation works (the model is not loaded beside an agent at work).
	semanticReady?.setWorking(working);
}, 1000).unref();

/** Settings › Start at login, for the launcher (see `LoginStart`). */
const loginStart = new LoginStart();

/** What the macOS app is told on its own: its notifications and its menu bar icon (see `ShellEvents`). */
const shellEvents = new ShellEvents({
	lives: () => pool.list(),
	named: (file) => store.get(file),
	prefs: () => {
		const { values } = uiPrefs.snapshot();
		return { notify: values[PREF.notify] === "on", lang: values[PREF.lang], menuIcon: values[PREF.menuIcon] !== "off" };
	},
	questions: () => unattendedMode.questions.counts().open,
	// An app that came or went changes whether the guard has somebody to ask when no page is open (`GuardHooks.reachable`).
	changed: () => pool.syncRisk(),
});
// A question filed, answered or dismissed is a change of what the menu bar icon counts (it is not a change of any process),
// and of what the conversations that are unattended are told of their questions that still wait (#694).
unattendedMode.questions.onChange(() => {
	shellEvents.questionsChanged();
	pool.rewriteUnattended();
});
/**
 * Web Push (#629): the notification of a conversation that needs somebody, for a device whose page is closed. Loaded when a page
 * first asks about it (Settings) and at start when devices are subscribed already: a server that never used it does not carry it.
 */
let pushHub: PushHub | null = null;
let pushLoading: Promise<PushHub> | null = null;
function pushService(): Promise<PushHub> {
	pushLoading ??= import("./push/hub.ts")
		.then(async ({ openPushHub }) => {
			const hub = await openPushHub({
				dataDir: cfg.dataDir,
				lives: () => pool.list(),
				named: (file) => store.get(file),
				prefs: () => {
					const { values } = uiPrefs.snapshot();
					return { notify: values[PREF.notify] === "on", lang: values[PREF.lang] };
				},
				preview: (liveId, kind) => pool.get(liveId)?.previewText(kind) ?? null,
				remoteOn: () => remoteAuth.settings() !== null,
			});
			pushHub = hub;
			return hub;
		})
		.catch((e: unknown) => {
			pushLoading = null;
			throw e;
		});
	return pushLoading;
}
pool.onAnnounce((info) => {
	if (info.exited) {
		remoteTouched.delete(info.liveId);
		remoteDriver.delete(info.liveId);
	}
	broadcastAll({ t: "live", info });
	shellEvents.note(info);
	pushHub?.note(info);
});

/**
 * Change the synced preferences (`UiPrefs.apply`, which refuses a change whole) and, when anything changed, do what the
 * change means beyond the file: every open page shows it (the macOS window included), whether notifications are on is part
 * of whether the guard has somebody to ask (`ShellEvents.reaches`), "Keep the Mac awake while a conversation works" (#647)
 * takes effect now, and the macOS app shows its menu bar icon or not as Settings says. Settings' own cards and Ask agent
 * for help change them through this.
 */
function applyPrefs(changes: unknown): StoreSnapshot {
	const before = uiPrefs.snapshot();
	const snapshot = uiPrefs.apply(changes);
	if (snapshot.rev !== before.rev) {
		broadcastPrefs(snapshot);
		pool.syncRisk();
		applyKeepAwake();
		shellEvents.prefsChanged();
		// The browser turned off or on: each conversation's overlay says so (its browser tool goes or comes back); off, its
		// pages close and the engine stops; on, an app that did not start CEF (it was off at its launch) is asked to restart.
		if ((before.values[PREF.browser] === "off") !== (snapshot.values[PREF.browser] === "off")) {
			if (snapshot.values[PREF.browser] === "off")
				browser.turnOff().catch((e: unknown) => console.error(`omp-webui: turning the browser off: ${String(e)}`));
			else browser.turnOn().catch((e: unknown) => console.error(`omp-webui: turning the browser on: ${String(e)}`));
			void pool.syncBrowser();
			browser.autoUpdateChanged();
		}
		if (before.values[PREF.browserAutoUpdate] !== snapshot.values[PREF.browserAutoUpdate]) browser.autoUpdateChanged();
		// Installing by itself was turned on (or off): look now whether it may start, and say what it waits for.
		if (before.values[PREF.appAutoUpdate] !== snapshot.values[PREF.appAutoUpdate]) void updater?.autoTry();
		// Plugins and skills updating themselves was turned on (or off): it looks within a minute (or stops).
		if (before.values[PREF.extensionsAutoUpdate] !== snapshot.values[PREF.extensionsAutoUpdate])
			void startExtensionUpdates();
	}
	return snapshot;
}

/** The guard's settings changed (Settings › Safety, or Ask agent for help): every gate and every page on this computer is told now. */
function guardChanged(config: GuardConfig): void {
	pool.syncRisk();
	broadcastGuardConfig(config);
}

/**
 * "Ask agent for help" (Settings): a conversation of its own, in `<data dir>/settings-help`, whose agent changes settings
 * with `webui_settings` (`server/settings-help/`) through the setters below, the ones Settings' cards use.
 */
const settingsHelp = new SettingsHelp(
	new SettingsCatalog({
		prefs: { values: () => uiPrefs.snapshot().values, apply: (changes) => void applyPrefs(changes) },
		guard: { get: () => guardSettings.get(), set: (patch) => guardChanged(guardSettings.set(patch)) },
		remote: { get: () => remoteAuth.config(), save: (patch) => remoteAuth.saveConfig(patch) },
		mode: {
			get: () => ({ mode: modes.mode, lightModels: modes.lightModels, offline: modes.offline }),
			update: (patch) => void modes.update(patch),
		},
		approval: { get: () => approval.defaultMode(), set: (mode) => approval.setDefault(mode) },
		unattended: {
			get: () => {
				const settings = unattendedMode.settings();
				return settings.custom ? settings.instruction : null;
			},
			set: (text) => {
				unattendedMode.setInstruction(text);
				// What a conversation that is unattended is told changes at its next turn.
				pool.rewriteUnattended();
			},
		},
	}),
	{ dataDir: cfg.dataDir, folder: join(cfg.dataDir, "settings-help") },
	{
		open: async (server, cwd) => (await pool.openServing(cwd, server)).attached(),
		heldRemotely,
		changed: (state) => broadcastOwner({ t: "settings_help", state }),
	},
	undefined,
	// Tests shorten the access to see it end (`OMP_WEBUI_SETTINGS_HELP_MS`); the service never lets it be longer than 30 minutes.
	Number(process.env.OMP_WEBUI_SETTINGS_HELP_MS) || undefined,
);
modes.onChange((state) => broadcastAll({ t: "mode_settings", state }));
store.onChange(() => broadcastAll({ t: "sessions_changed" }));
// A pin made in omp (`/pin`, in a conversation here or in a terminal) is the sidebar's too: the page reads the list again.
pins.onChange(() => broadcastAll({ t: "sessions_changed" }));
// Archiving a conversation and loving a model are the person's, not one page's: every page shows the list as it is now.
archived.onChange(() => broadcastAll({ t: "sessions_changed" }));
// An archived conversation's pages of the built-in browser are closed: no panel shows them any more (docs/agents/browser.md).
let archivedBefore = new Set(archived.list());
archived.onChange((list) => {
	const now = new Set(list);
	for (const file of now)
		if (!archivedBefore.has(file))
			void browser.closeOwner(sessionKey(file), false).catch((e: unknown) => {
				console.error(`omp-webui: could not close the browser pages of ${file}: ${(e as Error).message}`);
			});
	archivedBefore = now;
});
/** A deleted conversation's pages are closed and its endpoint forgotten; a failure there leaves the delete done. */
async function closeBrowserOf(key: string): Promise<void> {
	await browser.closeOwner(key, true).catch((e: unknown) => {
		console.error(`omp-webui: could not close the browser pages of ${key}: ${(e as Error).message}`);
	});
}
/**
 * Before conversations are deleted (by file, while their forks can still name them): a fork or a branch that is in a sidebar
 * project only through a parent that goes is put in the project by its own id, so that it stays in it (#360).
 */
async function keepProjectsOfForks(files: readonly string[]): Promise<void> {
	try {
		const sessions = (await store.list()).map((s) => ({ file: s.file, id: s.id, parentSession: s.parentSession }));
		await chatProjects.keepThroughDelete(sessions, new Set(files));
	} catch (e) {
		console.warn(
			`omp-webui: the forks of a deleted conversation were not kept in its project: ${(e as Error).message}`,
		);
	}
}
/** The open unattended questions of deleted conversations (their files, and the ones omp started instead) cannot be answered: dismissed (#234). */
function dismissQuestionsOf(files: readonly (string | null)[]): void {
	try {
		unattendedMode.questions.dismissOf(new Set(files.filter((f): f is string => f !== null)));
	} catch (e) {
		console.warn(`omp-webui: the questions of a deleted conversation were not dismissed: ${(e as Error).message}`);
	}
}
favoriteModels.onChange((models) => broadcastAll({ t: "favorite_models", models }));
void pins
	.adoptLegacy()
	.catch((e) =>
		console.warn(`omp-webui: pins kept before omp had its own list are not moved yet: ${(e as Error).message}`),
	);
watchOmpConfig(cfg.agentDir, () => {
	broadcastAll({ t: "model_config_changed" });
	// A role added or removed there must not reach a conversation that was switched to a preset; an edit of its preset does (#4).
	void pool.refreshModelRoles();
});

// ------------------------------------------------------------------ helpers

const json = (data: unknown, status = 200) =>
	new Response(JSON.stringify(data), {
		status,
		headers: { "content-type": "application/json" },
	});
const fail = (error: string, status = 400, info?: ErrorInfo) => json({ error, ...info }, status);

/** A request a route cannot read: `route` answers it 400, with these words. */
class BadRequest extends Error {}

/** The JSON object a POST sent. An unreadable body, or one that is not an object, is a 400, not a 500 with the parser's words. */
async function bodyObject<T extends Record<string, unknown> = Record<string, unknown>>(req: Request): Promise<T> {
	const body: unknown = await req.json().catch(() => null);
	if (!isRecord(body)) throw new BadRequest("A JSON object is expected");
	return body as T;
}
const modeApi = createModeApi(modes, { json, fail });

/**
 * Moving to another computer (`server/migrate`): the archive code is loaded when somebody first asks for it, not at
 * start (zip, encryption and the importer are most of a megabyte of code that runs a few times in a person's life).
 */
let migrating: Promise<MigrateService> | null = null;
function migrateService(): Promise<MigrateService> {
	migrating ??= (async () => {
		const { MigrateService } = await import("./migrate/service.ts");
		const { leaseHeldElsewhere } = await import("./sessions/lease.ts");
		return new MigrateService({
			locations: () => ({
				home: homedir(),
				homeReal: realpathOr(homedir()),
				agentDir: cfg.agentDir,
				dataDir: cfg.dataDir,
				sessionDirs: sessionRoots
					.list()
					.filter((r) => r.kind === "session-dir")
					.map((r) => r.dir),
			}),
			ompVersion: () => version,
			serverVersion: SERVER_VERSION,
			hooks: {
				busy: () => pool.busyCount(),
				endIdle: () => pool.endAllIdle(),
				// The conversations' own processes have all ended (`endIdle`, and none is busy): any holder is another omp.
				openElsewhere: async (id) => (await leaseHeldElsewhere(id, null, { bin: cfg.ompBin, version })) !== null,
			},
			writing(on) {
				importWriting = on;
			},
			// What the server read from files an import replaced is read again, and every open page is told.
			async after() {
				sessionRoots.reload();
				// The guard choices an import brought are the person's own act (Move to another computer), not something to write over.
				approval.reload();
				// So are the guard's own settings: taken from the file the import wrote, then told to every gate and page.
				broadcastGuardConfig(guardSettings.reload(), guardSettings.rules());
				pool.syncRisk();
				modes.reload();
				await store.refresh(true);
				broadcastPrefs(uiPrefs.snapshot());
				broadcastAll({ t: "sessions_changed" });
				broadcastAll({ t: "model_config_changed" });
				// What an import brought of unattended mode: the questions (a file the import wrote), and the instruction the
				// conversations that are unattended are told.
				broadcastAll({ t: "questions", counts: unattendedMode.questions.counts() });
				shellEvents.questionsChanged();
				pool.rewriteUnattended();
				// The import replaced the loved models' file without going through `ListPref.set`, so no listener said so. A
				// file there that cannot be read as a list (not a file at all) leaves the pages with what they had.
				try {
					broadcastAll({ t: "favorite_models", models: favoriteModels.list() });
				} catch (e) {
					console.warn(`omp-webui: the loved models were not read again after the import: ${(e as Error).message}`);
				}
			},
			json,
			fail,
		});
	})();
	return migrating;
}

/**
 * Semantic search (Settings › Conversations), made on first use, and at the start when it is on (`<data dir>/semantic/on`):
 * it carries on with an install or an index the last run did not finish. Off, nothing of it is loaded.
 */
let semanticLoading: Promise<SemanticService> | null = null;
/** The service once it is made: told every second whether a conversation works. */
let semanticReady: SemanticService | null = null;
function semanticService(): Promise<SemanticService> {
	semanticLoading ??= (async () => {
		const { SemanticService } = await import("./semantic/service.ts");
		const service = new SemanticService({
			dataDir: cfg.dataDir,
			ftsPath: store.searchDbPath,
			describe: (files) => store.describe(files),
		});
		service.setWorking(workingIds(pool.list()).length > 0);
		semanticReady = service;
		await service.resume();
		return service;
	})().catch((e: unknown) => {
		semanticReady = null;
		semanticLoading = null;
		throw e;
	});
	return semanticLoading;
}
if (existsSync(join(cfg.dataDir, "semantic", "on")))
	semanticService().catch((e: unknown) => console.error("omp-webui: semantic search did not start:", e));

/** The Memory page's server side, made on first use: omp's long-term memory is read and changed only when somebody asks. */
let memoryLoading: Promise<MemoryService> | null = null;
function memoryService(): Promise<MemoryService> {
	memoryLoading ??= (async () => {
		const [{ MemoryService }, { memorySettings }] = await Promise.all([
			import("./memory/routes.ts"),
			import("./memory/config.ts"),
		]);
		return new MemoryService({
			// Where omp keeps its memories: under the agent directory, or `$XDG_STATE_HOME/omp` in the XDG layout (#303).
			memoriesDir: ompDirs(process.env, homedir()).memoriesDir,
			dataDir: cfg.dataDir,
			settings: memorySettings(cfg.ompBin, cfg.agentDir, cfg.dataDir),
		});
	})().catch((e: unknown) => {
		memoryLoading = null;
		throw e;
	});
	return memoryLoading;
}

/**
 * The guidance conflict check (v0.13.0, `server/omp/guidance/conflict-server.ts`), made on first use: a conversation's new
 * guidance compared with the folder's context files and the project's memories by the guard reviewer's model, as the
 * Guidance tab asks for it after a save. Off when Settings says so (`ompw.guidanceCheck`).
 */
let conflictLoading: Promise<GuidanceConflictCheck> | null = null;
function guidanceConflicts(): Promise<GuidanceConflictCheck> {
	conflictLoading ??= import("./omp/guidance/conflict-server.ts")
		.then(({ serverConflictCheck }) =>
			serverConflictCheck({
				ompBin: cfg.ompBin,
				agentDir: cfg.agentDir,
				dataDirs: [cfg.dataDir, ...knownDataDirs()],
				protect: [cfg.dataDir, cfg.agentDir, ...knownDataDirs()],
				reviewer: reviewerSource,
				configured: () => reviewerSelectors(guardSettings.get().reviewer),
				enabled: () => uiPrefs.snapshot().values[PREF.guidanceCheck] !== "off",
				memories: async (cwd, limit) => (await memoryService()).forFolder(cwd, limit),
			}),
		)
		.catch((e: unknown) => {
			conflictLoading = null;
			throw e;
		});
	return conflictLoading;
}

/**
 * Refuse DNS-rebinding hosts and cross-origin requests. Served on the loopback and, when `OMP_WEBUI_HOST` is a network
 * address, on that address too (see `loopback-listener.ts`): a Host must be a loopback name or that address as written,
 * so a name that only resolves to either one is refused. Who is this computer is not decided here but by the socket
 * (`isThisComputer`). The Origin must match the Host exactly, port included: cookies and SameSite
 * ignore ports, so a page on another localhost port is otherwise "same-site".
 */
function trusted(req: Request): boolean {
	const hostHeader = req.headers.get("host") ?? "";
	if (!isServedHost(hostHeader, cfg.host)) return false;
	const origin = req.headers.get("origin");
	if (origin) {
		try {
			if (new URL(origin).host !== hostHeader) return false;
		} catch {
			return false;
		}
	}
	return true;
}

/**
 * Whether a request comes from this page's own origin, as far as a browser says so (`Sec-Fetch-Site`, which a page cannot
 * set or leave out). Cookies and `SameSite` ignore ports, so a page on another localhost port is "same-site": its
 * no-cors requests carry the cookie and, for a GET, no `Origin` header. `none` is the person's own navigation; a client
 * that is no browser (the macOS shell, curl, a test) sends nothing.
 */
function fromOwnPage(req: Request): boolean {
	const site = req.headers.get("sec-fetch-site");
	return site === null || site === "same-origin" || site === "none";
}

/** The remote requests `route` let in (see `RemoteAuth.verify`), and who each is from. */
const remoteOf = new WeakMap<Request, RemoteIdentity>();

/** Whether the request is from the person's own page (`isOwnerPage`): this computer's, or one signed in through Access. */
const fromOwner = (req: Request): boolean => isOwnerPage(remoteOf.get(req) ?? null, onThisComputer.has(req));

/**
 * Whether the request may move a conversation's folders to the Trash with it: a page that is not the person's own changes
 * no file on this computer unless Settings › Remote access › File transfer lets it send files here, as an upload (#368).
 */
const mayTrash = (req: Request): boolean => fromOwner(req) || remoteAuth.fileTransfer() === "full";
const TRASH_REFUSED =
	"Moving folders to the Trash is for this computer's own pages, or a page that may send files here (Settings › Remote access › File transfer)";

/** What a page that is not the person's own (`isOwnerPage`) is told when it asks to change the guard, the guidance or the app. */
const GUARD_NOT_HERE =
	"The guard is changed on the computer omp-webui runs on, or from a page signed in through Cloudflare Access";
const APPROVAL_NOT_HERE =
	"The default permission mode is changed on the computer omp-webui runs on, or from a page signed in through Cloudflare Access";
const GUIDANCE_NOT_HERE =
	"Guidance is changed on the computer omp-webui runs on, or from a page signed in through Cloudflare Access";
const UPDATE_NOT_HERE =
	"The app is updated on the computer omp-webui runs on, or from a page signed in through Cloudflare Access";
const REMOTE_RUN_NOT_HERE =
	"Remote computers are given to a conversation on the computer omp-webui runs on, or from a page signed in through Cloudflare Access";
const ISOLATION_NOT_HERE =
	"A folder's isolated environment is switched on the computer omp-webui runs on, or from a page signed in through Cloudflare Access";
/** What the file transfer asks of a request: who it is from, what this computer lets that page do, and what must not be touched. */
function transferEnv(req: Request, peer: string | undefined): TransferEnv {
	const local = onThisComputer.has(req);
	const remote = remoteOf.get(req);
	const owner = isOwnerPage(remote ?? null, local);
	return {
		// The person's own page may do all of it; Settings › Remote access › File transfer is for any other page.
		setting: owner ? "full" : remoteAuth.fileTransfer(),
		owner,
		// The Access email of a page that came through the tunnel; `net:` and the address for one on the network.
		who: remote ? remote.email : local ? "local" : `net:${peer ?? "unknown"}`,
		validUntil: remote?.validUntil,
		dataDirs: [cfg.dataDir, ...knownDataDirs()],
		protect: [cfg.dataDir, cfg.agentDir, ...knownDataDirs()],
		home: homedir(),
	};
}

/** Whether the request came through the tunnel, and so over https: the access-token cookie it is given must be `Secure`. */
function viaTunnel(req: Request): boolean {
	if (remoteOf.has(req)) return true;
	try {
		const visitor: unknown = JSON.parse(req.headers.get("cf-visitor") ?? "null");
		return isRecord(visitor) && visitor.scheme === "https";
	} catch {
		return false;
	}
}

/**
 * Whether this verified remote request is given the access-token cookie: the API takes no request without it, and it
 * is issued only to a request that passed the Access check, with the first page that is loaded. (Never to a local
 * request, which exchanges the token itself, nor to the API or the socket.)
 */
function givesCookie(req: Request): boolean {
	if (!remoteOf.has(req) || !auth.enabled || auth.allowed(req)) return false;
	const p = new URL(req.url).pathname;
	return p !== "/ws" && !p.startsWith("/api/");
}

/** The close code of a remote socket whose Access token has run out: the page connects again through Access. */
const ACCESS_EXPIRED = 4401;
/** How often a remote page's socket is pinged: well inside what Cloudflare tolerates of a silent one. */
const remotePing = remotePingMs();

/**
 * End a remote page's socket when its Access token expires. The token is checked when the socket is opened and never
 * again, and Cloudflare checks only the requests it starts, not a socket it already carries: an expired or revoked
 * session would otherwise keep a shell on this machine for as long as the page stays connected (#548). The page connects
 * again, and Access either issues a new token or asks the person to log in.
 */
function watchAccess<T extends WsData | ScreenWsData>(ws: Bun.ServerWebSocket<T>): void {
	const remote = ws.data.remote;
	if (!remote) return;
	ws.data.cancelExpiry = onAccessExpiry(remote.validUntil, Date.now, () => {
		ws.close(ACCESS_EXPIRED, "Access session expired");
	});
}

/** `path` with its links resolved; the path itself when it cannot be. */
function realpathOr(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
}

/** The folder a conversation was run in, for resuming it: what the session store knows of it, else what its file's header says. */
async function cwdOfSessionFile(file: string): Promise<string | null> {
	// The store learns of a file when its watcher fires: one written a moment ago has no summary yet.
	const s = await store.get(file);
	return s ? s.cwd : headerCwd(file);
}

/** The folder a session file's header records, read from the file itself; null when it names none or cannot be read. */
function headerCwd(file: string): string | null {
	let fd: number | null = null;
	try {
		fd = openSync(file, "r");
		const head = Buffer.alloc(64 * 1024);
		const text = head.toString("utf8", 0, readSync(fd, head, 0, head.length, 0));
		for (const line of text.split("\n")) {
			if (!line.includes('"session"')) continue;
			const header: unknown = JSON.parse(line);
			if (typeof header === "object" && header !== null && "type" in header && header.type === "session")
				return "cwd" in header && typeof header.cwd === "string" ? header.cwd : null;
		}
	} catch {
		// unreadable, or a line cut by the window: no folder is known
	} finally {
		if (fd !== null) closeSync(fd);
	}
	return null;
}

/**
 * The key a conversation's usage-wait choice and preset are kept under, if `file` names a session file in a folder
 * conversations are read from (omp's sessions dir, or one a `--profile` or `--session-dir` conversation keeps its
 * transcript in), written or not.
 */
function conversationKey(file: string): string | null {
	const key = sessionKey(file);
	return key.endsWith(".jsonl") && store.inFolders(key) ? key : null;
}

/** What the session actions need to know of `file`: its session id (which names its write lease) and where to run an omp for it. */
async function sessionTarget(file: string): Promise<SessionTarget> {
	const known = await store.get(file);
	return { file, id: known?.id ?? "", cwd: known?.cwd ?? cfg.sessionsDir };
}

/**
 * Deletes conversations through omp, one at a time (`SessionActions.delete`), as the bulk delete and the Disk space page
 * do: `files` as the page named them; each one omp refused or that is not a conversation is reported, the others are gone.
 */
async function deleteFiles(
	files: readonly string[],
): Promise<{ deleted: string[]; failed: { file: string; error: string }[]; gone: CleanupTarget[] }> {
	const deleted: string[] = [];
	const failed: { file: string; error: string }[] = [];
	const gone: CleanupTarget[] = [];
	await keepProjectsOfForks(files.flatMap((requested) => store.resolveSessionPath(requested) ?? []));
	for (const requested of files) {
		const file = store.resolveSessionPath(requested);
		if (!file) {
			failed.push({ file: requested, error: "Unknown session file" });
			continue;
		}
		try {
			const key = sessionKey(file);
			const target = await sessionTarget(file);
			const startedInstead = await actions.delete(target);
			deleted.push(file);
			gone.push({ file, cwd: target.cwd, startedInstead });
			dismissQuestionsOf([file, startedInstead]);
			await closeBrowserOf(key);
		} catch (e) {
			failed.push({ file, error: (e as Error).message });
		}
	}
	archived.set(deleted, false);
	await store.refresh(true);
	return { deleted, failed, gone };
}

/**
 * The folder the conversation a Files-tab request names works in: its running process's when it has one, else the folder
 * its session file records. The page names the conversation and never a folder, so that what it can read is bounded by
 * the conversations it can name (see `server/folder-routes.ts`). The Files panel of a sidebar project names the project
 * instead (`chatProjectScope`): its folder is the one this server's list of projects keeps for it.
 */
async function conversationCwd(liveId: string | null, file: string | null): Promise<string | null> {
	const project = chatProjectOfScope(file);
	if (project !== null) return chatProjects.folderOf(project);
	const running = liveId ? pool.get(liveId) : undefined;
	if (running && !running.info.exited) return running.info.cwd;
	const known = file ? store.resolveSessionPath(file) : null;
	return known ? ((await store.get(known))?.cwd ?? headerCwd(known)) : null;
}

async function api(req: Request, url: URL, peer: string | undefined): Promise<Response> {
	const p = url.pathname;
	const q = url.searchParams;
	// What starts work of its own (a command run again, GitHub asked) is a POST: a GET with these asks is the kind of
	// request that crosses ports without a preflight, and a plain read of the same path answers from what is kept.
	const startsWork =
		(q.get("force") === "1" && (p === "/api/stats" || p === "/api/usage" || p === "/api/models")) ||
		(p === "/api/git" && q.get("pr") === "1") ||
		((p === "/api/git" || p === "/api/git/worktrees") && q.get("fresh") === "1");
	if (startsWork && req.method !== "POST") return fail("POST required", 405);
	switch (p) {
		case "/api/chat-upload": {
			const live = q.get("live") ?? "";
			const send = q.get("send") ?? "";
			const identity = remoteOf.get(req);
			if (!identity || !pool.get(live)) return fail("No such remote conversation", 404);
			const who = `access:${identity.email}`;
			if (req.headers.get("x-omp-scope") !== sendReceipts.scope(who)) return fail("Sign-in changed", 403);
			return chatUploads.handle(req, url, { who, live, send });
		}
		case "/api/meta":
			return json({
				ompVersion: version,
				serverVersion: SERVER_VERSION,
				agentDir: cfg.agentDir,
				sessionsDir: cfg.sessionsDir,
				home: homedir(),
				user: osUser(),
				// Whether this page is not on this computer: it came in through the public hostname (see `RemoteAuth`), or over a
				// network address the server listens on. Either one is shown what a remote page is shown.
				remote: !onThisComputer.has(req),
				// Whether it is on the computer the server runs on (see `isThisComputer`): what is the device's own (its layout).
				local: onThisComputer.has(req),
				// Whether it is the person's own (`isOwnerPage`): on this computer, or signed in through Cloudflare Access. Such a
				// page may do everything this computer's page may; any other uses the conversations and only sees the rest.
				owner: fromOwner(req),
				// What this page may do with the files of a conversation's folder (see `shared/transfer.ts`): all of it for the
				// person's own page, what the person set on this computer for any other.
				fileTransfer: fromOwner(req) ? "full" : remoteAuth.fileTransfer(),
				// Whether this page may open a shell in the panel's Terminal tab: always for the person's own page, as the person set it for any other.
				shell: fromOwner(req) || remoteAuth.remoteShell(),
				// The other Macs this one knows, for the sidebar's machine switcher: what a page needs to open one and nothing of the app's own,
				// and until when this server holds each one's sign-in (for `remote_run`; never the sign-in itself).
				macs: savedMacs.listed(),
				// How many questions wait for the person (#646), there from the first look: the conversation's Questions tab and the
				// composer's "N open" chip read `byConversation`, the Questions page refreshes on `rev`.
				questions: unattendedMode.questions.counts(),
				// What the system the server runs on lets it do (`shared/platform.ts`): the page shows what a flag turns off (the
				// Sleep card without `keepAwake`, the Remote access card without `remoteAccess`) rather than asking which OS it is.
				capabilities: platform.capabilities,
				// The folder Ask agent for help's conversations run in, for the person's own page: it marks one when it shows it.
				...(fromOwner(req) ? { settingsHelpFolder: settingsHelp.state().folder } : {}),
			});
		case "/api/diagnostics":
			return json({
				os: await platform.describe(),
				mode: modes.mode,
				// The names a report must not carry: this computer's own and the tunnel's public hostname, for the person's own
				// page; any other page (a signed-in one through the tunnel, or on the network) is not told this computer's names.
				hosts: fromOwner(req)
					? [hostname(), ...(await platform.computerNames()), remoteAuth.hostname()].filter((h): h is string => !!h)
					: [],
			});
		case "/api/repo":
			return json({ public: await repoVisibility.isPublic() });
		case "/api/sessions": {
			// A client that has the list asks for what changed since the cursor of its last answer (a request header, so
			// the URL stays the same); one without a cursor, or with a stale one, is sent the whole list as an array.
			const changes = await store.changes(req.headers.get("x-sessions-since"));
			const answer = json(changes.full ? changes.sessions : { changed: changes.sessions, removed: changes.removed });
			answer.headers.set("x-sessions-cursor", changes.cursor);
			answer.headers.set("vary", "x-sessions-since");
			return answer;
		}
		case "/api/session": {
			const file = store.resolveSessionPath(q.get("file") ?? "");
			if (!file) return fail("Unknown session file", 404);
			// Read, parsed, serialized and gzipped in a worker, as the family is: a transcript of tens of MB must not hold the thread.
			return families.respondSession(req, file);
		}
		case "/api/subagents": {
			// Just the subagents (with what each spent): cheap to ask again while some are still writing.
			const file = store.resolveSessionPath(q.get("file") ?? "");
			if (!file) return fail("Unknown session file", 404);
			return json(await store.listSubagents(file));
		}
		case "/api/family": {
			const file = store.resolveSessionPath(q.get("file") ?? "");
			if (!file) return fail("Unknown session file", 404);
			// A window of the conversation's history (`view`), or its lineage whole.
			const asked = parseViewRequest(q);
			if (!asked.ok) return fail(asked.error, 400);
			// `file` is canonical (symlinks resolved); clients switch to it so paths match everywhere.
			return families.respond(req, file, asked.view);
		}
		case "/api/search": {
			// `file` narrows the search to one conversation, uncapped (the palette's "N more in this conversation").
			const requested = q.get("file");
			const file = requested === null ? undefined : store.resolveSessionPath(requested);
			if (file === null) return fail("Unknown session file", 404);
			// The page drops a search it has typed past (it aborts the fetch): the index then skips it.
			// The sidebar's search (#717): `conversations=N` asks for the best hit of each of up to N conversations (instead
			// of `limit` hits), `all=1` for every word of `q` in one message, in any order.
			const conversations = q.get("conversations");
			const limit = Number(conversations ?? q.get("limit") ?? 50);
			const {
				hits,
				coverage,
				file: covered,
			} = await store.searchResult(q.get("q") ?? "", limit, file, {
				signal: req.signal,
				...(conversations === null ? {} : { perConversation: 1 }),
				words: q.get("all") === "1",
			});
			const answer = json(hits);
			// While the library is still being indexed (first start, after an update) the hits are only those of the
			// files indexed so far; the header says how many that is, and is absent when the answer is complete.
			if (coverage.indexed < coverage.total)
				answer.headers.set("x-search-index", `${coverage.indexed}/${coverage.total}`);
			// A search that named one conversation answers from that conversation alone: when it is not wholly in the
			// index, the answer does not say what is in it, and the caller must be able to tell (#509).
			if (covered && !covered.complete) answer.headers.set("x-search-file", `${covered.indexed}/${covered.total}`);
			return answer;
		}
		case "/api/stats": {
			// Loaded on the first request (#585), like the other readers of omp's own output below.
			const { keepStatsIn, keptStats, ompStats } = await import("./omp/stats.ts");
			// What the guard's reviewer spent is its own agent type (#689), taken out of the one omp counts it under.
			const { addGuardUsage } = await import("./guard-usage.ts");
			const { statsDbPath, statsForRange, timeZoneOr } = await import("./omp/stats-db.ts");
			keepStatsIn(join(cfg.dataDir, "omp-stats.json"));
			const force = q.get("force") === "1";
			const asked = q.get("range");
			const range = isUsageRange(asked) ? asked : DEFAULT_USAGE_RANGE;
			// `omp stats --json` answers only its own 24 hours (#714); its run is still what brings omp's database up to date
			// with the transcripts, and the range is read from that database. One window bounds every figure, the guard's too.
			const dbPath = statsDbPath(cfg.agentDir, process.env, homedir());
			// The hours of the day are the page's own (`tz`, an IANA name), not the server's: they may be on two machines.
			const timeZone = timeZoneOr(q.get("tz"));
			const answer = async (ompBody: string, headers: Record<string, string>) => {
				const ranged = statsForRange(ompBody, range, dbPath, Date.now(), timeZone);
				// Only the guard's requests that database holds were counted in the figures (#706). Its answer is the figures only
				// when it is the one omp read (`window`): otherwise it is not asked, and what omp counted is not known.
				const guarded = await addGuardUsage(
					ranged.body,
					cfg.sessionsDir,
					ranged.window ?? undefined,
					ranged.window ? dbPath : undefined,
				);
				return new Response(guarded, {
					headers: {
						"content-type": "application/json",
						"x-stats-range": range,
						...(ranged.window ? {} : { "x-stats-fallback": "24h" }),
						...headers,
					},
				});
			};
			// A plain ask is answered at once from the figures kept from before, while omp brings them up to date (#690):
			// `x-stats-refreshing` tells the page to ask again with `wait=1`, which waits for that run.
			const kept = force || q.get("wait") === "1" ? null : keptStats(cfg.ompBin);
			if (kept)
				return answer(kept.body, {
					"x-stats-at": String(Math.round(kept.at)),
					...(kept.refreshing ? { "x-stats-refreshing": "1" } : {}),
				});
			return answer(await ompStats(cfg.ompBin, force), { "x-stats-at": String(Date.now()) });
		}
		case "/api/cli":
			return json(await cliInventory(cfg.ompBin));
		case "/api/cli/help":
			return isCommandName(q.get("cmd") ?? "")
				? json(await cliHelp(cfg.ompBin, q.get("cmd") ?? ""))
				: fail("A command name is expected: one word, or two", 400);
		case "/api/files": {
			// Loaded on the first request (see `folder-lazy.ts`): nobody completes a file name until they type an `@`.
			const { suggestFiles } = await import("./files.ts");
			const cwd = q.get("cwd") ?? "";
			const guarded = !fromOwner(req);
			// A page that is not the person's own is offered what its Files tab shows (see `ListOptions.guarded`): nothing of
			// a folder its Files tab is kept out of (`guardedRootRefusal`, #219).
			if (guarded) {
				const { guardedRootRefusal } = await import("./transfer-core.ts");
				let real: string | null = null;
				try {
					real = realpathSync(resolve(cwd));
				} catch {
					// not there: `suggestFiles` answers it
				}
				if (real !== null && guardedRootRefusal(real, transferEnv(req, peer))) return json([]);
			}
			return json(await suggestFiles(cwd, q.get("q") ?? "", { guarded }));
		}
		case "/api/dirs": {
			// Loaded on the first request: the folder picker is used a few times in a person's life.
			const { DirError, listDirs } = await import("./dirs.ts");
			try {
				return json(listDirs(q.get("path") ?? "", homedir()));
			} catch (e) {
				if (e instanceof DirError) return fail(e.message, e.status, errorInfoOf(e) ?? undefined);
				throw e;
			}
		}
		case "/api/isolation": {
			// What New chat's isolated-environment switch shows for a folder (`server/isolated-env.ts`): the isolated folder it is
			// in, or why it could not be made one. Reading it changes nothing; switching it is `open`'s (the person's own page).
			const folder = q.get("folder") ?? "";
			if (!folder) return fail("No folder", 400);
			const supported = ISOLATION_SUPPORTED;
			if (!supported) return json({ root: null, refused: null, supported });
			return json({ ...isolationState(folder, await deleteCleanup.isolationContext()), supported });
		}
		case "/api/projects":
		case "/api/projects/new": {
			// Loaded on the first request (#585: a lazily loaded module, as `dirs.ts` above): the setting is read when
			// Settings opens or the folder picker makes a project.
			const { ProjectError, ProjectsFolder } = await import("./projects.ts");
			const { DirError } = await import("./dirs.ts");
			const projects = new ProjectsFolder(cfg.dataDir, homedir());
			try {
				if (req.method !== "POST") return json(projects.info());
				const body = (await req.json().catch(() => null)) as { folder?: unknown; name?: unknown } | null;
				if (url.pathname === "/api/projects/new") {
					// Open to a remote page too, unlike the setting below: it makes one empty folder, directly in the folder the
					// person chose, under a name that cannot leave it and cannot be a folder that exists. A remote page can already
					// start a conversation in any folder (`/api/dirs` lists them all) and has an agent's whole reach there.
					return json(projects.create(body?.name));
				}
				// Where projects are made is the person's, as the tunnel's settings are: this computer's page or one signed in
				// through Access may move it; a page that holds only the token (one on the network) may use it, not move it.
				if (!fromOwner(req)) {
					return fail("The projects folder is changed from your own page", 403, {
						code: "projectsNotHere",
					});
				}
				const folder = body?.folder;
				if (folder !== null && typeof folder !== "string") {
					return fail("Name the folder, or null for the default", 400, { code: "projectsFolderShape" });
				}
				return json(projects.set(folder));
			} catch (e) {
				if (e instanceof ProjectError) return json({ error: e.message, problem: e.problem }, e.status);
				if (e instanceof DirError) return fail(e.message, e.status, errorInfoOf(e) ?? undefined);
				throw e;
			}
		}
		case "/api/git": {
			// The status line's branch, change counts and pull request; the page may never be failed by what git does.
			let dir: string;
			try {
				dir = await git.directoryOf(q.get("cwd") ?? "");
			} catch (e) {
				return fail((e as Error).message);
			}
			return json(await git.report(dir, { pr: q.get("pr") === "1", fresh: q.get("fresh") === "1" }));
		}
		case "/api/git/worktrees": {
			// The Worktrees tab (#698): the repository's worktrees and how each stands, looked at as the status line looks.
			let dir: string;
			try {
				dir = await git.directoryOf(q.get("cwd") ?? "");
			} catch (e) {
				return fail((e as Error).message);
			}
			return json(await git.worktrees(dir, { fresh: q.get("fresh") === "1" }));
		}
		case "/api/github/issues":
		case "/api/github/issue": {
			// The Issues tab (#653): the folder's GitHub issues, read with the person's `gh`. GitHub is asked: a POST.
			if (req.method !== "POST") return fail("POST required", 405);
			const body = (await req.json().catch(() => null)) as {
				cwd?: unknown;
				state?: unknown;
				search?: unknown;
				number?: unknown;
				fresh?: unknown;
			} | null;
			let dir: string;
			try {
				dir = await git.directoryOf(typeof body?.cwd === "string" ? body.cwd : "");
			} catch (e) {
				return fail((e as Error).message);
			}
			const reader = await issuesReader();
			const fresh = body?.fresh === true;
			if (p === "/api/github/issue") return json(await reader.view(dir, Number(body?.number), { fresh }));
			const state = ISSUE_FILTERS.find((f) => f === body?.state) ?? "open";
			const search = typeof body?.search === "string" ? body.search : undefined;
			return json(await reader.list(dir, { state, search, fresh }));
		}
		case "/api/github/runs":
		case "/api/github/run": {
			// The CI tab: the folder's GitHub Actions runs, and one run's jobs, read with the person's `gh` (a POST, as GitHub is
			// asked). Pages that ask within a look's interval share it (`server/gh-runs.ts`).
			if (req.method !== "POST") return fail("POST required", 405);
			const body = (await req.json().catch(() => null)) as {
				cwd?: unknown;
				scope?: unknown;
				id?: unknown;
				fresh?: unknown;
			} | null;
			let dir: string;
			try {
				dir = await git.directoryOf(typeof body?.cwd === "string" ? body.cwd : "");
			} catch (e) {
				return fail((e as Error).message);
			}
			const reader = await runsReader();
			const fresh = body?.fresh === true;
			if (p === "/api/github/run") return json(await reader.jobs(dir, Number(body?.id), { fresh }));
			const scope = CI_SCOPES.find((s) => s === body?.scope) ?? "branch";
			return json(await reader.runs(dir, scope, { fresh }));
		}
		case "/api/usage": {
			const { isProviderId, providerUsage } = await import("./omp/usage.ts");
			const provider = q.get("provider") ?? "";
			if (!isProviderId(provider)) return fail("Invalid provider id");
			return json(await providerUsage(cfg.ompBin, provider, q.get("force") === "1"));
		}
		case "/api/models":
			// The models to choose from are omp's own list, or (`scope=local`) the ones the local server serves, which a
			// conversation that runs on one (Light with a local server) picks from: another process of the same page may
			// run in another mode, so the page says which it wants. `force`: a provider was signed in since the list was taken.
			return json(
				q.get("scope") === "local"
					? await modes.modelInfos()
					: await availableModels(cfg.ompBin, q.get("force") === "1"),
			);
		case "/api/mode":
		case "/api/offline/models":
		case "/api/offline/context":
			return modeApi(req, url);
		case "/api/lives":
			return json(pool.list());
		case "/api/queue-image": {
			if (req.method !== "GET") return fail("GET required", 405);
			const image = pool.get(q.get("live") ?? "")?.queueImage(q.get("id") ?? "");
			if (!image || typeof image.data !== "string" || typeof image.mimeType !== "string") return fail("Not found", 404);
			// Only raster images, never an active document served on the app's origin.
			if (!/^image\/(?:png|apng|jpeg|jpg|gif|webp|avif|bmp|tiff|heic|heif|jxl)$/i.test(image.mimeType))
				return fail("Unsupported image type", 415);
			return new Response(Buffer.from(image.data, "base64"), {
				headers: {
					"content-type": image.mimeType,
					"cache-control": "private, no-store",
					"x-content-type-options": "nosniff",
					"content-security-policy": "default-src 'none'; sandbox",
				},
			});
		}
		case "/api/host":
			return json(host.history());
		case "/api/shell/background":
			// The macOS app is about to close its window for Run in Background (owner-only: `/api/shell`): the terminals of the page
			// that closes with it are held for the page of the window that opens again, not killed with its socket. DELETE: the
			// window was opened again before it closed (or within the 10 s): a browser tab that closes now is not that window.
			if (req.method === "DELETE") {
				ptys.cancelDetach();
				return json({ held: false });
			}
			if (req.method !== "POST") return fail("POST or DELETE required", 405);
			ptys.expectDetach();
			return json({ held: true });
		case LOGIN_START_PATH:
			// Settings › Start at login (owner-only), for the launcher on Windows and Linux (see `LoginStart`).
			return loginStart.handle(req);
		case "/api/shutdown":
			// `omp-webui --stop` (server/launcher.ts), on every platform: on Windows a signal ends the process outright, without
			// the shutdown. Owner-only (`isOwnerRoute`), with the token and the CSRF header as every API POST is.
			if (req.method !== "POST") return fail("POST required", 405);
			console.log("omp-webui: stopping, as asked through /api/shutdown");
			// After this answer has gone: the shutdown stops the listener, which would cut it short.
			setTimeout(() => void shutdown(), 0);
			return json({ stopping: true }, 202);
		case "/api/shell/quota": {
			// The menu bar icon's quota lines (owner-only: `/api/shell`), in the saved language, else the app's (`lang`). omp is
			// asked through the same cache as the page's quota pills: an icon opened often starts no more `omp usage` than they do.
			const { providerUsage } = await import("./omp/usage.ts");
			const { menuQuotaLines } = await import("./menu-quota.ts");
			const lang = noticeLang(uiPrefs.snapshot().values[PREF.lang], q.get("lang"));
			try {
				return json({ lines: menuQuotaLines(await providerUsage(cfg.ompBin, ""), lang) });
			} catch {
				// No omp, no account signed in, a provider that did not answer: the menu shows no quota rather than an error.
				return json({ lines: [] });
			}
		}
		case "/api/shell/pause-all":
		case "/api/shell/resume-all": {
			// The macOS menu bar icon (owner-only: `/api/shell`): every conversation whose turn is open is paused (one that
			// works, or waits for an answer), or every paused one is resumed, each with its own Pause / Resume. One that
			// refuses (it is being closed) is left as it is; the others go on.
			if (req.method !== "POST") return fail("POST required", 405);
			const pausing = url.pathname === "/api/shell/pause-all";
			const chosen = pool.list().filter((info) => {
				if (info.exited) return false;
				if (!pausing) return info.pausedAt !== null;
				const facts = factsOf(info);
				return info.pausedAt === null && (facts.needsInput || working(facts));
			});
			const done = await Promise.allSettled(
				chosen.map((info) => {
					const live = pool.get(info.liveId);
					if (!live) return Promise.resolve();
					return pausing ? live.pause() : live.resume();
				}),
			);
			return json({ changed: done.filter((d) => d.status === "fulfilled").length, of: chosen.length });
		}
		case "/api/lives/end-kept":
			// "Quit and end" in the macOS app: paused conversations would stay frozen in the background otherwise, and ones
			// waiting out a usage limit would go on waiting there.
			if (req.method !== "POST") return fail("POST required", 405);
			return json({ ended: await pool.endKept() });
		case "/api/loaded": {
			// What this conversation has loaded: its process's answer while it runs; else only what the CLI says of its folder.
			// A paused process is frozen and cannot answer: it counts as not running, not as sections that each fail.
			const live = pool.get(q.get("live") ?? "");
			const known = live && !live.info.exited && !live.client.closing ? live : null;
			const answering = known && known.info.pausedAt === null ? known : null;
			const file = store.resolveSessionPath(q.get("file") ?? "");
			const cwd = known?.info.cwd ?? (file ? (await store.get(file))?.cwd : null);
			if (!cwd) return fail("Unknown conversation", 404);
			return json(
				await collectLoaded({
					bin: cfg.ompBin,
					cwd,
					startedAt: known?.info.startedAt ?? null,
					// A profile's conversation has its own agent directory (its MCP servers, skills and settings are
					// there), and not the one the process inherited. A Light process has an agent directory of its
					// own, which is the one in its environment.
					agentDir:
						known?.info.mode === "light"
							? (known?.env.PI_CODING_AGENT_DIR ?? cfg.agentDir)
							: file
								? sessionRoots.agentDirFor(file)
								: (known?.env.PI_CODING_AGENT_DIR ?? cfg.agentDir),
					env: known?.env ?? {},
					light: known?.info.mode === "light",
					process: answering,
				}),
			);
		}
		case "/api/guard":
			// "Guard dangerous commands" (Settings › Safety): read and changed from the person's own page only, this computer's
			// or one signed in through Access (`isOwnerRoute`, refused to any other in `route`).
			if (req.method === "POST") {
				const body: unknown = await req.json().catch(() => null);
				try {
					const config = guardSettings.set(body);
					guardChanged(config);
					return json({ config });
				} catch (e) {
					if (e instanceof GuardConfigError) return fail(e.message);
					return fail(`Could not keep the guard's settings: ${(e as Error).message}`, 500);
				}
			}
			return json({ config: guardSettings.get() });
		case "/api/guard/live": {
			// One conversation's own settings over the global ones (see `GuardOverride`); `guard` null: it follows them again.
			// For the person's own page only, as the global settings are (`isOwnerRoute`; `route` refused any other, and this
			// asks again).
			if (req.method !== "POST") return fail("POST required", 405);
			if (!fromOwner(req)) return fail(GUARD_NOT_HERE, 403);
			const body = (await req.json().catch(() => null)) as { liveId?: unknown; guard?: unknown } | null;
			const live = typeof body?.liveId === "string" ? pool.get(body.liveId) : undefined;
			if (!live || live.info.exited) return fail("Live session not found", 404);
			try {
				const patch = body?.guard === null ? FOLLOW_GLOBAL_GUARD : parseGuardOverridePatch(body?.guard);
				return json({ guard: live.changeGuard(patch) });
			} catch (e) {
				if (e instanceof GuardConfigError) return fail(e.message);
				const why = (e as Error).message;
				return fail(`Could not change the conversation's guard: ${why}`, why.includes("not running") ? 409 : 500);
			}
		}
		case "/api/guard/rules":
			// What the person tuned of the guard: the reviewer's rules, the threshold of each category, their own benchmark
			// cases. The person's own page's alone, as the rest of the Guard page is (see `isOwnerRoute`); the shipped defaults come with it.
			if (req.method === "POST") {
				const body: unknown = await req.json().catch(() => null);
				try {
					const rules = guardSettings.setRules(body);
					// Every gate is told now, not at the next look.
					pool.syncRisk();
					broadcastGuardConfig(guardSettings.get(), rules);
					return json({ rules, defaults: GUARD_DEFAULTS });
				} catch (e) {
					if (e instanceof GuardConfigError) return fail(e.message);
					return fail(`Could not keep the guard's settings: ${(e as Error).message}`, 500);
				}
			}
			return json({ rules: guardSettings.rules(), defaults: GUARD_DEFAULTS });
		case "/api/guard/bench":
			// The benchmark: judges the shipped and the person's cases by the settings as they are now, and runs nothing.
			if (req.method === "POST") {
				const body = (await req.json().catch(() => null)) as { reviewer?: unknown } | null;
				try {
					return json({ run: guardBench.start(body?.reviewer === true) });
				} catch (e) {
					if (e instanceof BenchBusy) return fail(e.message, 409);
					return fail(`Could not start the benchmark: ${(e as Error).message}`, 500);
				}
			}
			return json(guardBench.info());
		case "/api/guard/bench/cancel":
			if (req.method !== "POST") return fail("POST required", 405);
			return json({ cancelled: guardBench.cancel() });
		case "/api/guard/bench/preview": {
			// What an Allow (or any change of thresholds) would let through, tried on the shipped harmful cases with the classifier alone.
			if (req.method !== "POST") return fail("POST required", 405);
			const body = (await req.json().catch(() => null)) as { thresholds?: unknown } | null;
			try {
				return json({ preview: guardBench.preview(body?.thresholds) });
			} catch (e) {
				if (e instanceof GuardConfigError) return fail(e.message);
				return fail(`Could not try the change: ${(e as Error).message}`, 500);
			}
		}
		case "/api/guard/log": {
			const q = url.searchParams;
			const limit = Math.min(1000, Math.max(1, Math.trunc(Number(q.get("limit"))) || 200));
			const outcome = GUARD_OUTCOMES.find((o) => o === q.get("outcome"));
			const by = GUARD_BYS.find((b) => b === q.get("by"));
			return json(
				guardLog.query({
					limit,
					...(q.get("before") ? { before: q.get("before") as string } : {}),
					...(outcome ? { outcome } : {}),
					...(by ? { by } : {}),
					...(q.get("q") ? { text: (q.get("q") as string).slice(0, 200) } : {}),
					...(q.get("conversation") ? { conversation: q.get("conversation") as string } : {}),
				}),
			);
		}
		case "/api/guard/decisions": {
			// By the transcript file (what a page knows of a subagent without reading it) or by the session's id.
			const file = url.searchParams.get("file") ?? "";
			const session = url.searchParams.get("session") ?? "";
			if (file === "" && session === "")
				return fail("Name the session or the transcript file whose decisions are wanted");
			return json({ decisions: file !== "" ? guardLog.ofFile(file, 500) : guardLog.ofSession(session, 500) });
		}
		case "/api/prefs":
			if (req.method === "POST") {
				const body = (await req.json().catch(() => null)) as { changes?: unknown } | null;
				// "Keep the Mac awake while a conversation works" is the person's (#647): a page that holds only the token (one on
				// the network) would be turning off the protection of the conversations it drives while they work. Its key is
				// refused with the rest, not silently dropped, so the page can say why.
				if (!fromOwner(req) && isRecord(body?.changes) && Object.hasOwn(body.changes, PREF.keepAwake))
					return fail("Keep the Mac awake is changed from your own page", 403);
				// Whether conversations have a browser at all, and whether it updates itself, are the person's who manages the
				// browser (`isOwnerPage`).
				if (
					isRecord(body?.changes) &&
					(Object.hasOwn(body.changes, PREF.browser) || Object.hasOwn(body.changes, PREF.browserAutoUpdate)) &&
					!fromOwner(req)
				)
					return fail(
						"The browser is turned on and off, and its automatic updates, from this computer, or from a page signed in with your account",
						403,
					);
				// Whether the app looks for its own updates and installs them by itself are the person's who may update it
				// (`isOwnerPage`, as for `/api/update*`): a page that holds only the token must not have the app replace itself.
				if (
					isRecord(body?.changes) &&
					(Object.hasOwn(body.changes, PREF.appUpdateCheck) || Object.hasOwn(body.changes, PREF.appAutoUpdate)) &&
					!fromOwner(req)
				)
					return fail(UPDATE_NOT_HERE, 403);
				// Automatic extension updates can reload running conversations, which a token-only page cannot trigger.
				if (isRecord(body?.changes) && Object.hasOwn(body.changes, PREF.extensionsAutoUpdate) && !fromOwner(req))
					return fail("Automatic extension updates are changed from your own page", 403);
				// How the app looks and is laid out belongs to the device (`DEVICE_PREF_KEYS`, while `perDevice`): what a page that
				// is not on this computer says of it stays on that page, and is dropped here rather than refused, so that the rest
				// of its change still goes through.
				const changes =
					!onThisComputer.has(req) && perDevice(uiPrefs.snapshot()) && isRecord(body?.changes)
						? Object.fromEntries(Object.entries(body.changes).filter(([key]) => !isDevicePref(key)))
						: body?.changes;
				try {
					return json(pageSnapshot(applyPrefs(changes), onThisComputer.has(req)));
				} catch (e) {
					if (e instanceof PrefsError) return fail(e.message);
					throw e;
				}
			}
			return json(pageSnapshot(uiPrefs.snapshot(), onThisComputer.has(req)));
		case "/api/pins":
			if (req.method === "POST") {
				const body = await bodyObject<{ file?: unknown; pinned?: unknown }>(req);
				const file = typeof body.file === "string" ? store.resolveSessionPath(body.file) : null;
				if (!file) return fail("Unknown session file", 404);
				try {
					return json(await pins.set(file, body.pinned === true));
				} catch (e) {
					return fail((e as Error).message, 500);
				}
			}
			return json(await pins.list());
		case "/api/favorite-models":
			if (req.method === "POST") {
				const body = await bodyObject<{ model?: unknown; on?: unknown }>(req);
				// `provider/model-id`, as omp names models.
				if (typeof body.model !== "string" || !/^[^\s/]+\/\S+$/.test(body.model) || body.model.length > 200)
					return fail("Bad model id");
				return json(favoriteModels.set([body.model], body.on === true));
			}
			return json(favoriteModels.list());
		case "/api/approval": {
			// The default approval mode of new conversations: null follows omp's own setting, which is reported with it.
			if (req.method === "POST") {
				// Every later conversation of the person's starts in it: theirs to lower, not a page's that holds only the token (#228).
				if (!fromOwner(req)) return fail(APPROVAL_NOT_HERE, 403);
				const body = await bodyObject<{ mode?: unknown }>(req);
				if (body.mode !== null && !isApprovalMode(body.mode)) return fail("Bad approval mode");
				const refused = body.mode === null ? null : modeTooNew(body.mode);
				if (refused) return fail(refused);
				approval.setDefault(body.mode);
			}
			return json({ mode: approval.defaultMode(), omp: await approval.configured() });
		}
		case "/api/approval/session": {
			// The mode a conversation without a running omp starts in when it is opened: what the user last picked for
			// it, else their default, else omp's own setting for its folder (`ApprovalStore.startingMode`); `omp` names
			// that setting when it is none of the modes the page can set.
			const file = store.resolveSessionPath(q.get("file") ?? "");
			if (!file) return fail("Unknown session file", 404);
			const cwd = (await store.get(file))?.cwd ?? cfg.sessionsDir;
			return json(await approval.startingMode(cwd, file));
		}
		case "/api/model-preset/session": {
			// The preset a conversation without a running omp comes back on (what the user switched it to; null: the
			// global config's roles). A running omp says so itself, in its `LiveInfo`.
			const key = conversationKey(q.get("file") ?? "");
			if (!key) return fail("Unknown session file", 404);
			return json({ models: approval.sessionModels(key) });
		}
		case "/api/compact-at": {
			// Where a conversation compacts: omp's `compaction.thresholdPercent` / `thresholdTokens` (see `shared/compact-at.ts`).
			// POST changes omp's own default, as `omp config set` does in the terminal (`at` null: omp's default again), and
			// answers with what omp's configuration says now. `?file=` adds the point the conversation chose for itself
			// (`session`), which its own overlay holds; `?live=` names a running process, whose `LiveInfo.compactAt` is the
			// truth of what it was told.
			if (req.method === "POST") {
				const body: unknown = await req.json().catch(() => null);
				if (!isRecord(body) || !("at" in body)) return fail("Bad value");
				// `at` null is omp's default again; anything else must be a point this page can set, never a guess.
				if (body.at !== null && compactAtOf(body.at) === null) return fail("Bad value");
				try {
					await configureCompactAt(cfg, {}, compactAtOf(body.at));
				} catch (e) {
					return fail((e as Error).message, 500);
				}
			}
			const file = q.get("file");
			const key = file === null ? null : conversationKey(file);
			if (file !== null && !key) return fail("Unknown session file", 404);
			return json({
				omp: await ownCompactAt.get(),
				session: key ? approval.sessionCompact(key) : null,
			});
		}
		case "/api/compact-at/session": {
			// One conversation's own point (`at` null: omp's configuration again). Its file need not be written yet.
			if (req.method !== "POST") return fail("POST required", 405);
			const body: unknown = await req.json().catch(() => null);
			const key = isRecord(body) && typeof body.file === "string" ? conversationKey(body.file) : null;
			if (!key) return fail("Unknown session file", 404);
			if (!isRecord(body) || !("at" in body)) return fail("Bad value", 400);
			if (body.at !== null && compactAtOf(body.at) === null) return fail("Bad value", 400);
			const at = compactAtOf(body.at);
			try {
				await pool.setCompact(key, at);
			} catch (e) {
				return fail((e as Error).message, 409);
			}
			return json({ omp: await ownCompactAt.get(), session: at });
		}
		case "/api/subagent-concurrency": {
			// How many subagents run at once: omp's `task.maxConcurrency` (see `shared/subagent-concurrency.ts`). POST changes
			// omp's own value, as `omp config set` does in the terminal (`limit` null: omp's default again), and answers with
			// what omp's configuration says now. `?file=` adds the limit the conversation chose for itself (`session`), which its
			// own overlay holds.
			if (req.method === "POST") {
				const body: unknown = await req.json().catch(() => null);
				if (!isRecord(body) || !("limit" in body)) return fail("Bad value");
				// `limit` null is omp's default again; anything else must be a count this page offers, never a guess.
				if (body.limit !== null && concurrencyOf(body.limit) === null) return fail("Bad value");
				try {
					await configureConcurrency(cfg, concurrencyOf(body.limit));
				} catch (e) {
					return fail((e as Error).message, 500);
				}
			}
			const file = q.get("file");
			const key = file === null ? null : conversationKey(file);
			if (file !== null && !key) return fail("Unknown session file", 404);
			return json({
				omp: await ownConcurrency.get(),
				session: key ? approval.sessionConcurrency(key) : null,
			});
		}
		case "/api/subagent-concurrency/session": {
			// One conversation's own limit (`limit` null: omp's configuration again). Its file need not be written yet.
			if (req.method !== "POST") return fail("POST required", 405);
			const body: unknown = await req.json().catch(() => null);
			const key = isRecord(body) && typeof body.file === "string" ? conversationKey(body.file) : null;
			if (!key) return fail("Unknown session file", 404);
			if (!isRecord(body) || !("limit" in body)) return fail("Bad value", 400);
			if (body.limit !== null && concurrencyOf(body.limit) === null) return fail("Bad value", 400);
			const limit = concurrencyOf(body.limit);
			try {
				await pool.setConcurrency(key, limit);
			} catch (e) {
				return fail((e as Error).message, 409);
			}
			return json({ omp: await ownConcurrency.get(), session: limit });
		}
		case "/api/advisor":
			// Whether omp's own configuration runs the advisor (`advisor.enabled`, see `shared/advisor.ts`): what New chat's
			// switch starts at. The session panel's star changes it (`/api/controls/default`, setting `advisor`).
			return json({ omp: await ownAdvisor.get() });
		case "/api/advisor/live": {
			// Whether the advisor reviews one running conversation: a line of its process's overlay, which omp reloads by itself
			// (the next turn is reviewed, or not, without a restart), kept with the conversation for when it is opened again.
			if (req.method !== "POST") return fail("POST required", 405);
			const body: unknown = await req.json().catch(() => null);
			const live = isRecord(body) && typeof body.liveId === "string" ? pool.get(body.liveId) : undefined;
			if (!live || live.info.exited) return fail("Live session not found", 404);
			if (!isRecord(body) || typeof body.on !== "boolean") return fail("on must be true or false", 422);
			try {
				await live.setAdvisor(body.on);
			} catch (e) {
				return fail(`Could not change the advisor: ${(e as Error).message}`, 409);
			}
			return json({ on: body.on });
		}
		case "/api/remote-run/live": {
			// The saved computers one running conversation may run commands on (`remote_run`, see `server/remote-run/`): the
			// person's choice, kept with the conversation for when it is opened again, and given to its omp without a restart.
			// The person's own pages only (`/api/remote-run*` is an owner route; asked again here): no tool can reach this.
			if (req.method !== "POST") return fail("POST required", 405);
			if (!fromOwner(req)) return fail(REMOTE_RUN_NOT_HERE, 403);
			const body: unknown = await req.json().catch(() => null);
			const live = isRecord(body) && typeof body.liveId === "string" ? pool.get(body.liveId) : undefined;
			if (!live || live.info.exited) return fail("Live session not found", 404);
			try {
				return json({ macIds: await remoteRun.choose(live, isRecord(body) ? body.macIds : undefined) });
			} catch (e) {
				if (e instanceof RemoteRunError) return fail(e.message, e.status);
				throw e;
			}
		}
		case "/api/usage-reset-wait": {
			// Whether a failed turn waits out its provider's usage limit is omp's own retry (`retry.waitForUsageReset`):
			// POST changes it as `omp config set` does, and the answer is what `omp config get` says now, with the
			// choice made for the conversation in `?file=` (null: it follows omp's).
			if (req.method === "POST") {
				const body = await bodyObject<{ enabled?: unknown }>(req);
				if (typeof body.enabled !== "boolean") return fail("Bad value");
				try {
					await approval.configureUsageWait(body.enabled);
				} catch (e) {
					return fail((e as Error).message, 500);
				}
			}
			const file = q.get("file");
			const key = file === null ? null : conversationKey(file);
			if (file !== null && !key) return fail("Unknown session file", 404);
			return json({ omp: await ownUsageWait.get(), session: key ? approval.sessionUsageWait(key) : null });
		}
		case "/api/usage-reset-wait/session": {
			// One conversation's own choice (`enabled` null: omp's setting again). Its file need not be written yet.
			if (req.method !== "POST") return fail("POST required", 405);
			const body = await bodyObject<{ file?: unknown; enabled?: unknown }>(req);
			const key = typeof body.file === "string" ? conversationKey(body.file) : null;
			if (!key) return fail("Unknown session file", 404);
			if (body.enabled !== null && typeof body.enabled !== "boolean") return fail("Bad value");
			try {
				await pool.setUsageWait(key, body.enabled);
			} catch (e) {
				return fail((e as Error).message, 409);
			}
			return json({ omp: await ownUsageWait.get(), session: body.enabled });
		}
		case "/api/model-guidance": {
			// The model guidance templates (#641): what Settings › Model guidance edits and the New chat picker offers. Every
			// page may read them (a phone's New chat offers the same list); a change is made from the person's own page only
			// (`isOwnerPage`: this computer's, or one signed in through Access), as the guard's settings are: what a template
			// says is put into the system prompt of every conversation that picks it, and a page that holds only the token (one
			// on the network) must not write into it.
			if (req.method === "POST") {
				if (!fromOwner(req)) return fail(GUIDANCE_NOT_HERE, 403);
				const body = (await req.json().catch(() => null)) as {
					template?: unknown;
					remove?: unknown;
					update?: unknown;
				} | null;
				try {
					const set =
						body?.remove !== undefined
							? modelGuidance.remove(body.remove)
							: // `update`: a conversation's tab saves its edit into the template it came from (#715), which must still be there.
								modelGuidance.save(body?.template, body?.update === true);
					// Every running conversation that uses a template carries what it says now from its next turn, and the
					// pages that show it are told (the text, and a new name) (v0.12.2).
					pool.followGuidanceTemplates();
					return json(set);
				} catch (e) {
					// The word as well as the text: the page says it in its own language.
					if (e instanceof GuidanceStoreError)
						return json({ error: guidanceProblemText(e.problem), problem: e.problem }, 422);
					return fail(`Could not save the guidance template: ${(e as Error).message}`, 500);
				}
			}
			return json(modelGuidance.snapshot());
		}
		case "/api/model-guidance/restore": {
			// Put the shipped templates back as they ship (the ones the person deleted come back, the ones they edited are
			// set to the shipped text; templates they made are left alone). The person's own page only, as a change is.
			if (req.method !== "POST") return fail("POST required", 405);
			if (!fromOwner(req)) return fail(GUIDANCE_NOT_HERE, 403);
			try {
				const set = modelGuidance.restoreDefaults();
				pool.followGuidanceTemplates();
				return json(set);
			} catch (e) {
				return fail(`Could not restore the shipped guidance: ${(e as Error).message}`, 500);
			}
		}
		case "/api/model-guidance/session": {
			// What one conversation carries, by its live id (`live`), or what would be carried for a session file that has
			// no process now (`file`: the choice kept for it when it was last open), with the templates it may pick from, and
			// how many other conversations use each template (`others`: the tab asks before it saves into one that is shared).
			const liveId = q.get("live");
			if (liveId !== null) {
				const live = pool.get(liveId);
				if (!live || live.info.exited) return fail("Live session not found", 404);
				const own = live.info.sessionFile ? sessionKey(live.info.sessionFile) : null;
				return json({
					guidance: live.info.guidance ?? null,
					templates: modelGuidance.snapshot(),
					others: modelGuidance.sessions.usersByTemplate(own),
				});
			}
			const file = store.resolveSessionPath(q.get("file") ?? "");
			if (!file) return fail("Unknown session file", 404);
			// No process: what was kept is what its next opening carries, and is changed through `/api/model-guidance/live`
			// with `file` (#715). `live` is false: nothing runs that reads it now.
			return json({
				guidance: liveGuidanceOf(pool.keptGuidance(file), modelGuidance.templates(), false),
				templates: modelGuidance.snapshot(),
				others: modelGuidance.sessions.usersByTemplate(sessionKey(file)),
			});
		}
		case "/api/model-guidance/live": {
			// One conversation's guidance changes (`guidance` null, or empty: none). It reaches the process's next turn
			// without a restart when its omp runs the extension, and the choice is kept for its next opening either way.
			// A conversation named by its session `file` that has no process (#715) has the choice kept for when it is
			// opened; one whose process runs is changed in it, as by its live id. The person's own page only, as the
			// conversation's own guard settings are: both put words into what its agent is told.
			if (req.method !== "POST") return fail("POST required", 405);
			if (!fromOwner(req)) return fail(GUIDANCE_NOT_HERE, 403);
			const body = (await req.json().catch(() => null)) as {
				liveId?: unknown;
				file?: unknown;
				guidance?: unknown;
			} | null;
			const file =
				typeof body?.liveId !== "string" && typeof body?.file === "string" ? store.resolveSessionPath(body.file) : null;
			if (typeof body?.liveId !== "string" && !file) return fail("Unknown session file", 404);
			const live = typeof body?.liveId === "string" ? pool.get(body.liveId) : file ? pool.liveOfFile(file) : undefined;
			if (typeof body?.liveId === "string" && (!live || live.info.exited)) return fail("Live session not found", 404);
			let asked: SessionGuidance | null;
			try {
				asked = parseSessionGuidance(body?.guidance);
			} catch (e) {
				return fail((e as Error).message, 422);
			}
			try {
				if (live && !live.info.exited) return json({ guidance: live.setGuidance(pool.pickedGuidance(asked)) });
				const kept = pool.keepGuidanceFor(file as string, pool.pickedGuidance(asked));
				return json({ guidance: liveGuidanceOf(kept, modelGuidance.templates(), false) });
			} catch (e) {
				return fail(`Could not change the conversation's guidance: ${(e as Error).message}`, 409);
			}
		}
		case "/api/model-guidance/conflicts": {
			// The guidance conflict check (v0.13.0): `text`, the guidance the conversation (`liveId`, or its session `file`) was
			// just given, compared with its folder's AGENTS.md and the like and the project's memories by a small model. It
			// writes nothing: the page proposes each change for the person to apply. The person's own page only (this
			// computer's, or one signed in through Access): it shows what omp remembers (`/api/memory*`, the owner's alone) and
			// its proposals are applied through that memory, so a page that may not open the Memory page is not shown it here.
			if (req.method !== "POST") return fail("POST required", 405);
			if (!fromOwner(req)) return fail("The conflict check runs from your own page: it reads what omp remembers", 403);
			const body: unknown = await req.json().catch(() => null);
			if (!isRecord(body) || typeof body.text !== "string" || body.text.length > GUIDANCE_MAX)
				return fail("Bad value", 422);
			const cwd = await conversationCwd(
				typeof body.liveId === "string" ? body.liveId : null,
				typeof body.file === "string" ? body.file : null,
			);
			if (!cwd) return fail("Unknown conversation", 404);
			return json(await (await guidanceConflicts()).check(cwd, body.text));
		}
		case "/api/quota-floor": {
			// The quota floor (#652): for each provider that has one, the share of a usage window that may be left before the work
			// in progress is held. Every page may read it; a change follows `/api/usage-reset-wait`, the setting beside it that is
			// about the same quota: a floor is a number, and a conversation that does not want one can "Continue anyway". It
			// reaches the conversations that work now at their next look at the quota.
			if (req.method === "POST") {
				const body = (await req.json().catch(() => null)) as unknown;
				if (!isRecord(body)) return fail("Bad value", 422);
				try {
					const settings = quotaFloor.set(body.provider, "floor" in body ? body.floor : undefined);
					pool.quotaFloorChanged();
					return json(settings);
				} catch (e) {
					if (e instanceof FloorError) return fail(e.message, 422);
					return fail(`Could not save the floor: ${(e as Error).message}`, 500);
				}
			}
			return json(quotaFloor.settings());
		}
		case "/api/questions":
			// The list of unattended mode's questions (#646). Every page may read it, as it may read the conversations the
			// questions are from; the pages are told the counts on every change (`questions`), and read the list when they open it.
			return json(unattendedMode.questions.list());
		case "/api/questions/answer": {
			// The person answers a question: the answer goes to its conversation as a message like any other (while the
			// conversation works, queued behind its turn or, as the person chooses (`delivery: "steer"`), steered into it;
			// waking it when it is idle or closed), under the rules every message a page sends is under (`turnRefusal`: a
			// remote page's turn is the confirm-risky setting's). The question is marked answered only once the message is on
			// its way: one that could not be sent stays open.
			if (req.method !== "POST") return fail("POST required", 405);
			const body = (await req.json().catch(() => null)) as unknown;
			const asked = isRecord(body) ? unattendedMode.questions.get(body.id) : undefined;
			if (!asked) return fail("That question is not in the list any more", 404);
			if (asked.state !== "open") return fail("That question is answered or dismissed already", 409);
			const answer = cleanAnswer(asked, body);
			if (!answer) return fail("Choose an option or write an answer", 422);
			const delivery = isRecord(body) && body.delivery !== undefined ? body.delivery : "followUp";
			if (delivery !== "followUp" && delivery !== "steer") return fail("Send it after the turn or steer it in", 422);
			if (!asked.session)
				return fail("The conversation this question is from is not known, so the answer cannot be sent", 409);
			if (answering.has(asked.id)) return fail("That question is being answered", 409);
			answering.add(asked.id);
			try {
				const remote = !onThisComputer.has(req);
				const live = await pool.open({ kind: "resume", sessionFile: asked.session }, cwdOfSessionFile);
				const refusal = turnRefusal(live, remote, fromOwner(req));
				if (refusal) return fail(refusal, 403);
				if (!fromOwner(req)) remoteTouched.add(live.info.liveId);
				else remoteTouched.delete(live.info.liveId);
				noteDriver(live.info.liveId, remoteOf.get(req) ?? null);
				// A paused conversation is continued first, as the composer does.
				if (live.info.pausedAt !== null) await live.resume();
				// The turn the answer starts is not told the question still waits (#694); `finally` tells it again if not sent.
				live.writeUnattended(asked.id);
				const sent = await live.rpc(
					{
						type: "prompt",
						message: answerMessage(asked, answer),
						// While it works the answer is queued behind the turn, or steered into it; omp starts a turn with it when it is idle.
						...(live.info.streaming ? { streamingBehavior: delivery } : {}),
					},
					{ user: true },
				);
				if (!sent.success) return fail(sent.error ?? "The conversation did not take the answer", 409);
				try {
					return json({ question: unattendedMode.questions.answer(asked.id, answer) });
				} catch (e) {
					if (e instanceof QuestionError) throw e;
					// The conversation has the answer; only the list could not say so, and still shows the question open.
					return fail(`The answer was sent, but it could not be marked answered: ${(e as Error).message}`, 409);
				}
			} catch (e) {
				if (e instanceof QuestionError) return fail(e.message, 409);
				const info = errorInfoOf(e);
				return fail(`The answer could not be sent: ${(e as Error).message}`, 409, info ?? undefined);
			} finally {
				answering.delete(asked.id);
				if (unattendedMode.questions.get(asked.id)?.state === "open") pool.rewriteUnattended();
			}
		}
		case "/api/questions/dismiss": {
			// The person has no answer for it: nothing is sent to the conversation, and the question leaves the open list. One
			// whose answer is on its way is not dismissed (#393): the conversation would have the answer and the list say none.
			if (req.method !== "POST") return fail("POST required", 405);
			const body = (await req.json().catch(() => null)) as unknown;
			const id = isRecord(body) ? body.id : undefined;
			if (typeof id === "string" && answering.has(id)) return fail("That question is being answered", 409);
			try {
				return json({ question: unattendedMode.questions.dismiss(id) });
			} catch (e) {
				if (e instanceof QuestionError) return fail(e.message, e.problem === "unknown" ? 404 : 409);
				throw e;
			}
		}
		case "/api/unattended": {
			// The instruction the main agent is told while a conversation is unattended (Settings › Unattended mode). Every page
			// may read it; a change is the person's own page's, as the model guidance's templates are: what it says is put into
			// the system prompt of every conversation that is unattended (see `isOwnerRoute`).
			if (req.method === "POST") {
				if (!fromOwner(req)) return fail("The instruction is changed from your own page", 403);
				const body = (await req.json().catch(() => null)) as unknown;
				const text = isRecord(body) ? body.instruction : undefined;
				if (text !== null && typeof text !== "string") return fail("Not an instruction", 422);
				try {
					const settings = unattendedMode.setInstruction(text);
					// What a conversation that is unattended is told changes at its next turn.
					pool.rewriteUnattended();
					return json(settings);
				} catch (e) {
					if (e instanceof InstructionError) return fail(instructionProblemText(e.problem), 422);
					return fail(`Could not save the instruction: ${(e as Error).message}`, 500);
				}
			}
			return json(unattendedMode.settings());
		}
		case "/api/unattended/session": {
			// Whether one conversation is unattended, by its live id (`live`), or what was kept for a session file that has no
			// process now (`file`).
			const liveId = q.get("live");
			if (liveId !== null) {
				const live = pool.get(liveId);
				if (!live || live.info.exited) return fail("Live session not found", 404);
				return json({ on: live.unattendedChoice, unattended: live.info.unattended ?? null });
			}
			const file = store.resolveSessionPath(q.get("file") ?? "");
			if (!file) return fail("Unknown session file", 404);
			return json({ on: pool.keptUnattended(file), unattended: null });
		}
		case "/api/unattended/live": {
			// One conversation is turned unattended, or back. It reaches the process's next turn without a restart when its omp
			// runs the extension, and is kept for its next opening either way. Every page may do it, a phone's included: it is
			// the person leaving the desk, and what the agent is told is the instruction as set on this computer.
			if (req.method !== "POST") return fail("POST required", 405);
			const body = (await req.json().catch(() => null)) as unknown;
			const live = isRecord(body) && typeof body.liveId === "string" ? pool.get(body.liveId) : undefined;
			if (!live || live.info.exited) return fail("Live session not found", 404);
			if (!isRecord(body) || typeof body.on !== "boolean") return fail("on must be true or false", 422);
			try {
				return json({ on: body.on, unattended: live.setUnattended(body.on) ?? null });
			} catch (e) {
				return fail(`Could not change unattended mode: ${(e as Error).message}`, 409);
			}
		}
		case "/api/session/delete-preview": {
			// What the delete dialogs offer to move to the Trash with the conversations (`DeleteCleanup.preview`): nothing moves.
			if (req.method !== "POST") return fail("POST required", 405);
			const body = await bodyObject<{ files?: unknown }>(req);
			if (!Array.isArray(body.files) || !body.files.every((f) => typeof f === "string")) return fail("files required");
			const targets: CleanupTarget[] = [];
			for (const requested of body.files as string[]) {
				const file = store.resolveSessionPath(requested);
				if (!file) return fail("Unknown session file", 404);
				targets.push({ file, cwd: (await sessionTarget(file)).cwd });
			}
			// A page that is not the person's own changes no file here unless it may send files (#368): it is offered nothing.
			if (!mayTrash(req)) return json({ trash: false, previews: [] } satisfies DeletePreviewAnswer);
			const answer = await deleteCleanup.preview(targets);
			// Each preview under the name the page gave its conversation.
			answer.previews.forEach((preview, i) => {
				preview.file = (body.files as string[])[i];
			});
			return json(answer);
		}
		case "/api/session/rename":
		case "/api/session/delete": {
			if (req.method !== "POST") return fail("POST required", 405);
			const body = await bodyObject<{ file?: unknown; title?: unknown; trash?: unknown }>(req);
			const file = typeof body.file === "string" ? store.resolveSessionPath(body.file) : null;
			if (!file) return fail("Unknown session file", 404);
			const picks = trashPicksOf(body.trash);
			if (picks === null) return fail("trash must be a list of the paths the preview gave");
			if (picks.length && !mayTrash(req)) return fail(TRASH_REFUSED, 403);
			const target = await sessionTarget(file);
			let startedInstead: string | null = null;
			try {
				if (p === "/api/session/rename") {
					const title = typeof body.title === "string" ? body.title.trim() : "";
					if (!title) return fail("Title required");
					await actions.rename(target, title);
				} else {
					const key = sessionKey(file);
					await keepProjectsOfForks([file]);
					startedInstead = await actions.delete(target);
					archived.set([file], false);
					dismissQuestionsOf([file, startedInstead]);
					await closeBrowserOf(key);
				}
			} catch (e) {
				// Working, asking or paused, or open in a terminal's omp: nothing was touched, and the conversation goes on.
				if (e instanceof SessionBusyError || e instanceof SessionOpenElsewhereError) return fail(e.message, 409);
				throw e;
			}
			await store.refresh(true);
			if (p === "/api/session/delete" && picks.length) {
				const trashed = await deleteCleanup.moveAfter(
					[{ file, cwd: target.cwd, startedInstead }],
					new Map([[file, picks]]),
				);
				return json({ ok: true, trashed: trashed[file] });
			}
			return json({ ok: true });
		}
		case "/api/session/move": {
			// Another folder for a conversation (omp's `/move`, see `SessionActions.move`): named by its file, or by its process
			// when it has no file yet (a new chat before its first reply). The project files stay where they are.
			if (req.method !== "POST") return fail("POST required", 405);
			const body = (await req.json().catch(() => null)) as {
				file?: unknown;
				liveId?: unknown;
				folder?: unknown;
			} | null;
			let folder: string;
			try {
				folder = await git.directoryOf(typeof body?.folder === "string" ? body.folder : "");
			} catch (e) {
				return fail((e as Error).message);
			}
			const file = typeof body?.file === "string" ? store.resolveSessionPath(body.file) : null;
			const byId = typeof body?.liveId === "string" ? pool.get(body.liveId) : undefined;
			const listed = file ? pool.list().find((l) => !l.exited && l.sessionFile === file) : undefined;
			const running = byId && !byId.info.exited ? byId : listed ? pool.get(listed.liveId) : undefined;
			// Both named, they must be one conversation: a process that is on another file now (it moved since the page asked)
			// is not the conversation the page meant.
			if (byId && !byId.info.exited && file && byId.info.sessionFile !== file)
				return fail("This conversation is no longer in that file; look again and retry", 409);
			if (!file && !running) return fail("Unknown session file", 404);
			const from = running?.info.sessionFile ?? file;
			try {
				const moved = await actions.move({
					target: from ? await sessionTarget(from) : null,
					running,
					folder,
					// A conversation whose own folder is gone (#28) starts for the move in an empty folder of the app's own: not in
					// the one it moves to, where `/move` would find it already is and file nothing, and with nothing to run but
					// `/move` (the process is ended after it). One whose folder is there starts there, as always.
					open: () => {
						const staging = join(cfg.dataDir, "move-staging");
						mkdirSync(staging, { recursive: true, mode: 0o700 });
						return pool.open({ kind: "resume", sessionFile: from as string, folder: staging }, cwdOfSessionFile);
					},
				});
				await store.refresh(true);
				return json(moved);
			} catch (e) {
				if (e instanceof SessionBusyError || e instanceof SessionOpenElsewhereError) return fail(e.message, 409);
				return fail((e as Error).message, 500);
			}
		}
		case "/api/sessions/delete": {
			// Bulk delete through omp, one session at a time; reports per-file failures. What was ticked to go to the Trash
			// (`trash`: the paths of each conversation, by its file) moves once every delete is done (`DeleteCleanup.moveAfter`).
			if (req.method !== "POST") return fail("POST required", 405);
			const body = await bodyObject<{ files?: unknown; trash?: unknown }>(req);
			if (!Array.isArray(body.files) || !body.files.every((f) => typeof f === "string")) return fail("files required");
			const trashBody = (body.trash ?? {}) as Record<string, unknown>;
			if (typeof trashBody !== "object" || trashBody === null || Array.isArray(trashBody))
				return fail("trash must be an object");
			const picks = new Map<string, TrashPick[]>();
			for (const requested of body.files as string[]) {
				const listed = trashPicksOf(trashBody[requested]);
				if (listed === null) return fail("trash must list the paths the preview gave");
				const file = store.resolveSessionPath(requested);
				if (file && listed.length) picks.set(file, listed);
			}
			if (picks.size && !mayTrash(req)) return fail(TRASH_REFUSED, 403);
			const { deleted, failed, gone } = await deleteFiles(body.files as string[]);
			const trashed = picks.size ? await deleteCleanup.moveAfter(gone, picks) : {};
			return json({ deleted, failed, trashed });
		}
		case "/api/disk-space": {
			// The Disk space page's rows; opening it starts a scan when the last is old.
			if (req.method !== "GET") return fail("GET required", 405);
			diskSpace.scanIfStale();
			return json(await diskSpace.answer());
		}
		case "/api/disk-space/scan": {
			if (req.method !== "POST") return fail("POST required", 405);
			return json({ started: diskSpace.scan() });
		}
		case "/api/disk-space/preview":
		case "/api/disk-space/clean": {
			// The Disk space page's cleanup of one row: its conversations, and what its folder offers to the Trash
			// (`DeleteCleanup.previewFolder`, with the page's rule). Clean deletes the ticked conversations first, then moves
			// the ticked paths, each checked again (`moveFolder`).
			if (req.method !== "POST") return fail("POST required", 405);
			const body = await bodyObject<{ folder?: unknown; files?: unknown; leaving?: unknown; trash?: unknown }>(req);
			const { rows } = await diskPlan();
			const row = rows.find((r) => r.folder === body.folder);
			if (!row) return fail("Not a folder of the Disk space page", 404);
			const cleanable = row.kind !== "protected" && row.real !== null;
			if (p === "/api/disk-space/preview") {
				const leaving = Array.isArray(body.leaving) ? body.leaving.filter((f) => typeof f === "string") : [];
				const conversations = (await diskSpace.conversationsOf(row.folder)).map((c) => ({
					...c,
					busy: Boolean(pool.liveOfFile(c.file)?.holding),
				}));
				const allowed = mayTrash(req);
				const cleanup =
					allowed && cleanable ? await deleteCleanup.previewFolder(row.folder, leaving, otherRows(rows, row)) : null;
				return json({
					folder: row.folder,
					conversations,
					mayTrash: allowed,
					trash: cleanup?.trash ?? false,
					cleanup: cleanup?.trash ? { folder: cleanup.folder, deps: cleanup.deps } : null,
				});
			}
			if (!Array.isArray(body.files) || !body.files.every((f) => typeof f === "string")) return fail("files required");
			const picks = trashPicksOf(body.trash);
			if (picks === null) return fail("trash must be a list of the paths the preview gave");
			const own = new Set(row.files);
			const files = (body.files as string[]).map((f) => store.resolveSessionPath(f));
			if (files.some((f) => f === null || !own.has(f))) return fail("A conversation is not this folder's", 400);
			if (picks.length && !mayTrash(req)) return fail(TRASH_REFUSED, 403);
			if (picks.length && !cleanable) return fail("This folder may not be cleaned up", 400);
			const { deleted, failed, gone } = await deleteFiles(files as string[]);
			const trashed = picks.length
				? await deleteCleanup.moveFolder(row.folder, picks, gone, otherRows(rows, row))
				: { moved: [], notMoved: [] };
			diskSpace.forget([...(row.real ? [row.real] : []), ...deleted]);
			return json({ deleted, failed, trashed });
		}
		case "/api/archive":
			if (req.method === "POST") {
				const body = await bodyObject<{ files?: unknown; archived?: unknown }>(req);
				if (!Array.isArray(body.files)) return fail("files required");
				const files = body.files.map((f) => (typeof f === "string" ? store.resolveSessionPath(f) : null));
				if (files.some((f) => !f)) return fail("Unknown session file", 404);
				return json(archived.set(files as string[], body.archived === true));
			}
			return json(archived.list());
		case "/api/chat-projects":
		case "/api/chat-projects/create":
		case "/api/chat-projects/rename":
		case "/api/chat-projects/folder":
		case "/api/chat-projects/collapse":
		case "/api/chat-projects/assign":
		case "/api/chat-projects/reorder":
		case "/api/chat-projects/delete": {
			// The sidebar's projects: writable from every page that holds the token, as the pins and the archive are (they are
			// how a page looks at the list, not a setting of this computer). A folder is checked to be one, as the folder
			// picker lists them to every page; nothing on disk is changed.
			if (p === "/api/chat-projects" && req.method !== "POST") return json(await chatProjects.list());
			if (req.method !== "POST") return fail("POST required", 405);
			const body = await bodyObject(req);
			const id = typeof body.id === "string" ? body.id : "";
			const name = typeof body.name === "string" ? body.name : "";
			// A folder that is not a string is none; one that is a string the store checks.
			const folder = typeof body.folder === "string" ? body.folder : null;
			const sessions: unknown[] = Array.isArray(body.sessions) ? body.sessions : [];
			try {
				switch (p) {
					case "/api/chat-projects/create":
						return json(await chatProjects.create(name, folder, sessions));
					case "/api/chat-projects/rename":
						return json(await chatProjects.rename(id, name));
					case "/api/chat-projects/folder":
						return json(await chatProjects.setFolder(id, folder));
					case "/api/chat-projects/collapse":
						return json(await chatProjects.setCollapsed(id, body.collapsed === true));
					case "/api/chat-projects/assign":
						return json(await chatProjects.assign(sessions, typeof body.project === "string" ? body.project : null));
					case "/api/chat-projects/reorder":
						return json(await chatProjects.reorder(id, typeof body.delta === "number" && body.delta < 0 ? -1 : 1));
					default:
						// No DELETE from a page's button without a body: the id names the project either way.
						return json(await chatProjects.remove(id));
				}
			} catch (e) {
				if (e instanceof ChatProjectError) return fail(e.message, e.status, errorInfoOf(e) ?? undefined);
				throw e;
			}
		}
	}
	if (p.startsWith("/api/migrate/")) return (await (await migrateService()).handle(req, url)) ?? fail("Not found", 404);
	if (p === "/api/memory" || p.startsWith("/api/memory/")) return (await memoryService()).handle(req, url);
	// Semantic search: its status and search to every page that holds the token, as the full-text search is; turning it on
	// (a download, a process) or off (a deletion) to the person's own page alone (`SemanticService.handle`).
	if (p === "/api/semantic" || p.startsWith("/api/semantic/"))
		return (await semanticService()).handle(req, url, fromOwner(req));
	// Ask agent for help (the owner's: `isOwnerRoute`, refused to any other page in `route`).
	if (p === "/api/settings-help" || p.startsWith("/api/settings-help/"))
		return handleSettingsHelp(req, url, settingsHelp, fromOwner(req), { json, fail });
	// Not local-only (phones come in through the tunnel): the token (or Access) is the gate, as for the conversations.
	if (p === PUSH_API || p.startsWith(`${PUSH_API}/`))
		return (await pushService()).handle(req, url, { remote: remoteOf.has(req) });
	if (p === "/api/omp" || p.startsWith("/api/omp/")) return omp.handle(req, url);
	if (p === "/api/update" || p.startsWith("/api/update/")) return (await appUpdater()).handle(req, url);
	// A finished download of the built-in browser, under the File transfer rules (a page not on this computer gets it only
	// when it may download files, never a private key or a protected place's).
	const fetched = /^\/api\/browser\/downloads\/([^/]+)\/file$/.exec(p);
	if (fetched) {
		const d = browser.download(fetched[1] ?? "");
		if (!d) return fail("No such download", 404);
		if (d.state !== "done") return fail("That download has not finished", 409);
		return folder.sendFile(req, d.path, transferEnv(req, peer));
	}
	if (p === "/api/browser" || p.startsWith("/api/browser/"))
		return browser.handle(req, url, { remote: remoteOf.get(req) ?? null, local: onThisComputer.has(req) });
	// Who a request through Access is: a change of the settings that would shut that page out is asked about first (#363).
	const remoteAnswer = await remoteAuth.handle(req, url, fromOwner(req), remoteOf.get(req) ?? null);
	if (remoteAnswer) return remoteAnswer;
	// A Mac's sign-in is taken from this computer's own requests only (`onThisComputer`: never one through the tunnel).
	const macsAnswer = await savedMacs.handle(req, url, fromOwner(req), onThisComputer.has(req));
	if (macsAnswer) return macsAnswer;
	// Another computer of the person's copying a file or a folder from or to this one (`remote_copy`): the person's own pages only
	// (`/api/remote-run*` is an owner route; asked again here), which is what that computer's server comes as, through Access.
	if (p === REMOTE_COPY_ROUTE || p.startsWith(`${REMOTE_COPY_ROUTE}/`)) {
		if (!fromOwner(req)) return fail(REMOTE_RUN_NOT_HERE, 403);
		return (await remoteFiles()).handle(req, url, transferEnv(req, peer).who);
	}
	if (p.startsWith("/api/folder/")) {
		return folder.handle(req, url, {
			cwdOf: conversationCwd,
			marks: (cwd, fresh) => git.marks(cwd, { fresh }),
			changes: (cwd, fresh) => git.changes(cwd, { fresh }),
			diff: (cwd, path) => git.diff(cwd, path),
			owner: fromOwner(req),
			transfer: (r, u) =>
				folder.transfer(
					r,
					u,
					{ cwdOf: conversationCwd, marks: (cwd) => git.marks(cwd, { fresh: false }) },
					transferEnv(req, peer),
				),
			env: () => transferEnv(req, peer),
		});
	}
	if (p === "/api/upload") {
		// What this computer lets a page that is not the person's own do with files (Settings › Remote access › File transfer)
		// applies to the composer's upload as well: a page that may not send files here does not send them by this route either.
		if (!fromOwner(req) && remoteAuth.fileTransfer() !== "full") {
			return json(
				{ error: "Receiving files is switched off on this computer", code: "off" } satisfies UploadFailure,
				403,
			);
		}
		// Loaded on the first upload: a page that never sends a file does not have its code in memory.
		const { handleUpload } = await import("./upload.ts");
		// Every omp-webui's data folder, this one's first: the app's is in Application Support, the web version's in `~/.omp-webui`.
		return handleUpload(req, url, {
			cwdOf: conversationCwd,
			dataDirs: [cfg.dataDir, ...knownDataDirs()],
			reserve: reserveFromEnv(process.env.OMP_WEBUI_TRANSFER_RESERVE_BYTES),
		});
	}
	if (p === "/api/model-config" || p.startsWith("/api/model-config/")) return handleModelConfig(req, url, cfg);
	if (p === "/api/plugins" || p.startsWith("/api/plugins/")) {
		// The Plugins page: loaded on its first request. Its reads are every page's that has the token. What it writes
		// installs code omp runs (a plugin's extensions, a skill, a marketplace, an MCP server's command in the user's
		// `mcp.json`): a page that is not the person's own is refused it while it may open no shell, as a terminal is (#209).
		// Nothing changes while an import writes.
		const owner = fromOwner(req);
		if (req.method !== "GET" && !owner && !remoteAuth.remoteShell()) return fail(REMOTE_SHELL_OFF, 403);
		const { handlePlugins } = await import("./omp/plugins.ts");
		return handlePlugins(req, url, await pluginsDeps(owner));
	}
	if (p.startsWith("/api/controls/")) {
		// A plugin or an MCP server turned on in a conversation runs its code there: refused as the Plugins page's writes are.
		const owner = fromOwner(req);
		if ((p === "/api/controls/plugin" || p === "/api/controls/mcp") && !owner && !remoteAuth.remoteShell())
			return fail(REMOTE_SHELL_OFF, 403);
		// Loaded on the first request: the toggles, the todo list and the session defaults are read when a panel opens (#585).
		const { handleControls } = await import("./omp/controls.ts");
		return handleControls(req, url, { cfg, pool, store, reloadRefusal: owner ? null : RELOAD_REFUSED });
	}
	if (p.startsWith("/api/blob/")) {
		const hash = p.slice("/api/blob/".length);
		if (!/^[a-f0-9]{64}$/.test(hash)) return fail("Bad blob id");
		// The images of a profile's conversation are in that profile's agent directory, not the server's own: the hash is
		// of the bytes, so whichever known `blobs` folder has it has the right file.
		const f = sessionRoots
			.blobFolders()
			.map((dir) => join(dir, hash))
			.find((c) => existsSync(c));
		if (!f) return fail("Not found", 404);
		return new Response(Bun.file(f), {
			headers: { "cache-control": "max-age=31536000, immutable" },
		});
	}
	if (p === "/api/export" && req.method === "POST") {
		const file = store.resolveSessionPath(q.get("file") ?? "");
		if (!file) return fail("Unknown session file", 404);
		const { exportSession } = await import("./export.ts");
		const { name, html } = await exportSession(cfg.ompBin, cfg.dataDir, file, sessionRoots.flagsFor(file));
		return new Response(html, {
			headers: {
				"content-type": "text/html",
				"content-disposition": `attachment; filename="${name}"`,
			},
		});
	}
	return fail("Not found", 404);
}

// ------------------------------------------------------------------ websocket

const sendReceipts = new SendReceipts(join(cfg.dataDir, "send-receipts.sqlite"));
const chatUploads = new ChatUploads();
const sender = ({ remote, local }: WsData) => (remote ? `access:${remote.email}` : local ? "local" : "network");

async function handle(
	ws: Bun.ServerWebSocket<WsData>,
	msg: ClientMessage,
	record?: (accepted: boolean | "handed") => void,
) {
	const reply = (m: ServerMessage): void => {
		// Record the outcome even when the original socket's outbox has already been abandoned.
		if (m.t === "ack") record?.("handed");
		else if (m.t === "reply") record?.(m.ok);
		ws.data.out?.send(JSON.stringify(m));
	};
	const attach = (live: Live) => {
		if (!isOwnerPage(ws.data.remote, ws.data.local)) remoteTouched.add(live.info.liveId);
		if (ws.data.closed) return;
		live.subscribers.add(ws.data.sub);
		ws.data.attached.add(live.info.liveId);
		pool.announce(live);
	};
	// A conversation a page that is not the person's own sends anything to is noted, so that the AI help's tools stay
	// refused on it (`remoteTouched`).
	const touch = (live: Live): void => {
		if (!isOwnerPage(ws.data.remote, ws.data.local)) remoteTouched.add(live.info.liveId);
	};
	switch (msg.t) {
		case "open": {
			let target = msg.target;
			if (target.kind === "new" && isApprovalMode(target.approvalMode)) {
				const refused = modeTooNew(target.approvalMode);
				if (refused) return reply({ t: "reply", req: msg.req, ok: false, error: refused });
			}
			if (target.kind === "new" && !isOwnerPage(ws.data.remote, ws.data.local) && !remoteAuth.remoteShell()) {
				// omp's flags can load code (`--extension`, `--hook`, `--plugin-dir`), another configuration, a file into the
				// prompt, or write files (`--export`, `--alias`): a page that may not run commands of its own starts omp with
				// the flags New chat offers that do none of that.
				const refused = (target.args ?? []).find((a) => !TOKEN_PAGE_FLAGS.has(a.split("=", 1)[0]));
				if (refused !== undefined)
					return reply({
						t: "reply",
						req: msg.req,
						ok: false,
						error: `${REMOTE_SHELL_OFF}: ${refused.split("=", 1)[0]}`,
					});
			}
			if (target.kind === "new" && target.guard !== undefined) {
				// A conversation's own guard settings are changed from the person's own page, like the global ones (`isOwnerPage`:
				// this computer's, or one signed in through Access): any other page starts it under the global settings.
				if (!isOwnerPage(ws.data.remote, ws.data.local))
					return reply({ t: "reply", req: msg.req, ok: false, error: GUARD_NOT_HERE });
				try {
					target = {
						...target,
						guard: applyGuardOverridePatch(null, parseGuardOverridePatch(target.guard)) ?? undefined,
					};
				} catch (e) {
					if (e instanceof GuardConfigError) return reply({ t: "reply", req: msg.req, ok: false, error: e.message });
					throw e;
				}
			}
			if (target.kind === "new" && target.guidance !== undefined) {
				// Text typed by a page goes into the system prompt of a new conversation's main agent, so it is for the person's
				// own page only (`isOwnerPage`), as `/api/model-guidance/live` is. Any other page may name a template (the text it
				// stands for is the store's) but not write one.
				let asked: SessionGuidance | null;
				try {
					asked = parseSessionGuidance(target.guidance);
				} catch (e) {
					return reply({ t: "reply", req: msg.req, ok: false, error: (e as Error).message });
				}
				if (!isOwnerPage(ws.data.remote, ws.data.local) && asked?.text) {
					if (!asked.template) return reply({ t: "reply", req: msg.req, ok: false, error: GUIDANCE_NOT_HERE });
					asked = { template: asked.template };
				}
				target = { ...target, guidance: asked ?? undefined };
			}
			if (target.kind === "new" && target.isolated !== undefined) {
				// The folder's isolated environment, switched before the process starts (`server/isolated-env.ts`): it changes the
				// folder for every conversation in it, so it is the person's own page's to change.
				if (!isOwnerPage(ws.data.remote, ws.data.local))
					return reply({ t: "reply", req: msg.req, ok: false, error: ISOLATION_NOT_HERE });
				if (ISOLATION_SUPPORTED) {
					try {
						setIsolated(target.cwd, target.isolated, await deleteCleanup.isolationContext());
					} catch (e) {
						if (!(e instanceof IsolationError)) throw e;
						return reply({ t: "reply", req: msg.req, ok: false, error: e.message, code: "isolationRefused" });
					}
					pool.refreshIsolation();
				}
			}
			const live = await pool.open(target, cwdOfSessionFile);
			if (target.kind === "new" && typeof target.project === "string" && target.project !== "") {
				// What is no longer running has no first message coming: its entry goes with this one's arrival.
				for (const liveId of projectOfNewChat.keys()) if (!pool.get(liveId)) projectOfNewChat.delete(liveId);
				projectOfNewChat.set(live.info.liveId, target.project);
			}
			attach(live);
			reply({ t: "reply", req: msg.req, ok: true, data: live.attached() });
			if (!ws.data.closed) live.resync(ws.data.sub);
			return;
		}
		case "attach": {
			const live = pool.get(msg.liveId);
			if (!live) {
				// The process is gone. The server may still know how it ended: the idle reaper closes the processes
				// nobody watches, so the frame that says so reached no page, and the page must not be left to guess
				// (nor to blame the server for a process that crashed on its own) (#515).
				const ended = pool.exitOf(msg.liveId);
				if (!ended)
					return reply({
						t: "reply",
						req: msg.req,
						ok: false,
						error: "Live session not found",
					});
				// The process is gone, and how it ended is what the page asked for: the end is told with the process's
				// own info, so that the page can show the conversation it was.
				return reply({
					t: "reply",
					req: msg.req,
					ok: true,
					data: { ...ended.info, exited: true, exit: ended.exit } satisfies LiveAttached,
				});
			}
			attach(live);
			const delta = live.events.since(msg.cursor);
			const data = live.attached();
			reply({ t: "reply", req: msg.req, ok: true, data: delta ? { ...data, delta: true } : data });
			live.resync(ws.data.sub, delta);
			return;
		}
		case "detach": {
			const live = pool.get(msg.liveId);
			ws.data.attached.delete(msg.liveId);
			if (live) {
				live.subscribers.delete(ws.data.sub);
				pool.announce(live);
			}
			return;
		}
		case "close": {
			// A paused (frozen) omp runs again to read the closed stdin and exit; one paused mid-turn is stopped (`Live.end`).
			await pool.get(msg.liveId)?.end();
			return reply({ t: "reply", req: msg.req, ok: true });
		}
		case "send_status": {
			const data = msg.observe
				? sendReceipts.inspect(msg.sendId, msg.liveId, sender(ws.data))
				: await sendReceipts.lookup(msg.sendId, msg.liveId, sender(ws.data));
			return reply({ t: "reply", req: msg.req, ok: true, data });
		}
		case "rpc": {
			const live = pool.get(msg.liveId);
			if (!live)
				return reply({
					t: "reply",
					req: msg.req,
					ok: false,
					error: "Live session not found",
				});
			const owner = isOwnerPage(ws.data.remote, ws.data.local);
			// The composer's `!command` runs on this computer with no gate in between: a shell, which a page that holds only the
			// token has only as Settings › Remote access allows. omp's `export_html` writes wherever it is told: the page never
			// sends it (the server's export does its own), and one that holds only the token may not.
			if (!owner && msg.command.type === "bash" && !remoteAuth.remoteShell())
				return reply({ t: "reply", req: msg.req, ok: false, error: REMOTE_SHELL_OFF });
			if (!owner && msg.command.type === "export_html")
				return reply({ t: "reply", req: msg.req, ok: false, error: EXPORT_REFUSED });
			// Nor the slash commands omp runs itself, with no model and no tool call for the gate to see (#213).
			if (!owner && drivesTurn(msg.command)) {
				const refusal = await tokenPageCommandRefusal(live, msg.command);
				if (refusal) return reply({ t: "reply", req: msg.req, ok: false, error: refusal });
			}
			// A message the person sends from their own page is theirs to answer for: it lifts what another page left on the conversation.
			if (owner && (msg.command.type === "prompt" || msg.command.type === "steer"))
				remoteTouched.delete(live.info.liveId);
			// The turn this message starts (or steers) is its sender's: a remote page's when the sender came in through the
			// tunnel, and then "Confirm risky commands from remote pages" asks about its risky calls; a page on this computer
			// takes the turn back. A page that only looks at the conversation never has a turn (it sends nothing).
			if (drivesTurn(msg.command)) {
				const refusal = turnRefusal(live, !ws.data.local, owner);
				if (refusal) return reply({ t: "reply", req: msg.req, ok: false, error: refusal });
			}
			if (drivesTurn(msg.command)) noteDriver(live.info.liveId, ws.data.remote);
			touch(live);
			// A new chat started in a project is put there with its first message (`projectOfNewChat`).
			const project = projectOfNewChat.get(live.info.liveId);
			const sessionId = live.info.sessionId;
			if (project && sessionId && (drivesTurn(msg.command) || msg.command.type === "bash")) {
				projectOfNewChat.delete(live.info.liveId);
				await chatProjects
					.assign([sessionId], project)
					.catch((e: unknown) =>
						console.warn(`omp-webui: a new chat was not put in its project: ${(e as Error).message}`),
					);
			}
			const call = {
				user: msg.user === true,
				written: msg.ack === true ? () => reply({ t: "ack", req: msg.req }) : undefined,
			};
			// The Stop button's commands (marked by the page: `stop`) are carried through until the conversation has stopped, or its
			// omp has been ended (`Live.stop`); the same command from anywhere else (cancelling an interview) is omp's plain one.
			// A side question on the model the person chose for them is answered by a process of the server's, not by this one.
			const stopKind = msg.stop === true ? stopKindOf(msg.command) : null;
			const r = stopKind
				? await live.stop(stopKind, msg.command)
				: ((await sideQuestions.rpc(live, msg.command, call)) ?? (await live.rpc(msg.command, call)));
			// A slim answer: what the client does not read of it is left out (see `shared/slim.ts`). A routine state read
			// carries the whole system prompt and every tool's schema, tens of KB, for a page that reads neither: what
			// it wants of the tools is their names. The answer is read here (the client would read it too, out of the
			// parts) and sent slim, in one message: what is left is small.
			if (r.success && msg.slim === true) {
				return reply({ t: "reply", req: msg.req, ok: true, data: slimAnswer(r.data) });
			}
			// A large answer (a whole conversation) is passed on as the text omp wrote: reading it into objects and writing
			// it out again would hold up every other request for as long as that takes (see `splitResponse`). It goes in
			// parts, in one go: the page hears each as it arrives, which a connection that is slow to carry it needs to be
			// taken for alive (see `shared/reply-parts.ts`). They are correlated by req, so controls can pass queued parts.
			if (r.success && r.rawData !== undefined) {
				record?.(true);
				for (const part of replyMessages(msg.req, r.rawData)) ws.data.out?.send(part, true);
				return;
			}
			if (r.success) return reply({ t: "reply", req: msg.req, ok: true, data: r.data });
			return reply({
				t: "reply",
				req: msg.req,
				ok: false,
				error: r.error ?? "failed",
				code: r.code,
			});
		}
		case "ui_response": {
			const live = pool.get(msg.liveId);
			if (!live) return;
			touch(live);
			// The guard's own question is answered by the person's own page alone (#226): another page's answer is dropped.
			live.respondUI(msg.response, isOwnerPage(ws.data.remote, ws.data.local));
			return;
		}
		case "list_lives":
			// The processes the server holds. A process that has ended is not among them: it is gone, and how it
			// ended is said in the `live` frame every page is told of, and in the reply to an `attach` for it (#515).
			return reply({ t: "reply", req: msg.req, ok: true, data: pool.list() });
		case "pause":
		case "resume": {
			const live = pool.get(msg.liveId);
			if (!live) return reply({ t: "reply", req: msg.req, ok: false, error: "Live session not found" });
			touch(live);
			if (msg.t === "pause") await live.pause();
			else await live.resume();
			return reply({ t: "reply", req: msg.req, ok: true, data: live.info });
		}
		case "approval_mode": {
			const live = pool.get(msg.liveId);
			if (!live) return reply({ t: "reply", req: msg.req, ok: false, error: "Live session not found" });
			if (!isApprovalMode(msg.mode)) return reply({ t: "reply", req: msg.req, ok: false, error: "Bad approval mode" });
			const refused = modeTooNew(msg.mode);
			if (refused) return reply({ t: "reply", req: msg.req, ok: false, error: refused });
			touch(live);
			await live.setApprovalMode(msg.mode);
			return reply({ t: "reply", req: msg.req, ok: true, data: live.info });
		}
		case "set_mode": {
			const live = pool.get(msg.liveId);
			if (!live) return reply({ t: "reply", req: msg.req, ok: false, error: "Live session not found" });
			if (!isMode(msg.mode)) return reply({ t: "reply", req: msg.req, ok: false, error: "Bad mode" });
			// A page that is not on this computer may do this: it may open and restart conversations already, and the mode of a
			// conversation is no more than that (`/api/mode` is not a local-only route either).
			touch(live);
			return reply({ t: "reply", req: msg.req, ok: true, data: await pool.switchMode(live, msg.mode) });
		}
		case "force_restart": {
			const live = pool.get(msg.liveId);
			if (!live) return reply({ t: "reply", req: msg.req, ok: false, error: "Live session not found" });
			// As Stop and the mode's switch: a page that is not on this computer may end the turn and restart the process.
			touch(live);
			const next = await restarts.forceRestart(live);
			return reply({ t: "reply", req: msg.req, ok: true, data: { liveId: next.info.liveId } });
		}
		case "set_isolation": {
			const live = pool.get(msg.liveId);
			if (!live) return reply({ t: "reply", req: msg.req, ok: false, error: "Live session not found" });
			if (typeof msg.on !== "boolean") return reply({ t: "reply", req: msg.req, ok: false, error: "Bad switch" });
			// The folder's, as New chat's switch: it changes every conversation there, so it is the person's own page's to change.
			if (!isOwnerPage(ws.data.remote, ws.data.local))
				return reply({ t: "reply", req: msg.req, ok: false, error: ISOLATION_NOT_HERE });
			if (!ISOLATION_SUPPORTED)
				return reply({ t: "reply", req: msg.req, ok: false, error: "Isolated environments are not offered here" });
			try {
				setIsolated(live.info.cwd, msg.on, await deleteCleanup.isolationContext());
			} catch (e) {
				if (!(e instanceof IsolationError)) throw e;
				return reply({ t: "reply", req: msg.req, ok: false, error: e.message, code: "isolationRefused" });
			}
			touch(live);
			// This process keeps what it started with: it, and every other one in the folder, now says a restart applies it.
			pool.refreshIsolation();
			return reply({ t: "reply", req: msg.req, ok: true, data: live.info });
		}
		case "model_preset": {
			const live = pool.get(msg.liveId);
			if (!live) return reply({ t: "reply", req: msg.req, ok: false, error: "Live session not found" });
			if (typeof msg.name !== "string") return reply({ t: "reply", req: msg.req, ok: false, error: "Bad preset name" });
			touch(live);
			await live.setModelPreset(msg.name, { user: true });
			return reply({ t: "reply", req: msg.req, ok: true, data: live.info });
		}
		case "retry_now": {
			const live = pool.get(msg.liveId);
			if (!live) return reply({ t: "reply", req: msg.req, ok: false, error: "Live session not found" });
			touch(live);
			await live.retryNow();
			return reply({ t: "reply", req: msg.req, ok: true, data: live.info });
		}
		case "quota_override": {
			const live = pool.get(msg.liveId);
			if (!live) return reply({ t: "reply", req: msg.req, ok: false, error: "Live session not found" });
			if (typeof msg.on !== "boolean")
				return reply({ t: "reply", req: msg.req, ok: false, error: "on must be true or false" });
			touch(live);
			live.setQuotaOverride(msg.on);
			return reply({ t: "reply", req: msg.req, ok: true, data: live.info });
		}
		case "compact_queue":
		case "compact_cancel": {
			const live = pool.get(msg.liveId);
			if (!live) return reply({ t: "reply", req: msg.req, ok: false, error: "Live session not found" });
			touch(live);
			if (msg.t === "compact_queue") await live.queueCompact(msg.customInstructions, msg.where);
			else await live.cancelCompact();
			return reply({ t: "reply", req: msg.req, ok: true, data: live.info });
		}
		case "soft_stop": {
			const live = pool.get(msg.liveId);
			if (!live) return reply({ t: "reply", req: msg.req, ok: false, error: "Live session not found" });
			touch(live);
			live.setSoftStop(msg.on === true);
			return reply({ t: "reply", req: msg.req, ok: true, data: live.info });
		}
		case "pty_open": {
			const shell = msg.shell === true;
			// A terminal for a page that is not the person's own is the person's to allow (Settings › Remote access): the login
			// shell, and any omp in it, whose console runs `!command`s, whose `shell` is one (#682) and whose RPC mode takes
			// `bash` commands on its input. The person's own page always may.
			const owner = isOwnerPage(ws.data.remote, ws.data.local);
			if (!owner && !remoteAuth.remoteShell())
				return reply({ t: "reply", req: msg.req, ok: false, error: REMOTE_SHELL_OFF });
			// A terminal's omp would write the same files an import is writing.
			if (!shell && importWriting) throw heldByImport();
			// `omp -c`, `--resume <session>` … in the terminal: free the session from our own omp first.
			if (!shell) {
				const dir = terminalDir(msg.cwd);
				const resumes = resumedSessions(msg.args, dir);
				// A plain `omp` with omp's `autoResume` on opens the folder's newest conversation (#383).
				const plain = autoResumeFolder(msg.args, dir);
				if (plain && (await autoResumeIn(cfg.ompBin, plain))) resumes.push({ by: "folder", cwd: plain });
				for (const resumed of resumes) await pool.release(resumed);
			}
			// Its page may have gone while that waited: nobody would ever feed, resize or end a terminal made for it now.
			if (ws.data.closed) return;
			const id = ptys.open(ws.data.sub, msg.args, msg.cwd, msg.cols, msg.rows, {
				shell,
				// Ended when the person turns shells for remote pages off: those of pages that are not the person's own.
				remote: !owner,
				tag: msg.tag,
				lines: msg.lines === true,
			});
			return reply({ t: "reply", req: msg.req, ok: true, data: { ptyId: id } });
		}
		case "pty_held":
			// Only this computer's pages are given the terminals the app's window left behind (see `PtyManager.expectDetach`).
			return reply({ t: "reply", req: msg.req, ok: true, data: { terminals: ws.data.local ? ptys.held() : [] } });
		case "pty_attach": {
			const taken = ws.data.local ? ptys.attach(ws.data.sub, msg.ptyId) : null;
			if (!taken) return reply({ t: "reply", req: msg.req, ok: false, error: "That terminal is gone" });
			return reply({ t: "reply", req: msg.req, ok: true, data: taken });
		}
		// Only to the page's own terminals: an id is not a key (#682).
		case "pty_input":
			return ptys.input(ws.data.sub, msg.ptyId, msg.data);
		case "pty_resize":
			return ptys.resize(ws.data.sub, msg.ptyId, msg.cols, msg.rows);
		case "pty_kill":
			return ptys.kill(ws.data.sub, msg.ptyId);
		case "pty_clear":
			return ptys.clear(ws.data.sub, msg.ptyId);
		case "folder_watch": {
			const owner = ws.data;
			return folder.watch(
				owner,
				() => conversationCwd(msg.live ?? null, msg.file ?? null),
				msg.dirs,
				(root) => {
					if (!ws.data.closed) reply({ t: "folder_changed", root });
				},
				() => !ws.data.closed,
			);
		}
		case "host_watch": {
			// The load is the same for a remote page as for one here: what it shows is the computer's own, none of its files or commands.
			if (msg.on !== true || ws.data.closed) return host.unwatch(ws.data);
			return host.watch(ws.data, {
				detail: msg.detail === true,
				procs: msg.procs === true,
				send: reply,
			});
		}
		case "presence": {
			// Whether a page of a device that has push on is in use, and which conversation it shows (`shared/push.ts`). Nothing is kept
			// until the hub is loaded: it loads when a page asks about push, and that page says where it stands right after.
			if (typeof msg.device !== "string" || typeof msg.visible !== "boolean" || ws.data.closed) return;
			// A page that names neither says nothing of what it shows (one of a build from before it did): it shows every conversation.
			const names = "liveId" in msg || "file" in msg;
			const shown = names
				? {
						liveId: typeof msg.liveId === "string" ? msg.liveId : null,
						file: typeof msg.file === "string" ? msg.file : null,
					}
				: undefined;
			return pushHub?.presence(ws.data, msg.device, msg.visible, shown);
		}
		case "seen": {
			// Only a page on this computer: the ✓ is for the person at it.
			if (!ws.data.local || ws.data.closed) return;
			return shellEvents.look(ws.data, {
				liveId: typeof msg.liveId === "string" ? msg.liveId : null,
				file: typeof msg.file === "string" ? msg.file : null,
			});
		}
	}
}

/**
 * The page, with the preferences in it (see UiPrefs.inject), so that it can apply them before it first paints. Only
 * to a request that holds the access token: the document itself is served to anyone, and the preferences are not for
 * just anyone. Never cached: a copy kept by the browser would put an older state back.
 */
async function serveIndex(req: Request, file: string): Promise<Response> {
	if (!auth.allowed(req) && !givesCookie(req)) return serveStatic(req, file, false);
	let html = uiPrefs.inject(await Bun.file(file).text(), onThisComputer.has(req));
	// Safari fetches a Home Screen app's icon without the page's cookies, which Cloudflare Access turns away (see `inlineTouchIcon`).
	if (remoteOf.has(req)) html = inlineTouchIcon(html, cfg.distDir);
	return compressResponse(
		req,
		new Response(html, { headers: { "content-type": "text/html;charset=utf-8", "cache-control": "no-store" } }),
	);
}

/** Everything but the WebSocket (`undefined`: the request became one). */
async function route(req: Request, srv: Bun.Server<SocketData>): Promise<Response | undefined> {
	// A request to the public hostname is let in only with a valid Access token (see `RemoteAuth.verify`); it is no local
	// request, and a local request needs no token of Cloudflare's.
	const remote = await remoteAuth.verify(req);
	const peer = srv.requestIP(req)?.address;
	const local = !remote && isThisComputer(req, peer);
	if (local) onThisComputer.add(req);
	if (remote) remoteOf.set(req, remote);
	else if (remoteAuth.isPublicHost(req.headers.get("host")) || !trusted(req))
		return new Response("Forbidden", { status: 403 });
	const url = new URL(req.url);
	// A conversation's CDP endpoint (docs/agents/browser.md): its omp, on this computer, with the conversation's token in the
	// path or, for the discovery at the root, as the URL's user name (see `cdpPath`), and no page at all (a page sends an
	// Origin; nothing else is let in). Before the cookie check: omp has no cookie.
	const cdp = cdpPath(url.pathname, req.headers.get("authorization"));
	if (cdp) {
		if (!local || req.headers.has("origin")) return new Response("Forbidden", { status: 403 });
		if (browserOff()) return new Response("The browser is turned off", { status: 403 });
		const owner = await browser.ownerOf(cdp.token);
		if (owner === null) return new Response("Unknown token", { status: 401 });
		const page = /^\/devtools\/page\/([A-Za-z0-9]+)$/.exec(cdp.rest);
		if (cdp.rest === "/devtools/browser" || cdp.rest.startsWith("/devtools/browser/") || page) {
			const data: CdpWsData = { kind: "cdp", owner, target: page?.[1] ?? null, out: null, conn: null };
			if (srv.upgrade(req, { data })) return undefined;
			return new Response("Upgrade failed", { status: 400 });
		}
		return browser.http(owner, cdp.rest, `ws://${req.headers.get("host")}/browser-cdp/${cdp.token}`);
	}
	// omp's own wait for the endpoint (`waitForCdp`, a raw GET of `<endpoint>/json/version` that drops the URL's user name, so it
	// sends no token) looks only for a 2xx. This computer's answer says that a browser is here and nothing else: no address to
	// connect to, which is for the token. Not the app's page, whose answer there depends on the web UI's build being present.
	if (url.pathname === "/json/version" && req.method === "GET" && local && !req.headers.has("origin") && !browserOff())
		return Response.json({ Browser: "omp-webui", "Protocol-Version": "1.3" });
	// The Mac app's CEF (`OMP_WEBUI_BROWSER_ENGINE=cef`): the app that started this server, on this computer, with the token it
	// started it with, and no page (a page sends an Origin). Before the cookie check: the app has no cookie.
	if (url.pathname === "/browser-engine") {
		const offered = req.headers.get("x-omp-webui-token");
		if (!local || req.headers.has("origin") || engineHere() !== "cef" || !isAppToken(offered))
			return new Response("Forbidden", { status: 403 });
		const data: EngineWsData = { kind: "engine", out: null, link: null };
		if (srv.upgrade(req, { data })) return undefined;
		return new Response("Upgrade failed", { status: 400 });
	}
	// The API and the socket answer a page of this origin only; the page itself (and the token link) is served to anyone.
	const isApi = url.pathname === "/ws" || url.pathname === "/ws/browser" || url.pathname.startsWith("/api/");
	if (isApi && !fromOwnPage(req)) return new Response("Forbidden", { status: 403 });
	// What the guard decided and how strict it is, the tunnel's settings, the app's updates and moving to another computer
	// are the person's (see `isOwnerRoute`): this computer's page's and one signed in through Access (`isOwnerPage`). A page
	// that holds only the token (one on the network, or behind a proxy without Access) must never be able to reconfigure
	// what it came in through, switch the guard off, replace the app, nor carry every conversation (and, with a password,
	// every login) away. That is the request's own authentication's say, not the bind address's: a server that listens on a
	// network address answers the people on that network, and they are not the person. Said in words, for the page to show.
	if (isOwnerRoute(url.pathname) && !isOwnerPage(remote, local)) {
		if (url.pathname === "/api/update" || url.pathname.startsWith("/api/update/")) return fail(UPDATE_NOT_HERE, 403);
		if (url.pathname === "/api/guard" || url.pathname.startsWith("/api/guard/")) return fail(GUARD_NOT_HERE, 403);
		if (url.pathname === "/api/remote-run" || url.pathname.startsWith("/api/remote-run/"))
			return fail(REMOTE_RUN_NOT_HERE, 403);
		return new Response("Forbidden", { status: 403 });
	}
	// The token link and the token itself are not for a page that came in through the tunnel: it has its Access login and
	// is given the cookie. A page on the network exchanges the token it has for the cookie, as it would on this computer:
	// refusing it would leave a browser there no way to sign in, and it protects nothing, for what the token opens is
	// open to the page that holds it.
	if (remote && (url.searchParams.has("token") || url.pathname === "/api/auth"))
		return new Response("Forbidden", { status: 403 });
	// `/?token=…` (the link printed at startup) exchanges the token for a cookie.
	const offered = url.searchParams.get("token");
	if (offered !== null && auth.enabled) {
		if (!auth.matches(offered)) return new Response("Invalid token", { status: 401 });
		url.searchParams.delete("token");
		return new Response(null, {
			status: 303,
			headers: {
				location: `${url.pathname}${url.search}${url.hash}`,
				"set-cookie": auth.cookieHeader(viaTunnel(req)),
			},
		});
	}
	if (url.pathname === "/api/auth" && req.method === "POST") {
		const body: unknown = await req.json().catch(() => null);
		if (!auth.matches(isRecord(body) && typeof body.token === "string" ? body.token : null))
			return fail("Invalid token", 401);
		return new Response(JSON.stringify({ ok: true }), {
			headers: { "content-type": "application/json", "set-cookie": auth.cookieHeader(viaTunnel(req)) },
		});
	}
	if (isApi && !auth.allowed(req)) return fail("Unauthorized: open the link printed by the server", 401);
	if (url.pathname === "/ws/browser") {
		const data: ScreenWsData = {
			kind: "screen",
			remote,
			local,
			out: null,
			client: null,
			inbox: [],
			closed: false,
			ping: undefined,
		};
		if (srv.upgrade(req, { data })) return undefined;
		return new Response("Upgrade failed", { status: 400 });
	}
	if (url.pathname === "/ws") {
		const sub: Subscriber = { send: () => {} };
		const data: WsData = {
			kind: "page",
			sub,
			attached: new Set(),
			out: null,
			closed: false,
			remote,
			local,
			ping: undefined,
		};
		if (srv.upgrade(req, { data })) return undefined;
		return new Response("Upgrade failed", { status: 400 });
	}
	// A response that does not end, for the macOS app on this computer (refused to a page that holds only the token above, see `isOwnerRoute`):
	// not held back to be compressed.
	if (url.pathname === SHELL_EVENTS_PATH && req.method === "GET") return shellEvents.serve(req);
	// The same response for the macOS app of another Mac (#656): let in as a window onto this Mac is, with the Access token and
	// the access-token cookie both of which it presented (`remote` is set only for a request that passed Access, and a request
	// with no token was refused above), or from a page on this computer. A page on the network is neither, and is refused.
	if (url.pathname === NOTIFY_EVENTS_PATH && req.method === "GET") {
		if (!remote && !local) return new Response("Forbidden", { status: 403 });
		return shellEvents.serve(req, remote ?? undefined);
	}
	if (url.pathname.startsWith("/api/")) {
		if (req.method !== "GET" && req.headers.get("x-omp-webui") !== "1") return fail("Missing CSRF header", 403);
		try {
			return await compressResponse(req, await api(req, url, peer));
		} catch (e) {
			// Nobody reads the answer to a request its client dropped (a search typed past): not a failure to log.
			if (req.signal.aborted) return new Response(null, { status: 499 });
			if (e instanceof WorkerDeadlineError) {
				// A worker that gave no answer is no fault of the request: a retry gets a new worker.
				const busy = fail(e.message, 503);
				busy.headers.set("retry-after", "1");
				return busy;
			}
			if (e instanceof BadRequest) return fail(e.message, 400);
			// What went wrong is for the log: a page on this computer is told it too, any other page (a signed-in one on the
			// network or through the tunnel included) only that it failed, since the message can hold a path of this computer.
			// Not the query, which may hold the token.
			console.error(`omp-webui: ${req.method} ${url.pathname} failed:`, e);
			return fail(onThisComputer.has(req) ? (e as Error).message : "Internal server error", 500);
		}
	}
	// Static SPA from the Vite build.
	const index = join(cfg.distDir, "index.html");
	const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
	const file = resolve(cfg.distDir, rel);
	if (file.startsWith(cfg.distDir) && existsSync(file) && statSync(file).isFile()) {
		return file === index ? serveIndex(req, index) : serveStatic(req, file, url.pathname.startsWith("/assets/"));
	}
	// A hashed chunk that is gone (the app was rebuilt while a tab was open) must fail as a 404: answered
	// with index.html, `import()` of the chunk dies on its MIME type and the page cannot tell it was stale.
	if (url.pathname.startsWith("/assets/")) {
		return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
	}
	if (existsSync(index)) return serveIndex(req, index);
	return new Response("omp-webui: run `bun run build` first, or use `bun run dev`.", { status: 404 });
}

const listen = (hostname: string, port: number) =>
	Bun.serve<SocketData>({
		hostname,
		port,
		idleTimeout: 0,
		// Development mode answers an error with an HTML page of source lines and the working directory (the user's home).
		development: false,
		// Without development mode Bun 1.4 shares the port with another process listening on it (SO_REUSEPORT): a second
		// copy of the app would then take half the requests of the first instead of moving to the next port.
		reusePort: false,
		async fetch(req, srv) {
			let res: Response | undefined;
			try {
				res = await route(req, srv);
			} catch (e) {
				// What went wrong is for the log, never for whoever asked: no message, no path (nor the query: it may hold the token).
				console.error(`omp-webui: ${req.method} ${new URL(req.url).pathname} failed:`, e);
				res = fail("Internal server error", 500);
			}
			if (!res) return res;
			// Only a document can run its inline scripts: the hashes are for the HTML served (index.html).
			const scripts = res.headers.get("content-type")?.startsWith("text/html") ? indexScriptHashes(cfg.distDir) : [];
			// A response that carries a policy of its own keeps it: a file that is sent for saving is sandboxed (see `attachmentHeaders`).
			if (!res.headers.has("content-security-policy"))
				res.headers.set("content-security-policy", contentSecurityPolicy(req.headers.get("host"), scripts));
			// A remote page that passed the Access check is given the access-token cookie (see `givesCookie`).
			if (res.status < 400 && givesCookie(req)) res.headers.append("set-cookie", auth.cookieHeader(true));
			return res;
		},
		websocket: {
			// Bun closes the socket on a message over its default of 16 MiB, which a prompt with a few large images is.
			maxPayloadLength: MAX_WS_MESSAGE_BYTES,
			open(socket) {
				if (socket.data.kind === "engine") {
					const out = new WsOutbox(socket);
					socket.data.out = out;
					socket.data.link = browser.attachApp({ send: (text) => out.send(text) });
					return;
				}
				if (socket.data.kind === "cdp") {
					const data = socket.data;
					const out = new WsOutbox(socket);
					data.out = out;
					data.conn = browser.connect(
						data.owner,
						{ send: (text) => out.send(text), close: (code, reason) => socket.close(code, reason) },
						data.target,
					);
					if (!data.conn) socket.close(1011, "The built-in browser is not available");
					return;
				}
				if (socket.data.kind === "screen") {
					const screen = socket as Bun.ServerWebSocket<ScreenWsData>;
					const data = screen.data;
					const out = new WsOutbox(socket);
					data.out = out;
					screenSockets.add(screen);
					// As a page's socket: the keepalive first, so that the close handler finds the interval to clear.
					if (data.remote) data.ping = setInterval(() => socket.ping(), remotePing);
					watchAccess(screen);
					void browser
						.screen({
							sendText: (text) => out.send(text),
							sendBinary: (bytes) => socket.sendBinary(bytes),
							buffered: () => socket.getBufferedAmount(),
							close: (code, reason) => socket.close(code, reason),
							local: data.local,
							owner: isOwnerPage(data.remote, data.local),
						})
						.then(
							(client) => {
								if (data.closed) return client.close();
								data.client = client;
								for (const text of data.inbox.splice(0)) client.message(text);
							},
							(e: unknown) =>
								socket.close(1011, `The built-in browser is not available: ${(e as Error).message}`.slice(0, 120)),
						);
					return;
				}
				const ws = socket as Bun.ServerWebSocket<WsData>;
				const out = new WsOutbox(ws);
				ws.data.out = out;
				ws.data.sub.send = (m) => out.send(JSON.stringify(m));
				ws.data.sub.sendRaw = (text) => out.send(text);
				sockets.add(ws);
				// The keepalive first: an Access token already past its end closes the socket inside watchAccess, and the
				// close handler must find the interval to clear.
				if (ws.data.remote) ws.data.ping = setInterval(() => ws.ping(), remotePing);
				watchAccess(ws);
				out.send(
					JSON.stringify({
						t: "hello",
						deliveryScope: sendReceipts.scope(sender(ws.data)),
						...(ws.data.remote && { chatUpload: true }),
						ompVersion: version,
						serverVersion: SERVER_VERSION,
						time: Date.now(),
					} satisfies ServerMessage),
				);
				// The app's own updates, to the person's page (`isOwnerPage`) that opens while there is something to show
				// (nothing loads for it).
				if (isOwnerPage(ws.data.remote, ws.data.local) && updater?.worthShowing()) {
					out.send(JSON.stringify({ t: "app_update", state: updater.state() } satisfies ServerMessage));
				}
				// The built-in browser's state, once something asked for it (nothing loads for it here).
				if (browser.loaded) {
					const state = browser.loaded.state(isOwnerPage(ws.data.remote, ws.data.local));
					out.send(JSON.stringify({ t: "browser_state", state } satisfies ServerMessage));
				}
			},
			// Bun's socket has taken what it was holding: the outbox sends what it held back.
			drain(ws) {
				ws.data.out?.drain();
			},
			async message(socket, raw) {
				if (socket.data.kind === "engine") {
					socket.data.link?.receive(String(raw));
					return;
				}
				if (socket.data.kind === "cdp") {
					socket.data.conn?.message(String(raw));
					return;
				}
				if (socket.data.kind === "screen") {
					const data = socket.data;
					if (data.remote && Date.now() >= data.remote.validUntil) {
						socket.close(ACCESS_EXPIRED, "Access session expired");
						return;
					}
					if (data.client) data.client.message(String(raw));
					else data.inbox.push(String(raw));
					return;
				}
				const ws = socket as Bun.ServerWebSocket<WsData>;
				// The backstop of the timer: a remote page whose token has run out is heard no more.
				if (ws.data.remote && Date.now() >= ws.data.remote.validUntil) {
					ws.close(ACCESS_EXPIRED, "Access session expired");
					return;
				}
				let msg: ClientMessage;
				try {
					const parsed: unknown = JSON.parse(String(raw));
					// `null`, a number, a string, an array: valid JSON that is no message. Reading `.t` of `null` throws, and so
					// would the `"req" in msg` of the handler below, outside of any `try`: the whole server would end.
					if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return;
					msg = parsed as ClientMessage;
				} catch {
					return;
				}
				let record: ReturnType<SendReceipts["begin"]> | undefined;
				let handed = false;
				try {
					if (msg.t === "rpc" && msg.ack === true && msg.sendId !== undefined) {
						const who = sender(ws.data);
						if (msg.deliveryScope !== undefined && msg.deliveryScope !== sendReceipts.scope(who))
							throw new Error("Sign-in changed");
						const hash = fingerprint([msg.command, msg.user, msg.stop, msg.attachments]);
						const previous = sendReceipts.previous(msg.sendId, msg.liveId, who, hash);
						if (previous !== undefined) {
							const answer = await previous;
							const result: ServerMessage =
								answer === true
									? { t: "reply", req: msg.req, ok: true }
									: {
											t: "reply",
											req: msg.req,
											ok: false,
											code: answer === false ? "send-rejected" : "send-unconfirmed",
											error: answer === false ? "Message refused" : "Delivery could not be confirmed",
										};
							ws.data.out?.send(JSON.stringify(result));
							return;
						}
						record = sendReceipts.begin(msg.sendId, msg.liveId, who, hash);
						if (msg.attachments !== undefined) {
							if (!ws.data.remote || (msg.command.type !== "prompt" && msg.command.type !== "steer"))
								throw new Error("Invalid attachment target");
							const parts = chatUploads.take({ who, live: msg.liveId, send: msg.sendId }, msg.attachments);
							msg.command = { ...msg.command, ...parts };
						}
					}
					const save = record;
					await handle(
						ws,
						msg,
						save &&
							((accepted) => {
								handed ||= accepted !== false;
								save(accepted);
							}),
					);
				} catch (e) {
					// A pipe or process failure after handoff is ambiguous, not a refusal.
					try {
						record?.(handed ? null : false);
					} catch {
						// The write-ahead record remains unresolved if the disk failed.
					}
					if ("req" in msg)
						ws.data.out?.send(
							JSON.stringify({
								t: "reply",
								req: msg.req,
								ok: false,
								error: e instanceof Error ? e.message : String(e),
								// The code and parameters of an error the page words itself (Light on a local server that cannot start).
								...errorInfoOf(e),
								...(handed ? { code: "send-unconfirmed" } : {}),
							}),
						);
				}
			},
			close(socket) {
				if (socket.data.kind === "engine") {
					if (socket.data.link) browser.detachApp(socket.data.link, "The app's browser disconnected");
					socket.data.out?.abandon();
					return;
				}
				if (socket.data.kind === "cdp") {
					socket.data.conn?.close();
					socket.data.out?.abandon();
					return;
				}
				if (socket.data.kind === "screen") {
					const data = socket.data;
					data.closed = true;
					screenSockets.delete(socket as Bun.ServerWebSocket<ScreenWsData>);
					data.cancelExpiry?.();
					clearInterval(data.ping);
					data.client?.close();
					data.out?.abandon();
					return;
				}
				const ws = socket as Bun.ServerWebSocket<WsData>;
				ws.data.closed = true;
				ws.data.cancelExpiry?.();
				clearInterval(ws.data.ping);
				ws.data.out?.abandon();
				sockets.delete(ws);
				// A page of this computer that closes right after the app said it is going to the background leaves its terminals.
				ptys.dropOwner(ws.data.sub, ws.data.local);
				folder.drop(ws.data);
				host.unwatch(ws.data);
				pushHub?.dropOwner(ws.data);
				shellEvents.look(ws.data, null);
				for (const id of ws.data.attached) {
					const live = pool.get(id);
					if (live) {
						live.subscribers.delete(ws.data.sub);
						pool.announce(live);
					}
				}
			},
		},
	});

// The macOS app: clear our own leftover server first, and never fail on a taken port.
if (cfg.autoPort) await stopStaleServer(cfg.dataDir);
// Conversations a former server left paused are paused here again, before anything is served.
const adopted = await pool.adopt();
if (adopted > 0) {
	console.log(`omp-webui: took over ${adopted} paused conversation(s) from an earlier run`);
	// Their presets may have been edited while no server ran (#4).
	void pool.refreshModelRoles();
}
// A restart a former server left in the middle (it crashed between two steps) is finished.
void restarts.recover();
/**
 * Bind the preferred port; in app mode (and the Windows launcher's), when it is taken (the web version, another
 * program), the next free one of the following 20 — the same port on every launch while the occupant stays, so the
 * page's origin (and its stored preferences) does not change — and only then any free port.
 */
function bind(): ReturnType<typeof listen> {
	const windowed = cfg.autoPort || cfg.portWindow === true;
	const candidates = windowed ? [...Array.from({ length: 21 }, (_, i) => cfg.port + i), 0] : [cfg.port];
	for (const p of candidates) {
		try {
			return listen(cfg.host, p);
		} catch (e) {
			if (!windowed || (e as { code?: string }).code !== "EADDRINUSE") throw e;
		}
	}
	throw new Error("No free port");
}
const server = bind();
const port = server.port as number;
remotePort = port;
// A server bound to a network address has no page on this computer unless it listens on the loopback too: whether a page
// that comes in there is this computer's is still the peer's say (`isThisComputer`), as it is on every listener.
const loopback = needsLoopbackListener(cfg.host) ? listenOnLoopback(port, listen) : null;
const noLoopback = loopbackRequiredByApp(cfg, loopback);
if (noLoopback) {
	server.stop(true);
	throw noLoopback;
}
loopbackPort = loopback?.port ?? 0;
// The gates of the conversations that were taken over before the server had a port are told it now.
pool.syncRisk();
// And the conversations taken over are pointed at this server's browser endpoint (a former server's address is gone).
void pool.syncBrowser();
recordServer(cfg.dataDir, port, cfg.parentPid, loopback?.moved ? loopback.port : undefined);
omp.start();
host.start();
// Web Push: devices that were subscribed before this server started are pushed to from the first conversation on.
if (existsSync(join(cfg.dataDir, "push-devices.json"))) {
	void pushService().catch((e: unknown) => console.warn(`omp-webui: Web Push: ${(e as Error).message}`));
}
// The app's own updates (#571): a look soon after start and every six hours, and an update that was handed to the helper
// before this server started is found at once (the helper waits for this server to say it is up). Loaded on first use.
if (automaticAppUpdates) {
	const first = setTimeout(
		() =>
			void appUpdater()
				.then((u) => u.start())
				.catch((e) => console.warn(`omp-webui: updates: ${(e as Error).message}`)),
		Number(process.env.OMP_WEBUI_APP_UPDATE_FIRST_MS) || 20_000,
	);
	first.unref();
}
if (
	existsSync(join(cfg.dataDir, "update", "handover.json")) ||
	existsSync(join(cfg.dataDir, "update", "result.json"))
) {
	void appUpdater().catch((e) => console.warn(`omp-webui: updates: ${(e as Error).message}`));
}
// The built-in browser's automatic updates (Settings › Browser): a look a minute after start and every 24 hours, while the
// person wants them. They follow `OMP_WEBUI_UPDATE_CHECK=off` too, as every look of the server's own does.
if (process.env.OMP_WEBUI_UPDATE_CHECK !== "off")
	browser.startAutoUpdate(() => !browserOff() && uiPrefs.snapshot().values[PREF.browserAutoUpdate] !== "off");
// Plugins, skills and marketplaces updating themselves (`ompw.extensionsAutoUpdate`, off unless turned on): a look a
// minute after start and every 6 hours.
void startExtensionUpdates();
// Remote access turned off, or its settings changed (another team, application, hostname, allow-list): the remote pages
// that came in under the old ones are closed, and come back through the Access check again; their conversations go on as
// they were. A switch that does not decide who comes in (confirm risky commands, file transfer, shells) is read where it
// applies, and closes nothing: a remote page's request is answered across it. The file is looked at once a second, as
// requests look at it.
remoteAuth.onChange(() => {
	for (const ws of [...sockets]) if (ws.data.remote) ws.close(1008, "Remote access changed");
	for (const ws of [...screenSockets]) if (ws.data.remote) ws.close(1008, "Remote access changed");
	shellEvents.closeRemote();
});
// The remote chain is loaded only when remote access is used (see `LazyRemote`); the settings are looked at as often
// as before, so a change of them is noticed either way.
// The same look tells every conversation's gate whether the setting for risky commands is on (see `Live.syncRisk`).
setInterval(() => {
	remoteAuth.settings();
	// The guard's settings file is the server's: one that was changed behind its back is written again.
	// Not while an import writes: it replaces this file with the person's own, which `after` then takes (`guardSettings.reload`).
	if (!importWriting) guardSettings.verify();
	// Nor is what each conversation chose of it to be taken from the file once the server has it: a planted Off is written over.
	// Not while an import writes: it replaces this file with the person's own, which `after` then takes (`approval.reload`).
	if (!importWriting) approval.verify();
	// The same goes for the record of a conversation the server keeps (see `LivePool.syncRisk`): an import's own records stay.
	pool.syncRisk();
	// What the gates decided since the last look, said to the person's own pages.
	for (const decision of guardLog.poll()) broadcastOwner({ t: "guard_decision", decision });
}, 1000).unref();
remoteAuth.start();

let stopping: Promise<never> | null = null;
/**
 * Stop everything this server started, then exit. It runs once: a second signal, or the check for the app
 * (every second, while stopping can take longer) joins the shutdown under way instead of cutting it short.
 */
function shutdown(): Promise<never> {
	stopping ??= (async () => {
		let code = 0;
		let tunnelStopped: Promise<unknown> = Promise.resolve(null);
		try {
			// An omp install or update keeps going without this server (`OmpLifecycle.execute`): say so, don't end it.
			const job = omp.runningJob();
			if (job) console.log(`omp-webui: the omp ${job.kind} (${job.command}) keeps running in the background`);
			omp.stop();
			// A plugin change omp is running ends with this server: the next one has no record of it (#321).
			(await import("./omp/plugins.ts")).stopPluginCommands();
			host.stop();
			updater?.stop();
			ptys.killAll();
			// `caffeinate` holds idle sleep off for this server alone (`-w`): it goes with it, and the sleep detector has
			// nothing left to watch (#647).
			keepAwake.stop();
			sleepDetector.stop();
			await sideQuestions.stop();
			// The tunnel is asked to end now and waited for last (#374): cloudflared waits for a request still open through it
			// (another Mac's notification stream, a remote page) before it ends, which could use up the whole of the app's
			// deadline before it kills this server; the steps below, which close those requests too, are not held up by it.
			tunnelStopped = remoteAuth.stop().then(
				() => null,
				(e: unknown) => e,
			);
			// Paused conversations stay, frozen, and ones waiting out a usage limit stay, going, in the background; everything
			// else ends.
			const kept = await pool.parkKept();
			if (kept > 0)
				console.log(`omp-webui: ${kept} conversation(s) (paused, or waiting out a usage limit) stay in the background`);
			await pool.shutdown();
			// The Chrome for Testing this server started ends with it (the app's CEF does not: only its channel closes).
			await browser.stop();
			loopback?.server.stop(true);
			// What was being sent here is stopped, and the files that were not finished are removed.
			await folder.close();
			// `llama-server` ends with the server; semantic search stays on, and the next start takes it up.
			if (semanticLoading) (await semanticLoading.catch(() => null))?.stop();
			if (remoteFilesLoading) await (await remoteFilesLoading.catch(() => null))?.close();
			server.stop(true);
			// The databases are closed, and say so: the next start does not look at every page of them.
			sendReceipts.close();
			store.close();
			const tunnelFailed = await tunnelStopped;
			if (tunnelFailed) throw tunnelFailed;
			forgetServer(cfg.dataDir);
		} catch (e) {
			code = 1;
			console.error("omp-webui: shutdown failed:", e);
			// A step that failed does not leave the tunnel running past this server.
			await tunnelStopped;
		}
		process.exit(code);
	})();
	return stopping;
}
for (const sig of platform.shell.shutdownSignals) process.on(sig, () => void shutdown());
// Ready only once a signal is answered: the app (or a test) stops the server the moment it reads the line below, and before
// a handler is installed a SIGTERM ends the process outright, leaving its record (`server.pid`) and its open databases behind.
// The address the server listens on, and the loopback one of a server bound to a network address (see `listenOnLoopback`).
const base = `http://${server.hostname}:${port}`;
console.log(`omp-webui listening on ${base} (omp ${version})`);
const hereBase = loopback ? `http://127.0.0.1:${loopback.port}` : null;
if (hereBase) {
	console.log(
		`omp-webui also listening on ${hereBase}: the page on this computer (the one on ${base} is the network's, a remote page)${loopback?.moved ? `; port ${port} was taken on 127.0.0.1` : ""}`,
	);
}
if (cfg.autoPort) {
	// The app that started us chose the token and holds it: it is never printed, where an alert or a log
	// could show it. The shell reads the port from this line, and it connects to 127.0.0.1: the loopback listener's
	// port when the server has one (it is the one that answers there), else the only port there is.
	console.log(`OMPW_READY ${JSON.stringify({ port: loopback?.port ?? port })}`);
} else if (!auth.token) {
	console.log("Authentication disabled (OMP_WEBUI_AUTH=off)");
} else if (hereBase) {
	console.log(`Open: ${auth.link(hereBase)}  (this computer)`);
	console.log(`Open: ${auth.link(base)}  (the network: a remote page, without what is for this computer alone)`);
} else {
	console.log(`Open: ${auth.link(base)}`);
}

// After startup: an error while starting (a port that cannot be had, a corrupt database) still ends the process, with
// its message, which is what the app shows. From here on a stray error is logged and survived (see `crash-guard.ts`).
guardAgainstStrayErrors({ onStorm: () => void shutdown() });

// Started by the app shell: if it dies without stopping us (crash, force quit), stop too.
if (cfg.parentPid !== null) {
	const parent = cfg.parentPid;
	const check = setInterval(() => {
		if (platform.proc.exists(parent)) return;
		clearInterval(check);
		void shutdown();
	}, 1000);
	check.unref();
}
