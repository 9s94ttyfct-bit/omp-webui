import "../unit/browser-globals.ts";
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LiveAttached, SessionEntry } from "../../shared/protocol.ts";
import { socket } from "../../web/src/lib/ws.ts";
import { openLive, useApp } from "../../web/src/store/app.ts";
import type { RpcState } from "../../web/src/store/live.ts";
import { has } from "../support/needs.ts";
import { mountedCall, ompAtLeast, runsToolCommands, savesPlanModeContext } from "../support/omp-version.ts";
import { type PageStore, pageStore, viewLive } from "../support/page-store.ts";
import { pollUntil } from "../support/poll.ts";
import { startTestServer, type TestServer } from "../support/server.ts";
import { type ScriptedTurn, type StubScripted, startScriptedStub } from "../support/stub-scripted.ts";
import { connect, request } from "../support/ws.ts";
import { installGlobals, restoreGlobals } from "../unit/browser-globals.ts";

/**
 * Plan mode against the real omp and the page's own store. Newer omp reports it in `get_state` and can toggle it with
 * `/plan`. With older omp the page infers it from `--plan-yolo` and the handoff entry that records plan approval.
 * No real model call: a scripted provider writes the plan and proposes it.
 *
 * What omp itself is told of plan mode is its context ("Plan mode active") in each request. Before omp 19.2.0 a hidden
 * `plan-mode-context` entry of the session file carried it; from it omp builds it for each request and saves none
 * (`savesPlanModeContext`). The page never read that entry, so it reads plan mode the same way on both.
 */

let server: TestServer;
let backend: StubScripted;
let ws: WebSocket;
let page: PageStore;

let plan: (n: number) => ScriptedTurn | Promise<ScriptedTurn> = () => ({ text: "Done." });
let modelRequests = 0;
/** What the page held of plan mode when each model request of the run came in. */
let planAtRequest: (boolean | undefined)[] = [];
/** Whether each model request of the run carried omp's plan mode context ("Plan mode active"): what omp itself is told. */
let ompPlanAtRequest: boolean[] = [];
/** The `notice` frames omp sent, as `source: message`. */
let notices: string[] = [];
let liveId = "";

const planMode = () => useApp.getState().lives[liveId]?.planMode;
const rpc = <T>(command: Record<string, unknown>) => request<T>(ws, { t: "rpc", liveId, command });
const records = (): SessionEntry[] =>
	readFileSync(String(useApp.getState().lives[liveId]?.info.sessionFile), "utf8")
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line) as SessionEntry);
const hidden = (type: string) => (e: SessionEntry) => e.type === "custom_message" && e.customType === type;

/**
 * The model writes its plan, then proposes it: the call that plan-yolo approves. Before omp 19.1.0 a `write` of its title to
 * `xd://propose`; from it the `propose` command in `bash`.
 */
const planAndPropose = (n: number): ScriptedTurn =>
	n === 1
		? { call: { name: "write", args: { path: "local://probe-plan.md", content: "# Plan\n1. Say hello\n" } } }
		: n === 2
			? {
					call: runsToolCommands()
						? mountedCall("propose", { title: "probe" })
						: { name: "write", args: { path: "xd://propose", content: "probe" } },
				}
			: { text: "Implemented." };

async function start(args: string[]): Promise<void> {
	modelRequests = 0;
	planAtRequest = [];
	ompPlanAtRequest = [];
	notices = [];
	liveId = await openLive({ kind: "new", cwd: server.work, args });
	viewLive(liveId, useApp.getState().lives[liveId]?.info.sessionFile ?? null);
}

beforeAll(async () => {
	installGlobals();

	backend = await startScriptedStub((req) => {
		if (!req.tools.includes("read")) return { text: "A title" };
		planAtRequest.push(planMode());
		ompPlanAtRequest.push(req.text.includes("Plan mode active"));
		return plan(++modelRequests);
	});
	server = await startTestServer(0, {}, { login: false });
	// Listed models, not discovered ones: plan-yolo resolves its target model while omp starts, before discovery has run.
	writeFileSync(
		join(server.agentDir, "models.yml"),
		`providers:\n  omlx:\n    baseUrl: ${backend.url}\n    api: openai-completions\n    apiKey: ${backend.apiKey}\n    models:\n      - id: stub-model\n`,
	);
	writeFileSync(
		join(server.agentDir, "config.yml"),
		[
			"modelRoles:",
			...["default", "smol", "slow", "tiny", "commit", "plan"].map((r) => `  ${r}: omlx/stub-model`),
			"",
		].join("\n"),
	);
	ws = await connect(server);
	ws.addEventListener("message", (ev) => {
		const m = JSON.parse(String(ev.data)) as {
			t?: string;
			frame?: { type?: string; source?: string; message?: string };
		};
		if (m.t === "frame" && m.frame?.type === "notice") notices.push(`${m.frame.source}: ${m.frame.message}`);
	});
	page = pageStore(ws);
}, 120_000);

