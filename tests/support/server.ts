import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { platformId } from "../../server/platform/capabilities.ts";
import { FIXTURE_CWD, type SeededFixtures, seedFixtures } from "./fixtures.ts";
import { liveModel, modelRef } from "./live-model.ts";
import { hostEnv, isolatedEnv } from "./omp-env.ts";
import { removeRelayDir } from "./relay-dirs.ts";
import { removeScratch } from "./scratch.ts";
import { trackServer } from "./test-servers.ts";
import { serverTmp, tempDirEnv } from "./tmp.ts";

export interface TestServer {
	/** Everything the current server has printed so far (after a `restart`: since it). */
	output(): string;
	/**
	 * What the servers of this world wrote to stderr, every start of them (#774), and what the helper said of their life (one
	 * that exited by itself, and its start again). Not shown as it comes: a test that means to hit an error (a port taken, a
	 * stray rejection) would look like a failure. The e2e fixture shows it for a test that failed; a server that exits on its
	 * own prints it; `OMPW_SERVER_STDERR=1` shows it as it comes.
	 */
	errors(): string;
	/** The current server's process id. */
	readonly pid: number | undefined;
	/** Where the server listens now: another one after `restart(port)`. A page on this computer, on 127.0.0.1. */
	readonly url: string;
	/**
	 * The port the server is bound to: `url`'s, except for a server bound to a network address (`OMP_WEBUI_HOST`), whose
	 * page on this computer may be on another port of 127.0.0.1 (`url`) when that one was taken.
	 */
	readonly port: number;
	root: string;
	home: string;
	agentDir: string;
	work: string;
	/** The temp dir of the server: where it keeps the overlay files of its conversations (see `tests/support/tmp.ts`). */
	readonly tmpDir: string;
	hasToken: boolean;
	/** omp-webui access token (cookie `ompw_token` / header `x-omp-webui-token`). */
	accessToken: string;
	fixtures: SeededFixtures;
	stop(): Promise<void>;
	/**
	 * Settles once the server answers: at once, or when the one started again after the last exited by itself is up (#3:
	 * Bun's test runner can end it), also when it is gone and its end has not been seen yet (on Windows the runner's next test
	 * begins that soon). Rejects with the reason when it could not be started again. Every test waits for it first
	 * (`tests/support/preload.ts`).
	 */
	alive(): Promise<void>;
	/**
	 * Stop and start on the same data dir and token; omit `port` to reuse it, or pass 0 for a new free port. `signal`: how
	 * the server is stopped (SIGKILL is a crash: it gets no chance to say goodbye); `downMs`: how long nothing runs
	 * between the two, for what has to happen while no server is there.
	 */
	restart(port?: number, options?: { signal?: NodeJS.Signals; downMs?: number }): Promise<void>;
}

/**
 * omp-webui against a throwaway omp agent dir (isolated HOME) seeded with
 * fixture sessions; models default to Claude Haiku 5.5. Runs under Node and Bun.
 * `serverEnv` sets server settings for this test (e.g. `OMP_WEBUI_DIST`); the
 * shell's own `OMP_WEBUI_*` are never passed on (see `hostEnv`). `opts.login: false` starts it without the
 * model login (none is read from the machine or handed to omp): for runs that call no model.
 */
export async function startTestServer(
	port = 0,
	serverEnv: Record<string, string> = {},
	opts: { login?: boolean } = {},
): Promise<TestServer> {
	const root = mkdtempSync(join(tmpdir(), "ompw-e2e-"));
	try {
		return await boot(root, port, serverEnv, opts);
	} catch (error) {
		// No caller has a handle to a server that never came up: its directory (an isolated HOME, the fixtures) goes now.
		removeWorld(root);
		throw error;
	}
}

/**
 * The processes a test server started (its relays and omps carry its directory in their command line), killed. On every
 * stop, not only a forced one: an omp that outlived a polite stop would write its `home/.omp` again after the world was
 * removed (#768).
 */
function killStrays(root: string): void {
	for (const line of processTable().split(/\r?\n/)) {
		const [pid] = line.trim().split(/\s+/, 1);
		if (!line.includes(root) || Number(pid) === process.pid) continue;
		try {
			process.kill(Number(pid), "SIGKILL");
		} catch {}
	}
}

