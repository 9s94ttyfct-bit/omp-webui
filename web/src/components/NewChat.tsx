import type { ApprovalMode } from "@shared/approval.ts";
import type { GuardOverride } from "@shared/guard.ts";
import type { IsolationInfo } from "@shared/isolated-env.ts";
import type { LiveGuidance, SessionGuidance } from "@shared/model-guidance.ts";
import { MODEL_FLAGS, runsLocal } from "@shared/offline.ts";
import { PREF } from "@shared/prefs.ts";
import type { ProjectsInfo } from "@shared/projects.ts";
import type { CliFlag } from "@shared/protocol.ts";
import { FastForward, FolderKanban, RotateCw, SlidersHorizontal, Target } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { type MessageKey, useT } from "../i18n/index.ts";
import { api, ownerPage } from "../lib/api.ts";
import { errorText } from "../lib/error-text.ts";
import { createGoal, startGuidedGoal, useGoalRequest } from "../lib/goal.ts";
import { guidanceToRemember, initialGuidance } from "../lib/guidance-start.ts";
import { useImeGuard } from "../lib/ime.ts";
import { lazyChunk } from "../lib/lazy-chunk.ts";
import { useCrampedRow } from "../lib/media.ts";
import { loadStartConfig, switchPreset, useStartConfig } from "../lib/model-config.ts";
import { selectedThinking } from "../lib/models.ts";
import {
	applyPicks,
	type PickIo,
	type Picks,
	pickModel,
	pickPreset,
	pickThinking,
	withoutLost,
} from "../lib/new-chat-picks.ts";
import { selectMode, useMode } from "../lib/offline.ts";
import { setPref } from "../lib/prefs.ts";
import { ReplyError, socket } from "../lib/ws.ts";
import { closeLive, openLive, readCommands, refreshState, runBash, useApp } from "../store/app.ts";
import { Composer, type ComposerHandle, type ImageAttachment, NARROW_COMPOSER_PX } from "./Composer.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { NewChatFolderMenu } from "./NewChatFolder.tsx";
import { Button, cx, Spinner } from "./ui.tsx";

// "Guard dangerous commands" for this conversation (its own settings over the global ones): a chunk of its own, with its strings.

// The usage meter beside the folder needs the conversation's model, which is known once its omp process runs, after the
// first paint: a chunk of its own, fetched as soon as the warm-up process exists (`preloadQuota`).
const {
	Chunk: Quota,
	preload: preloadQuota,
	retry: retryQuota,
} = lazyChunk(() => import("./Quota.tsx").then((m) => ({ default: m.Quota })));
// The request cards (omp asking to run a tool, or a question) are only drawn when the warm-up process asks, after the
// first paint, and the pickers in the composer's footer only exist once it runs: chunks of their own, fetched when the
// warm-up starts.
const {
	Chunk: UIRequests,
	preload: preloadUIRequests,
	retry: retryUIRequests,
} = lazyChunk(() => import("./UIRequests.tsx").then((m) => ({ default: m.UIRequests })));
const {
	Chunk: Pickers,
	preload: preloadPickers,
	retry: retryPickers,
} = lazyChunk(() => import("./NewChatPickers.tsx").then((m) => ({ default: m.NewChatPickers })));
// New chat's switch for the folder's isolated environment: its own chunk, as the other switches of the bar.
const IsolationToggle = lazy(() => import("./IsolationToggle.tsx"));

// The folder picker is opened a few times in a person's life: a chunk of its own, fetched when the pointer reaches its
// button or it is first opened (its "New project folder" is another, with its strings).
const {
	Chunk: DirBrowser,
	preload: preloadDirBrowser,
	retry: retryDirBrowser,
} = lazyChunk(() => import("./DirBrowser.tsx").then((m) => ({ default: m.DirBrowser })));

// A start that failed because Light's local server does not answer is mended by choosing Full (or by fixing the server): the
// pickers are not there while the process does not run, so the Full / Light chip is, beside the error. The pickers' own copy
// of it is the same chunk.
const { Chunk: ModeChip, retry: retryModeChip } = lazyChunk(() =>
	import("./ModePicker.tsx").then((m) => ({ default: m.ModePicker })),
);

// The new project's name and where it is made: New chat's default, a chunk of its own with the projects folder's strings.
const { Chunk: ProjectField, retry: retryProjectField } = lazyChunk(() => import("./NewProjectField.tsx"));

/** Flags that make no sense for an interactive web session (handled elsewhere or exit immediately). */
const EXCLUDED_FLAGS: Record<string, true> = {
	"--mode": true,
	"--print": true,
	"--export": true,
	"--alias": true,
	"--resume": true,
	"--continue": true,
	"--restore": true,
	"--cwd": true,
	"--help": true,
	"--version": true,
	"--goal": true,
	"--from-claude": true,
	"--from-codex": true,
	// The conversation's own permission switcher sets these; as a flag for the whole process they would override it.
	"--approval-mode": true,
	"--auto-approve": true,
	"--yolo": true,
};

export function sessionFlags(flags: CliFlag[]): CliFlag[] {
	return flags.filter((f) => !EXCLUDED_FLAGS[f.name]);
}

function greeting(t: (key: MessageKey) => string): string {
	const h = new Date().getHours();
	return h < 5
		? t("pages.greetingLate")
		: h < 12
			? t("pages.greetingMorning")
			: h < 18
				? t("pages.greetingAfternoon")
				: t("pages.greetingEvening");
}