afterAll(async () => {
	page?.stop();
	ws?.close();
	await server?.stop();
	await backend?.stop();
	restoreGlobals();
});

afterEach(async () => {
	if (liveId) await request(ws, { t: "close", liveId }).catch(() => {});
	liveId = "";
});

const reportedPlanMode = async () => (await rpc<RpcState>({ type: "get_state" })).planModeEnabled;
const turnEnded = (requests: number) => () =>
	modelRequests >= requests && useApp.getState().lives[liveId]?.streaming === false;

test.skipIf(!ompAtLeast("19.8.4"))(
	"/plan updates the page without a model turn",
	async () => {
		await start([]);
		expect(useApp.getState().lives[liveId]?.commands.find((c) => c.name === "plan")?.source).toBe("builtin");
		expect(planMode()).toBe(false);

		const other = await connect(server);
		try {
			// A tab that did not send the command still sees what omp reports after its command output.
			const reply = await request<{ agentInvoked?: boolean }>(other, {
				t: "rpc",
				liveId,
				command: { type: "prompt", message: "/plan", streamingBehavior: "followUp" },
			});
			expect(reply.agentInvoked).toBe(false);
			await pollUntil(() => planMode() === true, "the page to show the active plan mode", 5_000);
			expect(await reportedPlanMode()).toBe(true);

			await socket.rpc(liveId, { type: "prompt", message: "/plan off", streamingBehavior: "followUp" });
			await pollUntil(() => planMode() === false, "the page to show that plan mode is off", 5_000);
			expect(await reportedPlanMode()).toBe(false);

			if (has.pauseResume) {
				await request(ws, { t: "pause", liveId });
				const attached = await request<LiveAttached>(other, { t: "attach", liveId });
				expect(attached.state?.planModeEnabled).toBe(false);
			}
			expect(modelRequests).toBe(0);
		} finally {
			other.close();
		}
	},
	30_000,
);

test("a --plan-yolo conversation shows plan mode until the plan is approved and handed off", async () => {
	const firstAnswer = Promise.withResolvers<void>();
	plan = (n) => (n === 1 ? firstAnswer.promise.then(() => planAndPropose(n)) : planAndPropose(n));
	await start(["--plan-yolo"]);

	const reported = await reportedPlanMode();
	if (ompAtLeast("19.8.4")) expect(typeof reported).toBe("boolean");
	// New omp reports false before the first prompt starts plan-yolo; old omp says nothing.
	expect(planMode()).toBe(reported ?? true);
	try {
		await socket.rpc(liveId, { type: "prompt", message: "Plan a greeting" });
		await pollUntil(() => modelRequests >= 1 && planMode() === true, "the page to show plan mode mid-turn", 5_000);
	} finally {
		firstAnswer.resolve();
	}
	await pollUntil(() => planMode() === false && turnEnded(3)(), "the plan to be approved and implemented", 30_000);

	// While the plan is being written and proposed, both omp and the page know plan mode is active.
	expect(planAtRequest[1]).toBe(true);
	expect(ompPlanAtRequest.slice(0, 2)).toEqual([true, true]);
	// The handoff entry is how an older omp tells the page the plan is approved. Before omp 19.2.0 a hidden entry also
	// carried the plan mode in, ahead of the first message; from it omp saves no such entry.
	const saved = records();
	const entered = saved.findIndex(hidden("plan-mode-context"));
	const handoff = saved.findIndex(hidden("plan-yolo-handoff"));
	const firstMessage = saved.findIndex((e) => e.type === "message");
	if (savesPlanModeContext()) {
		expect(entered).toBeGreaterThanOrEqual(0);
		expect(entered).toBeLessThan(firstMessage);
	} else expect(entered).toBe(-1);
	expect(handoff).toBeGreaterThan(Math.max(entered, firstMessage));
	expect(saved.filter((e) => e.type === "mode_change")).toEqual([]);
	// omp's own words for it, which the page shows as a toast.
	expect(notices.some((n) => n.startsWith("plan-yolo: Plan-yolo: plan approved"))).toBe(true);
	if (reported !== undefined) expect(await reportedPlanMode()).toBe(false);
}, 90_000);

