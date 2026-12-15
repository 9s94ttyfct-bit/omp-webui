import { existsSync, lstatSync, readdirSync, readlinkSync } from "node:fs";
import { arch, release, totalmem } from "node:os";
import { join } from "node:path";
import {
	type DiskMount,
	MAC_SYSCTL,
	memoryUsedMac,
	parseMacMounts,
	parseSysctl,
	pressureOf,
	wiredPagesOfVmStat,
} from "../host-parse.ts";
import { capabilitiesFor } from "./capabilities.ts";
import { macMetadata } from "./darwin-copyfile.ts";
import { macNetBytes } from "./darwin-net.ts";
import {
	commandLines,
	HOST_READ_MS,
	ompWorkerOf,
	posixCommands,
	posixHostProcesses,
	posixProcesses,
	posixShell,
	psIdentity,
} from "./posix.ts";
import type { DesktopOps, LockOps, Platform, SystemDeps, TrashOps, WorkingFolder } from "./types.ts";

/** How long `open`, and the question to LaunchServices, may take. */
const OPEN_MS = 15_000;
/** How long asking who has a lock open may take: `lsof` answers in a fraction of a second. */
const LSOF_MS = 10_000;

/** What Finder calls `/`: the link to it in /Volumes (`Macintosh HD -> /`); null when there is none. */
function rootName(volumes: string): string | null {
	try {
		for (const name of readdirSync(volumes)) {
			const path = join(volumes, name);
			if (lstatSync(path).isSymbolicLink() && readlinkSync(path) === "/") return name;
		}
	} catch {
		// No /Volumes to read: `/` keeps its mount point for a name.
	}
	return null;
}

/**
 * The volumes a person has, from the system's `mount` (`parseMacMounts`: `/` and the local ones under /Volumes), `/` named
 * as Finder names it. A process, but asked at most once a minute (`host-read.ts`). `volumes`: a test's own folder.
 */
export function macDisks(deps: SystemDeps, volumes = "/Volumes"): () => Promise<DiskMount[]> {
	return async () => {
		const out = await deps.run(["/sbin/mount"], { timeoutMs: HOST_READ_MS });
		if (out.code !== 0) throw new Error(out.stderr.trim() || `mount exit ${out.code}`);
		return parseMacMounts(out.stdout).map((d) => (d.mount === "/" ? { ...d, name: rootName(volumes) ?? "/" } : d));
	};
}

/** The system's own `open`, by its full name: the page's `PATH` does not decide what runs. */
const OPEN = "/usr/bin/open";

const PACKAGE_JXA =
	'function run(a){ObjC.import("AppKit");return $.NSWorkspace.sharedWorkspace.isFilePackageAtPath(a[0])}';

function desktop(deps: SystemDeps): DesktopOps {
	return {
		openArgv: (abs) => [OPEN, abs],
		revealArgv: (abs) => [OPEN, "-R", abs],
		/**
		 * LaunchServices' own answer (`NSWorkspace.isFilePackageAtPath`), asked through `osascript` with the path as an
		 * argument (never in the script). Anything but a plain `false`, or a failure to ask, counts as a package.
		 */
		async isPackage(abs) {
			try {
				const r = await deps.run(["/usr/bin/osascript", "-l", "JavaScript", "-e", PACKAGE_JXA, abs], {
					timeoutMs: OPEN_MS,
				});
				return r.code !== 0 || r.stdout.trim() !== "false";
			} catch {
				return true;
			}
		},
	};
}

/**
 * omp's lease on macOS is a `flock` on the lock file, held by the processes that have it open: `lsof` names them. A
 * launch from the macOS app has a short `PATH`, and `lsof` lives in /usr/sbin there.
 */
function locks(deps: SystemDeps): LockOps {
	return {
		async holders(lock) {
			// A session nobody has written to has no lock file.
			if (!existsSync(lock)) return [];
			for (const lsof of ["lsof", "/usr/sbin/lsof"]) {
				try {
					// `-t`: process ids only; none, and a failing exit, when nothing has the file open.
					const { stdout } = await deps.run([lsof, "-t", "--", lock], { timeoutMs: LSOF_MS });
					return stdout
						.split("\n")
						.map((line) => Number(line))
						.filter((pid) => Number.isInteger(pid) && pid > 0);
				} catch {
					// not there (or it hung): the next place
				}
			}
			return [];
		},
	};
}

/**
 * `lsof -F pRcn` records (`p<pid>`, `R<parent pid>`, `c<command>`, `f<fd>`, `n<name>`, one field a line) of `-d cwd`:
 * each process's working folder.
 */
