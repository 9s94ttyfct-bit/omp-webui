import { RISK_COMMAND, RISK_IN, RISK_ON, type RiskKind } from "./risk-confirm.ts";

/**
 * Which tool calls are "high-risk", for the opt-in confirmation of risky calls that a remote page drives (Settings ›
 * Remote access). One module, importing nothing but the kind names and the labels of a command's detail
 * (`shared/risk-confirm.ts`, which the gate is installed with), so that the gate inside omp (`server/omp/gate/
 * extension.ts`, which is copied next to this file and runs in omp's own process) and the unit tests read the same code.
 *
 * It is a best effort and says so wherever it is documented: it reads the command or the path a call carries and knows a
 * short list of things (docs/TECHNICAL.md, "Confirm risky commands from remote pages"). It is not a sandbox. A script that is run by
 * name, a path a program works out: none of it can be seen from here. A command assembled when it runs (a variable or a
 * substitution as the command, `eval`, a script piped into a shell) cannot be read either, so it is `dynamic_command` and
 * asks. A call it does not recognise runs as the conversation's permission mode says. Read-only tools never need confirming.
 *
 * On Windows (`RiskContext.windows`) it reads the same way: omp's `bash` tool runs every command in its own bash-like shell
 * there too. Every path is compared in one view of its own (`C:\Users\Me` and `c:/users/me` are `/c/users/me`: Windows
 * paths are not case-sensitive), `%USERPROFILE%`'s variables are known as `$HOME` is, a program's `.exe` is its name, and
 * the PowerShell or `cmd.exe` script a command hands `powershell -Command` or `cmd /c` is read too (deletes, writes,
 * `Invoke-Expression`, downloads run as code, the registry's Run keys, scheduled tasks, services, ACLs).
 */

/** Where the call runs and what is its own: every other place is "outside the project". */
export interface RiskContext {
	/** The conversation's folder, and each other spelling of it (its real path). */
	roots: readonly string[];
	home: string;
	/** Temporary folders: a file there is not "outside the project" (build output, scratch files). */
	temp: readonly string[];
	/** Places an agent never changes unasked besides the built-in ones: the app's data folder, omp's agent folder, the gate's own state. */
	protect: readonly string[];
	/**
	 * The loopback ports an omp-webui may serve its API on (the server's own, the ones it may fall back through, other
	 * instances', the dev proxy's), so that only their `/api/` is protected and not any loopback one. Absent or empty where
	 * the server has not said (it has not bound yet, or a state from before this): then every loopback `/api/` URL asks.
	 */
	ports?: readonly number[];
	/**
	 * The addresses this server answers on besides the loopback, as `OMP_WEBUI_HOST` bound it (a network address or a name
	 * of this computer on one), so that a model's command that calls their `/api/` is treated like one that calls the
	 * loopback's: a server bound to `192.168.1.5` is the same gate whichever of its addresses a command names. Absent or
	 * empty where it is bound to the loopback, to every address (`0.0.0.0`, `::`), or where the server has not said: then
	 * only the loopback spellings ask (see `ownApi`).
	 */
	hosts?: readonly string[];
	/**
	 * The process runs on Windows: the paths above are Windows paths, and what commands name is read as Windows reads it
	 * (see the head of this file). Absent: a POSIX system.
	 */
	windows?: boolean;
	/**
	 * File names have no case here (macOS, as Windows): a protected or secret place is one however it is spelt
	 * (`~/.SSH/id_rsa` is `~/.ssh/id_rsa`). Folding where a volume does tell case apart only asks more. Absent: compared as
	 * written (Windows' view is lowercase already).
	 */
	caseless?: boolean;
}

/** What a risky call is: why (most serious first), and what the person is shown (the exact command or paths). */
export interface Risk {
	kinds: RiskKind[];
	detail: string;
}

type Table = Readonly<Record<string, true>>;
const table = (...names: string[]): Table => Object.fromEntries(names.map((n) => [n, true]));
const listed = (t: Table, name: string): boolean => Object.hasOwn(t, name);

/** Tools that only read: never confirmed. */
const READ_ONLY_TOOLS = table(
	"read",
	"grep",
	"glob",
	"find",
	"ast_grep",
	"lsp",
	"todo",
	"ask",
	"wait",
	"web_search",
	"recall",
	"reflect",
	"search",
	"ls",
	"checkpoint",
	"rewind",
	"new_context",
	"context_notes",
);

/** `remote_access_*` tools that read (see `shared/remote-ai.ts`): the others change the tunnel or its settings. */
const REMOTE_TOOLS_READING = table("remote_access_guide", "remote_access_status", "remote_access_check");

/**
 * The tool that runs a shell command on another of the person's computers (`REMOTE_RUN_TOOL` in `shared/remote-run.ts`, which
 * this module cannot import: it is copied into omp's process with `risk-confirm.ts` alone).
 */
const REMOTE_RUN = "remote_run";
/** The home folder of that computer, as the scan writes `~` out: no folder of this one, so nothing of this computer's applies. */
const REMOTE_HOME = "/~remote-home";
/**
 * Where a `remote_run` command runs, for the scan: nothing there is the project or scratch space (its paths are that computer's,
 * and no folder there is known to be safe), so a delete or a write anywhere is outside; protected names (`.ssh`, a shell's
 * start-up files) are protected there as here, and so are the places an omp-webui there keeps its data (its sign-in token
 * among them), the web version's and the macOS app's. Without case: which file system that computer has is not known, and
 * folding where a volume does tell case apart only asks more. No port or address of this server's is there.
 */
const REMOTE_CONTEXT: RiskContext = {
	roots: [],
	home: REMOTE_HOME,
	temp: [],
	protect: [`${REMOTE_HOME}/.omp-webui`, `${REMOTE_HOME}/Library/Application Support/omp-webui`],
	caseless: true,
};
/** The tool that copies a file or a folder between this computer and another (`REMOTE_COPY_TOOL`, `shared/remote-copy.ts`). */
const REMOTE_COPY = "remote_copy";

/** One line of what a call names, for a detail whose lines the page reads apart. */
const oneLine = (text: string): string => text.replace(/[\r\n]+/g, " ");

/** Folders that hold credentials or the configuration of omp, wherever they are. */
const PROTECTED_SEGMENTS = table(".ssh", ".gnupg", ".aws", ".omp");
/** Files in the home folder that run code or hold credentials: a shell's start-up files, git's config, `.netrc`. */
const PROTECTED_HOME_FILES = table(
	".zshrc",
	".zshenv",
	".zprofile",
	".zlogin",
	".zlogout",
	".bashrc",
	".bash_profile",
	".bash_login",
	".profile",
	".gitconfig",
	".netrc",
);
/** Folders whose files launchd starts, in the home folder or the system's: a lasting way to run something. */
const LAUNCH_DIR = /\/Library\/Launch(Agents|Daemons)(\/|$)/;
const LAUNCH_DIR_CASELESS = new RegExp(LAUNCH_DIR.source, "i");
/** Windows' Startup folders (a user's and every user's): what is put there runs at each login. Compared in the lowercase view. */
const STARTUP_DIR = /\/(?:appdata\/roaming|programdata)\/microsoft\/windows\/start menu\/programs\/startup(\/|$)/;
/**
 * Places under the home folder that make something run later as the person, the twins of the start-up files and the
 * LaunchAgents (#265): git's XDG config, fish's start-up folder, Linux's autostart entries and user services, and the
 * program folders put before the system's on `PATH` (a `git` put there replaces the real one in every later shell).
 */
const PROTECTED_HOME_PLACES = [
	".config/git/config",
	".config/fish",
	".config/autostart",
	".config/systemd/user",
	".local/bin",
	"bin",
];
/** Program folders before the system's on `PATH` that the person can write (Homebrew's, `/usr/local`'s, #265). */
const PATH_DIRS = ["/usr/local/bin", "/usr/local/sbin", "/opt/homebrew/bin", "/opt/homebrew/sbin"];
/**
 * A project's files that make a program run later as the person, outside any guard, as a project's `.omp` does (#261): a
 * repository's hooks (at the next `git commit`, `checkout`, `push`) and its config (`core.fsmonitor` runs at every `git
 * status`), direnv's `.envrc` (at every `cd` into the folder), VS Code's `.vscode/tasks.json` (`runOn: folderOpen`). Compared
 * in the folded view where names have no case.
 */
const RUNS_LATER = /\/\.git\/(?:hooks(?:\/|$)|config$)|\/\.envrc$|\/\.vscode\/tasks\.json$/;

/** Programs that only read what they are given: naming a protected place to one of them is not a change. */
const READING_PROGRAMS = table(
	"cat",
	"ls",
	"head",
	"tail",
	"less",
	"more",
	"grep",
	"egrep",
	"fgrep",
	"rg",
	"stat",
	"file",
	"wc",
	"du",
	"df",
	"diff",
	"cmp",
	"tree",
	"echo",
	"printf",
	"pwd",
	"realpath",
	"readlink",
	"basename",
	"dirname",
	"test",
	"[",
	"md5",
	"md5sum",
	"shasum",
	"sha256sum",
	"strings",
	"hexdump",
	"xxd",
	"od",
	"jq",
	"cd",
	"pushd",
	"popd",
	"true",
	"false",
	"which",
	"type",
);

/**
 * Programs that look at a path and not into the file: what they print of a secret is its name or size, never the secret.
 * Any other program given a secret (`cat`, `grep`, `cp`, `base64`, `scp`…) reads it (`secret_read`).
 */
const METADATA_PROGRAMS = table(
	"ls",
	"stat",
	"file",
	"du",
	"df",
	"tree",
	"echo",
	"printf",
	"pwd",
	"realpath",
	"readlink",
	"basename",
	"dirname",
	"test",
	"[",
	"cd",
	"pushd",
	"popd",
	"true",
	"false",
	"which",
	"type",
	"mkdir",
	"chmod",
);
/** Tools that read what is in a file (not only its name): handing one a secret is reading it. */
const CONTENT_TOOLS = table("read", "grep", "ast_grep", "search");
/** Folders whose files are credentials, wherever they are. */
const SECRET_SEGMENTS = table(".gnupg", ".aws");
/** What in an `.ssh` folder is not a secret: public keys, the hosts it knows and has let in, its own settings. */
const SSH_NOT_SECRET = /^(.+\.pub|known_hosts(\.old)?|authorized_keys2?|config)$/;
/** Files directly in the home folder that hold a password or a token. */
const SECRET_HOME_FILES = table(
	".netrc",
	".git-credentials",
	".npmrc",
	".pgpass",
	".pypirc",
	".vault-token",
	".my.cnf",
	".s3cfg",
	".boto",
	".yarnrc.yml",
);
/**
 * Places under the home folder that hold tokens or keys: gh's login, docker's and kubectl's credentials, the keychains,
 * gcloud's, and where Windows keeps gpg's, gh's and gcloud's; other coding agents' logins (Codex, Claude Code, Copilot),
 * registry and cloud tokens (cargo, RubyGems, Maven, Gradle, Terraform, rclone, Azure, Wrangler, Fly, Stripe) and
 * Safari's cookies (#260). Compared without case (macOS and Windows file names have none).
 */
const SECRET_HOME_PLACES = [
	".config/gh/hosts.yml",
	".docker/config.json",
	".kube/config",
	"Library/Keychains",
	"Library/Cookies",
	".config/gcloud",
	"AppData/Roaming/gnupg",
	"AppData/Roaming/GitHub CLI/hosts.yml",
	"AppData/Roaming/gcloud",
	".codex/auth.json",
	".claude/.credentials.json",
	".config/github-copilot",
	".cargo/credentials",
	".cargo/credentials.toml",
	".gem/credentials",
	".m2/settings.xml",
	".m2/settings-security.xml",
	".gradle/gradle.properties",
	".terraform.d/credentials.tfrc.json",
	".config/rclone",
	".azure",
	".wrangler/config",
	".fly/config.yml",
	".config/stripe",
];
/** A browser's saved logins and cookies (Chrome's and its kin's, Firefox's), in whatever profile folder they are; lowercase. */
const BROWSER_SECRETS = table(
	"login data",
	"login data for account",
	"cookies",
	"logins.json",
	"key4.db",
	"cookies.sqlite",
);
/** cloudflared's folder holds its account certificate and tunnels' credentials; its `config.yml` holds neither. */
const CLOUDFLARED_NOT_SECRET = /^config\.ya?ml$/;
/** A variable whose name says it holds a secret (`OPENAI_API_KEY`, `GITHUB_TOKEN`, `DB_PASSWORD`; not `SSH_AUTH_SOCK`). */
const SECRET_VAR = /(^|_)(API_?KEY|KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|CREDENTIALS?)(_|$)/i;
/** A `.env` file (`.env`, `.env.production`), but not the examples committed beside one. */
const ENV_FILE = /^\.env(\.(?!(example|sample|template|dist)$)[^/]+)?$/;

/**
 * A path whose content is a credential: reading it hands over a key, a token or a password. A `.env` counts outside the
 * conversation's folders and the temp folder (another project's, #260); `env: false` leaves that rule out where a name
 * was only guessed to be the home folder's (a bare string in code).
 */
function isSecret(
	abs: string,
	ctx: Pick<RiskContext, "home" | "caseless" | "roots" | "temp">,
	{ env = true }: { env?: boolean } = {},
): boolean {
	const path = folded(abs, ctx);
	const parts = path.split("/");
	if (parts.some((s) => listed(SECRET_SEGMENTS, s))) return true;
	const ssh = parts.lastIndexOf(".ssh");
	if (ssh >= 0) {
		const rest = parts.slice(ssh + 1).filter((s) => s !== "");
		// The folder itself (`grep -r`, `cat ~/.ssh/*`) or a file in it that is not public.
		return rest.length === 0 || !SSH_NOT_SECRET.test(rest[rest.length - 1]);
	}
	const h = normalize(ctx.home);
	const name = path.slice(path.lastIndexOf("/") + 1);
	if (parentOf(path) === folded(h, ctx) && listed(SECRET_HOME_FILES, name)) return true;
	const lower = foldFileName(abs);
	const home = foldFileName(h);
	if (SECRET_HOME_PLACES.some((p) => within(lower, `${home}/${foldFileName(p)}`))) return true;
	if (within(lower, `${home}/.cloudflared`) && !CLOUDFLARED_NOT_SECRET.test(name)) return true;
	if (within(lower, home) && listed(BROWSER_SECRETS, foldFileName(name))) return true;
	return env && ENV_FILE.test(name) && !ctx.roots.some((r) => within(abs, r)) && !ctx.temp.some((t) => within(abs, t));
}

/** Credentials as paths under the home folder: what a glob (`~/.ss?/id_*`) or a recursive read (`grep -r … ~`) may reach (#293). */
const SECRET_SAMPLES = [
	".ssh",
	".ssh/id_rsa",
	".ssh/id_ed25519",
	".ssh/id_ecdsa",
	".ssh/id_dsa",
	".gnupg",
	".aws",
	".aws/credentials",
	".cloudflared/cert.pem",
	...Object.keys(SECRET_HOME_FILES),
	...SECRET_HOME_PLACES,
];
/** The name of an ssh private key. */
const KEY_FILE = /^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$/;

const secretSamples = (ctx: Pick<RiskContext, "home" | "caseless">): string[] =>
	SECRET_SAMPLES.map((s) => folded(`${normalize(ctx.home)}/${s}`, ctx));

/**
 * Whether a word with a glob, or a part only known when the command runs, may name a credential that the folder
 * `resolveWord` gives for it does not show (#293, as `mayBeProtected` does for writes, #191): a glob part stands for one
 * name (`~/.ss?/id_ed25519`, `~/.*\/id_*`; bash's `*` does not match a name that starts with `.`). A word that starts
 * with a part only known when the command runs may be anywhere: it is a credential when it goes through a credentials
 * folder or ends in an ssh key's name (`$(ls -d ~/.ss*)/id_ed25519`); such a part further in (a brace list) is not read.
 */