test("a conversation resumed from a plan-mode transcript is not in plan mode: omp does not restore it over RPC", async () => {
	// The model writes a plan and never proposes it: the transcript ends inside plan mode.
	plan = (n) => (n === 1 ? planAndPropose(1) : { text: "Still thinking about it." });
	await start(["--plan-yolo"]);
	await socket.rpc(liveId, { type: "prompt", message: "Plan a greeting" });
	await pollUntil(
		() => modelRequests >= 2 && useApp.getState().lives[liveId]?.streaming === false,
		"the plan turn to end",
		30_000,
	);
	const file = String(useApp.getState().lives[liveId]?.info.sessionFile);
	expect(planMode()).toBe(true);
	expect(records().some(hidden("plan-yolo-handoff"))).toBe(false);
	await request(ws, { t: "close", liveId });

	// Resumed the way the page does it, without the flag.
	plan = () => ({ text: "Hello." });
	modelRequests = 0;
	ompPlanAtRequest = [];
	liveId = await openLive({ kind: "resume", sessionFile: file });
	expect(useApp.getState().lives[liveId]?.planMode).toBe(false);
	const before = records().filter(hidden("plan-mode-context")).length;
	await socket.rpc(liveId, { type: "prompt", message: "Now say hello" });
	await pollUntil(
		() => modelRequests >= 1 && useApp.getState().lives[liveId]?.streaming === false,
		"the turn to end",
		30_000,
	);
	// omp enters plan mode by injecting its context: it did not do it again. From omp 19.2.0, which keeps no such context in
	// the transcript, no request of the resumed conversation carries it.
	expect(records().filter(hidden("plan-mode-context")).length).toBe(before);
	if (!savesPlanModeContext()) expect(ompPlanAtRequest.some(Boolean)).toBe(false);
}, 90_000);

/** omp's `/new` as the page sends it; resolves once the page has been told the process moved to the new session file. */
async function newSession(): Promise<void> {
	const before = useApp.getState().lives[liveId]?.info.sessionFile;
	await socket.act(liveId, { type: "new_session" });
	await pollUntil(
		() => useApp.getState().lives[liveId]?.info.sessionFile !== before,
		"the page to follow omp to the new session",
		30_000,
	);
}

test("/new before the plan is approved: omp is still in plan mode in the new session, and the page keeps showing it", async () => {
	plan = (n) => (n === 1 ? planAndPropose(1) : { text: "Still thinking about it." });
	await start(["--plan-yolo"]);
	await socket.rpc(liveId, { type: "prompt", message: "Plan a greeting" });
	await pollUntil(turnEnded(2), "the plan turn to end", 30_000);
	// Every request so far was made in plan mode (omp may add a reminder request of its own to the two).
	const inFirst = modelRequests;
	expect(ompPlanAtRequest.every(Boolean)).toBe(true);
	expect(planMode()).toBe(true);

	await newSession();
	expect(records().some(hidden("plan-yolo-handoff"))).toBe(false);
	await socket.rpc(liveId, { type: "prompt", message: "A fresh start" });
	await pollUntil(turnEnded(inFirst + 1), "the turn in the new session to end", 30_000);
	// omp's first request of the new session again says plan mode, and the page agrees.
	expect(ompPlanAtRequest[inFirst]).toBe(true);
	expect(planAtRequest[inFirst]).toBe(true);
	expect(planMode()).toBe(true);
	expect(records().some(hidden("plan-mode-context"))).toBe(savesPlanModeContext());
}, 90_000);

test("/new after the plan is approved: omp is out of plan mode in the new session, and so is the page", async () => {
	plan = planAndPropose;
	await start(["--plan-yolo"]);
	await socket.rpc(liveId, { type: "prompt", message: "Plan a greeting" });
	await pollUntil(() => planMode() === false && turnEnded(3)(), "the plan to be approved and implemented", 30_000);
	const inFirst = modelRequests;

	await newSession();
	await socket.rpc(liveId, { type: "prompt", message: "A fresh start" });
	await pollUntil(turnEnded(inFirst + 1), "the turn in the new session to end", 30_000);
	expect(ompPlanAtRequest[inFirst]).toBe(false);
	expect(planMode()).toBe(false);
	expect(records().some(hidden("plan-mode-context"))).toBe(false);
}, 90_000);