/** The guidance New chat starts with, the templates not known yet: the last new chat's, else Settings' default. */
function startingGuidance(): SessionGuidance | null {
	return initialGuidance(localStorage.getItem(PREF.guidanceLast), localStorage.getItem(PREF.guidanceDefault), null);
}

/**
 * Settles `pick` when New chat starts from a remembered template: deleted since, it is Settings' default instead (unless the
 * person picked something meanwhile). Never fails: unknown templates are trusted, as the server reads the text.
 */
async function checkRememberedTemplate(pick: { current: SessionGuidance | null }): Promise<void> {
	const start = pick.current;
	const last = localStorage.getItem(PREF.guidanceLast);
	// Only a remembered template can have gone (Settings' default is used as it is, as before).
	if (!start?.template || !initialGuidance(last, null, null)?.template) return;
	try {
		const { guidanceApi } = await import("../lib/guidance-api.ts");
		const ids = new Set((await guidanceApi.templates()).templates.map((x) => x.id));
		if (pick.current === start) pick.current = initialGuidance(last, localStorage.getItem(PREF.guidanceDefault), ids);
	} catch {
		// The templates could not be read: the id stands.
	}
}

/** The warm-up process as the picks see it: what they set, and what it runs. */
function pickIo(liveId: string): PickIo {
	return {
		switchPreset: (name) => switchPreset(liveId, name),
		setModel: async ({ provider, modelId }) =>
			void (await socket.act(liveId, { type: "set_model", provider, modelId })),
		setThinking: async (level) => void (await socket.act(liveId, { type: "set_thinking_level", level })),
		running: async () => {
			const state = await refreshState(liveId);
			if (!state) return null;
			// What the process is set to, not the level `auto` resolved to (`get_state` has only that): the start config says
			// whether it started on `auto`, and is only asked when no frame has said what it is set to.
			let live = useApp.getState().lives[liveId];
			const config = live && live.thinking === undefined ? await loadStartConfig(live) : null;
			live = useApp.getState().lives[liveId];
			return { model: state.model, thinking: selectedThinking(live, undefined, config).selected };
		},
	};
}

/**
 * What the settings bar holds while the pickers' chunk is on its way: one grey bar where each control will be, at that
 * control's width, so that the bar wraps exactly when the controls do and nothing under it moves as the chunk lands.
 * `contents` puts the bars in the settings bar's own flex (not in a row of their own): a bar too narrow for the row wraps
 * them onto a second line just as it will the controls, and under `composer-narrow`, where the controls keep only their
 * icons, the bars become 32 px squares too. The widths are the controls' own and depend on the labels, so they live in
 * `index.css` (one set per language, by `data-sk`), not in this chunk's JavaScript.
 */
function PickersSkeleton() {
	const bar = "h-8 shrink-0 rounded-lg bg-hover";
	// Remote computers: a control only once a computer is saved (`RemotePicker`).
	const remote = useApp((s) => !!s.meta?.macs?.length);
	// The pickers' own two groups (`NewChatPickers`), so the placeholder breaks where the controls will.
	const group = "inline-flex min-w-0 flex-wrap items-center gap-1";
	return (
		<span aria-hidden data-testid="pickers-skeleton" className="contents">
			{/* the model's: preset, model, thinking level, Full / Light */}
			<span className={group}>
				<span data-sk="preset" className={bar} />
				<span data-sk="model" className={bar} />
				<span data-sk="thinking" className={bar} />
				<span data-sk="mode" className={bar} />
			</span>
			<span data-sk="divider" className="mx-1 h-5 w-px shrink-0 bg-border" />
			{/* the conversation's rules: guard, remote computers (once one is saved), guidance (#641), permission mode, the advisor and unattended mode (#646; squares), the goal */}
			<span className={group}>
				<span data-sk="guard" className={bar} />
				{remote ? <span data-sk="remote" className={bar} /> : null}
				<span data-sk="guidance" className={bar} />
				<span data-sk="approval" className={bar} />
				<span data-sk="isolation" className={`${bar} w-8`} />
				<span data-sk="advisor" className={`${bar} w-8`} />
				<span data-sk="unattended" className={`${bar} w-8`} />
				<span data-sk="goal" className={bar} />
			</span>
		</span>
	);
}

/**
 * `cwd`: the folder the view opened New chat in (`#/new?cwd=`); none: the page picks. `project`: the sidebar project the
 * conversation is put in (`#/new?project=`): the server does it with the first message (`OpenTarget.project`).
 */