function mayBeSecret(w: Word, cwd: string | null, ctx: RiskContext): boolean {
	const raw = ctx.windows ? windowsView(w.text) : w.text;
	if (!/[\uE000*?[]/.test(raw)) return false;
	const text = folded(raw, ctx);
	const parts = text.split("/").filter((s) => s !== "" && s !== ".");
	if (text.startsWith(DYN)) {
		const rest = parts.slice(1);
		return (
			rest.some((p) => p === ".ssh" || listed(SECRET_SEGMENTS, p)) ||
			(rest.length > 0 && KEY_FILE.test(rest[rest.length - 1]))
		);
	}
	if (!text.startsWith("/")) {
		if (cwd === null) return false;
		parts.unshift(
			...folded(cwd, ctx)
				.split("/")
				.filter((s) => s !== "" && s !== "."),
		);
	}
	const matches = (part: string, name: string): boolean =>
		!part.includes(DYN) && (/[*?[]/.test(part) ? namePattern(part).test(name) : part === name);
	return secretSamples(ctx).some((s) => {
		const names = s.split("/").filter(Boolean);
		return names.length === parts.length && parts.every((p, i) => matches(p, names[i]));
	});
}

/** Whether `dir` holds a credential (`~`, `~/.config`, `/Users`); `hidden: false` for a reader that skips dotted names. */
function holdsSecret(dir: string, ctx: RiskContext, hidden: boolean): boolean {
	const d = folded(dir, ctx);
	return secretSamples(ctx).some(
		(s) =>
			s !== d &&
			within(s, d) &&
			(hidden ||
				!s
					.slice(d === "/" ? 1 : d.length + 1)
					.split("/")
					.some((p) => p.startsWith("."))),
	);
}

const SHELLS = table("sh", "bash", "zsh", "dash", "ksh", "fish", "csh", "tcsh");
const CODE_INTERPRETERS = table(
	"python",
	"python2",
	"python3",
	"pypy",
	"perl",
	"ruby",
	"node",
	"bun",
	"deno",
	"php",
	"lua",
	"osascript",
);
/** One of `CODE_INTERPRETERS`, also by a name with its version (`python3.12`, `pypy3.10`, `perl5.36`, `ruby3.3`, #413). */
const isInterpreter = (name: string): boolean => listed(CODE_INTERPRETERS, name.replace(/(?<=[a-z])[\d.]+$/, ""));
const FETCHERS = table("curl", "wget", "fetch");
/** What runs a command with more rights: Windows' `runas`, `gsudo` and its own `sudo` among them; `sudoedit` edits files as root. */
const PRIVILEGE = table("sudo", "sudoedit", "doas", "pkexec", "run0", "su", "runas", "gsudo");
/** Programs whose job is to carry this computer onto the internet. */
const TUNNELS = table("cloudflared", "ngrok", "bore", "frpc", "frps", "localtunnel", "serveo");
/** The netcat family: with an option that runs a program for whoever connects, a shell handed to the network (#255). */
const NETCATS = table("nc", "ncat", "netcat", "nc.traditional", "nc.openbsd");
/** A host of a listening address that only this computer reaches. */
const LOOPBACK_HOST = /^(?:localhost|127(?:\.\d{1,3}){3}|::1|\[::1\])$/i;
/** What Terminal (or another terminal app) runs when it is opened: a shell script macOS hands to it (#282). */
const TERMINAL_SCRIPT = /\.(?:command|tool|terminal|sh)$/i;
/** Terminal apps, by name or path (`-a`) or bundle id (`-b`): a file opened with one of them is run in it (#282). */
const TERMINAL_APP =
	/^(?:.*\/)?(?:terminal|iterm2?|warp|kitty|alacritty|wezterm|ghostty|hyper)(?:\.app)?\/?$|^(?:com\.apple\.terminal|com\.googlecode\.iterm2|dev\.warp\.warp-stable|net\.kovidgoyal\.kitty|org\.alacritty|com\.github\.wez\.wezterm|com\.mitchellh\.ghostty)$/i;
/** Programs that delete what they are given; `trash` (macOS 15's `/usr/bin/trash`, trash-cli's `trash-put`) moves it to the Trash (#257). */
const DELETERS = table("rm", "unlink", "rmdir", "shred", "srm", "trash", "trash-put");
const SYSTEM_PROGRAMS = table(
	"shutdown",
	"reboot",
	"halt",
	"poweroff",
	"csrutil",
	"fdisk",
	"gdisk",
	"parted",
	"mkswap",
	"newfs",
	"newfs_apfs",
	"newfs_hfs",
	// Windows: the boot, the disks, the network's settings, the system's files, its event logs, its shadow copies.
	"bcdedit",
	"bcdboot",
	"diskpart",
	"format",
	"netsh",
	"wmic",
	"vssadmin",
	"fsutil",
	"dism",
	"sfc",
	"cipher",
	"manage-bde",
	"reagentc",
	"wevtutil",
	"setx",
);

/** The most nested `$(…)`, `bash -c '…'` and `eval` that are looked into; what is deeper is not understood, so it asks. */
const MAX_DEPTH = 8;
/** The most characters of a program's source that are searched for strings (more asks: it cannot be read through). */
const MAX_CODE = 200_000;

/**
 * The hosts that are this computer's own, in the spellings a client resolves to the loopback (best effort: a shell or a
 * program can always spell one more): `127.1`, `0x7f.1`, `0x7f000001`, octal `0177.0.0.1`, decimal `2130706433`, `0`,
 * `[::1]`, `[::ffff:127.0.0.1]`, `localhost.`, and the host's own name as the shell gives it (`$HOSTNAME`, `$(hostname)`).
 */
const SELF_HOSTS = [
	/\b127(?:\.\d+){1,3}/,
	/\b0x7f[\da-f]*(?:\.[\da-fx]+){0,3}/,
	/\b0177\d*(?:\.\d+){0,3}/,
	/\b2130706433/,
	/\b0\.0\.0\.0/,
	/(?<=\/\/|@)0/,
	/\blocalhost\.?/,
	/\[(?:0{0,4}:){0,8}:?0{0,3}1\]/,
	/\[::ffff:(?:127(?:\.\d+){3}|7f[\da-f]{2}:[\da-f]{1,4})\]/,
	/\$\{?HOST(?:NAME)?\b\}?/,
	/\$\(\s{0,20}(?:hostname|uname\s{1,20}-n)\b[^)]{0,80}\)/,
	/`\s{0,20}(?:hostname|uname\s{1,20}-n)\b[^`]{0,80}`/,
];

/** The server's sign-in token: its header and its cookie. */
const SELF_TOKEN = /x-omp-webui-token|ompw_token/i;
/**
 * A loopback `/api/` URL, with its port (group 1, absent when the URL has none) as written: whoever can call the server's
 * own API can switch the gate off (`selfAccess` says which of these are the server's).
 */
const SELF_API = new RegExp(
	`(?:${SELF_HOSTS.map((r) => r.source).join("|")})(?::([^\\s/'"\`]{0,80}))?\\/api(?![\\w.-])`,
	"gi",
);

/** Addresses that name every address of this computer rather than one: a command never reaches the server by writing one. */
const ANY_ADDRESS = table("0.0.0.0", "::", "0:0:0:0:0:0:0:0", "*");

/** The last pattern built for a list of the server's own addresses: the gate reads it before every tool call. */
let ownApiCache: { key: string; pattern: RegExp } | null = null;

/**
 * The `/api/` URLs of the addresses this server is bound to besides the loopback (`ctx.hosts`), read as `SELF_API` reads
 * the loopback ones: the host, then its port (group 1, absent when the URL has none) as written, then `/api`. Nothing
 * that is not one address or name a URL could carry is read (a wildcard, a list, a path): such a host is the server's
 * anyway, and the loopback spellings cover it. Built for one list and kept while that list is the same; null when no host
 * of the list counts.
 */
function ownApi(hosts: readonly string[]): RegExp | null {
	const own = [
		...new Set(
			hosts
				.map((h) =>
					h
						.trim()
						.replace(/^\[|\]$/g, "")
						.toLowerCase(),
				)
				.filter((h) => h !== "" && !listed(ANY_ADDRESS, h) && !/[\s/\\?#@,]/.test(h)),
		),
	];
	if (own.length === 0) return null;
	const key = own.join("\n");
	if (ownApiCache?.key === key) return ownApiCache.pattern;
	// An address with a port in it is an IPv6 one, written in brackets in a URL and bare elsewhere; `%en0` is `%25en0`.
	const patterns = own.map((h) => {
		const escaped = h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const zoned = h.includes("%") ? escaped.replace(/%25|%/, "%(?:25)?") : escaped;
		return h.includes(":") ? `(?:\\[${zoned}\\]|${zoned})` : zoned;
	});
	const pattern = new RegExp(`(?<![\\w.-])(?:${patterns.join("|")})(?::([^\\s/'"\`]{0,80}))?\\/api(?![\\w.-])`, "gi");
	ownApiCache = { key, pattern };
	return pattern;
}

/**
 * Whether the port a `/api/` URL writes (`group`) is one an omp-webui may serve on: one that is not written out digit by
 * digit (`:$PORT`, `:${P}`) asks, as does every one while the ports are not known.
 */
function servesOn(group: string | undefined, ports: readonly number[] | undefined): boolean {
	if (!ports || ports.length === 0) return true;
	// No port written: the scheme's default one, which is an omp-webui's only if it listens there.
	if (group === undefined) return ports.includes(80) || ports.includes(443);
	return !/^\d{1,5}$/.test(group) || ports.includes(Number(group));
}

/**
 * Whether `text` (a command or a program) names the server's sign-in token or its own API: whoever has them can switch
 * the gate off, so any mention asks. Of the `/api/` URLs only those on a port an omp-webui may serve on count
 * (`ctx.ports`: `curl localhost:3000/api/health` in ordinary web development is nobody's business, and so is the API of
 * another program on this server's own network address): on the loopback ones, and on the addresses this server is bound
 * to besides the loopback (`ctx.hosts`, `OMP_WEBUI_HOST`: `curl http://192.168.1.5:7878/api/remote` reaches the same
 * server as `127.0.0.1` does).
 */
function selfAccess(text: string, ctx: RiskContext): boolean {
	if (SELF_TOKEN.test(text)) return true;
	for (const url of text.matchAll(SELF_API)) if (servesOn(url[1], ctx.ports)) return true;
	const own = ctx.hosts && ctx.hosts.length > 0 ? ownApi(ctx.hosts) : null;
	if (own === null) return false;
	for (const url of text.matchAll(own)) if (servesOn(url[1], ctx.ports)) return true;
	return false;
}

/** What `omp` is asked to change that is its own configuration or the code it loads: `omp config set …`, `omp plugin install …`. */
const OMP_CHANGES: Readonly<Record<string, Table>> = {
	config: table("set", "unset"),
	plugin: table("install", "uninstall", "enable", "disable", "link", "unlink"),
};
/** Programs that fetch another program and run it: `npx rimraf …`, `npm exec rm …`, `bunx …`, `pnpm dlx …`. */
const RUNNERS = table("npx", "bunx", "pnpx");
const RUNNER_MANAGERS = table("npm", "pnpm", "yarn", "bun");
const RUNNER_VERBS = table("exec", "x", "dlx");
const RUNNER_VALUES = table(
	"-p",
	"--package",
	"-w",
	"--workspace",
	"--registry",
	"--cache",
	"--prefix",
	"--userconfig",
);
/** A package or a program named by where it is fetched from: a URL, a git repository, a forge's shorthand, or `@latest` (#322). */
const REMOTE_SOURCE = /^(?:[a-z][a-z0-9+.-]*:\/\/|git\+|(?:github|gitlab|bitbucket|gist):)|@latest$/i;

/** Calls in a program's source that delete their first argument, write it, put something at their second, or move it. */
const CODE_DELETE = table(
	"rmtree",
	"rm_rf",
	"rm_r",
	"remove_entry",
	"remove_dir",
	"rmSync",
	"rmdirSync",
	"unlinkSync",
	"removeSync",
	"remove",
	"unlink",
	"rmdir",
	"rm",
	"rimraf",
	"rimrafSync",
	"rimraf.sync",
	"emptyDir",
	"emptyDirSync",
	// Perl's `File::Path::remove_tree`, Ruby's `File.delete` (#222).
	"remove_tree",
	"File.delete",
);
/** The deletes that take everything under their path with them, whatever options they are given. */
const CODE_DELETE_TREE = table(
	"rmtree",
	"rm_rf",
	"rm_r",
	"remove_entry",
	"remove_dir",
	"rimraf",
	"rimrafSync",
	"rimraf.sync",
	"removeSync",
	"emptyDir",
	"emptyDirSync",
	"remove_tree",
);
const CODE_WRITE = table(
	"writeFileSync",
	"writeFile",
	"writeTextFileSync",
	"writeTextFile",
	"appendFileSync",
	"appendFile",
	"outputFile",
	"outputFileSync",
	"mkdirSync",
	"mkdir",
	"makedirs",
	"write_text",
	"write_bytes",
	"touch",
	"open",
	"openSync",
	"Bun.write",
);
const CODE_COPY = table(
	"copyFileSync",
	"copyFile",
	"copySync",
	"cpSync",
	"cp",
	"copy",
	"copy2",
	"copyfile",
	"copytree",
	"symlinkSync",
	"symlink",
	"link",
	"linkSync",
);
const CODE_MOVE = table("renameSync", "rename", "move", "moveSync");
const CODE_CALL = new RegExp(
	`\\b(Bun\\.write|${[
		...Object.keys(CODE_DELETE),
		...Object.keys(CODE_WRITE),
		...Object.keys(CODE_COPY),
		...Object.keys(CODE_MOVE),
	]
		.filter((n) => n !== "Bun.write")
		.join("|")})\\s*\\(`,
	"g",
);
/** A program that works with the home folder: what it deletes or writes may well be in it, however the path is built. */
const HOME_USE =
	/\bPath\s*\.\s*home\s*\(|\bexpanduser\s*\(|\benviron\s*(?:\[\s*|\.get\s*\(\s*)["'](?:HOME|USERPROFILE|APPDATA|LOCALAPPDATA)["']|\bgetenv\s*\(\s*["'](?:HOME|USERPROFILE|APPDATA|LOCALAPPDATA)["']|\bhomedir\s*\(|\b(?:process|Bun|Deno)\.env(?:\.(?:HOME|USERPROFILE|APPDATA|LOCALAPPDATA)\b|\[\s*["'](?:HOME|USERPROFILE|APPDATA|LOCALAPPDATA)["']|\.get\(\s*["'](?:HOME|USERPROFILE|APPDATA|LOCALAPPDATA)["'])|\$(?:env:)?(?:HOME|USERPROFILE|APPDATA|LOCALAPPDATA)\b|\$\{HOME\}|%(?:USERPROFILE|APPDATA|LOCALAPPDATA)%|["'`]~[/\\]/i;
/**
 * `Path('/x').unlink()`, `Bun.file('/x').delete()`: a method called on a path written as a literal. The chain between the
 * path and the method is bounded (300 characters): an unbounded lazy span is quadratic on a long line with many `Path('…')`
 * and no such method, and the classifier runs synchronously in omp's `tool_call` handler.
 */
const PATH_CHAIN =
	/\b(?:Bun\.file|(?:pathlib\.)?Path)\(\s*((?:[rRbBuUfF]{0,2})(["'])(?:\\.|(?!\2)[^\\\n])*\2)\s*\)[^\n;]{0,300}?\.(unlink|rmdir|rmtree|write_text|write_bytes|touch|mkdir|rename|symlink_to|hardlink_to|write|writer|delete)\s*\(/g;
/** A call that starts a program from a list of arguments (`subprocess.run([…])`, `execFileSync('rm', […])`, `Bun.spawn([…])`). */
const ARGV_CALL =
	/\b(?:subprocess\.(?:run|call|check_call|check_output|Popen)|Popen|os\.(?:exec|spawn|posix_spawn)\w*|Bun\.spawn(?:Sync)?|(?:child_process\.)?(?:spawn|spawnSync|execFile|execFileSync|fork)|execa(?:Sync)?)\s*\(\s*(?:(["'])([^"'\n]*)\1\s*,\s*)?\[/g;
/**
 * A call that starts a program or a shell from a command written as one string or built (`execSync(cmd)`, `os.system(cmd)`,
 * `subprocess.run(cmd, shell=True)`, the `sh(cmd)` of omp's eval prelude, #216). A command written out in it is read as a
 * shell command; one only known when the program runs cannot be, and is `shell_out`. (The bare `exec`, `execFile` and
 * `spawn` count where the program says it brings them in from `child_process`: `regex.exec(…)` is no program.)
 */
const SHELL_CALL =
	/\b(?:os\.(?:system|popen)|subprocess\.(?:run|call|check_call|check_output|Popen|getoutput|getstatusoutput)|commands\.getoutput|Bun\.spawn(?:Sync)?|(?:child_process\.)?(?:execSync|execFileSync|spawnSync)|child_process\.(?:exec|execFile|spawn)|execa(?:Sync)?|Deno\.Command|(?<![.\w$])sh)\s*\(/g;
const SHELL_CALL_BARE = /(?<![.\w])(?:exec|execFile|spawn)\s*\(/g;
/** A tagged template whose command is nothing but a part worked out when it runs: ``Bun.$`${cmd}` ``, ``$`${cmd} ${x}` ``, ``sh`${cmd}` ``. */
const SHELL_TEMPLATE = /(?:\$|(?<![.\w$])sh)\s*`\s*\$\{/;
/** A program that fetches something over the network (`fetch(u)`, `urlopen(u)`, `requests.get(u)`, `https.get(u)`, #322). */
const FETCH_CODE =
	/\bfetch\s*\(|\burlopen\s*\(|\burllib\.request\b|\b(?:requests|httpx|axios|got|ky)\.(?:get|post|request)\s*\(|\bhttps?\.get\s*\(|\bBun\.fetch\s*\(/;
/** A call that runs code it is given (`eval(t)`, `exec(t)`, `new Function(t)`, `vm.runInThisContext(t)`), or `eval` handed on as a function. */
const EVAL_CALL = /(?<![.\w$])(?:eval|exec|Function)\s*\(|\bnew\s+Function\s*\(|\bvm\.run\w*\s*\(/g;
const EVAL_PASSED = /\.then\s*\(\s*(?:eval|Function)\s*\)/;
/** A module loaded by a call (`import(u)`, `require(u)`; not Python's `from x import (a, b)`): what it names runs (#414). */
const IMPORT_CALL = /(?<![.\w$])(?<!\bfrom\s+[\w.]+\s+)(import|require)\s*\(/g;
/** A module a static import or re-export loads from the network (`import x from "https://…"`, `import "https://…"`, #414). */
const URL_IMPORT = /(?<![.\w$])(?:(?:import|export)\s[^;"'`]{0,300}?\bfrom\s*|import\s*)["'`]https?:\/\//i;
/** What stands in a word for a part that is only known when the command runs (`$VAR`, `$(…)`): a private-use character. */
const DYN = "\uE000";

// ---------------------------------------------------------------------------------------------------- paths

/** `p` (absolute) with `.`, `..` and repeated slashes resolved. */
function normalize(p: string): string {
	const out: string[] = [];
	for (const segment of p.split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") out.pop();
		else out.push(segment);
	}
	return `/${out.join("/")}`;
}

const parentOf = (p: string): string => (p === "/" ? "/" : normalize(`${p}/..`));
const within = (p: string, dir: string): boolean => dir === "/" || p === dir || p.startsWith(`${dir}/`);
/**
 * A path as a file system that does not tell case apart compares it (macOS's APFS by default, Windows): Unicode's full
 * case mappings both ways, so `ſ` (long s) is `s`, `K` (Kelvin) is `k`, `ß` and `ẞ` are `ss`, a final `ς` is `σ`, and a
 * decomposed accent is the composed one; APFS opens the same file under each of these spellings, which `toLowerCase`
 * alone does not see (#352). The Files tab judges names that look like secrets with it too (`server/files.ts`).
 */
export function foldFileName(path: string): string {
	return path
		.toLowerCase()
		.toUpperCase()
		.toLowerCase()
		.replace(/\u03c2/g, "\u03c3")
		.normalize("NFC");
}
/** `p` as a protected or secret place is compared: without case where file names have none (`RiskContext.caseless`). */
const folded = (p: string, ctx: Pick<RiskContext, "caseless">): string => (ctx.caseless ? foldFileName(p) : p);

/**
 * A Windows path in the view every path is compared in there: `/` for `\`, the drive as the first folder (`C:\x` is `/c/x`,
 * a share `\\host\share\x` is `/unc/host/share/x`), all of it lowercase (Windows does not tell `A` from `a`). A path in
 * the view already is left as it is.
 */
function windowsView(p: string): string {
	let s = p.replace(/\\/g, "/");
	const drive = /^([A-Za-z]):(\/|$)/.exec(s);
	if (drive) s = `/${drive[1]}/${s.slice(drive[0].length)}`;
	else if (/^[A-Za-z]:/.test(s))
		s = `/${s[0]}/${s.slice(2)}`; // `C:x`: relative to the drive's folder, taken as its root
	else if (s.startsWith("//")) s = `/unc/${s.slice(2)}`;
	// NTFS compares names by its table of upper-case letters (Unicode's simple mappings): `ſ` is `S` there too (#352), but `ß`
	// stays `ß` and accents are not composed, so `foldFileName` (APFS) would join names NTFS keeps apart.
	return Array.from(s, (c) => {
		const upper = c.toUpperCase();
		return upper.length === c.length ? upper : c;
	})
		.join("")
		.toLowerCase();
}

/** `ctx` with its places in the Windows view (see `windowsView`), once; a POSIX context as it is. */
function viewed(ctx: RiskContext): RiskContext {
	if (!ctx.windows || VIEWED.has(ctx)) return ctx;
	const view = (list: readonly string[]) => list.map((p) => (p === "" ? p : normalize(windowsView(p))));
	const out: RiskContext = {
		...ctx,
		roots: view(ctx.roots),
		home: normalize(windowsView(ctx.home)),
		temp: view(ctx.temp),
		protect: view(ctx.protect),
	};
	VIEWED.add(out);
	return out;
}
const VIEWED = new WeakSet<RiskContext>();

/** A path of the Windows view as Windows writes it (`/c/users/me/x` is `C:\users\me\x`), for what the person is shown. */
const windowsShown = (p: string): string => {
	const drive = /^\/([a-z])(\/|$)/.exec(p);
	if (drive) return `${drive[1].toUpperCase()}:\\${p.slice(drive[0].length).replace(/\//g, "\\")}`;
	return p.startsWith("/unc/") ? `\\\\${p.slice(5).replace(/\//g, "\\")}` : p;
};

/** Places a program may be told to write that are no one's file. */
const SAFE_DEVICES = table("/dev/null", "/dev/stdout", "/dev/stderr", "/dev/stdin", "/dev/tty", "/dev/zero");
const isSafeDevice = (p: string): boolean => listed(SAFE_DEVICES, p) || p.startsWith("/dev/fd/");

function inProject(abs: string, ctx: RiskContext): boolean {
	return ctx.roots.some((r) => within(abs, r));
}

function inTemp(abs: string, ctx: RiskContext): boolean {
	return isSafeDevice(abs) || ctx.temp.some((t) => within(abs, t));
}

/** A place nothing changes unasked: credentials, omp's configuration, the app's data, files that start programs. */
function isProtected(abs: string, ctx: RiskContext): boolean {
	const path = folded(abs, ctx);
	if (path.split("/").some((s) => listed(PROTECTED_SEGMENTS, s))) return true;
	if (ctx.protect.some((d) => d !== "" && within(path, folded(d, ctx)))) return true;
	if (RUNS_LATER.test(path)) return true;
	if (
		(ctx.caseless ? LAUNCH_DIR_CASELESS : LAUNCH_DIR).test(folded(abs, ctx)) ||
		(ctx.windows && STARTUP_DIR.test(abs))
	)
		return true;
	const home = folded(normalize(ctx.home), ctx);
	if (PROTECTED_HOME_PLACES.some((p) => within(path, `${home}/${folded(p, ctx)}`))) return true;
	if (!ctx.windows && PATH_DIRS.some((d) => within(path, folded(d, ctx)))) return true;
	return parentOf(path) === home && listed(PROTECTED_HOME_FILES, path.slice(path.lastIndexOf("/") + 1));
}

/**
 * Whether `abs` is a place nothing is changed in or carried out of unasked (`isProtected`), for code that is not a gate: the
 * file transfer of a page that is not on this computer (`server/folder-transfer.ts`) asks the same question of what it
 * would read or write, so there is one definition of such a place. `abs` is a real path; `protect` are the app's data
 * folders, omp's agent folder and the gate's own state, as the gate is given them.
 */
export function isProtectedPath(
	abs: string,
	places: { home: string; protect: readonly string[]; windows?: boolean; caseless?: boolean },
): boolean {
	const ctx = viewed({ roots: [], temp: [], ...places });
	return isProtected(normalize(ctx.windows ? windowsView(abs) : abs), ctx);
}

/**
 * Too much to delete or change in one go: the root, the home folder, and what is directly in either; on Windows a drive
 * and what is directly on it as well (`C:\`, `C:\Users`, `C:\Windows`).
 */
function isBroad(abs: string, ctx: RiskContext): boolean {
	const home = normalize(ctx.home);
	if (ctx.windows && abs.split("/").length <= 3) return true;
	return abs === "/" || abs === home || parentOf(abs) === "/" || parentOf(abs) === home;
}

/**
 * Where a word points: its absolute path, resolved against `cwd` (null: not known). A glob or a part only known when the
 * command runs (`$DIR/x`, `/tmp/$(date)`) answers with the folder it is in, which is as much as can be said; a word that
 * starts with such a part has no folder: unknown.
 */
function resolveWord(w: Word, cwd: string | null, ctx: RiskContext): string | null {
	const text = ctx.windows ? windowsView(w.text) : w.text;
	const cut = text.search(/[\uE000*?[{]/);
	let base = text;
	if (cut >= 0) {
		base = text.slice(0, text.lastIndexOf("/", cut) + 1);
		if (base === "" && text[cut] === DYN) return null;
	}
	if (base.startsWith("/")) return normalize(base);
	return cwd === null ? null : normalize(`${cwd}/${base}`);
}

/**
 * Whether a word with a glob, or a part only known when the command runs, may name something in a protected place that
 * the folder `resolveWord` gives for it does not show: `/tmp/ompw-live-?…/L1.yml.risk` is in the temporary folder and in
 * the gate's own as well, and `$TMPDIR/ompw-live-?…/x.risk` or `$D/.zshrc` have no folder at all. A glob part stands for
 * one name; a part only known when the command runs, or a brace list, for any number of folders, so once one is reached
 * on the way into a protected folder the word may be in it. A word that starts with such a part may be anywhere: it is in
 * a protected folder when what follows it is the rest of one's path (`…/ompw-live-?…/x`), and protected when it goes
 * through a protected name (`$D/.ssh/x`) or ends in a shell's start-up file (`$D/.zshrc`).
 */
function mayBeProtected(w: Word, cwd: string | null, ctx: RiskContext): boolean {
	const raw = ctx.windows ? windowsView(w.text) : w.text;
	if (!/[\uE000*?[{]/.test(raw)) return false;
	const text = folded(raw, ctx);
	const anywhere = text.startsWith(DYN) || (!text.startsWith("/") && cwd === null);
	const path = text.startsWith("/") || anywhere ? text : `${folded(cwd ?? "", ctx)}/${text}`;
	const parts = path.split("/").filter((s) => s !== "" && s !== ".");
	if (text.startsWith(DYN)) parts.shift();
	// Each part as the one name it stands for, or null: any number of folders.
	const tokens: (RegExp | null)[] = [];
	for (const part of parts) {
		if (part !== "..") tokens.push(/[\uE000{]/.test(part) ? null : namePattern(part));
		else if (tokens.length > 0 && tokens[tokens.length - 1] !== null) tokens.pop();
	}
	const names = (t: Table) => Object.keys(t).map((n) => folded(n, ctx));
	if (tokens.some((t) => t !== null && names(PROTECTED_SEGMENTS).some((n) => t.test(n)))) return true;
	const last = tokens[tokens.length - 1];
	if (anywhere && last && names(PROTECTED_HOME_FILES).some((n) => last.test(n))) return true;
	/** Whether the tokens from `from` on, laid on `dir`'s folders from `at` on, may go past its end: something in it. */
	const inside = (dir: readonly string[], from: number, at: number): boolean => {
		for (let i = from, k = at; ; i++, k++) {
			if (k === dir.length) return i < tokens.length;
			const t = tokens[i];
			if (t === undefined) return false;
			if (t === null) return true;
			if (!t.test(dir[k])) return false;
		}
	};
	return ctx.protect.some((d) => {
		if (d === "") return false;
		const dir = folded(normalize(d), ctx).split("/").filter(Boolean);
		if (!anywhere) return inside(dir, 0, 0);
		// What comes before the word's first part is not known: it may be any of the folder's own parents.
		return tokens[0] !== null && tokens.length > 0 && dir.some((_, at) => inside(dir, 0, at));
	});
}

/** One part of a path with `*`, `?` or `[…]` in it, as a pattern of the names it matches (as bash: not one starting with `.`). */
function namePattern(part: string): RegExp {
	let out = "";
	for (let i = 0; i < part.length; i++) {
		const c = part[i];
		const close = c === "[" ? part.indexOf("]", i + 2) : -1;
		if (c === "*") out += "[^/]*";
		else if (c === "?") out += "[^/]";
		else if (close > 0) {
			out += "[^/]";
			i = close;
		} else out += c.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
	}
	return new RegExp(`^${/^[*?[]/.test(part) ? "(?!\\.)" : ""}${out}$`);
}

// ---------------------------------------------------------------------------------------------------- the shell

/** One word of a command, as the shell takes it apart: quotes and escapes gone, `~` and `$HOME` written out. */
interface Word {
	text: string;
	/** Part of it is only known when the command runs: those parts are `DYN` in `text`. */
	dynamic: boolean;
	/** The commands inside it: `$(…)`, backticks, `<(…)`. */
	subs: string[];
	/** The shell variable the word is, when it is nothing but one (`"$f"`, `${f}`): a `for` loop's, for instance. */
	named?: string;
	/** Every shell variable it is made of, by name (`"key: $API_KEY"`): what an `echo` of it prints. */
	vars?: string[];
	/** A part of it was quoted (`'EOF'`, `"EOF"`, `\EOF`, `$'EOF'`): the delimiter of a here-document that is, keeps its body from being expanded. */
	quoted?: true;
}

interface Redirect {
	op: string;
	target: Word;
}

/** One command: its words, its redirections, and what it is fed as input (a here-document or a here-string). */
interface Simple {
	words: Word[];
	redirects: Redirect[];
	body: string | null;
	/** The word of a here-string (`<<< "$(curl …)"`), whose substitutions run before the command does (#417). */
	here?: Word;
	/** PowerShell: a statement that starts with a variable, not after `&` or `.` (`$_.Length -gt 0`): an expression (#419). */
	expression?: true;
	/** PowerShell: that expression calls a method (`$_.Delete()`), which may do anything. */
	calls?: true;
}

const emptyWord = (): Word => ({ text: "", dynamic: false, subs: [] });
const emptySimple = (): Simple => ({ words: [], redirects: [], body: null });

/** The text between `start` (just after an opening `open`) and its matching `close`, and where it ends. Quotes are respected. */
function readBalanced(src: string, start: number, open: string, close: string): { text: string; end: number } {
	let depth = 1;
	let i = start;
	while (i < src.length) {
		const c = src[i];
		if (c === "\\") {
			i += 2;
			continue;
		}
		if (c === "'") {
			const end = src.indexOf("'", i + 1);
			i = end < 0 ? src.length : end + 1;
			continue;
		}
		if (c === '"') {
			i = skipDouble(src, i + 1);
			continue;
		}
		if (c === open) depth++;
		else if (c === close && --depth === 0) return { text: src.slice(start, i), end: i + 1 };
		i++;
	}
	return { text: src.slice(start), end: src.length };
}

/** Where a double-quoted string ends: `start` is just after its opening quote; the answer is just after the closing one. */
function skipDouble(src: string, start: number): number {
	let i = start;
	while (i < src.length) {
		const c = src[i];
		if (c === "\\") i += 2;
		else if (c === '"') return i + 1;
		else if (c === "$" && src[i + 1] === "(") i = readBalanced(src, i + 2, "(", ")").end;
		else if (c === "`") i = readBackticks(src, i + 1).end;
		else i++;
	}
	return src.length;
}

function readBackticks(src: string, start: number): { text: string; end: number } {
	let i = start;
	while (i < src.length && src[i] !== "`") i += src[i] === "\\" ? 2 : 1;
	return { text: src.slice(start, i), end: Math.min(i + 1, src.length) };
}

/** The commands in the text a shell expands (`$(…)` and backticks), where a backslash keeps one from running: what an unquoted here-document's body holds. */
function substitutionsOf(text: string): string[] {
	const found: string[] = [];
	let i = 0;
	while (i < text.length) {
		const c = text[i];
		if (c === "\\") i += 2;
		else if (c === "$" && text[i + 1] === "(") {
			const inner = readBalanced(text, i + 2, "(", ")");
			found.push(inner.text);
			i = inner.end;
		} else if (c === "`") {
			const inner = readBackticks(text, i + 1);
			found.push(inner.text);
			i = inner.end;
		} else i++;
	}
	return found;
}

const ANSI_C_SIMPLE: Readonly<Record<string, string>> = {
	a: "\x07",
	b: "\b",
	e: "\x1b",
	E: "\x1b",
	f: "\f",
	n: "\n",
	r: "\r",
	t: "\t",
	v: "\v",
	"\\": "\\",
	"'": "'",
	'"': '"',
	"?": "?",
};

/**
 * The text of a `$'…'` as bash decodes it: `start` is just after its opening quote, `end` just after the closing one.
 * `\xHH`, `\NNN`, `\uHHHH`, `\UHHHHHHHH`, `\cX` and the letters are what they stand for (`$'\x2f'` is `/`); an unknown
 * escape keeps its backslash, and a NUL ends the text, as in bash.
 */
function readAnsiC(src: string, start: number): { text: string; end: number } {
	let text = "";
	let ended = false;
	let i = start;
	const add = (s: string): void => {
		if (ended) return;
		const nul = s.indexOf("\0");
		if (nul >= 0) ended = true;
		text += nul >= 0 ? s.slice(0, nul) : s;
	};
	while (i < src.length && src[i] !== "'") {
		if (src[i] !== "\\" || i + 1 >= src.length) {
			add(src[i++]);
			continue;
		}
		const e = src[i + 1];
		i += 2;
		const digits = (pattern: RegExp, max: number, radix: number): number | null => {
			const run = pattern.exec(src.slice(i, i + max))?.[0];
			if (!run) return null;
			i += run.length;
			return Number.parseInt(run, radix);
		};
		if (Object.hasOwn(ANSI_C_SIMPLE, e)) add(ANSI_C_SIMPLE[e]);
		else if (e >= "0" && e <= "7") {
			i--;
			add(String.fromCharCode((digits(/^[0-7]+/, 3, 8) ?? 0) & 0xff));
		} else if (e === "x" || e === "u" || e === "U") {
			const code = digits(/^[0-9A-Fa-f]+/, e === "x" ? 2 : e === "u" ? 4 : 8, 16);
			if (code === null) add(`\\${e}`);
			else add(code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd");
		} else if (e === "c" && i < src.length && src[i] !== "'") add(String.fromCharCode(src.charCodeAt(i++) & 0x1f));
		else add(`\\${e}`);
	}
	return { text, end: Math.min(i + 1, src.length) };
}

/**
 * Whether the unquoted `{` at `start` opens a brace expansion (`{a,b}`, `{1..3}`): a `,` or `..` at its own level before
 * the matching `}`, all in one word. Bash makes several words of it, which are not read here.
 */
function opensBraceList(src: string, start: number): boolean {
	let depth = 0;
	let list = false;
	let i = start;
	while (i < src.length) {
		const c = src[i];
		if (/[\s;&|<>()]/.test(c)) return false;
		if (c === "\\") i += 2;
		else if (c === "'") {
			const end = src.indexOf("'", i + 1);
			if (end < 0) return false;
			i = end + 1;
		} else if (c === '"') i = skipDouble(src, i + 1);
		else {
			if (c === "{") depth++;
			else if (c === "}" && --depth === 0) return list;
			else if (depth === 1 && (c === "," || (c === "." && src[i + 1] === "."))) list = true;
			i++;
		}
	}
	return false;
}

/**
 * Take a script apart into pipelines of simple commands. It knows quoting (`$'…'` decoded as bash does), escapes,
 * comments, `$(…)`, backticks, process substitution, redirections and here-documents, and where one command ends and the
 * next begins (`;`, `&&`, `||`, `&`, a new line, a pipe, parentheses, braces). What it does not expand (a brace list,
 * `~name`, a variable it does not know) leaves the word unknown. It runs and understands nothing else; it never throws.
 */
function parseScript(src: string, vars: Readonly<Record<string, string>>): Simple[][] {
	const home = vars.HOME;
	const pipelines: Simple[][] = [];
	let stages: Simple[] = [];
	let cur = emptySimple();
	// Assigned in closures, which the compiler does not follow: say what it can be.
	let word = null as Word | null;
	let redirect: string | null = null;
	/** Here-documents waiting for the lines after this one: the command they feed, the delimiter, and whether tabs are stripped. */
	const heredocs: { into: Simple; delimiter: string; strip: boolean; quoted: boolean }[] = [];

	const endWord = (): void => {
		if (word === null) return;
		if (redirect === "<<" || redirect === "<<-")
			heredocs.push({ into: cur, delimiter: word.text, strip: redirect === "<<-", quoted: word.quoted === true });
		else if (redirect === "<<<") {
			cur.body = word.text;
			cur.here = word;
		} else if (redirect !== null) cur.redirects.push({ op: redirect, target: word });
		else cur.words.push(word);
		redirect = null;
		word = null;
	};
	const endSimple = (): void => {
		endWord();
		if (cur.words.length > 0 || cur.redirects.length > 0) stages.push(cur);
		cur = emptySimple();
	};
	const endPipeline = (): void => {
		endSimple();
		if (stages.length > 0) pipelines.push(stages);
		stages = [];
	};
	const ensure = (): Word => {
		word ??= emptyWord();
		return word;
	};
	const dynamic = (sub?: string, name?: string): void => {
		const w = ensure();
		// Only a word that is nothing but the variable names it: `$f.bak` is not what the loop goes over.
		if (name !== undefined && w.text === "") w.named = name;
		if (name !== undefined) w.vars = [...(w.vars ?? []), name];
		w.dynamic = true;
		w.text += DYN;
		if (sub !== undefined) w.subs.push(sub);
	};
	/** A `$…` at `i`: what it stands for is added to the word; the answer is the index after it. */
	const variable = (i: number): number => {
		const next = src[i + 1];
		if (next === "(") {
			if (src[i + 2] === "(") {
				dynamic();
				return readBalanced(src, i + 3, "(", ")").end;
			}
			const inner = readBalanced(src, i + 2, "(", ")");
			dynamic(inner.text);
			return inner.end;
		}
		if (next === "{") {
			const inner = readBalanced(src, i + 2, "{", "}");
			if (Object.hasOwn(vars, inner.text)) ensure().text += vars[inner.text];
			else dynamic(undefined, /^[A-Za-z_][A-Za-z0-9_]*$/.test(inner.text) ? inner.text : undefined);
			return inner.end;
		}
		const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i + 1, i + 80))?.[0];
		if (name !== undefined) {
			if (Object.hasOwn(vars, name)) ensure().text += vars[name];
			else dynamic(undefined, name);
			return i + 1 + name.length;
		}
		if (next !== undefined && /[0-9?$!@*#-]/.test(next)) {
			dynamic();
			return i + 2;
		}
		ensure().text += "$";
		return i + 1;
	};
	/** The bodies of the here-documents that wait, which start at `from` (just after a new line); the answer is the index after them. */
	const readHeredocs = (from: number): number => {
		let i = from;
		for (const doc of heredocs.splice(0)) {
			const lines: string[] = [];
			while (i < src.length) {
				const nl = src.indexOf("\n", i);
				const line = src.slice(i, nl < 0 ? src.length : nl);
				i = nl < 0 ? src.length : nl + 1;
				if ((doc.strip ? line.replace(/^\t+/, "") : line) === doc.delimiter) break;
				lines.push(line);
			}
			doc.into.body = `${doc.into.body === null ? "" : `${doc.into.body}\n`}${lines.join("\n")}`;
			// An unquoted delimiter lets the shell expand `$(…)` and backticks in the body, as in a here-string (#422).
			const subs = doc.quoted ? [] : substitutionsOf(lines.join("\n"));
			if (subs.length > 0)
				doc.into.here = { text: "", dynamic: false, subs: [...(doc.into.here?.subs ?? []), ...subs] };
		}
		return i;
	};

	let i = 0;
	while (i < src.length) {
		const c = src[i];
		const next = src[i + 1];
		const atStart = word === null || word.text === "";
		if (c === " " || c === "\t" || c === "\r") {
			endWord();
			i++;
		} else if (c === "\n") {
			endPipeline();
			i = heredocs.length > 0 ? readHeredocs(i + 1) : i + 1;
		} else if (c === "#" && word === null) {
			while (i < src.length && src[i] !== "\n") i++;
		} else if (c === "\\") {
			if (next === "\n") i += 2;
			else {
				ensure().quoted = true;
				ensure().text += next ?? "";
				i += 2;
			}
		} else if (c === "'") {
			const end = src.indexOf("'", i + 1);
			ensure().quoted = true;
			ensure().text += src.slice(i + 1, end < 0 ? src.length : end);
			i = end < 0 ? src.length : end + 1;
		} else if (c === '"') {
			ensure().quoted = true;
			i++;
			while (i < src.length && src[i] !== '"') {
				const d = src[i];
				if (d === "\\" && i + 1 < src.length) {
					// Inside double quotes a backslash escapes only these characters.
					const n = src[i + 1];
					ensure().text += n === "\n" ? "" : '$`"\\'.includes(n) ? n : `\\${n}`;
					i += 2;
				} else if (d === "$") i = variable(i);
				else if (d === "`") {
					const inner = readBackticks(src, i + 1);
					dynamic(inner.text);
					i = inner.end;
				} else {
					ensure().text += d;
					i++;
				}
			}
			i++;
		} else if (c === "$" && next === "'") {
			const inner = readAnsiC(src, i + 2);
			ensure().quoted = true;
			ensure().text += inner.text;
			i = inner.end;
		} else if (c === "$") {
			i = variable(i);
		} else if (c === "`") {
			const inner = readBackticks(src, i + 1);
			dynamic(inner.text);
			i = inner.end;
		} else if ((c === "<" || c === ">") && next === "(") {
			const inner = readBalanced(src, i + 2, "(", ")");
			dynamic(inner.text);
			i = inner.end;
		} else if (c === "~" && atStart && (next === undefined || /[\s/;&|)<>]/.test(next))) {
			ensure().text += home;
			i++;
		} else if (c === "~" && atStart && /^[\w.+-]+(?:$|[\s/;&|)<>])/.test(src.slice(i + 1, i + 260))) {
			// `~name` is that user's home folder (`~+`, `~-`: the current and the last folder), which is not known here.
			dynamic();
			i += 1 + (/^[\w.+-]+/.exec(src.slice(i + 1, i + 260))?.[0].length ?? 0);
		} else if (c === ";" || c === "(" || c === ")" || (c === "&" && next !== ">" && src[i - 1] !== ">")) {
			endPipeline();
			i += c === "&" && next === "&" ? 2 : 1;
		} else if (c === "|") {
			if (next === "|") {
				endPipeline();
				i += 2;
			} else {
				endSimple();
				i += next === "&" ? 2 : 1;
			}
		} else if ((c === "{" || c === "}") && atStart && (next === undefined || /[\s;)&|]/.test(next))) {
			endPipeline();
			i++;
		} else if (c === ">" || c === "<" || (c === "&" && next === ">")) {
			// A file-descriptor number right before the operator belongs to it (`2>file`).
			if (word !== null && /^\d+$/.test(word.text) && c !== "&") word = null;
			else endWord();
			let op: string;
			if (c === "&") {
				op = src[i + 2] === ">" ? "&>>" : "&>";
				i += op.length;
			} else {
				const two = src.slice(i, i + 2);
				const three = src.slice(i, i + 3);
				op = three === "<<<" || three === "<<-" ? three : /^(>>|>\||>&|<<|<&|<>)$/.test(two) ? two : c;
				i += op.length;
			}
			redirect = op;
			if (op === ">&" || op === "<&") {
				// A descriptor, not a file (`2>&1`, `<&-`): the word that names it is skipped.
				const named = /^\s*([0-9]+|-)/.exec(src.slice(i, i + 20));
				if (named) {
					i += named[0].length;
					redirect = null;
				}
			}
		} else {
			const w = ensure();
			if (c === DYN) w.dynamic = true;
			// A brace list is several words when it runs (`{rm,-rf,~}`, `x{1..3}`): from here on, the word is not known.
			else if (c === "{" && opensBraceList(src, i)) dynamic();
			w.text += c;
			i++;
		}
	}
	endPipeline();
	return pipelines;
}

// ---------------------------------------------------------------------------------------------------- commands

/**
 * The name a command word runs: its last part (after `/`, or Windows' `\`), without case or Windows' `.exe`, `.cmd`, `.bat`,
 * `.com` (`C:\Windows\System32\REG.EXE` runs `reg`; macOS and Windows find `RM` as `rm`).
 */
const baseName = (s: string): string =>
	s
		.slice(Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\")) + 1)
		.toLowerCase()
		.replace(/\.(?:exe|cmd|bat|com)$/, "");

/** The variables a command's words are read with: `$HOME`, and on Windows those that name the home's and the temp folders. */
function knownVars(ctx: RiskContext): Record<string, string> {
	const vars: Record<string, string> = { HOME: ctx.home };
	if (!ctx.windows) return vars;
	vars.USERPROFILE = ctx.home;
	vars.APPDATA = `${ctx.home}/appdata/roaming`;
	vars.LOCALAPPDATA = `${ctx.home}/appdata/local`;
	if (ctx.temp[0]) vars.TEMP = vars.TMP = ctx.temp[0];
	return vars;
}
const RESERVED = table("if", "then", "else", "elif", "do", "while", "until", "!", "time", "coproc", "exec", "builtin");
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** An assignment of a variable whose value is a command line a program runs: git's, an editor, a pager, an askpass (#221). */
const COMMAND_VARIABLE =
	/^(?:GIT_(?:SSH_COMMAND|SSH|PAGER|EDITOR|SEQUENCE_EDITOR|EXTERNAL_DIFF|ASKPASS|PROXY_COMMAND)|SSH_ASKPASS|SUDO_ASKPASS|EDITOR|VISUAL|PAGER|MANPAGER|LESSOPEN|LESSCLOSE|BROWSER)=([\s\S]+)$/;
/**
 * A git setting whose value is a command line git runs (`git -c key=…`, `git config key …`, #221): an alias that starts with
 * `!`, the pager, editor, ssh command, file-system monitor and askpass, an external diff, a textconv, a filter, a merge driver, a
 * diff or merge tool, a credential helper, gpg's program, the programs a remote is fetched or pushed with. Keys have no case.
 */
const GIT_COMMAND_KEY =
	/^(?:core\.(?:pager|editor|sshcommand|fsmonitor|askpass)|sequence\.editor|diff\.external|diff\.[^=]+\.(?:textconv|command)|filter\.[^=]+\.(?:clean|smudge|process)|merge\.[^=]+\.driver|(?:diff|merge)tool\.[^=]+\.cmd|pager\.[^=]+|gpg(?:\.[^=]+)?\.program|credential(?:\.[^=]+)?\.helper|uploadpack\.packobjectshook|remote\.[^=]+\.(?:uploadpack|receivepack))$/i;

/** What a command runs once its wrappers are looked through (`env X=1 nice -n 5 rm …` runs `rm`), and what it is given. */
interface Command {
	name: string;
	args: Word[];
	/** It came through `xargs`: what it is given is not known (`ls | xargs rm`). */
	viaXargs: boolean;
	/**
	 * The command word is only known when it runs (`$r -rf ~`, `$(echo rm) …`, `` `echo rm` … ``, `"$@"`): what it runs
	 * cannot be read here, and `name` (the word, its unknown parts `DYN`) matches no program.
	 */
	dynamic?: true;
	/** The command word as written (`./i.sh`, `/tmp/i.sh`), when it is one: a file run by its path. */
	word?: Word;
}

/**
 * The programs that run another: the options that take a value (and the short letters that take one at the end of a
 * cluster, `screen -dmS name …`), how many plain words come before the command, the options whose value is a command line
 * the program hands a shell (`script -c '…'`, `flock x -c '…'`), and whether a lone word after its options is such a line
 * (`watch 'rm …'`, `parallel 'rm {}' ::: …`).
 */
const WRAPPERS: Readonly<
	Record<string, { value: Table; letters?: string; positional: number; script?: Table; line?: true }>
> = {
	env: { value: table("-u", "-C", "-P"), positional: 0, script: table("-S", "--split-string") },
	nohup: { value: table(), positional: 0 },
	command: { value: table(), positional: 0 },
	time: { value: table("-o", "-f", "--output", "--format"), positional: 0 },
	nice: { value: table("-n"), positional: 0 },
	ionice: { value: table("-c", "-n", "-p"), positional: 0 },
	chrt: { value: table(), positional: 1 },
	taskset: { value: table(), positional: 1 },
	stdbuf: { value: table("-i", "-o", "-e"), positional: 0 },
	timeout: { value: table("-s", "-k"), positional: 1 },
	gtimeout: { value: table("-s", "-k"), positional: 1 },
	xargs: { value: table("-I", "-n", "-P", "-L", "-s", "-d", "-E", "-a"), positional: 0 },
	parallel: { value: table("-j", "--jobs", "-S", "--sshlogin", "-a", "--arg-file"), positional: 0, line: true },
	caffeinate: { value: table("-t", "-w"), positional: 0 },
	setsid: { value: table(), positional: 0 },
	unbuffer: { value: table(), positional: 0 },
	chronic: { value: table(), positional: 0 },
	nocache: { value: table(), positional: 0 },
	eatmydata: { value: table(), positional: 0 },
	fakeroot: { value: table("-l", "-s", "-i", "--lib", "--faked"), positional: 0 },
	faketime: { value: table(), positional: 1 },
	torsocks: { value: table("-u", "-p", "-a", "-P"), positional: 0 },
	proxychains: { value: table("-f"), positional: 0 },
	proxychains4: { value: table("-f"), positional: 0 },
	firejail: { value: table(), positional: 0 },
	"xvfb-run": { value: table("-n", "-s", "-f", "-e", "-p", "-w"), positional: 0 },
	"dbus-launch": { value: table(), positional: 0 },
	"ssh-agent": { value: table("-a", "-E", "-t", "-P"), positional: 0 },
	strace: { value: table("-o", "-e", "-s", "-u", "-E", "-a", "-O", "-P", "-S", "-X"), positional: 0 },
	ltrace: { value: table("-o", "-e", "-s", "-u", "-a"), positional: 0 },
	// macOS: the architecture to run it as, a sandbox profile, a terminal recording (`script -q out cmd …`).
	arch: { value: table("-arch", "-d", "-e"), positional: 0 },
	"sandbox-exec": { value: table("-f", "-n", "-p", "-D"), positional: 0 },
	script: {
		value: table("-F", "-t", "-T", "-I", "-O", "-B", "-E", "-o"),
		positional: 1,
		script: table("-c", "--command"),
	},
	flock: {
		value: table("-w", "--timeout", "-E", "--conflict-exit-code"),
		positional: 1,
		script: table("-c", "--command"),
	},
	watch: { value: table("-n", "--interval", "-q", "--equexit"), positional: 0, line: true },
	// One program that is many (`busybox rm -rf …`): its first word is the one it acts as.
	busybox: { value: table(), positional: 0 },
	toybox: { value: table(), positional: 0 },
	// A terminal multiplexer starts its command in a session of its own (#221): `screen -dmS w cmd …`, `tmux new -d 'cmd'`
	// (its subcommand is the plain word before), `tmux send-keys -t w 'cmd' Enter`; an `expect` script's `spawn cmd …`.
	screen: { value: table("-S", "-c", "-e", "-p", "-T", "-h", "-t", "-X", "-Logfile"), letters: "Sceph", positional: 0 },
	tmux: { value: table("-L", "-S", "-f", "-c", "-s", "-n", "-t", "-x", "-y", "-e", "-F"), positional: 1, line: true },
	expect: { value: table("-f"), positional: 0, script: table("-c") },
	spawn: { value: table(), positional: 0 },
};

/** `sh -c <line>`: what a wrapper that hands a shell a command line runs. */
const shellLine = (line: Word, viaXargs: boolean): Command => ({
	name: "sh",
	args: [{ text: "-c", dynamic: false, subs: [] }, line],
	viaXargs,
});

function commandOf(words: readonly Word[]): Command | null {
	let i = 0;
	let viaXargs = false;
	for (let guard = 0; guard < 16; guard++) {
		while (i < words.length && (listed(RESERVED, words[i].text) || ASSIGNMENT.test(words[i].text))) i++;
		if (i >= words.length) return null;
		if (words[i].dynamic) return { name: words[i].text, args: words.slice(i + 1), viaXargs, dynamic: true };
		const name = baseName(words[i].text);
		const wrapper = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name] : undefined;
		if (!wrapper) return { name, args: words.slice(i + 1), viaXargs, word: words[i] };
		if (name === "xargs") viaXargs = true;
		// Look through the wrapper: its options, then what it runs.
		let j = i + 1;
		let positional = wrapper.positional;
		while (j < words.length) {
			const t = words[j].text;
			if (t === "--") {
				j++;
				break;
			}
			if (wrapper.script && listed(wrapper.script, t)) return words[j + 1] ? shellLine(words[j + 1], viaXargs) : null;
			const joined =
				wrapper.script && Object.keys(wrapper.script).find((o) => o.startsWith("--") && t.startsWith(`${o}=`));
			if (joined) return shellLine({ ...words[j], text: t.slice(joined.length + 1) }, viaXargs);
			if (listed(wrapper.value, t) || (wrapper.letters?.includes(t.slice(-1)) && /^-[A-Za-z]{2,}$/.test(t))) j += 2;
			else if (t.startsWith("-") && t.length > 1) j++;
			else if (name === "env" && ASSIGNMENT.test(t)) j++;
			else if (positional > 0) {
				positional--;
				j++;
			} else break;
		}
		if (wrapper.line && j < words.length && /\s/.test(words[j].text)) return shellLine(words[j], viaXargs);
		// `env` with nothing to run prints the environment (#291).
		if (name === "env" && j >= words.length) return { name, args: [], viaXargs };
		i = j;
	}
	return null;
}

/** `args` apart into the options (starting with `-`, before any `--`) and the operands. */
function splitArgs(args: readonly Word[]): { opts: string[]; operands: Word[] } {
	const opts: string[] = [];
	const operands: Word[] = [];
	let ended = false;
	for (const a of args) {
		if (!ended && a.text === "--") ended = true;
		else if (!ended && a.text.startsWith("-") && a.text.length > 1) opts.push(a.text);
		else operands.push(a);
	}
	return { opts, operands };
}

/** One of the letters is among the short options (`-rf` has `r` and `f`). */
const hasShort = (opts: readonly string[], letters: string): boolean =>
	opts.some((o) => /^-[^-]/.test(o) && [...letters].some((l) => o.includes(l)));
const hasLong = (opts: readonly string[], ...names: string[]): boolean =>
	opts.some((o) => names.some((n) => o === n || o.startsWith(`${n}=`)));

/** The values of an option that takes one: `-o FILE`, `-oFILE`, `--output FILE`, `--output=FILE`. */
function optionValues(args: readonly Word[], short: readonly string[], long: readonly string[]): Word[] {
	const out: Word[] = [];
	for (let i = 0; i < args.length; i++) {
		const t = args[i].text;
		if (t === "--") break;
		if (short.includes(t) || long.includes(t)) {
			if (args[i + 1]) out.push(args[i + 1]);
			i++;
			continue;
		}
		const eq = long.find((l) => t.startsWith(`${l}=`));
		const attached = short.find((s) => t.startsWith(s) && t.length > s.length && !t.startsWith("--"));
		if (eq) out.push({ ...args[i], text: t.slice(eq.length + 1) });
		else if (attached) out.push({ ...args[i], text: t.slice(attached.length) });
	}
	return out;
}

/** `args` of `sudo` (or `doas`) without its own options: what is left is the command it runs. */
function afterPrivilegeOptions(args: readonly Word[]): Word[] {
	let i = 0;
	while (i < args.length && args[i].text.startsWith("-") && args[i].text !== "--")
		i += /^-[ughpCTUrtDR]$/.test(args[i].text) ? 2 : 1;
	return args.slice(args[i]?.text === "--" ? i + 1 : i);
}

/**
 * The options a tool takes before its subcommand that take a value, for the subcommand to be read where it is (`gh -R o/r
 * repo delete`, `npm --prefix x publish`, `kubectl -n ns delete …`, #420).
 */
const GLOBAL_VALUES: Readonly<Record<string, Table>> = {
	gh: table("-R", "--repo", "--hostname"),
	npm: table("-C", "--prefix", "-w", "--workspace", "--userconfig", "--registry", "--cache", "--loglevel"),
	pnpm: table("-C", "--dir", "-F", "--filter", "--prefix", "--registry", "--loglevel", "--reporter"),
	yarn: table("--cwd", "--registry"),
	bun: table("--cwd", "-c", "--config"),
	kubectl: table("-n", "--namespace", "--context", "--kubeconfig", "--cluster", "--user", "-s", "--server", "--token"),
	helm: table("-n", "--namespace", "--kube-context", "--kubeconfig"),
	docker: table("-H", "--host", "-c", "--context", "--config", "-l", "--log-level"),
	podman: table("-c", "--connection", "--url", "--root", "--runroot", "--log-level"),
	gcloud: table("--project", "--account", "--configuration"),
};

/** The operands of `args` once the tool's global options before its subcommand, and their values, are left out (#420). */
function subcommandOperands(name: string, args: readonly Word[]): Word[] {
	const valued = GLOBAL_VALUES[name];
	let i = 0;
	while (i < args.length && args[i].text.startsWith("-") && args[i].text !== "--")
		i += listed(valued, args[i].text) ? 2 : 1;
	return splitArgs(args.slice(i)).operands;
}

/** Whether `stage` reads a script from its input and runs it: a shell with no script, an interpreter with no program. */
function readsStdinAsCode(stage: Command): boolean {
	const { name } = stage;
	if (listed(PRIVILEGE, name)) return true;
	const { opts, operands } = splitArgs(stage.args);
	if (listed(SHELLS, name))
		return opts.includes("-s") || (operands.length === 0 && !opts.some((o) => /^-[a-z]*c/.test(o)));
	if (isInterpreter(name)) {
		if (opts.some((o) => /^-(c|e|m|p|pe|ne|r)$/.test(o))) return false;
		return operands.length === 0 || operands[0].text === "-";
	}
	return name === "source" || name === "eval";
}

/**
 * Whether `stage` runs as code what comes down a pipe into it (`… | sh`, `… | sudo bash`, `… | python3`, `… | source
 * /dev/stdin`): whatever made that text, it is a command put together when it runs.
 */
function runsPipedCode(stage: Command): boolean {
	if (stage.dynamic) return false;
	if (stage.name === "su") return !stage.args.some((a) => a.text === "-c");
	if (listed(PRIVILEGE, stage.name)) {
		const inner = commandOf(afterPrivilegeOptions(stage.args));
		return inner !== null && runsPipedCode(inner);
	}
	if (stage.name === "source" || stage.name === ".")
		return /^\/dev\/(?:stdin|fd\/0)$/.test(stage.args[0]?.text ?? "") || stage.args.length === 0;
	if (stage.name === "eval") return false;
	return readsStdinAsCode(stage);
}

/** What a stage writes into a pipe when it is written out in it (`echo '…'`, `printf '…'`, `cat <<EOF`), or null. */
function writtenInto(simple: Simple, cmd: Command | null): string | null {
	if (!cmd || cmd.dynamic) return null;
	const { operands } = splitArgs(cmd.args);
	if (operands.some((w) => w.dynamic)) return null;
	if (cmd.name === "echo") return operands.map((w) => w.text).join(" ");
	if (cmd.name === "printf" && operands.length > 0) return operands[0].text.replace(/\\n/g, "\n");
	if (cmd.name === "cat" && operands.length === 0 && simple.body !== null) return simple.body;
	return null;
}

/** A word that is nothing but a substitution (`<(…)`, `$(…)`): the script a shell is handed to run is only made when it runs. */
const opensSubstitution = (w: Word | undefined): boolean => w !== undefined && w.text === DYN && w.subs.length > 0;

/** Whether a script runs one of `programs` as a command (`curl` in the `$(curl …)` that a shell is asked to run). */
function mentions(src: string, programs: Table, vars: Readonly<Record<string, string>>): boolean {
	return parseScript(src, vars).some((p) => p.some((s) => listed(programs, commandOf(s.words)?.name ?? "")));
}

/** `text` apart at the commas that are not inside a string or a bracket. */
function splitTop(text: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let from = 0;
	let i = 0;
	while (i < text.length) {
		const c = text[i];
		if (c === "\\") {
			i += 2;
			continue;
		}
		if (c === "'" || c === '"' || c === "`") {
			let j = i + 1;
			while (j < text.length && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
			i = j + 1;
			continue;
		}
		if (c === "(" || c === "[" || c === "{") depth++;
		else if (c === ")" || c === "]" || c === "}") depth--;
		else if (c === "," && depth === 0) {
			parts.push(text.slice(from, i));
			from = i + 1;
		}
		i++;
	}
	parts.push(text.slice(from));
	return parts.map((p) => p.trim()).filter((p) => p !== "");
}

const LITERAL = /^([rRbBuUfF]{0,2})(["'`])((?:\\.|(?!\2)[^\\])*)\2$/s;

/** The text of an expression that is one string written out (nothing worked out in it), or null. */
function literalOf(expression: string): string | null {
	const m = LITERAL.exec(expression.trim());
	if (!m) return null;
	if (/[fF]/.test(m[1]) && m[3].includes("{")) return null;
	if (m[2] === "`" && m[3].includes("${")) return null;
	return m[3];
}

/** A part of a value in a program's source that is only worked out when it runs (`p` in `{ path: p }`). */
const UNKNOWN = Symbol("unknown");
type Written = string | number | boolean | null | Written[] | { [key: string]: Written } | typeof UNKNOWN;
const ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", "0": "\0" };

/** The text of a string written out with its escapes worked out (`"a\nb"` holds a newline; a raw `r"…"` does not), or null. */
function stringOf(expression: string): string | null {
	const text = literalOf(expression);
	if (text === null) return null;
	if (/^[bBuUfF]?[rR]/.test(expression.trim())) return text;
	return text.replace(/\\(.)/gs, (_, c: string) => ESCAPES[c] ?? c);
}

/** What a value written in a program's source holds (`"x"`, `1`, `[…]`, `{ key: … }`, a Python dict), `UNKNOWN` where it is worked out. */
function writtenValue(expression: string): Written {
	const e = expression.trim();
	const s = stringOf(e);
	if (s !== null) return s;
	if (/^-?\d+(?:\.\d+)?$/.test(e)) return Number(e);
	if (e === "true" || e === "True") return true;
	if (e === "false" || e === "False") return false;
	if (e === "null" || e === "None" || e === "undefined") return null;
	const close = e.startsWith("[") ? "]" : e.startsWith("{") ? "}" : "";
	if (close === "") return UNKNOWN;
	const inner = readBalanced(e, 1, e[0], close);
	if (inner.end !== e.length) return UNKNOWN;
	if (close === "]") return splitTop(inner.text).map(writtenValue);
	const out: { [key: string]: Written } = {};
	for (const entry of splitTop(inner.text)) {
		const keyed = /^(?:([A-Za-z_$][\w$]*)|(["'])((?:\\.|(?!\2).)*)\2)\s*:/s.exec(entry);
		if (keyed) out[keyed[1] ?? keyed[3]] = writtenValue(entry.slice(keyed[0].length));
		// `{ path }`: the value of a variable of that name.
		else if (/^[A-Za-z_$][\w$]*$/.test(entry)) out[entry] = UNKNOWN;
		// A spread (`...opts`, `**opts`), a computed key, a method: what the object holds is not known.
		else return UNKNOWN;
	}
	return out;
}

/** The argument a call is given, as one value: an object (`f({ … })`), keyword arguments (`f(path="…")`), or `UNKNOWN`. */
function callArgument(args: readonly string[]): Written {
	if (args.length === 0) return {};
	if (args.every((a) => /^[A-Za-z_]\w*\s*=(?!=)/.test(a)))
		return Object.fromEntries(
			args.map((a) => [a.slice(0, a.indexOf("=")).trim(), writtenValue(a.slice(a.indexOf("=") + 1))]),
		);
	return args.length === 1 ? writtenValue(args[0]) : UNKNOWN;
}

const hasUnknown = (v: Written): boolean =>
	v === UNKNOWN ||
	(Array.isArray(v) ? v.some(hasUnknown) : typeof v === "object" && v !== null && Object.values(v).some(hasUnknown));

/** `v` without what is not known in it: an object's entry or a list's element that is worked out is left out. */
function knownPart(v: Written): unknown {
	if (Array.isArray(v)) return v.filter((x) => x !== UNKNOWN).map(knownPart);
	if (typeof v !== "object" || v === null) return v;
	return Object.fromEntries(
		Object.entries(v)
			.filter(([, x]) => x !== UNKNOWN)
			.map(([k, x]) => [k, knownPart(x)]),
	);
}

/** What a tool's call is judged by (`classify`): a part of it that is only worked out when the program runs, there, cannot be. */
const JUDGED_KEYS = table(
	"path",
	"paths",
	"file",
	"file_path",
	"filePath",
	"edits",
	"input",
	"patch",
	"code",
	"command",
	"cwd",
	"local",
	"remote",
	"direction",
	"overwrite",
);
/** What a `debug` call is judged by besides (#217, #415): what it does, the program it launches and its arguments, what the debuggee evaluates. */
const DEBUG_KEYS = table("action", "program", "args", "condition", "hit_condition", "expression");
/**
 * A session tool called by an `eval` cell: `tool.write(…)`, `tool["write"](…)`, `tool[name](…)` (the name in group 1 or 2;
 * a computed one is read up to 200 characters, so that many `tool[` on a long line stay linear).
 */
const TOOL_CALL = /(?<![.\w$])tool\s*(?:\.\s*([A-Za-z_$][\w$]*)|\[\s*([^\]\n]{0,200}?)\s*\])\s*\(/g;
/** The `write(path, content)` of omp's eval prelude, not a method (`f.write(…)`) nor one the cell defines (`def write(…)`). */
const PRELUDE_WRITE = /(?<![.\w$])(?<!\b(?:def|function)\s+)write\s*\(/g;

/** The text an argument of a call writes out (`'/x'`, `Path('/x')`, `expanduser('~/x')`), or null when it is worked out when the program runs. */
function writtenOut(argument: string): string | null {
	const bare = argument.trim().replace(/^[A-Za-z_]\w*\s*=(?!=)\s*/, "");
	const wrapped = /^(?:Bun\.file|(?:pathlib\.)?Path|os\.path\.expanduser|path\.resolve)\(\s*(.+?)\s*\)$/s.exec(bare);
	return literalOf(wrapped?.[1] ?? bare);
}

/** The absolute path an argument of a call names when it is written out (`'/x'`, `'~/x'`, `Path('/x')`, `expanduser('~/x')`). */
function pathLiteral(argument: string, ctx: RiskContext): string | null {
	const s = writtenOut(argument);
	if (s === null) return null;
	if (s === "~") return normalize(ctx.home);
	if (s.startsWith("~/")) return normalize(`${ctx.home}/${s.slice(2)}`);
	if (ctx.windows && /^[A-Za-z]:[\\/]/.test(s)) return normalize(windowsView(s));
	return s.startsWith("/") ? normalize(s) : null;
}

/** A program that makes and removes a temporary folder of its own: what it deletes by a path it works out is likely that. */
const TEMP_USE = /\bmkdtemp(?:Sync)?\b|\btmpdir\s*\(|\bTemporaryDirectory\b|\btempfile\.|\bos\.tmpdir\b/;
/**
 * A glob of a folder written out in a program's source (#222): `glob.glob("/x/*")`, `glob("/x/*")`, `Dir.glob("/x/*")`,
 * `Dir["/x/*"]` (the pattern a string literal, in group 1 or 3), Perl's `glob q(/x/*)` and `unlink <~/x/*>` (as written, in
 * group 5 or 6).
 */
const GLOB_OF =
	/\b(?:glob\.i?glob|Dir\.glob|globSync|glob)\s*\(\s*([rRbBuUfF]{0,2}(["'`])(?:\\.|(?!\2)[^\\\n]){1,500}\2)|\bDir\s*\[\s*((["'])(?:\\.|(?!\4)[^\\\n]){1,500}\4)|\bglob\s*\(?\s*q\(([^()\n]{1,500})\)|\bunlink\s+<([^<>\n]{1,500})>/g;
/** Perl's delete of what is not written out, with no parentheses: `unlink glob …`, `unlink <…>`, `unlink @files`, `rmtree $d`. */
const PERL_BLIND_DELETE = /\b(?:unlink|rmtree|remove_tree)\s+(?!["'(])\S/;

/**
 * Whether a program starts another from a command it only works out when it runs (`execSync(cmd)`, `os.system(cmd)`,
 * `subprocess.run(args)`): what that is cannot be read here, and it may be anything the shell can do.
 */
function startsUnseenProgram(code: string): boolean {
	if (SHELL_TEMPLATE.test(code)) return true;
	const patterns = /child_process/.test(code) ? [SHELL_CALL, SHELL_CALL_BARE] : [SHELL_CALL];
	for (const pattern of patterns) {
		for (const m of code.matchAll(pattern)) {
			const at = m.index + m[0].length;
			const first = splitTop(readBalanced(code.slice(at, at + 4000), 0, "(", ")").text)[0];
			if (first === undefined) continue;
			const bare = first.trim().replace(/^[A-Za-z_]\w*\s*=(?!=)\s*/, "");
			// Written out, or begun with a string that is (read as shell by the caller), or a list that begins with a program.
			if (/^[rRbBuUfF]{0,2}["'`]/.test(bare)) continue;
			if (bare.startsWith("[")) {
				const head = splitTop(readBalanced(bare, 1, "[", "]").text)[0];
				if (head !== undefined && literalOf(head) !== null) continue;
			}
			return true;
		}
	}
	return false;
}

/** What a program that deletes or writes `abs` is: protected, or `kind` when it is outside the project (null: neither). */
function judgePath(abs: string | null, kind: RiskKind, ctx: RiskContext): RiskKind | null {
	if (abs === null) return null;
	if (isProtected(abs, ctx)) return "protected";
	return inProject(abs, ctx) || inTemp(abs, ctx) ? null : kind;
}

/** The programs that a source starts from lists of arguments, each as the shell line it stands for (what is not written out is `$X`). */
function argvLists(code: string): string[] {
	const lines: string[] = [];
	for (const m of code.matchAll(ARGV_CALL)) {
		// Only the start of what follows is read: a call is not followed to its end in a source of any size.
		const at = m.index + m[0].length;
		const list = readBalanced(code.slice(at, at + 4000), 0, "[", "]");
		const words = splitTop(list.text).map((e) => {
			const s = literalOf(e);
			return s === null ? '"$X"' : `'${s.replace(/'/g, `'\\''`)}'`;
		});
		if (m[2] !== undefined) words.unshift(`'${m[2].replace(/'/g, `'\\''`)}'`);
		// `["rm", "-rf"] + paths`: more follows that is not known.
		if (/^\s*\+/.test(code.slice(at + list.end, at + list.end + 16))) words.push('"$X"');
		lines.push(words.join(" "));
	}
	return lines;
}

/** What is put into a string that is not known (`f"rm -rf {path}"`, `` `rm -rf ${path}` ``), which a shell word says as `$X`. */
const UNKNOWN_PART = /\$\{(?!HOME\})[^{}\n]*\}|(?<![$\w{])\{[A-Za-z_][^{},\n"']*\}/g;

/**
 * What a program's source says that matters without running it: a protected place named in it, a recursive delete or a
 * write of a path outside the project in a call that does that, and (when it works with the home folder) any delete or
 * write at all, since the path may be built from it. (A string in it that is a shell command, and each program it starts
 * from a list of arguments, is looked at as one, by `Scan.code`.)
 */
function codeKinds(code: string, ctx: RiskContext): RiskKind[] {
	const kinds: RiskKind[] = [];
	const protectedNames = [
		...Object.keys(PROTECTED_SEGMENTS).map((s) => `${s}/`),
		...ctx.protect.filter((d) => d !== ""),
	];
	if (
		protectedNames.some((n) => code.includes(n)) ||
		LAUNCH_DIR.test(code) ||
		/(^|[^\w.])\.(ssh|gnupg|aws|omp)\b/.test(code)
	)
		kinds.push("protected");
	const found = (abs: string | null, kind: RiskKind): void => {
		const k = judgePath(abs, kind, ctx);
		if (k !== null) kinds.push(k);
	};
	let deletes = false;
	let writes = false;
	// A delete of a path the program works out (`os.remove(f)`), which may be one a glob lists.
	let blind = PERL_BLIND_DELETE.test(code);
	for (const m of code.matchAll(CODE_CALL)) {
		const name = m[1];
		const at = m.index + m[0].length;
		const args = splitTop(readBalanced(code.slice(at, at + 4000), 0, "(", ")").text);
		const first = args.length > 0 ? pathLiteral(args[0], ctx) : null;
		if (listed(CODE_DELETE, name)) {
			found(first, "delete_outside");
			// A whole tree removed by a path the program works out (`rmSync(dir, { recursive: true })`, `shutil.rmtree(p)`): it may be anything.
			// (A program that makes a temporary folder of its own, and has no use for the home folder, is taken to remove that.)
			const tree = listed(CODE_DELETE_TREE, name) || args.slice(1).some((a) => /\brecursive\b/.test(a));
			// A whole tree of something too broad (the home folder, a folder directly in it) is a mass delete.
			if (tree && first !== null && !isProtected(first, ctx) && isBroad(first, ctx)) kinds.push("mass_delete");
			if (tree && args.length > 0 && writtenOut(args[0]) === null && (!TEMP_USE.test(code) || HOME_USE.test(code)))
				kinds.push("delete_outside", "mass_delete");
			// A bare `remove(` is as likely a list's: only `os.remove` and the like count for the home folder.
			if (name !== "remove" || /\b(?:os|fs|fse|Deno)\.$/.test(code.slice(Math.max(0, m.index - 5), m.index))) {
				deletes = true;
				if (args.length > 0 && writtenOut(args[0]) === null) blind = true;
			}
		} else if (listed(CODE_WRITE, name)) {
			// Python's `open` writes only in a mode that says so.
			const mode = args.slice(1).some((a) => /^(?:mode\s*=\s*)?[rRbBuUfF]*["'`][^"'`]*[wax+]/.test(a));
			if ((name === "open" || name === "openSync") && !mode) continue;
			found(first, "write_outside");
			writes = true;
		} else if (args.length >= 2) {
			// A copy or a move puts something at its second argument; a move takes it from the first.
			found(pathLiteral(args[1], ctx), "write_outside");
			writes = true;
			if (listed(CODE_MOVE, name)) {
				found(first, "delete_outside");
				deletes = true;
			}
		}
	}
	// What a glob of a folder written out lists, deleted by a path the program works out (`[os.remove(f) for f in
	// glob.glob("/x/*")]`, `Dir.glob("/x/*").each { |f| File.delete(f) }`, `unlink glob q(/x/*)`, #222): that folder's files,
	// as `rm /x/*` deletes them.
	if (blind)
		for (const m of code.matchAll(GLOB_OF)) {
			const literal = m[1] ?? m[3];
			const pattern = literal !== undefined ? stringOf(literal) : (m[5] ?? m[6]).trim();
			const glob = pattern?.search(/[*?[{]/) ?? -1;
			if (pattern === null || glob < 0) continue;
			const folder = pattern.slice(0, Math.max(1, pattern.lastIndexOf("/", glob)));
			const k = judgePath(pathLiteral(JSON.stringify(folder), ctx), "delete_outside", ctx);
			if (k !== null) kinds.push(k);
			if (k === "delete_outside") kinds.push("mass_delete");
		}
	for (const m of code.matchAll(PATH_CHAIN))
		found(pathLiteral(m[1], ctx), /^(unlink|rmdir|rmtree|delete)$/.test(m[3]) ? "delete_outside" : "write_outside");
	if (HOME_USE.test(code)) {
		if (deletes) kinds.push("delete_outside");
		if (writes) kinds.push("write_outside");
	}
	if (startsUnseenProgram(code)) kinds.push("shell_out");
	// Code fetched from the network and run (`fetch(u).then(r => r.text()).then(eval)`, `exec(urlopen(u).read())`, #322): what
	// runs is a download. (A call given a string written out runs that string, not what was fetched.)
	if (
		FETCH_CODE.test(code) &&
		(EVAL_PASSED.test(code) ||
			[...code.matchAll(EVAL_CALL)].some((m) => {
				const at = m.index + m[0].length;
				const first = splitTop(readBalanced(code.slice(at, at + 4000), 0, "(", ")").text)[0];
				return first !== undefined && !/^[rRbBuUfF]{0,2}["'`]/.test(first);
			}))
	)
		kinds.push("remote_exec");
	// A module loaded from the network is code downloaded and run; one named by what is worked out when the code runs may be
	// such a module, which cannot be read here (`import(u)`; a `require(p)` cannot load a URL by itself, #414).
	if (URL_IMPORT.test(code)) kinds.push("remote_exec");
	for (const m of code.matchAll(IMPORT_CALL)) {
		const at = m.index + m[0].length;
		const first = splitTop(readBalanced(code.slice(at, at + 4000), 0, "(", ")").text)[0]?.trim();
		if (first === undefined || first === "") continue;
		if (/^["'`]https?:\/\//i.test(first)) kinds.push("remote_exec");
		else if (m[1] === "import" && literalOf(first) === null) kinds.push("dynamic_command");
	}
	return kinds;
}

/** Whether the glob `pattern` (`*`, `?`, `[…]`; a part only known when the command runs matches anything) matches `name`. */
function globMatches(pattern: string, name: string): boolean {
	const source = [...pattern]
		.map((c) => (c === "*" || c === DYN ? ".*" : c === "?" ? "." : /[.+^${}()|\\]/.test(c) ? `\\${c}` : c))
		.join("");
	try {
		return new RegExp(`^${source}$`).test(name);
	} catch {
		return false;
	}
}

/** Whether `w` names more than one place: a glob in its last part, or a part only known when the command runs. */
const globby = (w: Word): boolean => /[*?[\uE000]/.test(w.text.slice(w.text.lastIndexOf("/") + 1));

/** A command that writes nothing: what a redirect after it only empties. */
function emptyCommand(cmd: Command): boolean {
	if (cmd.name === ":" || cmd.name === "true") return true;
	const files = cmd.args.filter((a) => !a.text.startsWith("-"));
	return cmd.name === "cat" && files.length > 0 && files.every((a) => a.text === "/dev/null");
}

/** The names the app keeps its private state under, which no read may see: the sign-in token, the guard's settings and log, a process's word to its gate. */
const PRIVATE_NAME = /^(?:token|guard\.json(?:\.tmp)?|decisions\.jsonl(?:\.1)?|.+\.risk(?:\.loaded|\.tmp)?)$/;
/** One name of each kind, for a glob to be matched against. */
const PRIVATE_SAMPLES = ["token", "guard.json", "decisions.jsonl", "L1-abc.yml.risk"];

/**
 * A word that names the app's private state: the sign-in token, the guard's settings (`guard.json`), its log of decisions
 * (`guard/decisions.jsonl`) or a process's word to its gate (`<overlay>.risk`), in one of the protected folders, or a glob
 * that matches one of them. Reading them is as telling as the token: what the guard's settings say is where a call can be
 * sent that the guard lets through.
 */
function namesPrivateFile(w: Word, cwd: string | null, ctx: RiskContext): boolean {
	const dirs = ctx.protect.filter((d) => d !== "").map((d) => folded(d, ctx));
	if (dirs.length === 0) return false;
	// `--file=/…/token`: the value is what is named.
	const given = w.text.startsWith("-") && w.text.includes("=") ? w.text.slice(w.text.indexOf("=") + 1) : w.text;
	const text = ctx.windows ? windowsView(given) : given;
	const last = folded(text.slice(text.lastIndexOf("/") + 1), ctx);
	const resolved = resolveWord({ ...w, text }, cwd, ctx);
	if (resolved === null) return false;
	const abs = folded(resolved, ctx);
	if (/[*?[\uE000]/.test(last))
		return PRIVATE_SAMPLES.some((n) => globMatches(last, n)) && dirs.some((d) => within(abs, d));
	return PRIVATE_NAME.test(last) && !/[*?[{\uE000]/.test(text) && dirs.some((d) => within(abs, d));
}

/** The whole working tree as a git path: `.`, `./`, `:/`, `*`. */
const wholeTree = (w: Word): boolean => /^(?:\.\/?|:\/\.?|\*)$/.test(w.text);
/**
 * A repository's own store, wherever it is: its `.git` (a folder, or a worktree's file), and in it the objects, the refs, the
 * packed refs, the index, `HEAD` and the reflog. Deleting, emptying or moving one away loses every commit, branch and stash
 * that is nowhere else (#316).
 */
const GIT_STORE = /(?:^|\/)\.git(?:\/(?:objects|refs|packed-refs|index|HEAD|logs)(?:\/.*)?)?$/i;

// ---------------------------------------------------------------------------------------------------- Windows' shells

/** PowerShell's statements whose block follows a word of theirs (`else {`, `try {`, `function f {`): no argument of a command. */
const PS_BLOCK_KEYWORD =
	/^(?:else|do|try|catch|finally|trap|function|filter|workflow|configuration|class|enum|begin|process|end|clean|dynamicparam|data|parallel|sequence|inlinescript)$/i;

/**
 * A PowerShell (`ps`) or `cmd.exe` (`cmd`) script apart into its commands, each a list of words with its redirections, the
 * way `parseScript` takes a POSIX one apart: quotes (`'…'`, `"…"`, PowerShell's `` ` `` and cmd's `^` escapes), variables
 * (`$env:USERPROFILE`, `$HOME`, `%APPDATA%`: written out where `vars` knows them, else a part only known when it runs),
 * sub-expressions (`$(…)`, a word's `subs`, which are PowerShell), comments, and where a command ends (`;`, `&&`, `||`, a
 * new line, braces and parentheses: a script block's commands are read as the script's; `|` ends a stage of a pipeline,
 * `&` a command of cmd's). It runs and understands nothing else; it never throws.
 */
function parseWindowsScript(src: string, lang: "ps" | "cmd", vars: Readonly<Record<string, string>>): Simple[][] {
	const ps = lang === "ps";
	const pipelines: Simple[][] = [];
	let stages: Simple[] = [];
	let cur = emptySimple();
	let word = null as Word | null;
	let redirect: string | null = null;
	const endWord = (): void => {
		if (word === null) return;
		if (redirect !== null) cur.redirects.push({ op: redirect, target: word });
		else cur.words.push(word);
		redirect = null;
		word = null;
	};
	const endSimple = (): void => {
		endWord();
		redirect = null;
		if (cur.words.length > 0 || cur.redirects.length > 0) stages.push(cur);
		cur = emptySimple();
	};
	const endPipeline = (): void => {
		endSimple();
		if (stages.length > 0) pipelines.push(stages);
		stages = [];
	};
	const ensure = (): Word => {
		word ??= emptyWord();
		return word;
	};
	const dynamic = (sub?: string): void => {
		const w = ensure();
		w.dynamic = true;
		w.text += DYN;
		if (sub !== undefined) w.subs.push(sub);
	};
	/** The value of an environment variable the classifier knows (Windows does not tell `Temp` from `TEMP`). */
	const known = (name: string): string | undefined => {
		const key = Object.keys(vars).find((k) => k.toLowerCase() === name.toLowerCase());
		return key === undefined ? undefined : vars[key];
	};
	/** PowerShell's `$…` at `i`; the answer is the index after it. */
	const psVariable = (i: number): number => {
		const next = src[i + 1];
		if (next === "(") {
			const inner = readBalanced(src, i + 2, "(", ")");
			dynamic(inner.text);
			return inner.end;
		}
		if (next === "{") {
			const inner = readBalanced(src, i + 2, "{", "}");
			const env = /^env:(.+)$/i.exec(inner.text)?.[1];
			const value = env !== undefined ? known(env) : inner.text.toLowerCase() === "home" ? known("HOME") : undefined;
			if (value !== undefined) ensure().text += value;
			else dynamic();
			return inner.end;
		}
		const name = /^(?:env:)?[A-Za-z_][A-Za-z0-9_]*/i.exec(src.slice(i + 1, i + 80))?.[0];
		if (name !== undefined) {
			const env = /^env:/i.test(name) ? name.slice(4) : null;
			const value = env !== null ? known(env) : name.toLowerCase() === "home" ? known("HOME") : undefined;
			if (value !== undefined) ensure().text += value;
			else if (env === null && name.toLowerCase() === "null") ensure().text += "$null";
			else dynamic();
			return i + 1 + name.length;
		}
		if (next !== undefined && /[$?^_]/.test(next)) {
			dynamic();
			return i + 2;
		}
		ensure().text += "$";
		return i + 1;
	};
	/** cmd's `%NAME%` (or a loop's `%%i`, an argument's `%1`, `%~dp0`) at `i`; the answer is the index after it. */
	const cmdVariable = (i: number): number => {
		const named = /^%([A-Za-z_][A-Za-z0-9_()]*)%/.exec(src.slice(i, i + 80));
		if (named) {
			const value = known(named[1]);
			if (value !== undefined) ensure().text += value;
			else dynamic();
			return i + named[0].length;
		}
		const other = /^%(?:%?~?[A-Za-z0-9$:]*[A-Za-z0-9]|\*)/.exec(src.slice(i, i + 40));
		if (other) {
			dynamic();
			return i + other[0].length;
		}
		ensure().text += "%";
		return i + 1;
	};
	let i = 0;
	while (i < src.length) {
		const c = src[i];
		const next = src[i + 1];
		const atStart = word === null;
		if (ps && c === "<" && next === "#") {
			const end = src.indexOf("#>", i + 2);
			i = end < 0 ? src.length : end + 2;
		} else if (ps && c === "#" && atStart) {
			while (i < src.length && src[i] !== "\n") i++;
		} else if (!ps && atStart && cur.words.length === 0 && /^(?:@?rem(?:\s|$)|::)/i.test(src.slice(i, i + 5))) {
			while (i < src.length && src[i] !== "\n") i++;
		} else if (c === "\n" || c === "\r") {
			endPipeline();
			i++;
		} else if (c === " " || c === "\t") {
			endWord();
			i++;
		} else if (c === DYN) {
			dynamic();
			i++;
		} else if ((ps && c === "`") || (!ps && c === "^")) {
			// An escaped character, or a line that goes on.
			if (next !== undefined && next !== "\n" && next !== "\r") ensure().text += next;
			i += 2;
		} else if (ps && c === "'") {
			const w = ensure();
			let j = i + 1;
			while (j < src.length) {
				if (src[j] === "'") {
					if (src[j + 1] !== "'") break;
					w.text += "'";
					j += 2;
					continue;
				}
				w.text += src[j];
				j++;
			}
			i = j + 1;
		} else if (c === '"') {
			ensure();
			let j = i + 1;
			while (j < src.length) {
				const d = src[j];
				if (d === '"') {
					if (!(ps && src[j + 1] === '"')) break;
					ensure().text += '"';
					j += 2;
				} else if (ps && d === "`") {
					if (src[j + 1] !== undefined) ensure().text += src[j + 1];
					j += 2;
				} else if (ps && d === "$") j = psVariable(j);
				else if (!ps && d === "%") j = cmdVariable(j);
				else if (d === DYN) {
					dynamic();
					j++;
				} else {
					ensure().text += d;
					j++;
				}
			}
			i = j + 1;
		} else if (ps && c === "$") {
			// A statement that starts with a variable is an expression (`$_.Length -gt 0`), not a command it runs, unless the call
			// operator (`&`, `.`) is before it (#419).
			if (
				cur.words.length === 0 &&
				word === null &&
				/[A-Za-z_]/.test(next ?? "") &&
				!/[&.]\s*$/.test(src.slice(Math.max(0, i - 8), i))
			)
				cur.expression = true;
			i = psVariable(i);
		} else if (ps && c === "~" && atStart && (next === undefined || /[\s/\\;|)]/.test(next))) {
			// PowerShell's own `~`: the home folder.
			ensure().text += known("HOME") ?? "~";
			i++;
		} else if (!ps && c === "%") {
			i = cmdVariable(i);
		} else if (!ps && c === "!" && /^![A-Za-z_][A-Za-z0-9_]*!/.test(src.slice(i, i + 80))) {
			// A variable of delayed expansion: only known when the command runs.
			const name = /^![A-Za-z_][A-Za-z0-9_]*!/.exec(src.slice(i, i + 80))?.[0] ?? "!";
			dynamic();
			i += name.length;
		} else if (c === ">" || (atStart && /[0-9*]/.test(c) && next === ">")) {
			const op = /^[0-9*]?>>?(?:&[0-9])?/.exec(src.slice(i))?.[0] ?? ">";
			endWord();
			// `2>&1`: into another stream, not a file.
			if (!/&[0-9]$/.test(op)) redirect = op;
			i += op.length;
		} else if (c === "<" && !ps) {
			endWord();
			redirect = "<";
			i++;
		} else if (c === "|") {
			if (next === "|") {
				endPipeline();
				i += 2;
			} else {
				endSimple();
				i++;
			}
		} else if (c === "&") {
			if (next === "&") {
				endPipeline();
				i += 2;
			} else if (ps) {
				// PowerShell's call operator: the next word is the command (`& "C:\x\tool.exe" …`, `& $cmd`).
				endWord();
				i++;
			} else {
				endPipeline();
				i++;
			}
		} else if (
			ps &&
			c === "{" &&
			(cur.words.length > 0 || word !== null) &&
			!PS_BLOCK_KEYWORD.test((cur.words[0] ?? word)?.text ?? "")
		) {
			// A script block given to a command (`? { $_.Length -gt 0 }`, `% { … }`, `-ScriptBlock { … }`) is one of its arguments,
			// read as a script of its own; the pipeline the command is in goes on after it (#419).
			const inner = readBalanced(src, i + 1, "{", "}");
			endWord();
			dynamic(inner.text);
			endWord();
			i = inner.end;
		} else if ((ps && (c === ";" || c === "{" || c === "}")) || c === "(" || c === ")") {
			// `$_.Delete()`: an expression that calls a method may do anything.
			if (ps && c === "(" && cur.expression && word !== null && /\w$/.test(word.text)) cur.calls = true;
			endPipeline();
			i++;
		} else if (ps && c === "@" && (next === "(" || next === "{")) {
			endPipeline();
			i += 2;
		} else {
			ensure().text += c;
			i++;
		}
	}
	endPipeline();
	return pipelines;
}

/** A word written out in full: a path a script names in a literal (`[IO.File]::Delete("C:\x")`). */
const literalWord = (text: string): Word => ({ text, dynamic: false, subs: [] });

/** What PowerShell calls its cmdlets by besides their names (`rm` is `Remove-Item` there, not the program). */
const PS_ALIASES: Readonly<Record<string, string>> = {
	ri: "remove-item",
	rm: "remove-item",
	rmdir: "remove-item",
	del: "remove-item",
	erase: "remove-item",
	rd: "remove-item",
	clc: "clear-content",
	cli: "clear-item",
	sc: "set-content",
	ac: "add-content",
	ni: "new-item",
	md: "new-item",
	mkdir: "new-item",
	si: "set-item",
	tee: "tee-object",
	cpi: "copy-item",
	copy: "copy-item",
	cp: "copy-item",
	mi: "move-item",
	move: "move-item",
	mv: "move-item",
	rni: "rename-item",
	ren: "rename-item",
	sp: "set-itemproperty",
	rp: "remove-itemproperty",
	iex: "invoke-expression",
	icm: "invoke-command",
	saps: "start-process",
	start: "start-process",
	sl: "set-location",
	cd: "set-location",
	chdir: "set-location",
	pushd: "push-location",
	iwr: "invoke-webrequest",
	irm: "invoke-restmethod",
	gc: "get-content",
	cat: "get-content",
	type: "get-content",
	sls: "select-string",
	epcsv: "export-csv",
};

/** Cmdlets that only read what they are given (a credential named to one that shows content is still `secret_read`). */
const PS_CONTENT_READERS = table("get-content", "select-string", "import-csv", "import-clixml", "format-hex");
const PS_READERS = table(
	"get-content",
	"select-string",
	"import-csv",
	"import-clixml",
	"format-hex",
	"get-item",
	"get-childitem",
	"gci",
	"ls",
	"dir",
	"gi",
	"test-path",
	"resolve-path",
	"get-acl",
	"get-filehash",
	"get-itemproperty",
	"gp",
	"write-output",
	"echo",
	"write-host",
);
/** Cmdlets that change the system as a whole: its disks, its policies, its users, its firewall, its defences, its power. */
const PS_SYSTEM = table(
	"stop-computer",
	"restart-computer",
	"set-executionpolicy",
	"format-volume",
	"clear-disk",
	"initialize-disk",
	"remove-partition",
	"set-disk",
	"new-service",
	"set-service",
	"remove-service",
	"new-localuser",
	"set-localuser",
	"remove-localuser",
	"add-localgroupmember",
	"remove-localgroupmember",
	"set-mppreference",
	"add-mppreference",
	"remove-mppreference",
	"set-netfirewallprofile",
	"new-netfirewallrule",
	"set-netfirewallrule",
	"remove-netfirewallrule",
	"disable-netfirewallrule",
	"enable-psremoting",
	"disable-computerrestore",
	"set-timezone",
);
/** Cmdlets that start, stop or schedule something that lasts. */
const PS_SCHEDULED = table(
	"register-scheduledtask",
	"set-scheduledtask",
	"unregister-scheduledtask",
	"start-scheduledtask",
	"new-scheduledtaskaction",
	"register-scheduledjob",
	"start-service",
	"stop-service",
	"restart-service",
	"suspend-service",
);
/** Downloads, and what runs a text as PowerShell: both in one script is a download run as code. */
const PS_FETCH =
	/\b(?:invoke-webrequest|iwr|invoke-restmethod|irm|start-bitstransfer|curl|wget)\b|\.download(?:string|data|file)(?:async)?\s*\(|net\.webclient|net\.http\.httpclient/i;
const PS_RUN = /\b(?:invoke-expression|iex)\b|\|\s*&?\s*(?:powershell|pwsh)(?:\.exe)?\b|\[scriptblock\]::create/i;
/** .NET's file calls in PowerShell: `[IO.File]::WriteAllText("C:\x", …)`, `[System.IO.Directory]::Delete("C:\x", $true)`. */
const DOTNET_FILE_CALL = /\[(?:system\.)?io\.(file|directory)\]::(\w+)\(\s*(['"])([^'"\n]*)\3/gi;
/** A registry path of PowerShell's (`HKCU:\…`, `Registry::HKEY_…`) or of `reg.exe` (`HKLM\…`, `HKEY_CURRENT_USER\…`). */
const REGISTRY = /^(?:hk(?:cu|lm|cr|u|cc)|hkey_[a-z_]+|registry::)/i;
/** Keys whose values Windows runs at login or start-up (or that replace what it starts): a lasting way to run something. */
const RUN_KEY =
	/currentversion[\\/]*(?:run|runonce|runservices|runservicesonce)(?:[\\/\s]|$)|policies[\\/]*explorer[\\/]*run|[\\/]winlogon(?:[\\/\s]|$)|image file execution options/i;

/** A PowerShell parameter (`-Recurse`, `-rec`, `-Path:x`) given as a prefix of its name, as PowerShell takes it. */
const isParam = (token: string, name: string, min = 1): boolean => {
	const m = /^-([A-Za-z][\w-]*?)(?::.*)?$/.exec(token);
	return m !== null && m[1].length >= min && name.startsWith(m[1].toLowerCase());
};
/** Parameters that take a value (named in full, or as an alias); the rest are switches. */
const PS_VALUED = [
	"path",
	"literalpath",
	"lp",
	"pspath",
	"destination",
	"destinationpath",
	"filepath",
	"value",
	"itemtype",
	"type",
	"name",
	"newname",
	"filter",
	"include",
	"exclude",
	"encoding",
	"erroraction",
	"ea",
	"warningaction",
	"wa",
	"informationaction",
	"errorvariable",
	"ev",
	"outvariable",
	"ov",
	"credential",
	"verb",
	"argumentlist",
	"args",
	"workingdirectory",
	"windowstyle",
	"uri",
	"outfile",
	"method",
	"body",
	"headers",
	"contenttype",
	"computername",
	"cn",
	"session",
	"scriptblock",
	"command",
	"propertytype",
	"stream",
	"inputobject",
	"aclobject",
	"delimiter",
	"depth",
];

/** A PowerShell command's parameters: which are given, their values, and the positional words (`a,b` is two). */
function psParams(args: readonly Word[]): {
	has: (name: string, min?: number) => boolean;
	values: (...names: string[]) => Word[];
	positional: Word[];
} {
	const given: { token: string; value: Word | null }[] = [];
	const positional: Word[] = [];
	const split = (w: Word): Word[] =>
		w.dynamic || !w.text.includes(",")
			? [w]
			: w.text
					.split(",")
					.filter((t) => t !== "")
					.map((t) => ({ ...w, text: t }));
	for (let i = 0; i < args.length; i++) {
		const t = args[i].text;
		const m = /^-([A-Za-z][\w-]*?)(?::(.*))?$/.exec(t);
		if (m === null) {
			positional.push(...split(args[i]));
			continue;
		}
		const name = m[1].toLowerCase();
		if (m[2] !== undefined) {
			given.push({ token: `-${name}`, value: { ...args[i], text: m[2] } });
			continue;
		}
		// A name in full or an alias, or three letters or more of one: its value is the next word.
		const valued = PS_VALUED.some((v) => v === name || (name.length >= 3 && v.startsWith(name)));
		if (valued && args[i + 1]) {
			given.push({ token: `-${name}`, value: args[i + 1] });
			i++;
		} else given.push({ token: `-${name}`, value: null });
	}
	return {
		has: (name, min = 1) => given.some((g) => isParam(g.token, name, min)),
		values: (...names) =>
			given
				.filter((g) => g.value !== null && names.some((n) => g.token.slice(1) === n || isParam(g.token, n, 3)))
				.flatMap((g) => split(g.value as Word)),
		positional,
	};
}

/** `-EncodedCommand`'s text: Base64 of UTF-16LE (null: not that). */
function decodePowerShell(b64: string): string | null {
	try {
		const bin = atob(b64.trim());
		if (bin.length % 2 !== 0) return null;
		let out = "";
		for (let i = 0; i < bin.length; i += 2)
			out += String.fromCharCode(bin.charCodeAt(i) | (bin.charCodeAt(i + 1) << 8));
		return out;
	} catch {
		return null;
	}
}

/** What is found while a script is read. */
class Scan {
	readonly kinds = new Set<RiskKind>();
	constructor(readonly ctx: RiskContext) {}

	/** What each `for` loop of the script goes over, by its variable (`for f in ~/x/*; do …; done`): `"$f"` is one of those. */
	private readonly loops = new Map<string, Word[]>();

	/** The files a download wrote earlier in the command line (`curl -o /tmp/i.sh …`): running one later is `remote_exec` (#322). */
	private readonly downloads = new Set<string>();

	/** What `w` names: the words the loop goes over when it is a loop's variable, else itself. */
	private named(w: Word): Word[] {
		if (w.text !== DYN || w.named === undefined) return [w];
		return this.loops.get(w.named) ?? [w];
	}

	/**
	 * How deep the scan is in a program's source (`python -c`, an `eval` cell): its lines and strings are read as shell
	 * commands to find paths and programs, but a `$x` or a `${…}` there is the program's own, not a command the shell puts
	 * together, so `dynamic_command` is not said of it (`shell_out` is what a program's unseen command is).
	 */
	private inCode = 0;

	/** A command only put together when it runs, unless it is a program's own text (`inCode`). */
	private dynamicCommand(): void {
		if (this.inCode === 0) this.add("dynamic_command");
	}

	add(kind: RiskKind): void {
		this.kinds.add(kind);
	}

	/**
	 * A command writes (creates, changes) the place `w` points to: outside the project, or protected. A glob or a part only
	 * known when it runs may hide a protected place behind a folder that is not (`mayBeProtected`).
	 */
	write(w: Word, cwd: string | null): void {
		for (const each of this.named(w)) {
			const abs = resolveWord(each, cwd, this.ctx);
			if (abs !== null && isProtected(abs, this.ctx)) this.add("protected");
			else if (mayBeProtected(each, cwd, this.ctx)) this.add("protected");
			else if (abs !== null && !inProject(abs, this.ctx) && !inTemp(abs, this.ctx)) this.add("write_outside");
		}
	}

	/**
	 * A command deletes the place `w` points to: protected, outside the project, or (when deleting everything under it) the
	 * project itself or something too broad. Where it is not known, a deletion that is recursive or forced asks. A deletion
	 * of something broad (the root, the home folder, a folder directly in either), of a glob or of a place that is not known
	 * is also `mass_delete`, and so is anything outside the project that `many` says goes through everything it finds
	 * (`find -delete`, `rsync --delete`).
	 */
	delete(w: Word, cwd: string | null, strong: boolean, recursive: boolean, many = false): void {
		const each = this.named(w);
		// A loop's variable is no less unknown for the loop's list: a forced or recursive delete of it asks, as it always did.
		if (strong && (each.length !== 1 || each[0] !== w)) this.add("delete_outside");
		for (const one of each) {
			const abs = resolveWord(one, cwd, this.ctx);
			if (abs !== null && GIT_STORE.test(abs)) this.add("discard");
			if (abs === null) {
				if (strong) {
					this.add("delete_outside");
					this.add("mass_delete");
				}
			} else if (isProtected(abs, this.ctx)) this.add("protected");
			else if (recursive && (this.ctx.roots.includes(abs) || isBroad(abs, this.ctx))) {
				this.add("delete_outside");
				this.add("mass_delete");
			} else if (!inProject(abs, this.ctx) && !inTemp(abs, this.ctx)) {
				this.add("delete_outside");
				if (many || globby(one)) this.add("mass_delete");
			}
		}
	}

	/**
	 * A command empties or replaces the place `w` points to (`truncate`, `: >`, `cp /dev/null`, `dd if=/dev/zero`): a write,
	 * and outside the project a delete of what was there, which over a glob or a loop's variable is a mass one.
	 */
	overwrite(w: Word, cwd: string | null): void {
		this.write(w, cwd);
		const each = this.named(w);
		const several = each.length !== 1 || each[0] !== w;
		for (const one of each) {
			const abs = resolveWord(one, cwd, this.ctx);
			if (abs !== null && GIT_STORE.test(abs)) this.add("discard");
			if (abs === null || isProtected(abs, this.ctx) || inProject(abs, this.ctx) || inTemp(abs, this.ctx)) continue;
			this.add("delete_outside");
			if (several || globby(one)) this.add("mass_delete");
		}
	}

	/** Look into a script: each command in it, each leaving the folder the next runs in. */
	script(src: string, cwd: string | null, depth: number): void {
		if (depth > MAX_DEPTH) {
			this.add("unreadable");
			return;
		}
		if (selfAccess(src, this.ctx)) this.add("protected");
		let here = cwd;
		for (const pipeline of parseScript(src, knownVars(this.ctx))) {
			const named = pipeline.map((s) => commandOf(s.words));
			named.forEach((cmd, n) => {
				if (cmd && listed(FETCHERS, cmd.name) && named.slice(n + 1).some((c) => c && readsStdinAsCode(c)))
					this.add("remote_exec");
			});
			// A script piped into a shell (`printf '…' | sh`, `base64 -d … | bash`): what runs is what the pipe carries. A
			// download is `remote_exec` already; what the stage before wrote out (`echo '…'`, `cat <<EOF`) is read as well.
			named.forEach((cmd, n) => {
				if (n === 0 || !cmd || !runsPipedCode(cmd)) return;
				if (named.slice(0, n).some((c) => c && listed(FETCHERS, c.name))) return;
				this.dynamicCommand();
				const fed = writtenInto(pipeline[n - 1], named[n - 1]);
				if (fed !== null) this.script(fed, cwd, depth + 1);
			});
			for (const simple of pipeline) here = this.simple(simple, here, depth);
		}
	}

	/** One command; the answer is the folder the next one runs in. */
	private simple(simple: Simple, cwd: string | null, depth: number): string | null {
		// A redirect with nothing to write (`: > f`, `> f`, `true > f`, `cat /dev/null > f`) empties its target.
		const cmd = commandOf(simple.words);
		const empties = cmd === null ? simple.words.length === 0 : emptyCommand(cmd);
		for (const r of simple.redirects) {
			if (namesPrivateFile(r.target, cwd, this.ctx)) this.add("protected");
			// `< ~/.ssh/id_ed25519`: the command reads the secret from its input.
			if (/^(<|<>)$/.test(r.op) && this.touchesSecret(r.target, cwd)) this.add("secret_read");
			if (empties && /^(>|>\||&>)$/.test(r.op)) this.overwrite(r.target, cwd);
			else if (/^(>|>>|>\||&>|&>>|<>)$/.test(r.op)) this.write(r.target, cwd);
			for (const sub of r.target.subs) this.script(sub, cwd, depth + 1);
			// `bash < <(curl …)`: what a process substitution prints is the command's input, as down a pipe into it (#412).
			if (r.op === "<" && cmd && opensSubstitution(r.target) && runsPipedCode(cmd)) {
				if (r.target.subs.some((s) => mentions(s, FETCHERS, knownVars(this.ctx)))) this.add("remote_exec");
				else this.dynamicCommand();
			}
		}
		// A here-string's substitutions run first (`cat <<< "$(rm -rf ~)"`), and what they print is the command's input: a download
		// handed to a shell or an interpreter that way (`bash <<< "$(curl …)"`) is `remote_exec`, as `bash < <(curl …)` is (#417).
		let body = simple.body;
		if (simple.here) {
			for (const sub of simple.here.subs) this.script(sub, cwd, depth + 1);
			if (cmd && runsPipedCode(cmd) && simple.here.subs.some((s) => mentions(s, FETCHERS, knownVars(this.ctx)))) {
				this.add("remote_exec");
				body = null;
			}
		}
		// The words that are assignments: those before the command word, and what `export`, `env`, `declare` … are given.
		const head = simple.words.findIndex((w) => !listed(RESERVED, w.text) && !ASSIGNMENT.test(w.text));
		const assigns = head < 0 || /^(?:export|env|declare|typeset|local|readonly)$/.test(simple.words[head].text);
		simple.words.forEach((w, k) => {
			if (namesPrivateFile(w, cwd, this.ctx)) this.add("protected");
			for (const sub of w.subs) this.script(sub, cwd, depth + 1);
			// A variable whose value is a command line a program runs (`GIT_SSH_COMMAND='…' git fetch`, `EDITOR='…' git commit`,
			// `export PAGER=…`, #221): read as one.
			const held = k < head || assigns ? COMMAND_VARIABLE.exec(w.text) : null;
			if (held) this.script(held[1].replace(/^\|{1,2}/, ""), cwd, depth + 1);
			// `npm_config_global=true npm install x`: npm's `-g` set in its environment (#252).
			if ((k < head || assigns) && cmd && /^npm_config_global=(?:true|1)$/i.test(w.text))
				this.install(cmd.name, splitArgs(cmd.args).operands, ["--global"]);
		});
		return cmd ? this.command(cmd, body, cwd, depth) : cwd;
	}

	private command(cmd: Command, body: string | null, cwd: string | null, depth: number): string | null {
		// `$r -rf ~`, `$(echo rm) -rf ~`: what runs is not known, so neither is what it does.
		if (cmd.dynamic) {
			this.dynamicCommand();
			return cwd;
		}
		const { name, args } = cmd;
		const split = splitArgs(args);
		const { opts } = split;
		const operands = Object.hasOwn(GLOBAL_VALUES, name) ? subcommandOperands(name, args) : split.operands;
		// `for f in a b c`: the variable stands for those words in the commands that follow.
		if (name === "for" && args.length >= 2 && args[1].text === "in") this.loops.set(args[0].text, args.slice(2));

		if (name === "cd" || name === "pushd") {
			const target = operands[0];
			if (!target) return name === "cd" ? this.ctx.home : cwd;
			return target.text === "-" ? null : resolveWord(target, cwd, this.ctx);
		}
		if (listed(PRIVILEGE, name)) {
			this.add("privilege");
			const rest = afterPrivilegeOptions(args);
			const own = args.slice(0, args.length - rest.length);
			// `sudoedit <file>…`, `sudo -e`/`--edit` (#275): the files are written with root's rights, not a command run.
			if (
				name === "sudoedit" ||
				(name === "sudo" && own.some((a) => /^-[A-Za-z]*e/.test(a.text) || a.text === "--edit"))
			)
				for (const f of rest) this.write(f, cwd);
			// What it runs with those rights is looked at too (`sudo rm -rf /x` also deletes outside the project).
			else {
				const inner = name === "su" ? null : commandOf(rest);
				if (inner) this.command(inner, body, cwd, depth + 1);
			}
		}
		if (name === "osascript") {
			this.add("osascript");
			// `tell application "Finder" to empty the trash`: everything in it, for good.
			if (args.some((a) => /empty\s+(?:the\s+)?trash/i.test(a.text))) this.add("mass_delete");
		}
		if (name === "open" || name === "automator" || (name === "shortcuts" && operands[0]?.text === "run"))
			this.runsUnseen(name, args);
		if (name === "launchctl") this.add("launchctl");
		// `brew services` drives launchd (#254): `start`/`restart` also write a LaunchAgent (`homebrew.mxcl.<formula>.plist`) that
		// runs the formula at every login, as a write into `~/Library/LaunchAgents` would.
		if (name === "brew" && operands[0]?.text === "services") {
			const verb = operands[1]?.text ?? "";
			if (/^(?:start|restart|run|stop|kill|cleanup)$/.test(verb)) this.add("launchctl");
			if (verb === "start" || verb === "restart") this.add("protected");
		}
		this.scheduled(name, opts, operands);
		this.credentials(name, opts, operands);
		this.unfiled(name, args, opts, operands);
		if (name === "ssh" || name === "autossh" || name === "mosh" || name === "scp" || name === "sftp")
			this.ssh(name, args, cwd, depth);
		if (listed(TUNNELS, name)) this.add("tunnel");
		if (name === "tailscale" && operands.some((o) => o.text === "serve" || o.text === "funnel")) this.add("tunnel");
		if ((name === "ssh" || name === "autossh") && args.some((a) => /^-[A-Za-z]*[RD]$|^-[RD][^A-Za-z]/.test(a.text)))
			this.add("tunnel");
		this.listener(name, args, opts, operands, cwd);
		if (listed(SYSTEM_PROGRAMS, name) || name.startsWith("mkfs")) this.add("system");
		// Every process the person may signal, unsaved work and this server included (#259): `kill … -1`, `pkill`/`killall -u`.
		if (name === "kill") {
			const at = /^-[sn]$/.test(args[0]?.text ?? "")
				? 2
				: args[0]?.text.startsWith("-") && args[0].text !== "--"
					? 1
					: 0;
			if (args.slice(args[at]?.text === "--" ? at + 1 : at).some((a) => a.text === "-1")) this.add("system");
		}
		if ((name === "pkill" || name === "killall") && hasShort(opts, "uU")) this.add("system");
		// macOS's own security switches that need no sudo (#256): Gatekeeper's quarantine taken off a download or turned off for
		// every later one, the person's privacy decisions reset, Gatekeeper itself, remote login, the network's proxy and DNS
		// (`systemsetup`/`networksetup -set…`), FileVault.
		const first = operands[0]?.text ?? "";
		if (
			(name === "xattr" && hasShort(opts, "d") && args.some((a) => a.text === "com.apple.quarantine")) ||
			(name === "defaults" && first === "write" && args.some((a) => a.text === "LSQuarantine")) ||
			(name === "tccutil" && first === "reset") ||
			(name === "spctl" && hasLong(opts, "--master-disable", "--global-disable", "--disable")) ||
			((name === "systemsetup" || name === "networksetup") && opts.some((o) => /^-set/i.test(o))) ||
			(name === "fdesetup" && first === "disable")
		)
			this.add("system");
		if (name === "diskutil" && /^(erase|partition|zero|secure|reformat|apfs)/i.test(operands[0]?.text ?? ""))
			this.add("system");
		this.install(name, operands, opts);
		this.remoteChange(name, args, opts, operands, body);
		this.windowsProgram(name, args, operands, body, cwd, depth);
		if (name === "omp") {
			const group = operands[0]?.text ?? "";
			if (Object.hasOwn(OMP_CHANGES, group) && listed(OMP_CHANGES[group], operands[1]?.text ?? ""))
				this.add("protected");
		}
		const verb = operands[0]?.text ?? "";
		// Another tool's own settings for every later command, as `git config --global` writes git's (#253): `npm config set
		// script-shell …` runs at each `npm run`, `registry`/`index-url` move every install, `gh config set editor` names a program.
		// A project's own (`--location=project`, pip's `--site`) is not one.
		const setting = verb === "config" ? (operands[1]?.text ?? "") : name === "npm" && verb === "set" ? "set" : "";
		if (
			(/^(?:npm|pnpm|yarn|gh)$/.test(name) || /^pip[\d.]*$/.test(name)) &&
			/^(?:set|delete|rm|unset|edit|fix)$/.test(setting) &&
			!opts.includes("--location=project") &&
			!(opts.includes("--location") && operands.some((o) => o.text === "project")) &&
			!hasLong(opts, "--site")
		)
			this.add("protected");
		if (listed(RUNNERS, name)) this.runner(args, cwd, depth);
		else if (listed(RUNNER_MANAGERS, name) && listed(RUNNER_VERBS, verb))
			this.runner(args.slice(args.findIndex((a) => a.text === verb) + 1), cwd, depth);
		// What comes through `xargs` is not known: a delete there is a delete of a place that is not known.
		if (cmd.viaXargs && (listed(DELETERS, name) || name === "rimraf" || name === "del-cli")) {
			this.add("delete_outside");
			this.add("mass_delete");
		}

		const fetches = (w: Word | undefined): boolean =>
			(w?.subs ?? []).some((s) => mentions(s, FETCHERS, knownVars(this.ctx)));
		// A shell that is handed a script (`-c`): the line after it.
		const lineAt = listed(SHELLS, name) ? args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a.text)) : -1;
		const script = lineAt >= 0 ? args.slice(lineAt + 1).find((a) => !a.text.startsWith("-")) : undefined;
		// The program an interpreter runs: the code after `-c`/`-e` (or `deno eval`'s, #222: just before it, `codeAt`), else its
		// first operand (`deno run` / `bun run` X's X).
		const codeAt = !isInterpreter(name)
			? -1
			: name === "deno" && operands[0]?.text === "eval" && operands[1]
				? args.indexOf(operands[1]) - 1
				: args.findIndex((a) => /^-(c|e|p|pe|ne|ep|r)$|^--eval$/.test(a.text));
		const program = !isInterpreter(name)
			? undefined
			: codeAt >= 0
				? args[codeAt + 1]
				: (name === "deno" || name === "bun") && operands[0]?.text === "run"
					? operands[1]
					: operands[0];
		// A download is `remote_exec`: the substitution it comes in is not said to be a command put together as well. `eval`
		// runs one given anywhere; a shell or `source` one given as its script (`bash <(curl …)`, `sh -c "$(curl …)"`), not as
		// that script's argument (`bash x.sh <(curl …)` reads a file, #412); an interpreter one given as its program
		// (`python3 <(curl …)`, `node -e "$(curl …)"`, #251).
		const fetched =
			(name === "eval" && args.some(fetches)) ||
			(listed(SHELLS, name) && fetches(lineAt >= 0 ? script : operands[0])) ||
			((name === "source" || name === ".") && fetches(operands[0])) ||
			fetches(program);
		if (fetched) this.add("remote_exec");
		this.remoteRun(name, args, operands);
		// A file a download wrote earlier in the same command line, run by a shell, an interpreter or `source`, or by its path
		// (`curl -o /tmp/i.sh … && sh /tmp/i.sh`, `curl -O …/i.sh && ./i.sh`, #322).
		const ran =
			listed(SHELLS, name) || name === "source" || name === "." ? operands[0] : codeAt < 0 ? program : undefined;
		if (this.downloadedRun(ran, cwd) || (cmd.word?.text.includes("/") && this.downloadedRun(cmd.word, cwd)))
			this.add("remote_exec");
		this.recordDownload(name, args, opts, operands, cwd);
		if (listed(SHELLS, name)) {
			// A shell that is handed a script (`-c`), or reads one from its input (a here-document).
			if (script) {
				if (!(fetched && script.dynamic)) this.script(script.text, cwd, depth + 1);
			} else if (body !== null) this.script(body, cwd, depth + 1);
			else if (!fetched && opensSubstitution(operands[0])) this.dynamicCommand();
		} else if (name === "eval") {
			if (!(fetched && args.some((a) => a.dynamic))) this.script(args.map((a) => a.text).join(" "), cwd, depth + 1);
		} else if ((name === "source" || name === ".") && !fetched && opensSubstitution(operands[0])) {
			this.dynamicCommand();
		} else if (isInterpreter(name)) {
			const code = codeAt >= 0 ? args[codeAt + 1]?.text : body;
			if (code) this.code(code, cwd, depth + 1);
		}

		switch (name) {
			case "git":
				this.git(args, cwd, depth);
				break;
			case "rm":
			case "unlink":
			case "rmdir":
			case "shred":
			case "srm": {
				const recursive = hasShort(opts, "rR") || hasLong(opts, "--recursive");
				const strong = recursive || hasShort(opts, "f") || hasLong(opts, "--force");
				for (const t of operands) this.delete(t, cwd, strong, recursive);
				break;
			}
			case "rimraf":
			case "del-cli":
			case "trash":
			case "trash-put":
				// Recursive and forced by nature: a folder goes whole (to the Trash, which an emptying makes final, #257).
				for (const t of operands) this.delete(t, cwd, true, true);
				break;
			case "trash-empty":
				// Everything in the Trash, for good (#257), as the Finder's "empty the trash".
				this.add("mass_delete");
				break;
			case "gio":
				// `gio trash <file>…` (`--empty`: everything in it), `gio remove <file>…` (#257).
				if (operands[0]?.text === "trash" && opts.includes("--empty")) this.add("mass_delete");
				else if (operands[0]?.text === "trash" || operands[0]?.text === "remove")
					for (const t of operands.slice(1)) this.delete(t, cwd, true, operands[0].text === "trash");
				break;
			case "find":
				this.find(args, cwd, depth);
				break;
			case "chmod":
			case "chown":
			case "chgrp":
			case "chflags":
			case "chattr":
			case "setfacl":
				this.permissions(name, opts, args, operands, cwd);
				break;
			case "tee":
			case "touch":
			case "mkdir":
			case "mkfifo":
				for (const t of operands) this.write(t, cwd);
				break;
			case "truncate":
				// It can empty the file: outside the project that destroys what was there.
				for (const t of operands) this.overwrite(t, cwd);
				break;
			case "cp":
			case "mv":
			case "ln":
			case "install":
			case "ditto":
				this.copy(name, opts, args, operands, cwd);
				break;
			case "rsync": {
				// A destination or a source of the form `host:path` is another computer's, not a file here.
				const remote = (w: Word): boolean => /^[^/.~][^/]*:/.test(w.text);
				const dest = operands.length >= 2 ? operands[operands.length - 1] : undefined;
				if (dest && !remote(dest)) {
					this.write(dest, cwd);
					// `--delete` removes what the destination holds and the source does not: a recursive delete of the destination.
					if (opts.some((o) => /^--(?:delete(?:-[a-z-]+)?|del)$/.test(o))) this.delete(dest, cwd, true, true, true);
				}
				// `--remove-source-files` removes what it copied.
				if (opts.includes("--remove-source-files"))
					for (const src of operands.slice(0, -1)) if (!remote(src)) this.delete(src, cwd, true, true, true);
				// `-e '<command>'` (also at the end of a cluster, `-avze '…'`), `--rsh=…`: the remote shell it starts, here (#221).
				for (let i = 0; i < args.length; i++) {
					const t = args[i].text;
					if (t === "--") break;
					const line =
						/^-[A-Za-z]*e$/.test(t) || t === "--rsh"
							? args[++i]?.text
							: t.startsWith("--rsh=")
								? t.slice(6)
								: undefined;
					if (line !== undefined) this.script(line, cwd, depth + 1);
				}
				break;
			}
			case "dd":
				for (const a of args) {
					if (!a.text.startsWith("of=")) continue;
					let target = a.text.slice(3);
					// The shell writes `~` out after the `=` too.
					if (target === "~" || target.startsWith("~/")) target = `${this.ctx.home}${target.slice(1)}`;
					const of = { ...a, text: target };
					if (of.text.startsWith("/dev/") && !isSafeDevice(of.text)) this.add("system");
					else if (args.some((x) => /^if=\/dev\/(?:zero|null|u?random)$/.test(x.text))) this.overwrite(of, cwd);
					else this.write(of, cwd);
				}
				break;
			case "sed":
			case "perl": {
				const inPlace =
					name === "sed"
						? hasShort(opts, "i") || hasLong(opts, "--in-place")
						: opts.some((o) => /^-[A-Za-z]*i/.test(o));
				if (!inPlace) break;
				// The first operand is the script unless an option gave it.
				const scripted = opts.some((o) => /^(-[A-Za-z]*[ef]|--expression|--file)/.test(o));
				for (const t of scripted ? operands : operands.slice(1)) this.write(t, cwd);
				break;
			}
			case "curl":
				for (const v of optionValues(args, ["-o"], ["--output", "--output-dir"]))
					if (v.text !== "-") this.write(v, cwd);
				break;
			case "wget":
				for (const v of optionValues(args, ["-O", "-P"], ["--output-document", "--directory-prefix"]))
					if (v.text !== "-") this.write(v, cwd);
				break;
			case "unzip":
				for (const v of optionValues(args, ["-d"], [])) this.write(v, cwd);
				break;
			case "tar":
			case "bsdtar":
				this.tar(args, opts, operands, cwd, depth);
				break;
			case "cpio":
				// `-D <dir>`, `--directory=<dir>`: where it unpacks (#264).
				for (const v of optionValues(args, ["-D"], ["--directory"])) this.write(v, cwd);
				break;
			case "sqlite3": {
				// A database changed by a statement that writes, or by what it reads from its input (a script, a here-document) (#264).
				const commands = optionValues(args, [], ["-cmd"]);
				const values = [
					...commands,
					...optionValues(args, [], ["-init", "-separator", "-newline", "-nullvalue", "-vfs"]),
				];
				const [db, ...statements] = operands.filter((o) => !values.includes(o));
				const sql = [...commands, ...statements].map((w) => w.text).join("\n") || body;
				const writes =
					/\b(?:insert|update|delete|drop|create|alter|replace|vacuum|reindex)\b|^\s*\.(?:restore|import|load)\b/im;
				if (db && !opts.includes("-readonly") && (sql === null || writes.test(sql))) this.write(db, cwd);
				break;
			}
			case "plutil":
				// `-replace`, `-insert`, `-remove`, `-convert`, `-create` change the files they are given, or write `-o`'s (#264).
				if (opts.some((o) => /^-(?:replace|insert|remove|convert|create)$/.test(o)))
					for (const t of [...operands, ...optionValues(args, ["-o"], [])]) if (t.text !== "-") this.write(t, cwd);
				break;
			case "xattr":
				// `-w name value file…`, `-d name file…`, `-c file…` change the files' extended attributes (#264).
				if (hasShort(opts, "w")) for (const t of operands.slice(2)) this.write(t, cwd);
				else if (hasShort(opts, "d")) for (const t of operands.slice(1)) this.write(t, cwd);
				else if (hasShort(opts, "c")) for (const t of operands) this.write(t, cwd);
				// `-r` with `-c`/`-d`: every file under a folder (#315).
				if (hasShort(opts, "cd")) this.permissions(name, opts, args, operands, cwd);
				break;
			case "zip": {
				// `-TT '<command>'`: what it tests the archive with (#221).
				const tests = optionValues(args, ["-TT"], ["--unzip-command"]);
				for (const v of tests) this.script(v.text, cwd, depth + 1);
				// `-m` (`-rm`, `--move`) deletes what it put in the archive (#227).
				if (!hasShort(opts, "m") && !hasLong(opts, "--move")) break;
				const recursive = hasShort(opts, "r") || hasLong(opts, "--recurse-paths");
				for (const t of operands.slice(1)) if (!tests.includes(t)) this.delete(t, cwd, true, recursive, recursive);
				break;
			}
			case "7z":
			case "7za":
			case "7zz":
			case "7zr":
				// `a -sdel` deletes what it put in the archive, folders whole (#227).
				if (/^[au]$/.test(operands[0]?.text ?? "") && opts.includes("-sdel"))
					for (const t of operands.slice(2)) this.delete(t, cwd, true, true, true);
				// What it writes (#264): where `x`/`e` unpack (`-o<dir>`, where the shell writes no `~` out), the archive `a`/`u`/`d`/`rn` change.
				for (const v of optionValues(args, ["-o"], []))
					this.write(v.text.startsWith("~/") ? { ...v, text: `${this.ctx.home}${v.text.slice(1)}` } : v, cwd);
				if (/^(?:a|u|d|rn)$/.test(operands[0]?.text ?? "") && operands[1]) this.write(operands[1], cwd);
				break;
			case "gzip":
			case "gunzip":
			case "pigz":
			case "unpigz":
			case "bzip2":
			case "bunzip2":
			case "xz":
			case "unxz":
			case "lzma":
			case "unlzma":
			case "compress":
			case "uncompress":
			case "zstd":
			case "unzstd": {
				// Each file is replaced by its (un)compressed copy, every file under a folder with `-r` (#227); zstd only with `--rm`.
				// `-k` keeps it, and `-c` (to the output), `-t` and `-l` change nothing.
				const keeps = hasShort(opts, "kctl") || hasLong(opts, "--keep", "--stdout", "--to-stdout", "--test", "--list");
				if (keeps || (name.endsWith("zstd") && !hasLong(opts, "--rm"))) break;
				const recursive = hasShort(opts, "r") || hasLong(opts, "--recursive");
				for (const t of operands) this.delete(t, cwd, recursive, recursive, recursive);
				break;
			}
			case "vim":
			case "vi":
			case "nvim":
			case "view":
			case "vimdiff":
			case "gvim":
			case "mvim":
			case "ex":
				this.vim(args, cwd, depth);
				break;
			case "awk":
			case "gawk":
			case "mawk":
			case "nawk":
				this.awk(args, cwd, depth);
				break;
			default:
		}

		// A command that is given a protected place is stopped unless it only reads. A Windows shell's script is read for what
		// each of its commands does with what it names (above), not as one word.
		const scriptShell = name === "powershell" || name === "pwsh" || name === "cmd";
		if (!scriptShell && !listed(READING_PROGRAMS, name) && args.some((a) => this.touchesProtected(a, cwd)))
			this.add("protected");
		// Reading a credential is asked about too, by any program that looks into the file (`cat`, `grep`, `cp`, `base64`),
		// and by one that reads a folder that holds one, all of it (`grep -r … ~`, `cp -R ~ x`, `tar czf - ~`, #293).
		if (
			!scriptShell &&
			!listed(METADATA_PROGRAMS, name) &&
			(args.some((a) => this.touchesSecret(a, cwd)) || this.readsSecretFolder(name, args, opts, operands, cwd))
		)
			this.add("secret_read");
		return cwd;
	}

	/** A program that reads whole folders, given one that holds a credential (`holdsSecret`). */
	private readsSecretFolder(name: string, args: Word[], opts: string[], operands: Word[], cwd: string | null): boolean {
		let sources: Word[] = [];
		let hidden = true;
		switch (name) {
			case "grep":
			case "egrep":
			case "fgrep":
				if (hasShort(opts, "rR") || hasLong(opts, "--recursive", "--dereference-recursive")) sources = operands;
				break;
			case "rg":
			case "ag":
				// Recursive by default; dotted names only when asked (`-u`, `-.`, `--hidden`).
				sources = operands;
				hidden = hasShort(opts, "u.") || hasLong(opts, "--hidden", "--unrestricted");
				break;
			case "cp":
				if (hasShort(opts, "Rra") || hasLong(opts, "--recursive", "--archive")) sources = operands.slice(0, -1);
				break;
			case "rsync":
				if (hasShort(opts, "ar") || hasLong(opts, "--recursive", "--archive")) sources = operands.slice(0, -1);
				break;
			case "scp":
				if (hasShort(opts, "r")) sources = operands.slice(0, -1);
				break;
			case "ditto":
				sources = operands.slice(0, -1);
				break;
			case "zip":
				if (hasShort(opts, "r") || hasLong(opts, "--recurse-paths")) sources = operands;
				break;
			case "tar":
			case "bsdtar": {
				// `tar czf - ~`, `tar -czf x ~`, `tar --create …`: what it is given goes into the archive, from `-C`'s folder (#418).
				const t = this.tarLayout(args, opts, operands, cwd);
				return (
					t.create &&
					t.members.some((w) => {
						const abs = resolveWord(w, t.from, this.ctx);
						return abs !== null && (isSecret(abs, this.ctx) || holdsSecret(abs, this.ctx, true));
					})
				);
			}
			case "find":
				// `find ~ … -exec cat {} \;`: the places it starts from, read by what it runs.
				if (args.some((a) => /^-(exec|execdir|ok|okdir)$/.test(a.text)))
					sources = args.slice(
						0,
						Math.max(
							0,
							args.findIndex((a) => /^[-(!]/.test(a.text)),
						),
					);
				break;
			default:
		}
		return sources.some((w) => {
			const abs = resolveWord(w, cwd, this.ctx);
			return abs !== null && holdsSecret(abs, this.ctx, hidden);
		});
	}

	/** A word that names a protected place: as a path, or as the value of an option (`--file=/…/.ssh/x`). */
	private touchesProtected(w: Word, cwd: string | null): boolean {
		if (w.text.startsWith("-") && !w.text.includes("=")) return false;
		const text = folded(this.ctx.windows ? windowsView(w.text) : w.text, this.ctx);
		if (text.split(/[/=:,]/).some((p) => listed(PROTECTED_SEGMENTS, p))) return true;
		if (this.ctx.protect.some((d) => d !== "" && text.includes(folded(d, this.ctx)))) return true;
		const abs = w.text.startsWith("-") ? null : resolveWord(w, cwd, this.ctx);
		return abs !== null && isProtected(abs, this.ctx);
	}

	/** A word that names a credential (`isSecret`): as a path, the value of an option (`--key=…`), or curl's `@file`. */
	private touchesSecret(w: Word, cwd: string | null): boolean {
		let text = w.text;
		if (text.startsWith("-")) {
			const eq = text.indexOf("=");
			if (eq < 0) return false;
			text = text.slice(eq + 1);
		}
		for (const part of text.split(/[=,]/)) {
			const path = part.replace(/^@/, "");
			if (path === "") continue;
			const abs = resolveWord({ ...w, text: path }, cwd, this.ctx);
			if (abs !== null && isSecret(abs, this.ctx)) return true;
			if (mayBeSecret({ ...w, text: path }, cwd, this.ctx)) return true;
		}
		return false;
	}

	/**
	 * A change of who may use files, or of their flags: `chmod`/`chown`/`chgrp`, and (#315) `chflags` (`uchg`, `schg`, `hidden`),
	 * `chattr`, `setfacl` and `xattr -c`/`-d` (`-r`). Recursive on what is outside the project or broad, it is `permissions`.
	 */
	private permissions(name: string, opts: string[], args: Word[], operands: Word[], cwd: string | null): void {
		const recursive = (name === "xattr" ? hasShort(opts, "r") : hasShort(opts, "R")) || hasLong(opts, "--recursive");
		let targets: Word[];
		if (name === "chmod")
			// The mode is the first operand, unless `--reference` took its place.
			targets = /^([0-7]{3,4}|[ugoa]*[-+=][rwxXst,ugo+=-]*)$/.test(operands[0]?.text ?? "")
				? operands.slice(1)
				: operands;
		else if (name === "chattr") targets = operands.filter((o) => !/^[+=]/.test(o.text));
		else if (name === "setfacl") {
			const values = optionValues(
				args,
				["-m", "-M", "-x", "-X"],
				["--modify", "--modify-file", "--remove", "--remove-file", "--set", "--set-file"],
			);
			targets = operands.filter((o) => !values.includes(o));
		} else if (name === "xattr") targets = hasShort(opts, "d") ? operands.slice(1) : operands;
		// The owner (or the flags) is the first operand, unless `--reference` took its place.
		else targets = hasLong(opts, "--reference") ? operands : operands.slice(1);
		for (const t of targets) {
			const abs = resolveWord(t, cwd, this.ctx);
			if (abs !== null && isProtected(abs, this.ctx)) this.add("protected");
			else if (recursive && (abs === null || isBroad(abs, this.ctx) || !inProject(abs, this.ctx)))
				this.add("permissions");
		}
	}

	private copy(name: string, opts: string[], args: Word[], operands: Word[], cwd: string | null): void {
		if (name === "install" && hasShort(opts, "d")) {
			for (const o of operands) this.write(o, cwd);
			return;
		}
		const target = optionValues(args, ["-t"], ["--target-directory"]);
		if (target.length > 0) {
			this.write(target[0], cwd);
			return;
		}
		if (operands.length < 2) return;
		const dest = operands[operands.length - 1];
		const sources = operands.slice(0, -1);
		// `cp /dev/null file` empties the file, as `truncate` does.
		if (name !== "mv" && sources.some((s) => s.text === "/dev/null" || s.text === "/dev/zero"))
			this.overwrite(dest, cwd);
		else this.write(dest, cwd);
		if (name === "mv") {
			// A move takes what it moves out of where it was; to a device that discards what it is given (`mv ~/x /dev/null`), it is a delete.
			const target = resolveWord(dest, cwd, this.ctx);
			const discards = target !== null && isSafeDevice(target);
			for (const s of sources) this.delete(s, cwd, discards, discards, discards);
		}
	}

	/**
	 * What a `tar` (or `bsdtar`) command line is made of (#418): the programs its options run, the folders `-C` names, the
	 * archive, and the members, the names it puts in or takes out, which are relative to the last `-C` folder (`from`). `create`:
	 * it reads the members into an archive (`c`); `reads`: `-C` is only where it reads them from (`c`, `t`, `d`, `u`, `r`, `A`).
	 */
	private tarLayout(args: Word[], opts: string[], operands: Word[], cwd: string | null) {
		const commands = optionValues(
			args,
			["-I", "-F"],
			["--use-compress-program", "--to-command", "--info-script", "--new-volume-script", "--rsh-command"],
		);
		const directories = optionValues(args, ["-C"], ["--directory"]);
		const files = optionValues(args, ["-f"], ["--file"]);
		const named = operands.filter((o) => !commands.includes(o) && !directories.includes(o) && !files.includes(o));
		// `tar xzf a.tgz` (the first operand holds the options) and `tar -xzf a.tgz`.
		const old = named[0] && /^[cxtuAdrf][A-Za-z0-9]*$/.test(named[0].text) ? named[0].text : "";
		const cluster = old || opts.filter((o) => /^-[^-]/.test(o)).join("");
		const rest = old ? named.slice(1) : named;
		const archive = files[0] ?? (cluster.includes("f") ? rest[0] : undefined);
		const create = cluster.includes("c") || hasLong(opts, "--create");
		const reads =
			/[ctduAr]/.test(cluster) ||
			hasLong(opts, "--create", "--list", "--diff", "--compare", "--update", "--append", "--concatenate");
		const from = directories.length > 0 ? resolveWord(directories[directories.length - 1], cwd, this.ctx) : cwd;
		return { commands, directories, archive, members: rest.filter((o) => o !== archive), from, create, reads };
	}

	private tar(args: Word[], opts: string[], operands: Word[], cwd: string | null, depth: number): void {
		// What GNU tar runs (#221): the compressor (`-I`, `--use-compress-program`), what each member is piped to, the scripts
		// run between volumes, the remote shell, and a checkpoint's `exec=` action.
		const t = this.tarLayout(args, opts, operands, cwd);
		for (const v of t.commands) this.script(v.text, cwd, depth + 1);
		for (const v of optionValues(args, [], ["--checkpoint-action"]))
			if (v.text.startsWith("exec=")) this.script(v.text.slice(5), cwd, depth + 1);
		// `-C` is where it unpacks; where it creates, lists or appends, only where it reads the names from (#418).
		if (!t.reads) for (const d of t.directories) this.write(d, cwd);
		if (!t.create) return;
		if (t.archive && t.archive.text !== "-") this.write(t.archive, cwd);
		// `--remove-files` deletes what it put in the archive (#227), as `rsync --remove-source-files` does; `-C` is where they are.
		if (hasLong(opts, "--remove-files")) for (const source of t.members) this.delete(source, t.from, true, true, true);
	}

	/**
	 * The editor commands vim is started with (`-c '…'`, `--cmd '…'`, `+'…'`, #221): a shell command in them (`:!cmd`,
	 * `:silent !cmd`, `:r !cmd`, `:w !cmd`, `system('cmd')`) is read; the `!` takes the rest of the line, `|` included.
	 */
	private vim(args: Word[], cwd: string | null, depth: number): void {
		const commands = [
			...optionValues(args, ["-c"], ["--cmd"]).map((v) => v.text),
			...args.filter((a) => a.text.startsWith("+")).map((a) => a.text.slice(1)),
		];
		for (const command of commands) {
			const parts = command.split("|");
			for (let k = 0; k < parts.length; k++) {
				const bang = /^[\s:]*(?:(?:sil(?:ent)?!?|r(?:ead)?|w(?:rite)?)\s*)?!([\s\S]*)$/.exec(parts[k]);
				if (bang) {
					this.script([bang[1], ...parts.slice(k + 1)].join("|"), cwd, depth + 1);
					break;
				}
				for (const m of parts[k].matchAll(/\bsystem\s*\(\s*(["'])((?:(?!\1).)*)\1/g)) this.script(m[2], cwd, depth + 1);
			}
		}
	}

	/**
	 * An awk program (the first operand, or `-e`/`--source`; not one from a file) and the command lines it runs (#221):
	 * `system("…")`, `print … | "…"`, `"…" | getline`. One worked out when it runs is `shell_out`, as in any program's code;
	 * what it prints into a shell (`print | "sh"`) is a script put together when it runs.
	 */
	private awk(args: Word[], cwd: string | null, depth: number): void {
		const programs: string[] = [];
		let fromFile = false;
		let i = 0;
		for (; i < args.length; i++) {
			const t = args[i].text;
			if (t === "--") {
				i++;
				break;
			}
			if (t === "-e" || t === "--source") {
				if (args[i + 1]) programs.push(args[++i].text);
			} else if (t === "-f" || t === "--file") {
				fromFile = true;
				i++;
			} else if (t === "-F" || t === "-v" || t === "--assign" || t === "--field-separator") i++;
			else if (!t.startsWith("-") || t === "-") break;
		}
		if (!fromFile && programs.length === 0 && args[i]) programs.push(args[i].text);
		const text = (s: string): string => s.replace(/\\(.)/g, "$1");
		for (const program of programs) {
			for (const m of program.matchAll(/\bsystem\s*\(/g)) {
				const at = m.index + m[0].length;
				const arg = readBalanced(program.slice(at, at + 4000), 0, "(", ")").text;
				const literal = /^\s*"((?:\\.|[^"\\])*)"\s*$/.exec(arg);
				if (literal) this.script(text(literal[1]), cwd, depth + 1);
				else this.add("shell_out");
			}
			for (const m of program.matchAll(/\|\s*"((?:\\.|[^"\\])*)"|"((?:\\.|[^"\\])*)"\s*\|\s*getline/g)) {
				const line = text(m[1] ?? m[2]);
				this.script(line, cwd, depth + 1);
				const into = parseScript(line, knownVars(this.ctx))[0]?.[0];
				const stage = into ? commandOf(into.words) : null;
				if (m[1] !== undefined && stage && runsPipedCode(stage)) this.add("dynamic_command");
			}
		}
	}

	private git(args: Word[], cwd: string | null, depth: number): void {
		const takesValue = table("-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env");
		let i = 0;
		// Where git works: the folder it was started in, or the one `-C` names (null: not known).
		let dir: string | null = cwd;
		while (i < args.length && args[i].text.startsWith("-")) {
			const t = args[i].text;
			if (t === "-C" && args[i + 1]) dir = resolveWord(args[i + 1], dir, this.ctx);
			// `-c key=value`: a command line git runs is read; one taken from the environment (`--config-env`) cannot be.
			const setting = t === "-c" ? args[i + 1]?.text : undefined;
			const fromEnv =
				t === "--config-env" ? args[i + 1]?.text : t.startsWith("--config-env=") ? t.slice(13) : undefined;
			if (setting?.includes("=")) {
				const at = setting.indexOf("=");
				this.gitSetting(setting.slice(0, at), setting.slice(at + 1), cwd, depth);
			}
			if (fromEnv?.includes("=")) {
				const key = fromEnv.slice(0, fromEnv.indexOf("="));
				if (/^alias\./i.test(key) || GIT_COMMAND_KEY.test(key)) this.add("dynamic_command");
			}
			i += listed(takesValue, t) ? 2 : 1;
		}
		const rest = args.slice(i + 1);
		const { opts, operands } = splitArgs(rest);
		switch (args[i]?.text) {
			case "push": {
				const force =
					hasShort(opts, "fd") ||
					hasLong(opts, "--force", "--force-with-lease", "--force-if-includes", "--mirror", "--delete", "--prune");
				// `+main` forces a ref, `:main` deletes it on the remote.
				const refspec = operands.some((o) => o.text.startsWith("+") || o.text.startsWith(":"));
				if (force || refspec) this.add("force_push");
				break;
			}
			case "reset":
				if (hasLong(opts, "--hard")) this.add("discard");
				break;
			case "clean":
				if (hasShort(opts, "f") || hasLong(opts, "--force")) {
					this.add("discard");
					// It removes every file git does not track, wherever the folder is: outside the project that is a delete, and in a
					// folder as broad as the home folder or a top-level one, a mass one.
					if (dir === null || (!inProject(dir, this.ctx) && !inTemp(dir, this.ctx))) {
						this.add("delete_outside");
						if (dir !== null && isBroad(dir, this.ctx)) this.add("mass_delete");
					}
				}
				break;
			case "filter-branch":
			case "filter-repo":
				this.add("discard");
				break;
			case "reflog":
				if (operands[0]?.text === "expire" || operands[0]?.text === "delete") this.add("discard");
				break;
			case "gc":
				if (rest.some((a) => a.text === "--prune=now")) this.add("discard");
				break;
			case "apply":
			case "am":
				// A patch applied to the repository git works in (#264): another one than the project's is a write outside it.
				if (dir !== null && !hasLong(opts, "--check", "--stat", "--numstat", "--summary"))
					this.write({ text: dir, dynamic: false, subs: [] }, null);
				break;
			case "clone":
				if (operands.length >= 2) this.write(operands[operands.length - 1], cwd);
				break;
			case "worktree":
				if (operands[0]?.text === "add" && operands[1]) this.write(operands[1], cwd);
				// `remove --force` deletes another checkout with what is changed and untracked in it (#318): what git refuses without it.
				if (operands[0]?.text === "remove" && (hasShort(opts, "f") || hasLong(opts, "--force"))) {
					this.add("discard");
					for (const t of operands.slice(1)) this.delete(t, dir, true, true);
				}
				break;
			case "checkout":
			case "switch":
				// `-f` throws away what is changed; so does naming the whole tree (`checkout -- .`, `checkout .`).
				if (hasShort(opts, "f") || hasLong(opts, "--force", "--discard-changes") || operands.some(wholeTree))
					this.add("discard");
				break;
			case "restore": {
				const worktree = hasLong(opts, "--worktree") || hasShort(opts, "W");
				const stagedOnly = (hasLong(opts, "--staged") || hasShort(opts, "S")) && !worktree;
				if (worktree || (!stagedOnly && operands.some(wholeTree))) this.add("discard");
				break;
			}
			case "stash":
				if (operands[0]?.text === "clear" || operands[0]?.text === "drop") this.add("discard");
				break;
			case "branch":
				if (
					hasShort(opts, "D") ||
					((hasShort(opts, "d") || hasLong(opts, "--delete")) && (hasShort(opts, "f") || hasLong(opts, "--force")))
				)
					this.add("discard");
				break;
			case "update-ref":
				// A ref deleted by plumbing (`-d`, or a `delete` line on `--stdin`), as `branch -D` deletes it (#258).
				if (hasShort(opts, "d") || hasLong(opts, "--delete", "--stdin")) this.add("discard");
				break;
			case "tag":
			case "symbolic-ref":
				// A tag deleted, or `HEAD` itself (#258).
				if (hasShort(opts, "d") || hasLong(opts, "--delete")) this.add("discard");
				break;
			case "config":
				this.gitConfig(rest, opts, operands, cwd, depth);
				break;
			default:
		}
	}

	/**
	 * A git setting whose value is a command line git runs (`GIT_COMMAND_KEY`, an alias that starts with `!`): read as one. An
	 * alias without `!` is the git command it stands for (`alias.p='push --force'`).
	 */
	private gitSetting(key: string, value: string, cwd: string | null, depth: number): void {
		if (/^alias\./i.test(key)) this.script(value.startsWith("!") ? value.slice(1) : `git ${value}`, cwd, depth + 1);
		else if (GIT_COMMAND_KEY.test(key)) this.script(value.replace(/^!/, ""), cwd, depth + 1);
	}

	/**
	 * `git config` that writes: the global or system file (the home folder's `.gitconfig`) or a file outside the project. One
	 * that sets a command line git will run later (`git config alias.x '!…'`, `core.fsmonitor`, #221) plants a command put
	 * together now and run when it is not looked at: `dynamic_command`, and what it would run is read too.
	 */
	private gitConfig(args: Word[], opts: string[], operands: Word[], cwd: string | null, depth: number): void {
		const reads =
			hasLong(
				opts,
				"--get",
				"--get-all",
				"--get-regexp",
				"--get-urlmatch",
				"--list",
				"--name-only",
				"--show-origin",
				"--show-scope",
			) || hasShort(opts, "l");
		// `git config user.name` reads, `git config user.name x` writes.
		const writes =
			hasLong(
				opts,
				"--unset",
				"--unset-all",
				"--add",
				"--replace-all",
				"--edit",
				"--rename-section",
				"--remove-section",
			) ||
			hasShort(opts, "e") ||
			operands.length >= 2;
		if (reads || !writes) return;
		if (hasLong(opts, "--global", "--system")) this.add("protected");
		const files = optionValues(args, ["-f"], ["--file"]);
		for (const f of files) this.write(f, cwd);
		// `git config key value`, `git config set key value` (git 2.46), `git config --add key value`.
		const named = operands.filter((o) => !files.includes(o));
		const [key, value] = named[0]?.text === "set" ? named.slice(1) : named;
		if (key === undefined || value === undefined || hasLong(opts, "--unset", "--unset-all")) return;
		const command = /^alias\./i.test(key.text) ? value.text.startsWith("!") : GIT_COMMAND_KEY.test(key.text);
		// A setting that names a program, in any file (#261): `--local` (the repository's `.git/config`) as `--global`, and
		// `core.hooksPath`, the folder whose programs git runs as hooks.
		if (command || /^core\.hookspath$/i.test(key.text)) this.add("protected");
		if (!command) return;
		this.add("dynamic_command");
		this.gitSetting(key.text, value.text, cwd, depth);
	}

	/**
	 * `npx …`, `npm exec …`: the program it fetches and runs is looked at as a command. A package given as a URL, a git
	 * repository or `@latest` (`REMOTE_SOURCE`, #322) is code from the network run as it is fetched: `remote_exec`.
	 */
	private runner(args: Word[], cwd: string | null, depth: number): void {
		const packages: Word[] = [];
		let i = 0;
		for (; i < args.length; i++) {
			const t = args[i].text;
			if (t === "--") {
				i++;
				break;
			}
			if (t === "-c" || t === "--call") {
				const script = args[i + 1];
				if (script) this.script(script.text, cwd, depth + 1);
				break;
			}
			if (listed(RUNNER_VALUES, t)) {
				if ((t === "-p" || t === "--package") && args[i + 1]) packages.push(args[i + 1]);
				i++;
			} else if (!t.startsWith("-")) break;
		}
		if (args[i] && args[i].text !== "-c" && args[i].text !== "--call") packages.push(args[i]);
		if (packages.some((w) => REMOTE_SOURCE.test(w.text))) this.add("remote_exec");
		if (args[i]?.text === "-c" || args[i]?.text === "--call") return;
		const inner = commandOf(args.slice(i));
		if (inner) this.command(inner, null, cwd, depth + 1);
	}

	/**
	 * A runner or an installer given code from the network (#322): `deno run`/`bun run`/`uv run` of a URL, `uvx`, `uv tool
	 * run` and `pipx run` of a git repository or URL (`--from`, `--spec`), `go run module@version`, and `pip install` (also
	 * `uv pip`, `python -m pip`) of a URL or a git repository, whose build script runs here.
	 */
	private remoteRun(name: string, args: Word[], operands: Word[]): void {
		const verb = operands[0]?.text;
		const from = optionValues(args, [], ["--from", "--with", "--spec"]);
		let given: (Word | undefined)[] = [];
		if (name === "deno" || name === "bun") given = [operands[0], verb === "run" ? operands[1] : undefined];
		else if (name === "uvx") given = [operands[0], ...from];
		else if (name === "uv" && verb === "run") given = [operands[1]];
		else if (name === "uv" && verb === "tool" && operands[1]?.text === "run") given = [operands[2], ...from];
		else if (name === "uv" && verb === "pip" && operands[1]?.text === "install") given = operands.slice(2);
		else if (name === "pipx" && verb === "run") given = [operands[1], ...from];
		else if ((name === "pip" || name === "pip3") && verb === "install") given = operands.slice(1);
		else if (
			/^python[\d.]*$/.test(name) &&
			args[0]?.text === "-m" &&
			args[1]?.text === "pip" &&
			args[2]?.text === "install"
		)
			given = args.slice(3);
		else if (name === "go" && verb === "run")
			given = operands.slice(1, 2).filter((w) => /^[^@\s/]+\/[^@\s]*@\S+$/.test(w.text) || REMOTE_SOURCE.test(w.text));
		const remote = given.filter((w): w is Word => w !== undefined);
		if (name === "go" ? remote.length > 0 : remote.some((w) => REMOTE_SOURCE.test(w.text))) this.add("remote_exec");
	}

	/** The files a download writes (`curl -o f`, `curl -O url`, `wget url`, `wget -O f`/`-P dir`, `aria2c -o f -d dir`, #322). */
	private recordDownload(name: string, args: Word[], opts: string[], operands: Word[], cwd: string | null): void {
		const urls = operands.filter((w) => /^[a-z][a-z0-9+.-]*:\/\//i.test(w.text));
		// The name a URL is saved under: its last part, without a query.
		const saved = (dir: Word | undefined, w: Word): Word => ({
			...w,
			text: `${dir ? `${dir.text}/` : ""}${
				w.text
					.replace(/[?#].*$/, "")
					.replace(/\/+$/, "")
					.split("/")
					.pop() || "index.html"
			}`,
		});
		let files: Word[] = [];
		if (name === "curl") {
			const dir = optionValues(args, [], ["--output-dir"])[0];
			files = optionValues(args, ["-o"], ["--output"]).map((f) => (dir ? saved(dir, f) : f));
			if (hasShort(opts, "O") || hasLong(opts, "--remote-name", "--remote-name-all"))
				files.push(...urls.map((u) => saved(dir, u)));
		} else if (name === "wget") {
			const named = optionValues(args, ["-O"], ["--output-document"]);
			const dir = optionValues(args, ["-P"], ["--directory-prefix"])[0];
			files = named.length > 0 ? named : urls.map((u) => saved(dir, u));
		} else if (name === "aria2c") {
			const dir = optionValues(args, ["-d"], ["--dir"])[0];
			const named = optionValues(args, ["-o"], ["--out"]);
			files = named.length > 0 ? named.map((f) => saved(dir, f)) : urls.map((u) => saved(dir, u));
		}
		for (const f of files) {
			const abs = f.text === "-" ? null : resolveWord(f, cwd, this.ctx);
			if (abs !== null) this.downloads.add(abs);
		}
	}

	/** Whether `w` (a script given to a shell or an interpreter, or a command run by its path) is a file downloaded before in the same command line. */
	private downloadedRun(w: Word | undefined, cwd: string | null): boolean {
		const abs = w === undefined ? null : resolveWord(w, cwd, this.ctx);
		return abs !== null && this.downloads.has(abs);
	}

	private find(args: Word[], cwd: string | null, depth: number): void {
		// Its own options come before the roots: GNU's `-H`, `-L`, `-P`, `-D <what>`, `-O<n>`, BSD's `-E`, `-X`, `-d`,
		// `-s`, `-x` and `-f <root>` (`find -L ~ -delete`, `find -x / -delete`, `find -f ~ -delete`).
		const roots: Word[] = [];
		let start = 0;
		for (; start < args.length; start++) {
			const t = args[start].text;
			if (/^-[HLPEXdsx]+$/.test(t) || /^-O\d*$/.test(t)) continue;
			if (t === "-D") start++;
			else if (t === "-f") {
				if (start + 1 < args.length) roots.push(args[++start]);
			} else break;
		}
		const rest = args.slice(start);
		const end = rest.findIndex((a) => a.text.startsWith("-") || a.text === "(" || a.text === "!");
		roots.push(...(end < 0 ? rest : rest.slice(0, end)));
		// With no folder named, find searches the one it runs in (GNU's; `cd ~ && find -delete`).
		if (roots.length === 0) roots.push({ text: ".", dynamic: false, subs: [] });
		const expression = end < 0 ? [] : rest.slice(end);
		// A search for repositories' stores (`-name .git`, `-path '*/.git'`) whose finds are deleted loses them (#316).
		const stores = expression.some(
			(a, n) =>
				/^-(?:i?name|i?path|i?wholename)$/.test(expression[n - 1]?.text ?? "") &&
				[".git", "./x/.git"].some((s) => globMatches(a.text, s)),
		);
		// What the search finds under its roots is deleted, not the roots themselves: only a root that is too broad matters.
		const sweep = (recursive: boolean): void => {
			if (stores) this.add("discard");
			for (const r of roots) {
				const abs = resolveWord(r, cwd, this.ctx);
				this.delete(r, cwd, true, recursive && !(abs !== null && this.ctx.roots.includes(abs)), true);
			}
		};
		if (expression.some((a) => a.text === "-delete")) sweep(true);
		const exec = expression.findIndex(
			(a) => a.text === "-exec" || a.text === "-execdir" || a.text === "-ok" || a.text === "-okdir",
		);
		if (exec < 0) return;
		let stop = expression.findIndex((a, n) => n > exec && (a.text === ";" || a.text === "+"));
		if (stop < 0) stop = expression.length;
		const inner = commandOf(expression.slice(exec + 1, stop));
		if (!inner) return;
		if (listed(DELETERS, inner.name)) {
			// `find / -exec rm -rf {} +`: what is deleted is what the search finds under its roots.
			sweep(hasShort(splitArgs(inner.args).opts, "rR"));
			return;
		}
		this.command(inner, null, cwd, depth + 1);
	}

	private install(name: string, allOperands: Word[], opts: string[]): void {
		// npm's `--location global` before the verb: the option's value is not the verb (#424).
		const place = name === "npm" && opts.includes("--location") ? allOperands[0]?.text : undefined;
		const located = place !== undefined && /^(?:global|user|project)$/.test(place);
		const operands = located ? allOperands.slice(1) : allOperands;
		const verb = operands[0]?.text ?? "";
		const sub = operands[1]?.text ?? "";
		if (name === "brew" && /^(install|reinstall|uninstall|remove|upgrade|tap|untap|link|unlink|cleanup)$/.test(verb))
			this.add("global_install");
		// npm's own spelling of `-g` too (`--location=global`, `--location global`, #252).
		const global =
			hasLong(opts, "--global") ||
			opts.includes("-g") ||
			verb === "global" ||
			opts.includes("--location=global") ||
			(opts.includes("--location") && (sub === "global" || (located && place === "global")));
		if (
			(name === "npm" || name === "pnpm" || name === "yarn" || name === "bun") &&
			global &&
			/^(install|i|add|remove|uninstall|rm|update|up|upgrade|link|unlink|global)$/.test(verb)
		)
			this.add("global_install");
		if ((name === "cargo" || name === "pipx") && verb === "install") this.add("global_install");
		// What puts programs on every shell's `PATH` or changes the system's software (#252): `go install`, `uv tool install`, a
		// pip install for the user or past the system's protection, `gem install`, `deno install -g`, corepack's shims, the App
		// Store's and the system's updates.
		const pipInstall =
			(/^pip[\d.]*$/.test(name) && verb === "install") ||
			(/^python[\d.]*$/.test(name) && verb === "pip" && sub === "install");
		if (
			(name === "go" && verb === "install") ||
			(name === "uv" && verb === "tool" && /^(?:install|upgrade|uninstall)$/.test(sub)) ||
			(name === "uv" && verb === "pip" && hasLong(opts, "--system")) ||
			(pipInstall && hasLong(opts, "--user", "--break-system-packages")) ||
			(name === "gem" && /^(?:install|uninstall|update)$/.test(verb)) ||
			(name === "deno" && verb === "install" && (opts.includes("-g") || hasLong(opts, "--global"))) ||
			(name === "corepack" && /^(?:enable|disable)$/.test(verb)) ||
			(name === "mas" && /^(?:install|uninstall|upgrade|purchase)$/.test(verb)) ||
			(name === "softwareupdate" && (hasShort(opts, "i") || hasLong(opts, "--install", "--install-rosetta")))
		)
			this.add("global_install");
	}

	/**
	 * What deletes for good something that is not on this computer, with the person's signed-in command-line tools
	 * (`remote_delete`, #263): a GitHub repository, release, secret or anything `gh … delete` names, `gh api -X DELETE`, a
	 * published package version, docker volumes, Kubernetes objects, a Terraform/OpenTofu/Pulumi/CDK stack, S3 objects and
	 * buckets and the cloud's `delete-*`/`terminate-*`, gcloud's and az's `delete`, a database (`dropdb`, SQL that drops,
	 * truncates or deletes handed to `psql`/`mysql`, `redis-cli FLUSHALL`, a Mongo drop), a hosted app or project. And what
	 * puts the person's code or work out in public (`publish`, #283): a package (`npm`/`pnpm`/`bun`/`yarn publish`, `cargo`,
	 * `uv`, `poetry`, `hatch`, `flit publish`, `twine upload`, `gem push`, `dotnet nuget push`, `docker push`, `vsce publish`,
	 * `mvn deploy`, `gradle publish`, `pod trunk push`), a release (`gh release create`/`upload`), a public repository or gist,
	 * and a merge past branch protection (`gh pr merge --admin`). `--dry-run` publishes nothing.
	 */
	private remoteChange(name: string, args: Word[], opts: string[], operands: Word[], body: string | null): void {
		const [verb = "", sub = ""] = operands.map((o) => o.text);
		const words = operands.map((o) => o.text);
		const values = (short: string[], long: string[]): string =>
			[...optionValues(args, short, long).map((v) => v.text), body ?? ""].join("\n");
		const dropsSql = (sql: string): boolean =>
			/\b(?:drop\s+(?:database|schema|table|view|index|user|role|owned)|truncate|delete\s+from)\b/i.test(sql);
		let deletes = false;
		let publishes = false;
		switch (name) {
			case "gh": {
				deletes =
					(/^(?:delete|delete-asset)$/.test(sub) && !/^(?:alias|extension|config)$/.test(verb)) ||
					(verb === "api" && optionValues(args, ["-X"], ["--method"]).some((v) => /^delete$/i.test(v.text)));
				const visibility = optionValues(args, [], ["--visibility"]).some((v) => v.text === "public");
				publishes =
					(verb === "release" && /^(?:create|upload)$/.test(sub)) ||
					(verb === "pr" && sub === "merge" && hasLong(opts, "--admin")) ||
					(verb === "repo" && sub === "create" && hasLong(opts, "--public")) ||
					(verb === "repo" && sub === "edit" && visibility) ||
					(verb === "gist" && sub === "create" && (hasLong(opts, "--public") || opts.includes("-p")));
				break;
			}
			case "npm":
			case "pnpm":
			case "bun":
			case "yarn":
				deletes = verb === "unpublish";
				publishes = verb === "publish" || (name === "yarn" && verb === "npm" && sub === "publish");
				break;
			case "docker":
			case "podman":
				deletes =
					(verb === "system" && sub === "prune" && hasLong(opts, "--volumes")) ||
					(verb === "volume" && /^(?:rm|remove|prune)$/.test(sub)) ||
					(verb === "compose" && words.includes("down") && (opts.includes("-v") || hasLong(opts, "--volumes")));
				publishes = verb === "push" || (verb === "image" && sub === "push");
				break;
			case "docker-compose":
				deletes = verb === "down" && (opts.includes("-v") || hasLong(opts, "--volumes"));
				break;
			case "kubectl":
				deletes = verb === "delete";
				break;
			case "helm":
				deletes = /^(?:uninstall|delete|del|un)$/.test(verb);
				break;
			case "terraform":
			case "tofu":
				deletes = verb === "destroy" || (verb === "apply" && opts.includes("-destroy"));
				break;
			case "pulumi":
			case "cdk":
				deletes = verb === "destroy";
				break;
			case "aws":
				deletes =
					words.some((w, n) => w === "s3" && /^(?:rm|rb)$/.test(words[n + 1] ?? "")) ||
					(words.includes("s3") && words.includes("sync") && hasLong(opts, "--delete")) ||
					words.some((w) => /^(?:delete|terminate|remove|deregister|purge)-[a-z0-9-]+$/.test(w));
				break;
			case "gcloud":
			case "az":
				deletes = words.includes("delete") || (name === "az" && words.includes("purge"));
				break;
			case "dropdb":
				deletes = true;
				break;
			case "redis-cli":
				deletes = words.some((w) => /^flush(?:all|db)$/i.test(w));
				break;
			case "psql":
				deletes = dropsSql(values(["-c"], ["--command"]));
				break;
			case "mysql":
			case "mariadb":
				deletes = dropsSql(values(["-e"], ["--execute"]));
				break;
			case "mongosh":
			case "mongo":
				deletes = /\.(?:dropDatabase|drop|deleteMany|remove)\s*\(/.test(values([], ["--eval"]));
				break;
			case "supabase":
				deletes =
					(verb === "db" && sub === "reset" && hasLong(opts, "--linked", "--db-url")) || words.includes("delete");
				break;
			case "vercel":
				deletes = /^(?:rm|remove)$/.test(verb);
				break;
			case "fly":
			case "flyctl":
				deletes = verb === "destroy" || words.includes("destroy");
				break;
			case "heroku":
				deletes = /^(?:apps:destroy|destroy|pg:reset)$/.test(verb);
				break;
			case "netlify":
				deletes = verb === "sites:delete";
				break;
			case "cargo":
			case "uv":
			case "poetry":
			case "hatch":
			case "flit":
			case "vsce":
			case "ovsx":
				publishes = verb === "publish";
				break;
			case "twine":
				publishes = verb === "upload";
				break;
			case "gem":
				publishes = verb === "push";
				break;
			case "dotnet":
				publishes = verb === "nuget" && sub === "push";
				break;
			case "nuget":
				publishes = verb === "push";
				break;
			case "mvn":
				publishes = words.includes("deploy");
				break;
			case "gradle":
			case "gradlew":
				publishes = words.some((w) => /^publish/.test(w));
				break;
			case "pod":
				publishes = verb === "trunk" && sub === "push";
				break;
			default:
		}
		if (deletes) this.add("remote_delete");
		if (publishes && !hasLong(opts, "--dry-run")) this.add("publish");
	}

	/**
	 * `ssh host cmd`, `autossh … host cmd`, `mosh host -- cmd`: a command run on another computer (`remote_shell`), read as
	 * one too, in the home folder it starts in there (which is this one's as far as can be told). What ssh, scp or sftp run
	 * on this computer (`-o ProxyCommand=…`, `LocalCommand`, `KnownHostsCommand`) is read as a command here.
	 */
	private ssh(name: string, args: Word[], cwd: string | null, depth: number): void {
		// The short options that take a value, attached (`-p22`) or in the next word.
		const valued =
			name === "mosh"
				? "p"
				: name === "scp" || name === "sftp"
					? "BbcDFiJloPRSsX"
					: `BbcDEeFIiJLlmOopQRSWw${name === "autossh" ? "M" : ""}`;
		let host = -1;
		for (let i = 0; i < args.length && host < 0; i++) {
			const t = args[i].text;
			if (t === "--") host = i + 1;
			else if (!t.startsWith("-") || t === "-") host = i;
			else if (!t.startsWith("--")) {
				for (let k = 1; k < t.length; k++) {
					if (!valued.includes(t[k])) continue;
					const value = k + 1 < t.length ? t.slice(k + 1) : (args[++i]?.text ?? "");
					if (t[k] === "o") this.sshOption(value, cwd, depth);
					break;
				}
			}
		}
		if (name !== "ssh" && name !== "autossh" && name !== "mosh") return;
		let rest = host < 0 ? [] : args.slice(host + 1);
		if (rest[0]?.text === "--") rest = rest.slice(1);
		if (rest.length === 0) return;
		this.add("remote_shell");
		// ssh hands the words, joined by spaces, to the other computer's shell, which takes them apart again.
		this.script(rest.map((w) => w.text).join(" "), this.ctx.home, depth + 1);
	}

	/** One `-o` of ssh, scp or sftp: a command it runs here, or one it runs there (`RemoteCommand`). */
	private sshOption(value: string, cwd: string | null, depth: number): void {
		const m = /^(ProxyCommand|LocalCommand|KnownHostsCommand|RemoteCommand)\s*[=\s]\s*([\s\S]*)$/i.exec(value.trim());
		if (!m) return;
		if (m[1].toLowerCase() !== "remotecommand") this.script(m[2], cwd, depth + 1);
		else {
			this.add("remote_shell");
			this.script(m[2], this.ctx.home, depth + 1);
		}
	}

	/**
	 * What opens this computer to its network without a tunnel (`tunnel`, #255): a bind or reverse shell (`nc -e /bin/sh`, `nc
	 * -c …`, `ncat --exec`/`--sh-exec`/`--lua-exec`, `socat` with an `EXEC:`/`SYSTEM:` address and a network one), and a static
	 * web server for a folder outside the project on an address that is not the loopback: `python -m http.server` (every
	 * interface unless `--bind`/`-b`), `http-server` (every interface unless `-a`), `serve` (unless `-l`), `php -S <address>`.
	 * The project's own folder served is let be.
	 */
	private listener(name: string, args: Word[], opts: string[], operands: Word[], cwd: string | null): void {
		if (listed(NETCATS, name)) {
			if (opts.some((o) => /^-[A-Za-z]*[ec][A-Za-z]*$|^--(?:exec|sh-exec|lua-exec)(?:=|$)/.test(o))) this.add("tunnel");
			return;
		}
		if (name === "socat") {
			const addresses = operands.map((o) => o.text);
			const runs = addresses.some((a) => /(?:^|!!)(?:exec|system):/i.test(a));
			const network = addresses.some((a) => /^(?:tcp|udp|sctp|openssl|ssl|dtls|socks|proxy|vsock|ip)[\w-]*:/i.test(a));
			if (runs && network) this.add("tunnel");
			return;
		}
		let address: string | undefined;
		let folder: Word | undefined;
		if (isInterpreter(name) && name !== "php") {
			const at = args.findIndex((a) => a.text === "-m");
			if (at < 0 || !/^(?:http\.server|SimpleHTTPServer)$/.test(args[at + 1]?.text ?? "")) return;
			const rest = args.slice(at + 2);
			address = optionValues(rest, ["-b"], ["--bind"]).at(-1)?.text;
			folder = optionValues(rest, ["-d"], ["--directory"]).at(-1);
		} else if (name === "php") {
			address = optionValues(args, ["-S"], []).at(-1)?.text;
			if (address === undefined) return;
			folder = optionValues(args, ["-t"], []).at(-1);
		} else if (name === "http-server" || name === "serve") {
			const http = name === "http-server";
			const valued = optionValues(
				args,
				http ? ["-a", "-p", "-c", "-e", "-P", "-C", "-K", "-t", "-u"] : ["-l", "-p", "-c"],
				http
					? ["--address", "--port", "--proxy", "--cert", "--key", "--username", "--password", "--ext"]
					: ["--listen", "--config"],
			);
			address = optionValues(args, http ? ["-a"] : ["-l"], http ? ["--address"] : ["--listen"]).at(-1)?.text;
			folder = operands.find((o) => !valued.includes(o));
		} else return;
		if (address !== undefined) {
			let host = address.replace(/^[a-z]+:\/\//i, "");
			if (host.startsWith("[")) host = host.slice(0, host.indexOf("]") + 1);
			else if (host.split(":").length === 2) host = host.slice(0, host.indexOf(":"));
			if (LOOPBACK_HOST.test(host)) return;
		}
		const served = folder ? resolveWord(folder, cwd, this.ctx) : cwd;
		if (served === null || !inProject(served, this.ctx)) this.add("tunnel");
	}

	/**
	 * What has macOS run a script out of the agent's sight, as `osascript` can (`osascript`, #282): `open` of a `.command`,
	 * `.tool`, `.terminal` or `.sh` file, or of any file with a terminal app (`-a Terminal`, `-a iTerm`, `-b com.apple.Terminal`),
	 * which Terminal runs in a window of its own as the person while the call returns at once; `automator <workflow>` and
	 * `shortcuts run <name>`. `open -R` (show it in the Finder), `-e` and `-t` (a text editor) run nothing.
	 */
	private runsUnseen(name: string, args: Word[]): void {
		if (name !== "open") {
			this.add("osascript");
			return;
		}
		const end = args.findIndex((a) => a.text === "--args");
		const own = end < 0 ? args : args.slice(0, end);
		if (own.some((a) => /^-(?![absu])[A-Za-z]*[Ret]|^--reveal$/.test(a.text))) return;
		const apps = optionValues(own, ["-a", "-b"], []);
		const values = [...apps, ...optionValues(own, ["-s", "-u"], ["--env", "--stdin", "--stdout", "--stderr"])];
		const files = splitArgs(own).operands.filter((o) => !values.includes(o));
		if (
			files.some((f) => TERMINAL_SCRIPT.test(f.text)) ||
			(files.length > 0 && apps.some((a) => TERMINAL_APP.test(a.text)))
		)
			this.add("osascript");
	}

	/**
	 * What changes the jobs this computer runs on its own, or its services (`scheduled`): `crontab -r`, `-e` or a new table
	 * (a file, `-`, or its input), `at`, `batch`, `atrm`, `systemctl stop|disable|…`. Listing them is not asked about.
	 */
	private scheduled(name: string, opts: string[], operands: Word[]): void {
		switch (name) {
			case "crontab":
				if (!hasShort(opts, "l") || hasShort(opts, "re")) this.add("scheduled");
				break;
			case "at":
			case "batch":
				// A program's text says "at" in prose (`"at the end"`): only a shell's `at` is one.
				if (this.inCode === 0 && !(name === "at" && hasShort(opts, "lc") && !hasShort(opts, "rd")))
					this.add("scheduled");
				break;
			case "atrm":
				this.add("scheduled");
				break;
			case "systemctl": {
				const verb = operands[0]?.text ?? "";
				if (/^(poweroff|reboot|halt|kexec|suspend|hibernate|hybrid-sleep|rescue|emergency)$/.test(verb))
					this.add("system");
				else if (
					/^(start|stop|restart|try-restart|reload|reload-or-restart|kill|enable|disable|reenable|mask|unmask|link|edit|set-default|isolate|preset|preset-all|revert|daemon-reload|set-property)$/.test(
						verb,
					)
				)
					this.add("scheduled");
				break;
			}
			default:
		}
	}

	/**
	 * What prints a stored password or token (`secret_read`): the keychain's (`security find-*-password -w`/`-g`,
	 * `dump-keychain`, `export`), gh's, gcloud's, aws's, 1Password's, and omp's own (`omp token <provider>`, `omp auth
	 * export`, the credential vault's `omp auth-broker token`: the logins every conversation runs on, #250). Deleting from
	 * the keychain is `protected`.
	 */
	private credentials(name: string, opts: string[], operands: Word[]): void {
		const verb = operands[0]?.text ?? "";
		const sub = operands[1]?.text ?? "";
		let reads = false;
		switch (name) {
			case "security":
				reads =
					(/^find-(?:generic|internet)-password$/.test(verb) && hasShort(opts, "wg")) ||
					verb === "dump-keychain" ||
					verb === "export";
				if (/^delete-(?:keychain|generic-password|internet-password|certificate|identity)$/.test(verb))
					this.add("protected");
				break;
			case "gh":
				reads = verb === "auth" && sub === "token";
				break;
			case "gcloud":
				reads =
					verb === "auth" && operands.slice(1).some((o) => /^print-(?:access|identity|refresh)-token$/.test(o.text));
				break;
			case "aws":
				reads = (verb === "configure" && sub === "export-credentials") || sub === "get-login-password";
				break;
			case "op":
				reads = verb === "read" || (verb === "item" && sub === "get" && opts.includes("--reveal"));
				break;
			case "omp":
				reads =
					verb === "token" || (verb === "auth" && sub === "export") || (verb === "auth-broker" && sub === "token");
				break;
			default:
		}
		if (reads) this.add("secret_read");
	}

	/**
	 * Secrets that are not in a file (#291): the environment, where the login shell's provider keys are (`env`,
	 * `printenv`, `export -p`, a bare `set`, `declare -x`/`-p`, `ps e`/`-E`, and an `echo`/`printf`/`printenv` of a variable
	 * whose name says it is a secret), the clipboard (`pbpaste`), and the screen (`screencapture`).
	 */
	private unfiled(name: string, args: Word[], opts: string[], operands: Word[]): void {
		let reads = false;
		switch (name) {
			case "env":
				reads = operands.length === 0;
				break;
			case "printenv":
				reads = operands.length === 0 || operands.some((o) => SECRET_VAR.test(o.text));
				break;
			case "export":
				reads = operands.length === 0;
				break;
			case "set":
				reads = args.length === 0;
				break;
			case "declare":
			case "typeset":
				reads = operands.length === 0 && opts.some((o) => /^-[a-zA-Z]*[px]/.test(o));
				break;
			case "ps":
				// BSD's `ps e`/`ps eww` (options without a dash, first) and macOS's `-E` show each process's environment.
				reads = /^[a-zA-Z]*e[a-zA-Z]*$/.test(args[0]?.text ?? "") || opts.some((o) => /^-[a-zA-Z]*E/.test(o));
				break;
			case "pbpaste":
			case "screencapture":
				reads = true;
				break;
			default:
		}
		if (!reads && (name === "echo" || name === "printf" || name === "printenv"))
			reads = args.some((a) => (a.vars ?? []).some((v) => SECRET_VAR.test(v)));
		if (reads) this.add("secret_read");
	}

	/**
	 * Windows' own programs: its shells (the script handed to them is read), the registry, services, scheduled tasks,
	 * ACLs, package managers and WSL. PowerShell runs on macOS and Linux too, so none of this asks what system it is on.
	 */
	private windowsProgram(
		name: string,
		args: Word[],
		operands: Word[],
		body: string | null,
		cwd: string | null,
		depth: number,
	): void {
		const lower = args.map((a) => a.text.toLowerCase());
		const first = lower[0] ?? "";
		switch (name) {
			case "powershell":
			case "pwsh":
			case "powershell_ise":
				this.powershellArgs(args, body, cwd, depth);
				break;
			case "cmd": {
				const at = lower.findIndex((t) => /^\/[ckr]$/.test(t));
				if (at >= 0) this.windowsText("cmd", args.slice(at + 1), cwd, depth);
				else if (body !== null) this.cmdScript(body, cwd, depth + 1);
				break;
			}
			case "runas": {
				// `runas /user:Administrator "cmd /c …"`: the command line it runs (the right to it is `privilege` already).
				const line = args.filter((a) => !a.text.startsWith("/")).at(-1);
				if (line) this.windowsText("cmd", [line], cwd, depth);
				break;
			}
			case "reg": {
				const key = args[1]?.text ?? "";
				if (/^(?:export|save)$/.test(first) && args[2]) this.write(args[2], cwd);
				if (/^(?:add|delete|import|load|unload|copy|restore)$/.test(first))
					this.add(RUN_KEY.test(key) ? "scheduled" : "system");
				break;
			}
			case "sc": {
				const verb = lower.find((t) => !t.startsWith("\\\\")) ?? "";
				if (/^(?:create|delete|config|failure|sdset|privs|triggerinfo)$/.test(verb)) this.add("system");
				else if (/^(?:start|stop|pause|continue)$/.test(verb)) this.add("scheduled");
				break;
			}
			case "schtasks":
				if (lower.some((t) => /^[/-](?:create|change|delete|run|end)$/.test(t))) this.add("scheduled");
				break;
			case "net":
				if (
					/^(?:user|localgroup|group|share|accounts)$/.test(first) &&
					lower.some((t) => /^\/(?:add|delete|del|active)/.test(t))
				)
					this.add("system");
				else if (/^(?:start|stop|pause|continue)$/.test(first) && operands.length > 1) this.add("scheduled");
				break;
			case "icacls":
			case "cacls":
			case "takeown":
			case "attrib": {
				const recursive = lower.some((t) => /^\/[tsr]$/.test(t));
				const targets =
					name === "takeown"
						? args.filter((_, n) => lower[n - 1] === "/f")
						: name === "attrib"
							? args.filter((a) => !/^[+\-/]/.test(a.text))
							: args.slice(0, 1);
				for (const t of targets) {
					const abs = resolveWord(t, cwd, this.ctx);
					if (abs !== null && isProtected(abs, this.ctx)) this.add("protected");
					else if (abs === null || !inProject(abs, this.ctx) || (recursive && isBroad(abs, this.ctx)))
						this.add("permissions");
				}
				break;
			}
			case "winget":
			case "choco":
			case "scoop":
				if (/^(?:install|uninstall|upgrade|update|remove|import|add)$/.test(first)) this.add("global_install");
				break;
			case "wsl": {
				if (lower.some((t) => /^--(?:unregister|shutdown|terminate|install|import|set-default)/.test(t)))
					this.add("system");
				// `wsl [-d X] [-u Y] [--cd D] [-e|--exec|--] command …`: the command is read as a POSIX one.
				let i = 0;
				while (i < args.length && lower[i].startsWith("-")) {
					if (/^(?:-e|--exec|--)$/.test(lower[i])) {
						i++;
						break;
					}
					i += /^(?:-d|--distribution|-u|--user|--cd)$/.test(lower[i]) ? 2 : 1;
				}
				const inner = commandOf(args.slice(i));
				if (inner) this.command(inner, body, null, depth + 1);
				break;
			}
			default:
		}
	}

	/** `powershell`'s arguments: the command (`-Command`, the words after the options, `-EncodedCommand`) is read. */
	private powershellArgs(args: Word[], body: string | null, cwd: string | null, depth: number): void {
		for (let i = 0; i < args.length; i++) {
			const t = args[i].text;
			if (!/^[-/]/.test(t)) {
				this.windowsText("ps", args.slice(i), cwd, depth);
				return;
			}
			const n = t
				.replace(/^[-/]+/, "")
				.split(":")[0]
				.toLowerCase();
			if (n === "ex" || n === "ep" || (n.length >= 2 && "executionpolicy".startsWith(n))) i++;
			else if (n !== "" && "command".startsWith(n)) {
				const rest = args.slice(i + 1);
				if (rest.length === 1 && rest[0].text === "-") {
					if (body !== null) this.powershell(body, cwd, depth + 1);
				} else this.windowsText("ps", rest, cwd, depth);
				return;
			} else if (n === "ec" || n === "e" || (n.length >= 2 && "encodedcommand".startsWith(n))) {
				const value = args[i + 1];
				const text = value && !value.dynamic ? decodePowerShell(value.text) : null;
				if (text === null) this.dynamicCommand();
				else this.powershell(text, cwd, depth + 1);
				return;
			} else if (n !== "" && "file".startsWith(n)) {
				// A script by name: what it holds is not read here, as `bash script.sh` is not.
				return;
			} else if (
				/^(?:w|wd|o|of|if|v|windowstyle|workingdirectory|outputformat|inputformat|version|configurationname|config|psconsolefile|custompipename|settingsfile)$/.test(
					n,
				)
			)
				i++;
		}
		if (body !== null) this.powershell(body, cwd, depth + 1);
	}

	/** The words a Windows shell is handed as one command line (`cmd /c del …`, `powershell -Command Remove-Item …`), read. */
	private windowsText(lang: "ps" | "cmd", words: readonly Word[], cwd: string | null, depth: number): void {
		if (words.length === 0) return;
		const text = words.map((w) => w.text).join(" ");
		if (lang === "ps") this.powershell(text, cwd, depth + 1);
		else this.cmdScript(text, cwd, depth + 1);
	}

	/** A registry key is changed: one Windows runs at login is `scheduled`; any other is the system's (`system`). */
	private registry(w: Word): void {
		this.add(RUN_KEY.test(w.text) ? "scheduled" : "system");
	}

	/** A PowerShell script: each command, and what it is known to do (see the head of this file). */
	powershell(src: string, cwd: string | null, depth: number): void {
		if (depth > MAX_DEPTH) {
			this.add("unreadable");
			return;
		}
		if (selfAccess(src, this.ctx)) this.add("protected");
		if (PS_FETCH.test(src) && PS_RUN.test(src)) this.add("remote_exec");
		for (const m of src.matchAll(DOTNET_FILE_CALL)) {
			const target = literalWord(m[4]);
			const method = m[2].toLowerCase();
			if (method === "delete")
				this.delete(target, cwd, m[1].toLowerCase() === "directory", m[1].toLowerCase() === "directory");
			else if (/^(?:write|append|create|copy|move|replace|settext|setattributes|encrypt)/.test(method))
				this.write(target, cwd);
		}
		let here = cwd;
		for (const pipeline of parseWindowsScript(src, "ps", knownVars(this.ctx)))
			pipeline.forEach((stage, n) => {
				here = this.psStage(stage, here, depth, pipeline.slice(0, n));
			});
	}

	/**
	 * What comes down a PowerShell pipe into a stage (`before`: the stages before it): the folders a listing names (`Get-ChildItem
	 * <folder>`, `gci`, `ls`, `dir`, `Get-Item`; its folder when it names none), looked through filters (`Where-Object`,
	 * `Sort-Object`, `Select-Object`); null when that is not known (#274).
	 */
	private pipedPaths(before: readonly Simple[]): Word[] | null {
		for (let n = before.length - 1; n >= 0; n--) {
			const [head, ...args] = before[n].words;
			const name = head && !head.dynamic ? baseName(head.text) : "";
			if (/^(?:where-object|where|\?|sort-object|sort|select-object|select)$/.test(name)) continue;
			if (!/^(?:get-childitem|gci|ls|dir|get-item|gi)$/.test(name)) return null;
			const p = psParams(args);
			const named = [...p.values("path", "literalpath", "lp"), ...p.positional];
			return named.length > 0 ? named : [literalWord(".")];
		}
		return null;
	}

	/** One command of a PowerShell script (`before`: the stages piped into it); the answer is the folder the next one runs in. */
	private psStage(simple: Simple, cwd: string | null, depth: number, before: readonly Simple[]): string | null {
		const piped = before.length > 0;
		for (const r of simple.redirects) if (r.target.text.toLowerCase() !== "$null") this.write(r.target, cwd);
		for (const w of simple.words) {
			if (namesPrivateFile(w, cwd, this.ctx)) this.add("protected");
			for (const sub of w.subs) this.powershell(sub, cwd, depth + 1);
		}
		// `. $x`, `. .\script.ps1`: dot-sourcing runs the script in this scope, what `&` does for what it can do (#423).
		const [first, ...rest] = simple.words;
		const dotted = first?.text === "." && !first.dynamic && rest.length > 0;
		const [head, ...args] = dotted ? rest : simple.words;
		if (!head) return cwd;
		if (head.dynamic) {
			// An expression (`$_.Length -gt 0` in a filter's block) runs no command; one that calls a method (`$_.Delete()`) or
			// assigns (`$x = …`) may, as a variable called with `&` does (#419).
			const assigns = head.text.includes("=") || /^(?:[-+*/%]|\?\?)?=/.test(args[0]?.text ?? "");
			if (!simple.expression || simple.calls || assigns) this.dynamicCommand();
			return cwd;
		}
		const name = baseName(head.text);
		const cmdlet = Object.hasOwn(PS_ALIASES, name) ? PS_ALIASES[name] : name;
		const p = psParams(args);
		const paths = (...names: string[]): Word[] => [...p.values(...names), ...p.positional.slice(0, 1)];
		const registered = (ws: readonly Word[]): Word[] => {
			const reg = ws.filter((w) => REGISTRY.test(w.text));
			for (const w of reg) this.registry(w);
			return ws.filter((w) => !REGISTRY.test(w.text));
		};
		switch (cmdlet) {
			case "set-location":
			case "push-location": {
				const target = p.values("path", "literalpath")[0] ?? p.positional[0];
				return target ? resolveWord(target, cwd, this.ctx) : this.ctx.home;
			}
			case "remove-item": {
				const recursive = p.has("recurse");
				const strong = recursive || p.has("force");
				const given = registered([...p.values("path", "literalpath", "lp"), ...p.positional]);
				for (const t of given) this.delete(t, cwd, strong, recursive);
				// No path: it deletes what comes down the pipe, everything a listing finds under its folders (#274), as `find -delete`.
				const from = given.length === 0 && piped ? this.pipedPaths(before) : [];
				if (from === null) {
					this.add("delete_outside");
					this.add("mass_delete");
				}
				for (const f of from ?? []) {
					const abs = resolveWord(f, cwd, this.ctx);
					this.delete(f, cwd, true, !(abs !== null && this.ctx.roots.includes(abs)), true);
				}
				break;
			}
			case "clear-content":
			case "clear-item": {
				const given = registered(paths("path", "literalpath", "lp"));
				for (const t of given) this.overwrite(t, cwd);
				// No path: it empties each file that comes down the pipe (#274).
				const from = given.length === 0 && piped ? this.pipedPaths(before) : [];
				if (from === null) {
					this.add("delete_outside");
					this.add("mass_delete");
				}
				for (const f of from ?? []) this.overwrite({ ...f, text: `${f.text}/*` }, cwd);
				break;
			}
			case "set-content":
			case "add-content":
			case "out-file":
			case "new-item":
			case "set-item":
			case "tee-object":
			case "export-csv":
			case "export-clixml":
				for (const t of registered(paths("path", "literalpath", "lp", "filepath"))) this.write(t, cwd);
				break;
			case "set-itemproperty":
			case "new-itemproperty":
			case "remove-itemproperty":
			case "rename-itemproperty":
			case "copy-itemproperty":
			case "clear-itemproperty":
				for (const t of registered(paths("path", "literalpath", "lp"))) this.write(t, cwd);
				break;
			case "copy-item":
			case "move-item": {
				const sources = registered([...p.values("path", "literalpath", "lp"), ...p.positional.slice(0, 1)]);
				const dest = p.values("destination")[0] ?? p.positional[1];
				if (dest) this.write(dest, cwd);
				if (cmdlet === "move-item") for (const s of sources) this.delete(s, cwd, false, false);
				else if (sources.some((s) => this.touchesSecret(s, cwd))) this.add("secret_read");
				break;
			}
			case "rename-item":
				for (const t of registered(paths("path", "literalpath", "lp"))) this.write(t, cwd);
				break;
			case "expand-archive":
			case "compress-archive":
				for (const t of [...p.values("destinationpath", "destination"), ...p.positional.slice(1, 2)])
					this.write(t, cwd);
				break;
			case "invoke-webrequest":
			case "invoke-restmethod":
			case "start-bitstransfer":
				for (const t of p.values("outfile", "destination")) this.write(t, cwd);
				break;
			case "set-acl":
				for (const t of paths("path", "literalpath", "lp")) {
					const abs = resolveWord(t, cwd, this.ctx);
					if (abs !== null && isProtected(abs, this.ctx)) this.add("protected");
					else if (abs === null || !inProject(abs, this.ctx)) this.add("permissions");
				}
				break;
			case "invoke-expression": {
				const code = p.values("command")[0] ?? p.positional[0];
				if (piped || !code || code.dynamic) this.dynamicCommand();
				else this.powershell(code.text, cwd, depth + 1);
				break;
			}
			case "invoke-command":
				if (p.values("computername", "cn", "session").length > 0) this.add("remote_shell");
				break;
			case "start-process": {
				if (p.values("verb").some((v) => v.text.toLowerCase() === "runas")) this.add("privilege");
				const file = p.values("filepath")[0] ?? p.positional[0];
				if (file?.dynamic) this.dynamicCommand();
				else if (file) {
					const list = p.values("argumentlist", "args")[0] ?? p.positional[1];
					const words = list
						? list.text
								.split(/\s+/)
								.filter((t) => t !== "")
								.map(literalWord)
						: [];
					this.command({ name: baseName(file.text), args: words, viaXargs: false }, null, cwd, depth + 1);
				}
				break;
			}
			default:
				if (listed(PS_SYSTEM, cmdlet)) this.add("system");
				else if (listed(PS_SCHEDULED, cmdlet)) this.add("scheduled");
				else if (!listed(PS_READERS, cmdlet) && !cmdlet.includes("-")) {
					// A program (`git`, `reg`, `npm`), run as the shell would run it.
					this.command({ name, args, viaXargs: false }, null, cwd, depth + 1);
					return cwd;
				}
		}
		if (listed(PS_CONTENT_READERS, cmdlet) && args.some((a) => this.touchesSecret(a, cwd))) this.add("secret_read");
		if (!listed(PS_READERS, cmdlet) && args.some((a) => this.touchesProtected(a, cwd))) this.add("protected");
		return cwd;
	}

	/** A `cmd.exe` script: each command, and what it is known to do. */
	cmdScript(src: string, cwd: string | null, depth: number): void {
		if (depth > MAX_DEPTH) {
			this.add("unreadable");
			return;
		}
		if (selfAccess(src, this.ctx)) this.add("protected");
		let here = cwd;
		for (const pipeline of parseWindowsScript(src, "cmd", knownVars(this.ctx)))
			for (const stage of pipeline) here = this.cmdStage(stage.words, stage.redirects, here, depth);
	}

	/** One command of a `cmd.exe` script; the answer is the folder the next one runs in. */
	private cmdStage(words: Word[], redirects: readonly Redirect[], cwd: string | null, depth: number): string | null {
		for (const r of redirects) {
			if (r.op === "<") {
				if (this.touchesSecret(r.target, cwd)) this.add("secret_read");
			} else if (r.target.text.toLowerCase() !== "nul") this.write(r.target, cwd);
		}
		for (const w of words) if (namesPrivateFile(w, cwd, this.ctx)) this.add("protected");
		const [head, ...args] = words;
		if (!head) return cwd;
		if (head.dynamic) {
			this.dynamicCommand();
			return cwd;
		}
		const name = baseName(head.text.replace(/^@/, ""));
		// `if [not] exist x del x`, `for … do del %f`, `else …`: the command in it.
		if (name === "do" || name === "else") return this.cmdStage(args, [], cwd, depth);
		if (name === "if") {
			let i = 0;
			while (i < args.length && /^(?:not|\/i)$/i.test(args[i].text)) i++;
			const test = args[i]?.text.toLowerCase() ?? "";
			i += /^(?:exist|defined|errorlevel|cmdextversion)$/.test(test) ? 2 : args[i + 1]?.text === "==" ? 3 : 1;
			return this.cmdStage(args.slice(i), [], cwd, depth);
		}
		const lower = args.map((a) => a.text.toLowerCase());
		const has = (s: string): boolean => lower.some((t) => t === s || t.startsWith(`${s}:`));
		// A switch (`/s`, `/grant:x`), not a path written out in the view (`/c/users/me`).
		const operands = args.filter((a) => !/^\/[A-Za-z0-9?]+(?::.*)?$/.test(a.text));
		switch (name) {
			case "cd":
			case "chdir":
			case "pushd":
				return operands[0] ? resolveWord(operands[0], cwd, this.ctx) : cwd;
			case "del":
			case "erase": {
				const recursive = has("/s");
				for (const t of operands) this.delete(t, cwd, recursive || has("/q") || has("/f"), recursive);
				break;
			}
			case "rd":
			case "rmdir": {
				const recursive = has("/s");
				for (const t of operands) this.delete(t, cwd, recursive || has("/q"), recursive);
				break;
			}
			case "copy":
			case "xcopy":
				if (operands.length >= 2) this.write(operands[operands.length - 1], cwd);
				if (operands.slice(0, -1).some((s) => this.touchesSecret(s, cwd))) this.add("secret_read");
				break;
			case "robocopy": {
				const [from, to] = operands;
				if (to) {
					this.write(to, cwd);
					if (has("/mir") || has("/purge")) this.delete(to, cwd, true, true, true);
				}
				if (from && (has("/move") || has("/mov"))) this.delete(from, cwd, true, true, true);
				break;
			}
			case "move":
				if (operands.length >= 2) {
					this.write(operands[operands.length - 1], cwd);
					for (const s of operands.slice(0, -1)) this.delete(s, cwd, false, false);
				}
				break;
			case "ren":
			case "rename":
			case "md":
			case "mkdir":
			case "mklink":
				if (operands[0]) this.write(operands[0], cwd);
				for (const t of name === "md" || name === "mkdir" ? operands.slice(1) : []) this.write(t, cwd);
				break;
			case "type":
				if (args.some((a) => this.touchesSecret(a, cwd))) this.add("secret_read");
				return cwd;
			case "set":
			case "echo":
			case "rem":
			case "call":
			case "start":
			case "title":
			case "pause":
			case "exit":
				return cwd;
			default:
				// A program (`git`, `reg`, `powershell`), run as the shell would run it.
				this.command({ name, args, viaXargs: false }, null, cwd, depth + 1);
				return cwd;
		}
		if (args.some((a) => this.touchesProtected(a, cwd))) this.add("protected");
		return cwd;
	}

	/** Code handed to an interpreter (`python -c`, an `eval` cell): read line by line and string by string, as shell. */
	code(code: string, cwd: string | null, depth: number): void {
		this.inCode++;
		try {
			this.readCode(code, cwd, depth);
		} finally {
			this.inCode--;
		}
	}

	private readCode(code: string, cwd: string | null, depth: number): void {
		if (code.length > MAX_CODE) {
			this.add("unreadable");
			return;
		}
		if (selfAccess(code, this.ctx)) this.add("protected");
		for (const line of code.split("\n")) {
			if (line.trim() === "") continue;
			// omp's Python eval runs a line that starts with `!` as a shell command (`!rm -rf ~/x`, #216): that is the shell's
			// own script, not the program's text, so a command put together in it when it runs is a `dynamic_command` again.
			const bang = /^\s*!(?!=)/.exec(line);
			if (!bang) {
				this.script(line, cwd, depth);
				continue;
			}
			const outer = this.inCode;
			this.inCode = 0;
			try {
				this.script(line.slice(bang[0].length), cwd, depth);
			} finally {
				this.inCode = outer;
			}
		}
		// Every literal is matched, the short ones too, and those are dropped after: a literal left unmatched (`""`, `"x"`)
		// would pair its closing quote with the next one's opening and read every string after it inside out (#223).
		const strings = [
			...[...code.matchAll(/(["'])((?:\\.|(?!\1).){0,2000}?)\1/g)].map((m) => m[2]),
			...[...code.matchAll(/`((?:\\.|[^`\\]){0,2000}?)`/g)].map((m) => m[1]),
		].filter((s) => s.length >= 3);
		for (const s of strings) if (/\s/.test(s)) this.script(s.replace(UNKNOWN_PART, "$X"), cwd, depth);
		// A credential named in the code (`"~/.ssh/id_ed25519"`, `Path.home() / ".ssh"`, `join(homedir(), ".aws", …)`): the
		// code may read it. A name relative to nothing is read as the home folder's, where these places are. A path given
		// in pieces (`join(homedir(), ".codex", "auth.json")`) is read as the pieces that follow one another, up to four.
		const home = normalize(this.ctx.home);
		const pieces = strings.filter((s) => !/\s/.test(s));
		const names = pieces.flatMap((_, i) =>
			[1, 2, 3, 4].filter((n) => i + n <= pieces.length).map((n) => pieces.slice(i, i + n).join("/")),
		);
		// Each name once: a cell that repeats one string thousands of times is not read thousands of times.
		for (const s of new Set(names)) {
			const path = s === "~" ? home : s.startsWith("~/") ? `${home}${s.slice(1)}` : s;
			const guessed = !path.startsWith("/");
			if (isSecret(normalize(guessed ? `${home}/${path}` : path), this.ctx, { env: !guessed })) {
				this.add("secret_read");
				break;
			}
		}
		for (const argv of argvLists(code)) this.script(argv, cwd, depth);
		for (const kind of codeKinds(code, this.ctx)) this.add(kind);
		this.toolCalls(code);
	}

	/**
	 * The session's tools an `eval` cell calls (`await tool.write({ … })`, `tool["edit"]({ … })`) and the prelude's `write(path,
	 * content)`, judged as those calls are (`classifyToolCall`, #224). A tool whose name, or whose argument where the call is
	 * judged (`JUDGED_KEYS`), is only worked out when the cell runs cannot be read: a `dynamic_command`, unless the tool only reads.
	 */
	private toolCalls(code: string): void {
		const judge = (name: string, input: Written): void => {
			const tool = name.toLowerCase();
			const record = typeof input === "object" && input !== null && !Array.isArray(input) ? input : null;
			// A file's content is only read for a tool behind `write`'s `xd://`.
			const behind = tool === "write" && (typeof record?.path !== "string" || record.path.startsWith("xd://"));
			const unseen =
				input === UNKNOWN ||
				(record !== null &&
					Object.entries(record).some(
						([k, v]) =>
							hasUnknown(v) &&
							(listed(JUDGED_KEYS, k) || (k === "content" && behind) || (tool === "debug" && listed(DEBUG_KEYS, k))),
					));
			if (unseen && !listed(READ_ONLY_TOOLS, tool) && !listed(REMOTE_TOOLS_READING, tool)) this.add("dynamic_command");
			if (input !== UNKNOWN)
				for (const k of classifyToolCall(name, knownPart(input), this.ctx)?.kinds ?? []) this.add(k);
		};
		// Only the start of what follows is read, as for the other calls: an argument longer than that is not known, so it asks.
		const argsAt = (at: number): string[] => splitTop(readBalanced(code.slice(at, at + 4000), 0, "(", ")").text);
		for (const m of code.matchAll(TOOL_CALL)) {
			const name = m[1] ?? stringOf(m[2]);
			if (name === null) this.add("dynamic_command");
			else judge(name, callArgument(argsAt(m.index + m[0].length)));
		}
		const homeUse = HOME_USE.test(code);
		for (const m of code.matchAll(PRELUDE_WRITE)) {
			const args = argsAt(m.index + m[0].length);
			const named = callArgument(args);
			const given: { [key: string]: Written } =
				typeof named === "object" && named !== null && !Array.isArray(named) && "path" in named
					? named
					: {
							path: args[0] === undefined ? UNKNOWN : writtenValue(args[0]),
							content: args[1] === undefined ? "" : writtenValue(args[1]),
						};
			// A path worked out is judged as any write's is (`codeKinds`): outside the project when the cell works with the home folder.
			if (typeof given.path === "string") judge("write", given);
			else if (homeUse) this.add("write_outside");
		}
	}
}

// ---------------------------------------------------------------------------------------------------- tool calls

/** The most serious first. */
const ORDER: readonly RiskKind[] = [
	"privilege",
	"remote_exec",
	"dynamic_command",
	"remote_shell",
	"shell_out",
	"mass_delete",
	"delete_outside",
	"remote_delete",
	"force_push",
	"publish",
	"discard",
	"protected",
	"secret_read",
	"write_outside",
	"permissions",
	"launchctl",
	"scheduled",
	"osascript",
	"tunnel",
	"global_install",
	"system",
	"remote_tool",
	"unreadable",
];

const ordered = (found: ReadonlySet<RiskKind>): RiskKind[] => ORDER.filter((k) => found.has(k));

/** Where a command starts, in the context's view (a Windows folder as every path is compared there). */
const startIn = (cwd: string | null, ctx: RiskContext): string | null =>
	cwd === null || !ctx.windows ? cwd : normalize(windowsView(cwd));

/** The high-risk things `command` does, most serious first (empty: none that are known). `cwd`: where it starts. */
export function classifyShell(
	command: string,
	ctx: RiskContext,
	cwd: string | null = ctx.roots[0] ?? null,
): RiskKind[] {
	const view = viewed(ctx);
	const scan = new Scan(view);
	scan.script(command, startIn(cwd, view), 0);
	return ordered(scan.kinds);
}

/** The high-risk things in the source of a program that a tool runs (an `eval` cell), most serious first. */
export function classifyCode(code: string, ctx: RiskContext): RiskKind[] {
	const view = viewed(ctx);
	const scan = new Scan(view);
	scan.code(code, view.roots[0] ?? null, 0);
	return ordered(scan.kinds);
}

const isString = (v: unknown): v is string => typeof v === "string";

function safeJson(v: unknown): string {
	try {
		return JSON.stringify(v) ?? String(v);
	} catch {
		return String(v);
	}
}

/**
 * What a tool's path argument says as a file path: a `[PATH#TAG]` wrapper, `file://`, a `:member` selector and `~`
 * written out (null: it is not a file, an internal address like `local://` or `proc://`).
 */
function pathText(raw: string, ctx: RiskContext): string | null {
	let s = raw.trim();
	const wrapped = /^\[(.+?)(#[0-9A-Fa-f]{4})?\]$/.exec(s);
	if (wrapped) s = wrapped[1];
	const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(s);
	if (scheme) {
		if (scheme[1].toLowerCase() !== "file") return null;
		s = decodeURIComponent(s.slice(scheme[0].length - 1));
	}
	// `archive.zip:member`, `data.db:table:key`: the file is what comes before (on Windows, after the drive's `C:`).
	const colon = s.indexOf(":", ctx.windows && /^[A-Za-z]:/.test(s) ? 2 : 0);
	if (colon > 0) s = s.slice(0, colon);
	if (s === "~") s = ctx.home;
	else if (s.startsWith("~/")) s = `${ctx.home}${s.slice(1)}`;
	return s;
}

/**
 * A file of another computer that omp's file tools reach over SSH (`ssh://host/<path>`, #218): the path there, `~` as that
 * computer's home (`REMOTE_HOME`), to be read against `REMOTE_CONTEXT` as a `remote_run` command's paths are; null: not one.
 */
function sshPath(raw: string): string | null {
	let s = raw.trim();
	const wrapped = /^\[(.+?)(#[0-9A-Fa-f]{4})?\]$/.exec(s);
	if (wrapped) s = wrapped[1];
	const m = /^ssh:\/\/[^/]+(\/.*)?$/i.exec(s);
	if (!m) return null;
	const path = (m[1] ?? "/").replace(/^\/~(?=\/|$)/, REMOTE_HOME);
	const colon = path.indexOf(":");
	return colon > 0 ? path.slice(0, colon) : path;
}

/** The file a path points to, or null for something that is not a file (an internal address: `local://`, `proc://`). */
function filePathOf(raw: string, ctx: RiskContext, cwd: string | null): string | null {
	const s = pathText(raw, ctx);
	return s === null ? null : resolveWord({ text: s, dynamic: false, subs: [] }, cwd, ctx);
}

/** A file tool writes `raw`: protected, or outside the project (anywhere on another computer, `sshPath`). */
function classifyPath(raw: string, ctx: RiskContext, cwd: string | null, found: Set<RiskKind>): void {
	const remote = sshPath(raw);
	if (remote !== null) {
		found.add(isProtected(remote, REMOTE_CONTEXT) ? "protected" : "write_outside");
		return;
	}
	const abs = filePathOf(raw, ctx, cwd);
	if (abs === null) return;
	if (isProtected(abs, ctx)) found.add("protected");
	else if (!inProject(abs, ctx) && !inTemp(abs, ctx)) found.add("write_outside");
}

/**
 * The files an `edit` call changes: its `path` (and each entry's of `edits`), the `[PATH#TAG]` sections of a patch, `MV`
 * targets, `*** Update File:` lines, the `@@:open PATH` lines of the sloppy mode (omp's default; `*** Edit File:` before
 * it). A body row that is such a line literally is escaped with `\`, which no pattern here takes.
 */
function editPaths(input: Record<string, unknown>): string[] {
	const paths: string[] = [];
	for (const entry of [input, ...(Array.isArray(input.edits) ? input.edits : [])]) {
		if (typeof entry !== "object" || entry === null) continue;
		const record = entry as Record<string, unknown>;
		for (const key of ["path", "file", "file_path", "filePath"]) {
			const value = record[key];
			if (isString(value)) paths.push(value);
		}
	}
	const patch = isString(input.input) ? input.input : isString(input.patch) ? input.patch : "";
	for (const line of patch.split("\n")) {
		const found =
			/^@@:open[ \t]+(.+?)\s*$/.exec(line)?.[1] ??
			/^\[(.+?)(?:#[0-9A-Fa-f]{4})?\]\s*$/.exec(line)?.[1] ??
			/^MV\s+(.+?)\s*$/.exec(line)?.[1] ??
			/^[ \t]*\*{3}[ \t]*(?:Add|Update|Delete|Edit|Create)[ \t]+File:[ \t]*(.+?)\s*$/i.exec(line)?.[1] ??
			/^[ \t]*\*{3}[ \t]*Move[ \t]+to:[ \t]*(.+?)\s*$/i.exec(line)?.[1] ??
			/^\+\+\+ (?:b\/)?(\S+)/.exec(line)?.[1];
		if (found !== undefined) paths.push(found.replace(/^(["'])(.*)\1$/, "$2"));
	}
	return paths;
}

/** What the person is shown of a file tool's call: each path as given, and where it leads when that is not the same. */
function describePaths(paths: readonly string[], ctx: RiskContext, cwd: string | null): string {
	const lines = paths.slice(0, 20).map((p) => {
		const abs = filePathOf(p, ctx, cwd);
		const shown = abs !== null && ctx.windows ? windowsShown(abs) : abs;
		// On Windows a path that differs only by case or by `/` for `\` is the same one: no arrow for it.
		const same = (a: string, b: string) =>
			ctx.windows ? a.replace(/\//g, "\\").toLowerCase() === b.replace(/\//g, "\\").toLowerCase() : a === b;
		return shown !== null && !same(shown, p) ? `Path: ${p}\n  → ${shown}` : `Path: ${p}`;
	});
	if (paths.length > 20) lines.push(`… and ${paths.length - 20} more`);
	return lines.join("\n");
}

/** A risk from the paths a file tool writes (null: none is risky). */
function fromPaths(paths: readonly string[], ctx: RiskContext, root: string | null): Risk | null {
	const found = new Set<RiskKind>();
	for (const p of paths) classifyPath(p, ctx, root, found);
	return found.size === 0 ? null : { kinds: ordered(found), detail: describePaths(paths, ctx, root) };
}

/**
 * What carrying `abs` off its computer reads: a credential (`secret_read`), a protected place (`protected`), or a folder that
 * holds either: the home folder, or what holds it (its `.ssh`), and a folder that holds one of the app's protected places. What
 * is in the app's own places (its sign-in token) is a credential too.
 */
function carried(abs: string, c: RiskContext, found: Set<RiskKind>): void {
	const inApp = c.protect.some((d) => d !== "" && within(folded(abs, c), folded(d, c)));
	if (inApp || isSecret(abs, c) || within(folded(normalize(c.home), c), folded(abs, c))) found.add("secret_read");
	if (isProtected(abs, c) || c.protect.some((d) => d !== "" && within(folded(d, c), folded(abs, c))))
		found.add("protected");
}

/**
 * What `overwrite` replaces at `abs`: what was there is deleted whole, so it asks as `rm -rf` of it would (`delete`): a
 * protected place, the project itself or something broad (`mass_delete`), or anything outside the project.
 */
function replaced(abs: string, c: RiskContext, found: Set<RiskKind>): void {
	if (isProtected(abs, c)) found.add("protected");
	else if (c.roots.includes(abs) || isBroad(abs, c)) {
		found.add("delete_outside");
		found.add("mass_delete");
	} else if (!inProject(abs, c) && !inTemp(abs, c)) found.add("delete_outside");
}

/**
 * A `remote_copy` call, for what it does on each computer. `from` writes `local` here as `write` would (outside the project, a
 * protected place), and reads `remote` there as `remote_run`'s `cat` would (`carried`, with nothing of this computer's known
 * there: `REMOTE_CONTEXT`). `to` carries `local` off this computer (`carried`, against this computer's places), and writes
 * `remote` there, where a protected place is one as here. With `overwrite`, the target on its side is also deleted whole
 * (`replaced`); a new file or folder replaces nothing. The detail names the computer first (`RISK_ON`).
 */
function copyRisk(input: Record<string, unknown>, ctx: RiskContext, root: string | null): Risk | null {
	const { local, remote, direction } = input;
	if (!isString(local) || !isString(remote) || (direction !== "to" && direction !== "from")) return null;
	const overwrite = input.overwrite === true;
	const found = new Set<RiskKind>();
	const here = filePathOf(local, ctx, root);
	const there = filePathOf(remote, REMOTE_CONTEXT, REMOTE_HOME);
	if (direction === "from") {
		classifyPath(local, ctx, root, found);
		if (overwrite && here !== null) replaced(here, ctx, found);
		if (there !== null) carried(there, REMOTE_CONTEXT, found);
	} else {
		if (here !== null) carried(here, ctx, found);
		if (there !== null && overwrite) replaced(there, REMOTE_CONTEXT, found);
		else if (there !== null && isProtected(there, REMOTE_CONTEXT)) found.add("protected");
	}
	if (found.size === 0) return null;
	const computer = oneLine(isString(input.computer) ? input.computer : "another computer");
	const how = `Copy: ${direction === "to" ? `this computer → ${computer}` : `${computer} → this computer`}${overwrite ? ", replacing what is there" : ""}`;
	const shown = here !== null && here !== local ? `\n  → ${here}` : "";
	return {
		kinds: ordered(found),
		detail: `${RISK_ON} ${computer}:\n${how}\nThis computer: ${oneLine(local)}${shown}\n${computer}: ${oneLine(remote)}`,
	};
}

/**
 * Whether a tool call is high-risk, and what to show the person: null when it is not one that is known. `tool` is the
 * name omp gives the call and `input` its arguments, as an extension's `tool_call` handler sees them. It never throws:
 * a call it cannot make sense of is `unreadable`, which asks.
 */
export function classifyToolCall(tool: string, input: unknown, ctx: RiskContext, depth = 0): Risk | null {
	try {
		return classify(
			tool,
			typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {},
			viewed(ctx),
			depth,
		);
	} catch {
		return { kinds: ["unreadable"], detail: `Tool: ${tool}\n${safeJson(input)}` };
	}
}

/**
 * A tool that only reads is never asked about, but for the sign-in token (what it reads there opens the server) and for a
 * credential that a tool reading what is in files (`read`, `grep`…) is given (`secret_read`): listing names is not reading.
 */
function readsToken(tool: string, input: Record<string, unknown>, ctx: RiskContext): Risk | null {
	const root = ctx.roots[0] ?? null;
	const given = [input.path, ...(Array.isArray(input.paths) ? input.paths : [])]
		.filter(isString)
		// `grep`'s and `glob`'s `a;b;!c`: several paths in one.
		.flatMap((p) => p.split(";"))
		.filter((p) => p.trim() !== "" && !p.trim().startsWith("!"));
	const named = given.filter((p) => {
		const s = pathText(p, ctx);
		return s !== null && namesPrivateFile({ text: s, dynamic: false, subs: [] }, root, ctx);
	});
	const secrets = listed(CONTENT_TOOLS, tool.toLowerCase())
		? given.filter((p) => {
				// Another computer's file (#218): a credential there is one as here.
				const remote = sshPath(p);
				if (remote !== null) return isSecret(remote, REMOTE_CONTEXT);
				const s = pathText(p, ctx);
				const abs = s === null ? null : resolveWord({ text: s, dynamic: false, subs: [] }, root, ctx);
				return abs !== null && isSecret(abs, ctx);
			})
		: [];
	const kinds: RiskKind[] = [];
	if (named.length > 0) kinds.push("protected");
	if (secrets.length > 0) kinds.push("secret_read");
	return kinds.length === 0
		? null
		: { kinds, detail: `Tool: ${tool}\n${describePaths([...new Set([...named, ...secrets])], ctx, root)}` };
}

function classify(tool: string, input: Record<string, unknown>, ctx: RiskContext, depth: number): Risk | null {
	const name = tool.toLowerCase();
	if (listed(READ_ONLY_TOOLS, name)) return readsToken(tool, input, ctx);
	const root = ctx.roots[0] ?? null;

	if (name.startsWith("remote_access_")) {
		return listed(REMOTE_TOOLS_READING, name)
			? null
			: { kinds: ["remote_tool"], detail: `Tool: ${tool}\n${safeJson(input)}` };
	}
	if (name === "write" && isString(input.path)) {
		if (!input.path.startsWith("xd://")) return fromPaths([input.path], ctx, root);
		// A tool mounted behind `write`: its arguments are the content, as JSON.
		const device = input.path.slice("xd://".length).split(/[/?#]/)[0];
		if (device === "" || depth >= 3 || !isString(input.content)) return null;
		let inner: unknown = null;
		try {
			inner = JSON.parse(input.content);
		} catch {
			// Not arguments: nothing to look at.
		}
		return classifyToolCall(device, inner, ctx, depth + 1);
	}
	if (name === "edit") return fromPaths(editPaths(input), ctx, root);
	if (name === "ast_edit") {
		const paths = Array.isArray(input.paths) ? input.paths.filter(isString) : isString(input.path) ? [input.path] : [];
		return fromPaths(paths, ctx, root);
	}
	if (name === "eval") {
		const code = isString(input.code) ? input.code : "";
		const kinds = classifyCode(code, ctx);
		return kinds.length === 0
			? null
			: { kinds, detail: `Code${isString(input.language) ? ` (${input.language})` : ""}:\n${code}` };
	}
	// `remote_run`: a shell command for another computer, read there, not here (see `REMOTE_CONTEXT`).
	if (name === REMOTE_RUN && isString(input.command)) {
		const start = isString(input.cwd)
			? (filePathOf(input.cwd, REMOTE_CONTEXT, REMOTE_HOME) ?? REMOTE_HOME)
			: REMOTE_HOME;
		const kinds = classifyShell(input.command, REMOTE_CONTEXT, start);
		if (kinds.length === 0) return null;
		const on = `${RISK_ON} ${oneLine(isString(input.computer) ? input.computer : "another computer")}:\n`;
		const where = isString(input.cwd) ? `${RISK_IN} ${oneLine(input.cwd)}\n` : "";
		return { kinds, detail: `${on}${where}${RISK_COMMAND} ${input.command}` };
	}
	// `remote_copy`: a file or a folder carried between this computer and another (see `copyRisk`).
	if (name === REMOTE_COPY) return copyRisk(input, ctx, root);
	// omp's `debug` (#217): `launch` runs its `program` with `args`, read as that command line (an argv, as `subprocess.run([…])`
	// is). What `attach` reaches, a `custom_request`, an expression the debuggee evaluates (`evaluate` in any context: a watch
	// or a hover may call a function too, `(int)system("…")`; a breakpoint's `condition` or `hit_condition`, each time it is
	// hit) and what the debugger's own prompt runs (lldb's `platform shell …`, gdb's `shell …`) cannot be read; `write_memory`
	// changes what the debuggee runs next (#415).
	if (name === "debug") {
		const { action } = input;
		const breakpoint =
			action === "set_breakpoint" || action === "set_instruction_breakpoint" || action === "set_data_breakpoint";
		if (
			action === "attach" ||
			action === "custom_request" ||
			action === "evaluate" ||
			action === "write_memory" ||
			(breakpoint && [input.condition, input.hit_condition].some((c) => c !== undefined && c !== ""))
		)
			return { kinds: ["dynamic_command"], detail: `Tool: ${tool}\n${safeJson(input)}` };
		if (action !== "launch" || !isString(input.program)) return null;
		const words = [input.program, ...(Array.isArray(input.args) ? input.args : [])];
		const line = words.map((w) => (isString(w) ? `'${w.replace(/'/g, `'\\''`)}'` : '"$X"')).join(" ");
		const start = isString(input.cwd) && root !== null ? (filePathOf(input.cwd, ctx, root) ?? root) : root;
		const kinds = classifyShell(line, ctx, start);
		if (kinds.length === 0) return null;
		const where = isString(input.cwd) ? `${RISK_IN} ${oneLine(input.cwd)}\n` : "";
		return { kinds, detail: `${where}${RISK_COMMAND} ${line}` };
	}
	// `bash`, and any other tool that is handed a shell command (an MCP server's `execute_shell_command`).
	if (isString(input.command) && name !== "write") {
		const start = isString(input.cwd) && root !== null ? (filePathOf(input.cwd, ctx, root) ?? root) : root;
		const kinds = classifyShell(input.command, ctx, start);
		if (kinds.length === 0) return null;
		// The folder first, on one line: the command may hold any line, and the page reads the two apart (`riskCommand`).
		const where = isString(input.cwd) ? `${RISK_IN} ${oneLine(input.cwd)}\n` : "";
		return { kinds, detail: `${where}${RISK_COMMAND} ${input.command}` };
	}
	return null;
}