/** Every process as its pid and command line, a line each, from one synchronous listing (Playwright's runner is not Bun). */
function processTable(): string {
	const read = { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 } as const;
	if (platformId === "win32") {
		const script = 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }';
		// By its full path: a test may have narrowed PATH.
		const powershell = join(
			process.env.SystemRoot ?? "C:\\Windows",
			"System32",
			"WindowsPowerShell",
			"v1.0",
			"powershell.exe",
		);
		return execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-Command", script], read);
	}
	// platform-allow: the test servers' strays, by command line, in one synchronous listing (POSIX; Windows: CIM, above)
	return execFileSync("ps", ["-A", "-o", "pid=,command="], read);
}

/** Remove a test server's directory (and its relay directory), unless the run keeps it for inspection. */
function removeWorld(root: string): void {
	if (process.env.OMPW_KEEP_E2E) return;
	removeRelayDir(join(root, "data"));
	removeScratch(root);
}

async function boot(
	root: string,
	port: number,
	serverEnv: Record<string, string>,
	opts: { login?: boolean },
): Promise<TestServer> {
	const env = await isolatedEnv(root, { ...opts, ...(process.env.OMPW_E2E_OFFLINE ? { login: false } : {}) });
	const agentDir = env.PI_CODING_AGENT_DIR;
	// Some package lookups still write to ~/.bun/install/cache, even with BUN_INSTALL_CACHE_DIR set.
	// On the hosted runner give those writes the job's lifetime, not a scratch HOME torn down with the page.
	const cache = process.env.OMPW_E2E_BUN_CACHE;
	if (cache) {
		const install = join(env.HOME, ".bun", "install");
		mkdirSync(install, { recursive: true });
		symlinkSync(cache, join(install, "cache"), "dir");
	}
	// Every role omp may use (titles use tiny/commit) points at the selected model.
	// Word completion is pinned to the n-gram predictor: `auto` would also download and run SmolLM locally.
	writeFileSync(
		join(agentDir, "config.yml"),
		[
			"modelRoles:",
			`  default: ${modelRef}:low`,
			`  smol: ${modelRef}`,
			`  slow: ${modelRef}`,
			`  tiny: ${modelRef}:low`,
			`  commit: ${modelRef}`,
			"spelling:",
			"  autocomplete: ngram",
			"",
		].join("\n"),
	);
	// omp's session titles create history.db without the TUI's `history` table, after which every
	// `predict_word` fails with "no such table: history" (omp 18.11). A TUI user always has it; seed it.
	const history = new DatabaseSync(join(agentDir, "history.db"));
	history.exec(
		"CREATE TABLE IF NOT EXISTS history (id INTEGER PRIMARY KEY AUTOINCREMENT, prompt TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER)), cwd TEXT, session_id TEXT, use_count INTEGER NOT NULL DEFAULT 1)",
	);
	history.close();
	const fixtures = seedFixtures(agentDir);
	mkdirSync(FIXTURE_CWD, { recursive: true });
	const work = join(root, "work");
	mkdirSync(work, { recursive: true });
	const accessToken = randomBytes(18).toString("base64url");
	let listening = port;
	/**
	 * The port of the loopback listener of a server bound to a network address (`OMP_WEBUI_HOST`): the same as `listening`
	 * unless another program held that port on 127.0.0.1, when the server takes the next free one there and says so. Null
	 * for a server that has no such listener.
	 */
	let here: number | null = null;
	const origin = () => `http://127.0.0.1:${here ?? listening}`;
	const dataDir = join(root, "data");
	// "Guard dangerous commands" (#609) is on in a fresh install, and every risky call then waits for a reviewer: a spec that
	// is about something else must not. The guard's settings are in a file of the test's own, off unless it says otherwise
	// (a spec of the guard sets it through the API, or writes `<root>/guard.json` before it starts the server).
	const guardFile = join(root, "guard.json");
	if (!existsSync(guardFile)) writeFileSync(guardFile, JSON.stringify({ mode: "off" }));
	// The temp dir of the server: one of its own, so that the server of another data dir (another test file running
	// in parallel) never sweeps the overlay directories of this one's dead servers (#461). The same one for every
	// server of this data dir, as in production, where they take each other's conversations over.
	const tmpDir = serverTmp(env.TMPDIR ?? join(root, "tmp"), dataDir);
	/** What the current server has printed so far (its startup banner, say). */
	let printed = "";
	/** What every server of this world wrote to stderr (see `errors`). */
	let errors = "";
	/** Set while this helper stops the server itself: an exit then is no news. */
	let stopping = false;
	/** Set by `stop()`: the world is going, and a server that exits is not started again. */
	let closed = false;
	/** The start of a server again after the current one exited by itself (#3); what `alive()` gives. */
	let comeback: Promise<void> = Promise.resolve();
	/** The current server. */
	let server!: ChildProcess;
	/** When each server has exited, told after its exit started the next one (`comeback`). */
	const exits = new WeakMap<ChildProcess, Promise<void>>();
	/** What the helper says of a server's life: printed, and kept with the servers' stderr (`errors`). */
	const note = (text: string) => {
		errors += `${text}\n`;
		process.stderr.write(`${text}\n`);
	};
	const launch = async (): Promise<ChildProcess> => {
		const child = spawn("bun", [join(import.meta.dirname, "../../server/main.ts")], {
			env: {
				...hostEnv(),
				...env,
				...tempDirEnv(tmpDir),
				OMP_WEBUI_DATA_DIR: dataDir,
				OMP_WEBUI_PORT: String(listening),
				OMP_WEBUI_TOKEN: accessToken,
				// The real npm registry is none of a test's business, and a newer omp than the one installed would put a
				// notice on every page: a spec about updates points the server at its own registry instead.
				OMP_WEBUI_UPDATE_CHECK: "off",
				OMP_WEBUI_GUARD_CONFIG: guardFile,
				// The server asks omp for a title after a conversation's first exchange (a model call of its own): a spec that is
				// about something else must not have it, so it is off unless the spec says (`OMP_WEBUI_AUTO_TITLE: "on"`).
				OMP_WEBUI_AUTO_TITLE: "off",
				// An upload leaves no free space of its own (#8): whether the disk the tests run on has 1 GiB or 5 % free is none of a
				// test's business. A test of a full disk sets more than the disk holds.
				OMP_WEBUI_TRANSFER_RESERVE_BYTES: "0",
				// Playwright forces color in workers; omp config output is parsed as plain values, not ANSI.
				FORCE_COLOR: "0",
				NO_COLOR: "1",
				// A test process that dies (a Playwright worker torn down, a killed `bun test`) takes its server with it: the
				// server checks every second that this pid is still there (#767).
				OMP_WEBUI_PARENT_PID: String(process.pid),
				// The page this run built (`scripts/e2e.ts` builds into a folder of its own, #769); else the checkout's `dist/web`.
				...(process.env.OMPW_E2E_DIST ? { OMP_WEBUI_DIST: process.env.OMPW_E2E_DIST } : {}),
				...serverEnv,
			},
			stdio: ["ignore", "pipe", "pipe"],
		});
		/** Where this start's stderr begins in `errors`, and whether it got as far as listening. */
		const since = errors.length;
		let up = false;
		const stderrOfStart = () => (errors.length > since ? `\nstderr:\n${errors.slice(since)}` : "");
		child.stderr?.on("data", (chunk: Buffer) => {
			const text = chunk.toString();
			errors += text;
			if (process.env.OMPW_SERVER_STDERR) process.stderr.write(text);
		});
		child.once("exit", (code, signal) => {
			// A server that ends while nobody stopped it is a crash the test may not even look at: say why, here. One that never
			// got going says so in the error `launch` throws.
			if (!up || stopping) return;
			const said = errors.length > since ? `; its stderr:\n${errors.slice(since)}` : "";
			note(`omp-webui test server exited by itself (${code ?? signal})${said}`);
			// Bun's test runner can end it cleanly, with SIGTERM and nothing on stderr (#3: `killed 1 dangling process`); the tests of
			// the file after it would all fail on a refused connection. It is started again on the same data dir, port and token
			// (it takes over what the last one kept, as in production), and the next test waits for it (`alive`).
			if (closed || child !== server) return;
			comeback = launch().then(
				(next) => {
					server = next;
					note(`omp-webui test server started again on ${origin()}, on the same data dir`);
				},
				(error: Error) => {
					note(`omp-webui test server could not be started again: ${error.message}`);
					throw error;
				},
			);
			// Told to whoever waits for it (`alive`); nobody waiting is not an unhandled rejection.
			comeback.catch(() => {});
		});
		// After the listener above: whoever waits for this exit finds the comeback it started.
		const exited = Promise.withResolvers<void>();
		child.once("exit", () => exited.resolve());
		exits.set(child, exited.promise);
		// Port 0 must be chosen by the listening socket, not a probe that another worker can race to claim.
		printed = "";
		const ready = Promise.withResolvers<void>();
		const timeout = setTimeout(
			() => ready.reject(new Error(`omp-webui did not start: ${printed}${stderrOfStart()}`)),
			30_000,
		);
		const fail = (error: Error) => {
			clearTimeout(timeout);
			ready.reject(error);
		};
		child.once("error", fail);
		child.once("exit", (code, signal) =>
			fail(new Error(`omp-webui exited before ready (${code ?? signal}): ${printed}${stderrOfStart()}`)),
		);
		child.stdout?.on("data", (chunk: Buffer) => {
			printed += chunk.toString();
			const address = /omp-webui listening on http:\/\/([^\s/]+):(\d+)/.exec(printed);
			if (!address) return;
			// A server bound to one network address also listens on 127.0.0.1, and says where on the next line (see
			// `listenOnLoopback`): a page on this computer is there, on another port when the bound one was taken there.
			const specific = !["127.0.0.1", "localhost", "0.0.0.0", "::1", "::", "[::1]", "[::]"].includes(address[1]);
			const loopback = /omp-webui also listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(printed);
			if (specific && !loopback) return;
			listening = Number(address[2]);
			here = loopback ? Number(loopback[1]) : null;
			clearTimeout(timeout);
			up = true;
			ready.resolve();
		});
		try {
			await ready.promise;
			return child;
		} catch (error) {
			child.kill("SIGKILL");
			killStrays(root);
			throw error;
		}
	};
	/** `signal` (SIGTERM), then SIGKILL after five seconds: a server wedged in its event loop or ignoring SIGTERM must still end. */
	const kill = async (child: ChildProcess, signal: NodeJS.Signals = "SIGTERM") => {
		stopping = true;
		try {
			if (child.exitCode !== null || child.signalCode !== null) return;
			const exited = Promise.withResolvers<void>();
			child.once("exit", () => exited.resolve());
			child.kill(signal);
			const grace = new AbortController();
			const ended = await Promise.race([
				exited.promise.then(() => {
					grace.abort();
					return true;
				}),
				sleep(5000, undefined, { signal: grace.signal }).then(
					() => false,
					() => true,
				),
			]);
			if (ended) return;
			child.kill("SIGKILL");
			await exited.promise;
			killStrays(root);
		} finally {
			stopping = false;
		}
	};
	/** Whether the current server takes a request: any answer counts, and so does one too slow to come (a busy server is no gone one). */
	const answers = () =>
		fetch(`${origin()}/api/meta`, {
			headers: { "x-omp-webui-token": accessToken },
			signal: AbortSignal.timeout(5000),
		}).then(
			(r) => {
				void r.body?.cancel();
				return true;
			},
			(e: Error) => e.name === "TimeoutError",
		);
	const alive = async () => {
		await comeback;
		if (closed || (await answers())) return;
		// Refused: the server is gone, and its exit, which starts it again, has not been seen yet (#3). A server that does not
		// answer and does not end either is left to the test, which says what it found.
		const bound = new AbortController();
		await Promise.race([exits.get(server), sleep(10_000, undefined, { signal: bound.signal }).catch(() => {})]);
		bound.abort();
		await comeback;
	};
	server = await launch();
	const untrack = trackServer(alive);
	return {
		get url() {
			return origin();
		},
		get port() {
			return listening;
		},
		output: () => printed,
		errors: () => errors,
		get pid() {
			return server.pid;
		},
		alive,
		root,
		home: env.HOME,
		agentDir,
		work,
		tmpDir,
		hasToken: Boolean(env[liveModel.tokenEnv]),
		accessToken,
		fixtures,
		async stop() {
			closed = true;
			untrack();
			await comeback.catch(() => {});
			// A paused conversation stays frozen, and one waiting out a usage limit goes on waiting, in the background when a server
			// ends: end them, or they outlive the run.
			// A server that no longer answers must not hold the teardown: the request has two seconds.
			await fetch(`${origin()}/api/lives/end-kept`, {
				method: "POST",
				headers: { "x-omp-webui-token": accessToken, "x-omp-webui": "1" },
				signal: AbortSignal.timeout(2000),
			}).catch(() => {});
			await kill(server);
			killStrays(root);
			removeWorld(root);
		},
		async restart(onPort, options = {}) {
			await comeback.catch(() => {});
			if (onPort !== undefined) listening = onPort;
			await kill(server, options.signal);
			if (options.downMs) await sleep(options.downMs);
			server = await launch();
		},
	};
}
