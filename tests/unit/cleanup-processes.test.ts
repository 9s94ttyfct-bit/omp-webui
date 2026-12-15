// needs: posixShell
import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDarwin } from "../../server/platform/darwin.ts";
import type { WorkingFolder } from "../../server/platform/types.ts";
import { type CleanupWorld, DeleteCleanup } from "../../server/sessions/cleanup.ts";

/**
 * What the omp of a conversation being deleted started (its MCP servers, in its folder) is not someone else working there:
 * the folder is offered, and moved once they have ended. One that outlives the delete (a dev server) keeps the folder.
 */

const root = realpathSync(mkdtempSync(join(tmpdir(), "ompw-cleanup-processes-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

// A stand-in for the Trash command: removes what it is given.
const trash = join(root, "trash.sh");
writeFileSync(trash, '#!/bin/sh\nrm -rf "$1"\n');
chmodSync(trash, 0o755);

const FILE = "/sessions/chat.jsonl";
const OMP = 4100;

function world(folder: string, processes: () => WorkingFolder[], lives: CleanupWorld["lives"]): CleanupWorld {
	return {
		protect: { home: "/nonexistent-home", data: [] },
		trash: { command: () => trash, workingFolders: async () => processes() },
		conversations: async () => [{ file: FILE, cwd: folder, title: "Chat" }],
		lives,
		projects: async () => [],
		projectsFolder: async () => "/nonexistent-projects",
		terminalPids: () => new Set(),
		ownPids: () => new Set(),
	};
}

const omp = (cwd: string): WorkingFolder => ({ pid: OMP, ppid: 1, name: "omp", cwd });
const mcp = (cwd: string, ppid: number): WorkingFolder => ({ pid: 4101, ppid, name: "uv", cwd });

test("the deleted conversation's MCP servers do not hold its folder, and it moves once they have ended", async () => {
	const folder = join(root, "chat");
	mkdirSync(folder);
	let deleted = false;
	let polls = 0;
	const cleanup = new DeleteCleanup(
		world(
			folder,
			// Before the delete the MCP server is omp's; after it, it is alone for a moment, then gone.
			() => (deleted ? (polls++ < 2 ? [mcp(folder, 1)] : []) : [omp(folder), mcp(folder, OMP)]),
			() => (deleted ? [] : [{ file: FILE, cwd: folder, pid: OMP }]),
		),
	);
	const [p] = (await cleanup.preview([{ file: FILE, cwd: folder }])).previews;
	expect(p.folder).toMatchObject({ refused: null, usedBy: [] });

	deleted = true;
	const done = await cleanup.moveAfter(
		[{ file: FILE, cwd: folder }],
		new Map([[FILE, [{ path: folder, real: folder, git: null }]]]),
	);
	expect(done[FILE]).toEqual({ moved: [folder], notMoved: [] });
	expect(existsSync(folder)).toBe(false);
}, 30_000);

// omp 19.x's daemon runs the sessions' MCP and language servers and its memory index, in the folder of the session that
// first asked; they stay after it ends.
const DAEMON = 1647;
const daemon: WorkingFolder = {
	pid: DAEMON,
	ppid: 1,
	name: "omp",
	cwd: "/home/jdoe/.omp/run/daemon",
	worker: "daemon",
};

test("what omp's daemon keeps for the sessions does not hold a deleted conversation's folder", async () => {
	const folder = join(root, "daemon-services");
	mkdirSync(folder);
	const cleanup = new DeleteCleanup(
		world(
			folder,
			() => [
				daemon,
				{ pid: 60742, ppid: DAEMON, name: "omp", cwd: folder, worker: "mnemopi_embed" },
				{ pid: 61067, ppid: DAEMON, name: "uv", cwd: folder, worker: null },
				{ pid: 61070, ppid: 61067, name: "python3.13", cwd: folder, worker: null },
			],
			() => [],
		),
	);
	const done = await cleanup.moveAfter(
		[{ file: FILE, cwd: folder }],
		new Map([[FILE, [{ path: folder, real: folder, git: null }]]]),
	);
	expect(done[FILE]).toEqual({ moved: [folder], notMoved: [] });
	expect(existsSync(folder)).toBe(false);
}, 30_000);

test("a named Bash service omp's daemon runs in the folder keeps it, by what it runs", async () => {
	const folder = join(root, "daemon-service");
	mkdirSync(folder);
	const cleanup = new DeleteCleanup(
		world(
			folder,
			() => [
				daemon,
				{ pid: 4237, ppid: DAEMON, name: "omp", cwd: folder, worker: "shell_process" },
				{ pid: 4240, ppid: 4237, name: "node", cwd: folder, worker: null },
			],
			() => [],
		),
	);
	const [p] = (await cleanup.preview([{ file: FILE, cwd: folder }])).previews;
	expect(p.folder?.refused).toBe("inUse");
	expect(p.folder?.usedBy.map((u) => u.pid).sort()).toEqual([4237, 4240]);
	expect(existsSync(folder)).toBe(true);
});

test("a program that looks like omp's daemon, working in the folder, keeps it", async () => {
	const folder = join(root, "daemon-lookalike");
	mkdirSync(folder);
	const cleanup = new DeleteCleanup(
		world(
			folder,
			() => [{ pid: 4300, ppid: 1, name: "rg", cwd: folder, worker: "daemon" }],
			() => [],
		),
	);
	const [p] = (await cleanup.preview([{ file: FILE, cwd: folder }])).previews;
	expect(p.folder).toMatchObject({ refused: "inUse", usedBy: [{ kind: "process", name: "rg", pid: 4300 }] });
});

test("macOS tells omp's own processes by their command lines", async () => {
	const darwin = createDarwin({
		run: async (argv) => {
			if (argv[0] === "lsof")
				return {
					code: 0,
					stdout: [
						"p1647\nR1\ncomp\nfcwd\nn/u/.omp/run/daemon",
						"p60742\nR1647\ncomp\nfcwd\nn/u/p",
						"p700\nR1\ncnode\nfcwd\nn/u/p",
						"p701\nR1\ncgrep\nfcwd\nn/u/p",
						"p702\nR1\ncgrep\nfcwd\nn/u/p\n",
					].join("\n"),
					stderr: "",
				};
			if (argv[0] === "ps")
				return {
					code: 0,
					stdout: [
						" 1647 /opt/homebrew/Cellar/omp/19.6.1/bin/omp __omp_worker_daemon",
						"60742 /opt/homebrew/Cellar/omp/19.7.0/bin/omp __omp_worker_mnemopi_embed",
						"  700 node server.js --label=__omp_worker_daemon",
						"  701 /usr/bin/grep -r __omp_worker_daemon notes",
						"  702 /usr/bin/grep -rn -e __omp_worker_daemon",
					].join("\n"),
					stderr: "",
				};
			throw new Error(`unexpected ${argv.join(" ")}`);
		},
		runSync: () => ({ code: 1, stdout: "" }),
		readFile: () => null,
		kill: () => {},
		env: {},
	});
	const folders = await darwin.trash?.workingFolders();
	expect(folders?.map((f) => [f.pid, f.ppid, f.worker])).toEqual([
		[1647, 1, "daemon"],
		[60742, 1647, "mnemopi_embed"],
		[700, 1, null],
		[701, 1, null],
		// Its last argument, but in a project: not omp's daemon, which works in its runtime folder.
		[702, 1, null],
	]);
});

test("a process the conversation started that goes on after the delete keeps the folder, and is named", async () => {
	const folder = join(root, "server");
	mkdirSync(folder);
	const cleanup = new DeleteCleanup(
		world(
			folder,
			() => [{ pid: 4200, ppid: 1, name: "node", cwd: folder }],
			() => [],
		),
	);
	const done = await cleanup.moveAfter(
		[{ file: FILE, cwd: folder }],
		new Map([[FILE, [{ path: folder, real: folder, git: null }]]]),
	);
	expect(done[FILE].moved).toEqual([]);
	expect(done[FILE].notMoved).toMatchObject([{ path: folder, error: expect.stringContaining("node (pid 4200)") }]);
	expect(existsSync(folder)).toBe(true);
}, 30_000);