export function parseLsofCwds(text: string): WorkingFolder[] {
	const out: WorkingFolder[] = [];
	let pid = 0;
	let ppid = 0;
	let name = "";
	for (const line of text.split("\n")) {
		const value = line.slice(1);
		if (line.startsWith("p")) {
			pid = Number(value);
			ppid = 0;
			name = "";
		} else if (line.startsWith("R")) ppid = Number(value) || 0;
		else if (line.startsWith("c")) name = value;
		else if (line.startsWith("n") && Number.isInteger(pid) && pid > 0 && value.startsWith("/"))
			out.push({ pid, ppid, name, cwd: value });
	}
	return out;
}

/** macOS 14 and later have `trash` (Put Back kept, no Automation permission asked); `lsof` names where each process works. */
function trash(deps: SystemDeps, uid: () => number | undefined): TrashOps {
	return {
		command: () => deps.env.OMP_WEBUI_TRASH_COMMAND || (existsSync("/usr/bin/trash") ? "/usr/bin/trash" : null),
		async workingFolders() {
			const me = uid();
			if (me === undefined) return null;
			for (const lsof of ["lsof", "/usr/sbin/lsof"]) {
				try {
					// lsof exits 1 when it could not look at some process (another user's): what it printed still holds.
					const { stdout } = await deps.run([lsof, "-a", "-d", "cwd", "-u", String(me), "-F", "pRcn"], {
						timeoutMs: LSOF_MS,
					});
					if (!stdout.trim()) continue;
					const folders = parseLsofCwds(stdout);
					// lsof has no command lines: `ps` tells which of them are omp's own processes.
					const commands = await commandLines(deps);
					if (commands) for (const w of folders) w.worker = ompWorkerOf(commands.get(w.pid) ?? "", w.cwd, deps.env);
					return folders;
				} catch {
					// not there (or it hung): the next place
				}
			}
			return null;
		},
	};
}

export function createDarwin(deps: SystemDeps): Platform {
	let version: Promise<string | null> | undefined;
	/** `sw_vers -productVersion`, asked once. */
	const macosVersion = (): Promise<string | null> => {
		version ??= (async () => {
			try {
				const r = await deps.run(["sw_vers", "-productVersion"], { timeoutMs: 10_000 });
				const out = r.stdout.trim();
				return r.code === 0 && /^\d+(\.\d+)*$/.test(out) ? out : null;
			} catch {
				return null;
			}
		})();
		return version;
	};
	const proc = posixProcesses(deps, psIdentity(deps));
	return {
		id: "darwin",
		capabilities: capabilitiesFor("darwin"),
		proc,
		shell: posixShell(deps),
		commands: posixCommands,
		desktop: desktop(deps),
		openUrlArgv: (url) => [OPEN, url],
		unzipArgv: (file, into) => ["unzip", "-q", file, "-d", into],
		power: {
			keepAwakeBin: (env) => env.OMP_WEBUI_CAFFEINATE || "/usr/bin/caffeinate",
			keepAwakeArgv: (bin, pid) => [bin, "-i", "-w", String(pid)],
		},
		host: {
			processes: posixHostProcesses(deps),
			memorySource: "sysctl",
			async memory() {
				// `sysctl` exits 1 when one of its names is unknown but still prints the others: its output is what is wanted.
				const out = await deps.run(["/usr/sbin/sysctl", ...MAC_SYSCTL], { timeoutMs: HOST_READ_MS });
				if (out.code !== 0 && out.stdout === "") throw new Error(out.stderr.trim() || `exit ${out.code}`);
				const values = parseSysctl(out.stdout);
				// macOS 26 has no `vm.page_wired_count`: without wired pages the sum has no figure, so `vm_stat` is asked for them.
				if (!values.has("vm.page_wired_count")) {
					const stat = await deps.run(["/usr/bin/vm_stat"], { timeoutMs: HOST_READ_MS });
					const wired = stat.code === 0 ? wiredPagesOfVmStat(stat.stdout) : null;
					if (wired !== null) values.set("vm.page_wired_count", wired);
				}
				return { used: memoryUsedMac(values), total: totalmem(), pressure: pressureOf(values) };
			},
			netBytes: macNetBytes(),
			disks: macDisks(deps),
		},
		locks: locks(deps),
		socketTemp: "/tmp",
		// `~/Library` holds caches and app data by the hundred thousand; none of it is a project file.
		skipPaths: (home) => [join(home, "Library")],
		async describe() {
			const mac = await macosVersion();
			return mac ? `macOS ${mac} (${arch()})` : `darwin ${release()} (${arch()})`;
		},
		async computerNames() {
			const names: string[] = [];
			for (const key of ["ComputerName", "LocalHostName", "HostName"]) {
				try {
					const r = await deps.run(["scutil", "--get", key], { timeoutMs: 10_000 });
					if (r.code === 0 && r.stdout.trim()) names.push(r.stdout.trim());
				} catch {
					// Not set, or no `scutil`: the other names are still taken out.
				}
			}
			return names;
		},
		// The app registers itself (`SMAppService`, macos/loginitem.swift): a server has no program of its own to name.
		loginItem: null,
		trash: trash(deps, () => proc.uid()),
		metadata: macMetadata(),
	};
}