export function NewChat({ cwd: openedIn, project }: { cwd?: string; project?: string } = {}) {
	const t = useT();
	const inProject = useApp((s) => (project ? (s.chatProjects.find((p) => p.id === project)?.name ?? null) : null));
	const { sessions, meta, setView, toast } = useApp(
		useShallow((s) => ({
			sessions: s.sessions,
			meta: s.meta,
			setView: s.setView,
			toast: s.toast,
		})),
	);
	const recent = useMemo(() => {
		const seen = new Set<string>();
		const out: string[] = [];
		for (const s of sessions) {
			if (s.cwd && !seen.has(s.cwd)) {
				seen.add(s.cwd);
				out.push(s.cwd);
			}
		}
		return out.slice(0, 8);
	}, [sessions]);
	/**
	 * An existing folder the conversation starts in: the one the view opened New chat in (`#/new?cwd=`), or one the person
	 * picked. Null: the default, a new project in the projects folder, made when the first message is sent (v0.17.0).
	 */
	const [existing, setExisting] = useState<string | null>(openedIn ?? null);
	/** The new project's name as typed; empty: named from the time by the server. */
	const [projectName, setProjectName] = useState("");
	/** Why the last send could not make the project's folder; cleared by the next edit of the name. */
	const [projectFailure, setProjectFailure] = useState<unknown>(null);
	/** The projects folder (Settings › Projects folder); null while it is read. */
	const [root, setRoot] = useState<ProjectsInfo | null>(null);
	/** Bumped to read the projects folder again (it was changed from here). */
	const [rootGen, setRootGen] = useState(0);
	/**
	 * Where omp is warmed up for a new project, for the pickers only: the projects folder when it is a folder now, else the
	 * home folder (`~/omp` before its first project). It is never given the person's input: that goes to the process
	 * started in the new folder (`send`).
	 */
	const [rootWarm, setRootWarm] = useState("");
	/** The folder the warm-up process runs in. */
	const cwd = existing ?? rootWarm;
	/** What the folder picker is open for: an existing folder to start in, or another projects folder. */
	const [browse, setBrowseFor] = useState<"existing" | "root" | null>(null);
	const setBrowse = (open: boolean) => setBrowseFor(open ? "existing" : null);
	const pickerOpened = useRef(false);
	pickerOpened.current ||= browse !== null;
	const notOwner = !ownerPage(meta);
	const [showAdvanced, setShowAdvanced] = useState(false);
	const [flags, setFlags] = useState<CliFlag[]>([]);
	const [values, setValues] = useState<Record<string, string | boolean>>({});
	const [warmId, setWarmId] = useState<string | null>(null);
	const [warmError, setWarmError] = useState<string | null>(null);
	/** The warm-up failed because the connection dropped: it is asked for again once connected. */
	const warmLost = useRef(false);
	/** Bumped to start a fresh warm-up process (the previous one exited, e.g. after a server restart). */
	const [warmGen, setWarmGen] = useState(0);
	/** What the message sent from here becomes: a prompt (off), the start of a guided goal, or the goal itself. */
	const [goalMode, setGoalMode] = useState<"off" | "guided" | "direct">("off");
	/** The permission mode picked here, kept for the processes started after the folder or options change. */
	const [approval, setApproval] = useState<ApprovalMode | undefined>();
	const approvalAtStart = useRef(approval);
	approvalAtStart.current = approval;
	/** What was picked of the guard here (its own settings over the global ones), kept for the processes started after the folder or options change. */
	const [guard, setGuard] = useState<GuardOverride | null>(null);
	const guardAtStart = useRef(guard);
	guardAtStart.current = guard;
	/**
	 * What was picked of the model guidance here (#641), kept for the processes started after the folder or options change
	 * (a pick on a running process is applied to it at once, by the picker itself): a template's id and the text it stood
	 * for when it was picked, or text written here. Null: none. It starts as the guidance the last new chat was started
	 * with, else the template Settings makes the default for new chats (v0.17.0; `lib/guidance-start.ts`). A ref, so that a
	 * pick costs no render.
	 */
	const guidancePick = useRef<SessionGuidance | null>(null);
	const guidanceChecked = useRef<Promise<void> | null>(null);
	if (guidanceChecked.current === null) {
		guidancePick.current = startingGuidance();
		guidanceChecked.current = checkRememberedTemplate(guidancePick);
	}
	/**
	 * Whether the conversation starts unattended (#646): Settings' default until the person flips the switch here; kept for the
	 * processes started after the folder or options change (a flip on a running process is applied to it by the switch itself).
	 */
	const unattendedPick = useRef(localStorage.getItem(PREF.unattended) === "on");
	/**
	 * Whether omp's advisor reviews the conversation: null (omp's own `advisor.enabled` decides) until the person flips the
	 * switch here; kept for the processes started after the folder or options change (a flip on a running process is
	 * applied to it by the switch itself).
	 */
	const advisorPick = useRef<boolean | null>(null);
	/**
	 * The folder's isolated environment (`shared/isolated-env.ts`): what the server says of the existing folder (or, for a new
	 * project, whether this computer offers it), and the person's flip (null: none). A flip for an existing folder starts the
	 * warm-up process again with the folder switched; for a new project it is given to the folder made at the first message.
	 */
	const [isoInfo, setIsoInfo] = useState<IsolationInfo | null>(null);
	const [isoPick, setIsoPick] = useState<boolean | null>(null);
	const isoFolder = existing ?? rootWarm;
	useEffect(() => {
		setIsoPick(null);
		setIsoInfo(null);
		if (!isoFolder) return;
		let live = true;
		api.isolation(isoFolder).then(
			(info) => live && setIsoInfo(info),
			() => {},
		);
		return () => {
			live = false;
		};
	}, [isoFolder]);
	const isoOn = isoPick ?? (existing ? (isoInfo?.root ?? null) !== null : false);
	/** What restarts the warm-up process: a flip for an existing folder (a new project's warm-up runs in the projects folder). */
	const isoWarm = existing ? isoPick : null;
	const composer = useRef<ComposerHandle>(null);
	useGoalRequest((mode) => {
		setGoalMode(mode);
		composer.current?.focus();
	});
	const sent = useRef(false);
	/** The warm-up process runs in the mode selected when it starts (Full or Light, on Light's own models or a local server's): another needs another process. */
	const mode = useMode(selectMode);
	const local = useMode((s) => runsLocal(s.state));

	// The projects folder, and where to warm omp up for a new project: read once, and again after it is changed here.
	const home = meta?.home;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `rootGen` reads it again.
	useEffect(() => {
		if (existing !== null) return;
		let live = true;
		void (async () => {
			const { projectsApi } = await import("../lib/projects-api.ts");
			const info = await projectsApi.info().catch(() => null);
			if (!live) return;
			setRoot(info);
			// `~/omp` before its first project is not there yet: omp is warmed up in the home folder meanwhile.
			setRootWarm(info?.there ? info.folder : (home ?? ""));
		})();
		return () => {
			live = false;
		};
	}, [existing, rootGen, home]);

	useEffect(() => {
		api
			.cli()
			.then((inv) => setFlags(sessionFlags(inv.flags)))
			.catch(() => {});
	}, []);

	// A process on a local server runs on its models only: a flag that picks another model would override that.
	const shownFlags = useMemo(
		() => (local ? flags.filter((f) => !MODEL_FLAGS.includes(f.name)) : flags),
		[flags, local],
	);
	const args = useMemo(() => {
		const out: string[] = [];
		for (const f of shownFlags) {
			const v = values[f.name];
			if (v === true) out.push(f.name);
			else if (typeof v === "string" && v.trim()) out.push(`${f.name}=${v.trim()}`);
		}
		return out;
	}, [shownFlags, values]);
	const argsKey = args.join("\u0000");

	/**
	 * The pickers' choices, per kind of models (the person's own, which Full and Light share, or a local server's): put on
	 * the process warmed up after the one they were made on (folder or options changed).
	 */
	const picks = useRef<Record<"own" | "local", Picks>>({ own: {}, local: {} });
	const remember = (liveId: string, change: (before: Picks) => Picks) => {
		// The models the process was started on, which is what the choice belongs to: not the ones the page shows by now.
		const on = runsLocal(useApp.getState().lives[liveId]?.info ?? useMode.getState().state) ? "local" : "own";
		picks.current[on] = change(picks.current[on]);
	};

	// Pre-start omp for the chosen directory so commands, models and thinking levels are live. The process is shown
	// (`warmId`) once it runs with the pickers' choices on it, so a message is never sent to the defaults.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `warmGen`, `mode`, `local` and `isoWarm` restart the warm-up process.
	useEffect(() => {
		if (!cwd) return;
		let cancelled = false;
		let started: string | null = null;
		setWarmId(null);
		setWarmError(null);
		const timer = setTimeout(() => {
			// Asked for with the process, not with the page: they are here by the time it runs (the pickers) or asks for
			// something (the cards), and the fetch does not compete with the conversation list's first paint.
			preloadPickers();
			preloadUIRequests();
			void (async () => {
				// A remembered template is checked against the templates before the first start: one deleted since is not it.
				await guidanceChecked.current;
				if (cancelled) return;
				let id: string;
				try {
					id = await openLive({
						kind: "new",
						cwd,
						...(project ? { project } : {}),
						args: argsKey ? argsKey.split("\u0000") : [],
						// The server's own default until it has told the page which it is: a start that names a mode would guess.
						...(useMode.getState().state ? { mode } : {}),
						approvalMode: approvalAtStart.current,
						...(guardAtStart.current ? { guard: guardAtStart.current } : {}),
						...(guidancePick.current ? { guidance: guidancePick.current } : {}),
						unattended: unattendedPick.current,
						...(advisorPick.current === null ? {} : { advisor: advisorPick.current }),
						...(isoWarm === null ? {} : { isolated: isoWarm }),
					});
				} catch (e) {
					if (cancelled) return;
					setWarmError(errorText(e));
					warmLost.current =
						e instanceof ReplyError && (e.code === "connection-lost" || e.message === "The server is shutting down");
					return;
				}
				started = id;
				if (cancelled) {
					closeLive(id);
					return;
				}
				// The process's own kind of models: what the choices belong to (the page's may have moved on while it started).
				const on = runsLocal(useApp.getState().lives[id]?.info ?? useMode.getState().state) ? "local" : "own";
				const lost = await applyPicks(picks.current[on], pickIo(id), () => !cancelled);
				if (cancelled) return;
				if (lost.length > 0) {
					picks.current[on] = withoutLost(picks.current[on], lost);
					for (const l of lost) toast("warning", t("pages.newPickLost", { what: l.what, error: l.error }));
				}
				setWarmId(id);
			})();
		}, 250);
		return () => {
			cancelled = true;
			clearTimeout(timer);
			if (started && !sent.current) closeLive(started);
		};
	}, [cwd, argsKey, warmGen, mode, local, isoWarm]);

	// Only the warm-up process's own record: a frame of another conversation streaming is none of this page's business.
	const live = useApp((s) => (warmId ? s.lives[warmId] : undefined));
	useEffect(() => {
		if (warmId) preloadQuota();
	}, [warmId]);
	const thinking = selectedThinking(live, undefined, useStartConfig(live));
	/**
	 * What the picker shows of the guidance: the warm-up process's own, which is what the next message carries (a pick on it
	 * is applied by the picker at once, so this follows within a frame).
	 */
	const guidanceLive: LiveGuidance | null = live?.info.guidance ?? null;
	const warmExited = Boolean(live?.info.exited);
	const connected = useApp((s) => s.connected);
	/** Start the warm-up again: the process exited, the start failed, or what made it fail has changed. */
	const restartWarmUp = useCallback(() => setWarmGen((g) => g + 1), []);
	// Replace a warm-up process that exited, or one that failed to start because the
	// connection dropped (server restart) — once connected, so the request is not lost.
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-evaluated on (re)connect and exit only; retrying on every warmError would loop on genuine errors.
	useEffect(() => {
		if (!connected || sent.current) return;
		if (warmExited || (warmError && warmLost.current)) restartWarmUp();
	}, [connected, warmExited]);
	// A start that failed on a setting (an offline backend that did not answer, a changed address) is tried again when
	// the settings change, without a click: the user fixed what was wrong somewhere else. What counts is what the
	// settings say, not the server's revision, which counts every read. Not on every error: one that stands (a folder
	// that does not exist) is retried by the button.
	const settings = useMode((s) => {
		if (!s.state) return "";
		const { boot: _boot, rev: _rev, ...said } = s.state;
		return JSON.stringify(said);
	});
	const failed = useRef(false);
	failed.current = warmError !== null;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `settings` is the trigger; whether the start failed is read when it changes.
	useEffect(() => {
		if (failed.current && !sent.current) restartWarmUp();
	}, [settings]);

	/**
	 * The new project's folder and the omp started in it by a send that did not get through (omp refused the prompt): the
	 * next send uses them rather than making another folder.
	 */
	const made = useRef<{ path: string; liveId: string } | null>(null);
	/** Bumped by `dropMade`: a start still on its way when it is bumped closes what it started and gives up. */
	const madeGen = useRef(0);

	/**
	 * Make the new project's folder and start omp in it with everything picked here: the options, the mode, the permission
	 * mode, the guard, the guidance, unattended, and the pickers' choices made on the warm-up process. Null when it could not
	 * be done: the reason is shown at the name (a folder that could not be made) or as a toast, and nothing was sent.
	 */
	const startProject = async (warm: string): Promise<{ path: string; liveId: string } | null> => {
		if (made.current && !useApp.getState().lives[made.current.liveId]?.info.exited) return made.current;
		const gen = madeGen.current;
		const { projectsApi } = await import("../lib/projects-api.ts");
		let path: string;
		try {
			path = (await projectsApi.create(projectName === "" ? null : projectName)).path;
		} catch (e) {
			setProjectFailure(e);
			return null;
		}
		let id: string;
		try {
			id = await openLive({
				kind: "new",
				cwd: path,
				...(project ? { project } : {}),
				args: argsKey ? argsKey.split("\u0000") : [],
				...(useMode.getState().state ? { mode } : {}),
				approvalMode: approvalAtStart.current,
				...(guardAtStart.current ? { guard: guardAtStart.current } : {}),
				...(guidancePick.current ? { guidance: guidancePick.current } : {}),
				unattended: unattendedPick.current,
				...(advisorPick.current === null ? {} : { advisor: advisorPick.current }),
				...(isoPick ? { isolated: true } : {}),
			});
		} catch (e) {
			if (gen === madeGen.current) toast("error", errorText(e));
			return null;
		}
		if (gen !== madeGen.current) {
			closeLive(id);
			return null;
		}
		// The choices belong to the models the warm-up process was started on.
		const on = runsLocal(useApp.getState().lives[warm]?.info ?? useMode.getState().state) ? "local" : "own";
		const lost = await applyPicks(picks.current[on], pickIo(id), () => gen === madeGen.current);
		// The computers ticked on the warm-up process are this conversation's too: it is the one being started (a process
		// started for another folder or other options is not, and starts with none).
		await import("../lib/new-chat-remote.ts").then((m) => m.carryRemote(warm, id));
		if (gen !== madeGen.current) {
			closeLive(id);
			return null;
		}
		for (const l of lost) toast("warning", t("pages.newPickLost", { what: l.what, error: l.error }));
		made.current = { path, liveId: id };
		return made.current;
	};

	/** Close the omp a failed send started in a new project (its folder stays, empty): the name, the folder or the options changed. */
	const dropMade = () => {
		madeGen.current++;
		if (made.current && !sent.current) closeLive(made.current.liveId);
		made.current = null;
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: what the process was started with; on leaving the page too.
	useEffect(() => dropMade, [argsKey, mode, local, existing]);

	/** "Change" the projects folder from here: the same setting as Settings › Projects folder. */
	const changeRoot = async (folder: string) => {
		const { projectsApi, projectsErrorText } = await import("../lib/projects-api.ts");
		try {
			await projectsApi.set(folder);
			dropMade();
			setRootGen((g) => g + 1);
		} catch (e) {
			toast("error", projectsErrorText(t, e));
		}
	};

	const send = async (text: string, images: ImageAttachment[]) => {
		if (!cwd) {
			// No folder, so no omp is running yet: ask for one (or wait for the projects folder) and keep the draft.
			if (existing !== null) setBrowse(true);
			else toast("warning", t("pages.newStarting"));
			return false;
		}
		if (!warmId) {
			if (warmError) {
				// Not starting at all: say why, and try again, rather than claim it is on its way.
				toast("error", warmError);
				restartWarmUp();
			} else {
				toast("warning", t("pages.newStarting"));
			}
			return false;
		}
		const imgs = images.map(({ type, data, mimeType }) => ({ type, data, mimeType }));
		const command = text.startsWith("!");
		// A `!command` with attached text files is a message, as with pictures. The message format is loaded only when
		// the text could carry files: this module is part of the first page load, and it is not.
		const withFiles =
			command && text.includes("<file name=") && (await import("@shared/attachment.ts")).hasTextFiles(text);
		// A goal that starts at once has no way to carry a picture (omp's `goal` takes an objective and a budget):
		// refused with the draft kept, rather than started without them.
		if (goalMode === "direct" && !command && imgs.length > 0) {
			toast("warning", t("pages.newGoalNoImages"));
			return false;
		}
		// A new project: its folder is made and omp started in it now. The warm-up process in the projects folder is never
		// given the message, the command or the goal.
		let target = warmId;
		let folder = cwd;
		if (existing === null) {
			const project = await startProject(warmId);
			if (!project) return false;
			target = project.liveId;
			folder = project.path;
		}
		setPref(PREF.cwd, folder);
		const open = () => {
			sent.current = true;
			// The next New chat starts with the guidance this one was started with (in Light, guidance is not in effect).
			if (!local) setPref(PREF.guidanceLast, guidanceToRemember(guidancePick.current));
			// omp may have named the conversation's file already, as the process started: the address is then its own.
			setView({ kind: "chat", file: useApp.getState().lives[target]?.info.sessionFile ?? null, liveId: target });
			// The warm-up process of a new project has done its part (the pickers); it never had a conversation.
			if (target !== warmId) closeLive(warmId);
		};
		try {
			if (command && imgs.length === 0 && !withFiles) {
				// Runs in the background (omp replies when it exits); the chat shows it with a Stop.
				open();
				runBash(target, text);
				return true;
			}
			// Prompts are acknowledged as soon as omp accepts them: switch only then, so a
			// failure keeps the draft and attachments here. A !command with pictures or files is a message, as in a
			// conversation (omp's bash takes no images), and never a goal.
			if (!command && goalMode === "guided") await startGuidedGoal(target, text, { images: imgs });
			else if (!command && goalMode === "direct") await createGoal(target, text);
			else await socket.rpc(target, { type: "prompt", message: text, images: imgs });
			open();
			return true;
		} catch (e) {
			if (e instanceof ReplyError && e.code === "send-unconfirmed") {
				toast("warning", e.message);
				open();
			} else if (e instanceof ReplyError && e.code === "send-cancelled") toast("info", e.message);
			else toast("error", (e as Error).message);
			return sent.current;
		}
	};

	// The settings of the conversation about to start are a bar under the composer, every one always shown: under the
	// composer's own narrow width they keep only their icons (`composer-narrow`, the pickers' own styles) and wrap.
	const [bar, setBar] = useState<HTMLDivElement | null>(null);
	const narrowBar = useCrampedRow(bar, "data-composer-narrow", (row) => row.clientWidth < NARROW_COMPOSER_PX);

	// The goal and its "skip the questions" go together: one group that wraps as one (C2), never a line of its own. It is
	// New chat's own, not the pickers' chunk's: it ends the bar after them, and stands alone in the bar where that chunk
	// is gone (a toast says so), so a goal can still be started.
	const goalSwitches = (
		<span className="inline-flex shrink-0 items-center gap-1" data-testid="goal-switches">
			<button
				type="button"
				aria-pressed={goalMode !== "off"}
				data-testid="goal-mode"
				title={t("pages.newGoalTitle")}
				className={cx(
					"inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs composer-narrow:w-8 composer-narrow:justify-center composer-narrow:px-0",
					goalMode !== "off" ? "bg-accent-soft text-accent" : "text-muted hover:bg-hover hover:text-fg",
				)}
				onClick={() => setGoalMode((g) => (g === "off" ? "guided" : "off"))}
			>
				<Target size={14} className="shrink-0" /> <span className="composer-narrow:sr-only">{t("pages.newGoal")}</span>
			</button>
			{goalMode !== "off" ? (
				<button
					type="button"
					aria-pressed={goalMode === "direct"}
					data-testid="goal-direct"
					title={t("pages.newGoalDirectTitle")}
					className={cx(
						"inline-flex h-8 items-center rounded-lg px-2 text-xs composer-narrow:w-8 composer-narrow:justify-center composer-narrow:px-0",
						goalMode === "direct" ? "bg-accent-soft text-accent" : "border border-border text-fg hover:bg-hover",
					)}
					onClick={() => setGoalMode((g) => (g === "direct" ? "guided" : "direct"))}
				>
					{/* Its words alone where there is room; an icon where the bar shows icons, the words still its name. */}
					<FastForward size={14} className="hidden shrink-0 composer-narrow:block" aria-hidden />
					<span className="composer-narrow:sr-only">{t("pages.newGoalDirect")}</span>
				</button>
			) : null}
		</span>
	);

	return (
		<div className="flex h-full flex-1 flex-col items-center overflow-y-auto px-4">
			<div className="flex w-full max-w-3xl flex-1 flex-col justify-center py-10">
				<h1 className="mb-8 text-center font-serif text-3xl tracking-tight sm:text-4xl">
					<span className="text-accent">✻</span> {greeting(t)}
				</h1>
				{inProject ? (
					<p
						className="-mt-5 mb-6 flex items-center justify-center gap-1.5 text-sm text-muted"
						data-testid="new-chat-project"
					>
						<FolderKanban size={14} aria-hidden /> {t("shell.sidebarNewChatProject", { name: inProject })}
					</p>
				) : null}
				{/* One line: where the conversation starts (its menu holds the other choices and the recent folders), the new
				    project's name with the note under it, and the meter and Options at the right. They line up on the top line.
				    On a phone the name and its note take a line of their own under the other two, the whole width. */}
				<div className="mb-3 flex flex-wrap items-start gap-2">
					<NewChatFolderMenu
						existing={existing}
						recent={recent}
						home={meta?.home}
						onWarm={preloadDirBrowser}
						onNew={() => {
							if (existing === null) return;
							setExisting(null);
							setRootGen((g) => g + 1);
						}}
						onChooseExisting={() => setBrowse(true)}
						onPick={setExisting}
					/>
					<div className={cx("flex min-w-0 flex-1", existing === null && "max-sm:order-last max-sm:basis-full")}>
						{existing === null ? (
							<ErrorBoundary fallback={() => null} onError={retryProjectField}>
								<Suspense fallback={null}>
									<ProjectField
										name={projectName}
										onName={(name) => {
											setProjectName(name);
											setProjectFailure(null);
											dropMade();
										}}
										root={root}
										home={meta?.home}
										failure={projectFailure}
										notOwner={notOwner}
										onChangeRoot={() => setBrowseFor("root")}
										onEnter={() => composer.current?.focus()}
									/>
								</Suspense>
							</ErrorBoundary>
						) : null}
					</div>
					<div className="flex h-[1.875rem] shrink-0 items-center gap-2 max-sm:ml-auto">
						{live?.state?.model?.provider ? (
							// A chunk that is gone is a toast, not the Reload screen: the page stays, without the meter.
							<ErrorBoundary
								fallback={() => null}
								onError={() => {
									retryQuota();
									toast("error", t("shell.errorQuotaLoad"));
								}}
							>
								<Suspense fallback={null}>
									<Quota provider={live.state.model.provider} active={false} model={live.state.model.id} />
								</Suspense>
							</ErrorBoundary>
						) : null}
						<button
							type="button"
							className={cx(
								"inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs",
								showAdvanced ? "bg-hover text-fg" : "text-muted hover:bg-hover",
							)}
							onClick={() => setShowAdvanced((s) => !s)}
							aria-expanded={showAdvanced}
						>
							<SlidersHorizontal size={13} />{" "}
							{args.length ? t("pages.newOptionsCount", { n: args.length }) : t("pages.newOptions")}
						</button>
					</div>
				</div>
				{showAdvanced ? <FlagForm flags={shownFlags} values={values} onChange={setValues} /> : null}
				{live ? (
					// A chunk that is gone is a toast, not the Reload screen: the page stays, without the cards.
					<ErrorBoundary
						fallback={() => null}
						resetKey={warmId}
						onError={() => {
							retryUIRequests();
							toast("error", t("shell.errorRequestsLoad"));
						}}
					>
						<Suspense fallback={null}>
							<UIRequests live={live} />
						</Suspense>
					</ErrorBoundary>
				) : null}
				<Composer
					ref={composer}
					draftKey="new"
					commands={live?.commands ?? []}
					commandLoad={!warmId && cwd && !warmError ? "loading" : live?.commandLoad}
					onLoadCommands={warmId && live?.commandLoad === "failed" ? () => readCommands(warmId, true) : undefined}
					cwd={cwd}
					predictLive={warmId}
					uploadScope={warmId ? { live: warmId, file: null } : null}
					streaming={false}
					onSend={(text, imgs) => send(text, imgs)}
					placeholder={
						goalMode === "guided"
							? t("pages.newGoalPlaceholder")
							: goalMode === "direct"
								? t("pages.newGoalDirectPlaceholder")
								: t("pages.newPlaceholder")
					}
				/>
				<div
					ref={setBar}
					data-testid="new-chat-settings"
					data-composer-narrow={narrowBar ? "" : undefined}
					className="mt-2 flex min-h-8 flex-wrap items-center gap-1 px-1"
				>
					{warmId ? (
						<ErrorBoundary
							fallback={() => goalSwitches}
							resetKey={warmId}
							onError={() => {
								retryPickers();
								toast("error", t("shell.errorPickersLoad"));
							}}
						>
							<Suspense fallback={<PickersSkeleton />}>
								<Pickers
									liveId={warmId}
									model={live?.state?.model}
									thinking={thinking}
									onPreset={(preset) => remember(warmId, (b) => pickPreset(b, preset))}
									onModel={(model) => remember(warmId, (b) => pickModel(b, model))}
									onThinking={(level) => remember(warmId, (b) => pickThinking(b, level))}
									onApproval={setApproval}
									onGuard={setGuard}
									guidance={guidanceLive}
									onGuidance={(pick) => {
										guidancePick.current = pick;
									}}
									guidanceDisabled={local}
									unattended={unattendedPick}
									advisor={advisorPick}
									goal={goalSwitches}
									isolation={
										isoInfo?.supported ? (
											<Suspense fallback={<span aria-hidden className="h-8 w-8 shrink-0 rounded-lg bg-hover" />}>
												<IsolationToggle
													on={isoOn}
													folder={existing}
													refused={existing ? isoInfo.refused : null}
													notOwner={notOwner}
													onToggle={setIsoPick}
												/>
											</Suspense>
										) : null
									}
								/>
							</Suspense>
						</ErrorBoundary>
					) : !cwd ? (
						<span className="truncate px-2 text-xs text-muted">{t("pages.newPickFolder")}</span>
					) : warmError ? (
						<>
							<ErrorBoundary fallback={() => null} onError={retryModeChip}>
								<Suspense fallback={null}>
									<ModeChip />
								</Suspense>
							</ErrorBoundary>
							<span className="min-w-0 break-words px-2 text-xs text-danger" data-testid="new-chat-error">
								{warmError}
							</span>
							<Button size="sm" variant="ghost" onClick={restartWarmUp}>
								<RotateCw size={13} /> {t("common.retry")}
							</Button>
						</>
					) : (
						<span className="inline-flex items-center gap-1.5 px-2 text-xs text-faint">
							<Spinner size={12} /> {t("pages.newStartingOmp")}
						</span>
					)}
				</div>
			</div>
			{/* Mounted when the picker is first opened, and kept: it is a chunk of its own (see `DirBrowser.tsx`). */}
			{pickerOpened.current ? (
				<ErrorBoundary fallback={() => null} onError={retryDirBrowser}>
					<Suspense fallback={null}>
						<DirBrowser
							open={browse !== null}
							onOpenChange={(open) => {
								if (!open) setBrowseFor(null);
							}}
							start={(browse === "root" ? root?.folder : cwd) || meta?.home || ""}
							onPick={(p) => {
								if (browse === "root") void changeRoot(p);
								else setExisting(p);
							}}
							creatable={browse === "existing"}
						/>
					</Suspense>
				</ErrorBoundary>
			) : null}
		</div>
	);
}

function FlagForm({
	flags,
	values,
	onChange,
}: {
	flags: CliFlag[];
	values: Record<string, string | boolean>;
	onChange: (v: Record<string, string | boolean>) => void;
}) {
	const t = useT();
	const [q, setQ] = useState("");
	const shown = flags.filter((f) => !q || f.name.includes(q) || f.description.toLowerCase().includes(q.toLowerCase()));
	const ime = useImeGuard();
	/** What is typed in a value field and not applied yet. Applying it replaces the warm-up process, so it waits for the field to be left or Enter. */
	const [drafts, setDrafts] = useState<Record<string, string>>({});
	const commit = (name: string) => {
		const draft = drafts[name];
		if (draft === undefined) return;
		setDrafts(({ [name]: _, ...rest }) => rest);
		if (draft !== (values[name] ?? "")) onChange({ ...values, [name]: draft });
	};
	return (
		<div className="mb-3 rounded-2xl border border-border bg-surface p-3" data-testid="flag-form">
			{/* Wraps: on a phone the filter takes a row of its own rather than squeezing the note into a column beside it. */}
			<div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1.5">
				<span className="shrink-0 text-xs font-medium">{t("pages.newSessionOptions")}</span>
				<span className="min-w-0 flex-1 basis-48 text-xs text-faint">
					{t("pages.newOptionsFrom")} <code>omp --help</code>
					{t("pages.newOptionsApplied")}
				</span>
				<input
					aria-label={t("pages.newFilterAria")}
					placeholder={t("pages.newFilter")}
					value={q}
					onChange={(e) => setQ(e.target.value)}
					className="ml-auto w-36 rounded-md border border-border bg-bg-soft px-2 py-1 text-xs outline-none focus:border-faint"
				/>
			</div>
			{/* `minmax(0, 1fr)`: a column no wider than the card, which a value field's own width would otherwise push past it. */}
			<div className="grid max-h-72 grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-1 overflow-y-auto sm:grid-cols-[repeat(2,minmax(0,1fr))]">
				{shown.map((f) =>
					f.value ? (
						<label
							key={f.name}
							className="flex items-center gap-2 rounded-md px-1 py-1 text-xs hover:bg-hover"
							title={f.description}
						>
							<span className="w-32 shrink-0 truncate font-mono text-muted">{f.name}</span>
							<input
								aria-label={f.name}
								data-flag={f.name}
								placeholder={f.value.replace(/[<>]/g, "")}
								value={drafts[f.name] ?? (typeof values[f.name] === "string" ? (values[f.name] as string) : "")}
								onChange={(e) => setDrafts({ ...drafts, [f.name]: e.target.value })}
								onCompositionEnd={ime.onCompositionEnd}
								onBlur={() => commit(f.name)}
								onKeyDown={(e) => {
									// Enter that confirms an input method's word is not the user applying the option.
									if (e.key === "Enter" && !ime.imeKey(e)) commit(f.name);
								}}
								className="min-w-0 flex-1 rounded border border-border bg-bg-soft px-1.5 py-0.5 font-mono outline-none focus:border-faint"
							/>
						</label>
					) : (
						<label
							key={f.name}
							className="flex items-center gap-2 rounded-md px-1 py-1 text-xs hover:bg-hover"
							title={f.description}
						>
							<input
								type="checkbox"
								data-flag={f.name}
								checked={values[f.name] === true}
								onChange={(e) => onChange({ ...values, [f.name]: e.target.checked })}
							/>
							<span className="truncate font-mono text-muted">{f.name}</span>
						</label>
					),
				)}
			</div>
		</div>
	);
}
