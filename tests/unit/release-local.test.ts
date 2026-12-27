// needs: posixShell
import { afterEach, beforeEach, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { ALLOWED, ALLOWED_NAMES } from "../../scripts/check-authors.ts";
import { liveE2e } from "../../scripts/live-e2e.ts";
import { pollUntil, processExists } from "../support/poll.ts";

/**
 * scripts/release-local.ts against stand-ins: a throwaway repository with a bare "origin", and `gh`, `npm` and `bun`
 * scripts first on PATH that only log what they were asked. Nothing real is ever published: the release script sees
 * the stubs, never GitHub or the registry. The `gh` stand-in answers CI's runs of the commit asked for with a run that
 * succeeded, unless the test says otherwise (STUB_CI).
 */

const SCRIPT = join(import.meta.dir, "..", "..", "scripts", "release-local.ts");
const TAG = "v9.9.9";

let base: string;
let repo: string;
let stubs: string;
let scratch: string;
let log: string;

function git(...cmd: string[]): string {
	const r = Bun.spawnSync(["git", ...cmd], { cwd: repo, stdout: "pipe", stderr: "pipe" });
	if (r.exitCode !== 0) throw new Error(`git ${cmd.join(" ")}: ${r.stderr.toString()}`);
	return r.stdout.toString().trim();
}

function stub(name: string, body: string): void {
	const path = join(stubs, name);
	writeFileSync(path, `#!/bin/sh\n${body}\n`);
	chmodSync(path, 0o755);
}

beforeEach(() => {
	base = mkdtempSync(join(tmpdir(), "ompw-release-test-"));
	repo = join(base, "repo");
	stubs = join(base, "stubs");
	scratch = join(base, "scratch");
	log = join(base, "calls.log");
	for (const d of [repo, stubs, scratch, join(base, "origin.git")]) mkdirSync(d, { recursive: true });
	Bun.spawnSync(["git", "init", "--bare", "-q", join(base, "origin.git")]);
	git("init", "-q", "-b", "main");
	git("config", "user.email", "t@example.test");
	git("config", "user.name", "t");
	git("remote", "add", "origin", join(base, "origin.git"));
	writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "omp-webui", version: "9.9.9" }));
	mkdirSync(join(repo, "release-notes"));
	writeFileSync(join(repo, "release-notes", `${TAG}.md`), "notes\n");
	writeFileSync(join(repo, "release-notes", "_install.md"), "install\n");
	git("add", "-A");
	git("commit", "-q", "-m", "release");
	git("tag", TAG);
	git("push", "-q", "origin", "HEAD", TAG);

	stub(
		"gh",
		`echo "gh $*" >> "${log}"
case "$1 $2" in
"api repos/9s94ttyfct-bit/omp-webui") echo "\${STUB_REPO_VIS:-private}" ;;
"api -i") printf 'HTTP/2.0 200 OK\nX-Oauth-Scopes: %s\n\n{}\n' "\${STUB_SCOPES-repo}" ;;
"release view") [ -n "$STUB_RELEASE_EXISTS" ] || exit 1 ;;
"release create") echo "tag at release: here=$(git tag -l ${TAG}) origin=$(git ls-remote --tags origin refs/tags/${TAG} | cut -f1)" >> "${log}" ;;
"release edit")
  while [ $# -gt 0 ]; do if [ "$1" = --notes-file ]; then cp "$2" "${base}/edited-body"; fi; shift; done ;;
"api repos/9s94ttyfct-bit/omp-webui/actions/workflows/ci.yml/runs?head_sha="*)
  sha=\${2#*head_sha=}; sha=\${sha%%&*}
  run() { printf '{"id":%s,"head_sha":"%s","event":"%s","status":"%s","conclusion":%s,"created_at":"%s","html_url":"https://github.com/runs/%s"}' "$6" "$1" "$2" "$3" "$4" "$5" "$6"; }
  case "\${STUB_CI:-success}" in
  none) runs="" ;;
  success) runs=$(run "$sha" push completed '"success"' 2026-01-01T00:00:00Z 1) ;;
  failure) runs=$(run "$sha" push completed '"failure"' 2026-01-01T00:00:00Z 2) ;;
  in_progress) runs=$(run "$sha" push in_progress null 2026-01-01T00:00:00Z 3) ;;
  rerun) runs="$(run "$sha" push completed '"failure"' 2026-01-01T00:00:00Z 4),$(run "$sha" workflow_dispatch completed '"success"' 2026-01-02T00:00:00Z 5)" ;;
  docs) runs=$(run "$sha" push completed '"success"' 2026-01-01T00:00:00Z 8) ;;
  packaging) runs="$(run "$sha" push completed '"success"' 2026-01-01T00:00:00Z 8),$(run "$sha" workflow_dispatch in_progress null 2026-01-02T00:00:00Z 10)" ;;
  packaging_failed) runs="$(run "$sha" push completed '"success"' 2026-01-01T00:00:00Z 8),$(run "$sha" workflow_dispatch completed '"failure"' 2026-01-02T00:00:00Z 11)" ;;
  docs_after_code) runs="$(run "$sha" workflow_dispatch completed '"success"' 2026-01-01T00:00:00Z 9),$(run "$sha" push completed '"success"' 2026-01-02T00:00:00Z 8)" ;;
  elsewhere) runs="$(run 0000000000000000000000000000000000000001 push completed '"success"' 2026-01-01T00:00:00Z 6),$(run "$sha" pull_request completed '"success"' 2026-01-01T00:00:00Z 7)" ;;
  esac
  printf '{"total_count":1,"workflow_runs":[%s]}\\n' "$runs" ;;
"api repos/9s94ttyfct-bit/omp-webui/actions/runs/"*)
  # The artifacts of a run: none for run 8 (an ordinary push, whose package jobs were skipped); the four
  # packages otherwise, less those a test says the run has not (STUB_NO_WINDOWS and the like, as for run download).
  id=\${2#*/actions/runs/}; id=\${id%%/*}
  names=""
  if [ "$id" != 8 ]; then
    [ -n "$STUB_NO_WINDOWS" ] || names="$names omp-webui-windows-x64"
    [ -n "$STUB_NO_WINDOWS_ARM" ] || names="$names omp-webui-windows-arm64"
    names="$names omp-webui-linux-x64"
    [ -n "$STUB_NO_LINUX" ] || names="$names omp-webui-linux-arm64"
  fi
  list="" n=0
  for name in $names; do list="$list\${list:+,}{\\"name\\":\\"$name\\",\\"expired\\":false}"; n=$((n+1)); done
  printf '{"total_count":%s,"artifacts":[%s]}\\n' "$n" "$list" ;;
"run download")
  # The artifact of the CI run asked for (-n), the file CI uploads in it: a Windows launcher's zip or a Linux package's
  # tarball. STUB_NO_WINDOWS: the run has no x64 Windows zip; STUB_NO_WINDOWS_ARM: no arm64 Windows zip; STUB_NO_LINUX:
  # no arm64 Linux tarball.
  name="" dir=""
  while [ $# -gt 0 ]; do case "$1" in -n) name=$2 ;; -D) dir=$2 ;; esac; shift; done
  missing() { echo "no artifact matches any of the names or patterns provided" >&2; exit 1; }
  case "$name" in
  omp-webui-windows-x64) [ -z "$STUB_NO_WINDOWS" ] || missing; : > "$dir/$name.zip" ;;
  omp-webui-windows-arm64) [ -z "$STUB_NO_WINDOWS_ARM" ] || missing; : > "$dir/$name.zip" ;;
  omp-webui-linux-arm64) [ -z "$STUB_NO_LINUX" ] || missing; : > "$dir/$name.tar.gz" ;;
  omp-webui-linux-*) : > "$dir/$name.tar.gz" ;;
  *) missing ;;
  esac ;;
esac`,
	);
	// Nothing is published to npm any more: a call to it is only logged, for the tests that say there is none.
	stub("npm", `echo "npm $*" >> "${log}"`);
	stub(
		"bun",
		`echo "bun $*" >> "${log}"
case "$1 $2" in "run test:mac"|"run test:live") echo "$2 workers: \${OMPW_TEST_WORKERS:-unset}" >> "${log}" ;; esac
if [ "$1 $2" = "run dmg" ] && [ -z "$STUB_DMG_FAIL" ]; then mkdir -p dist; : > "dist/omp-webui-${TAG}.dmg"; fi
if [ "$1 $2" = "run test:mac" ] && [ -n "$STUB_MAC_FAIL" ]; then exit 1; fi
if [ "$1 $2" = "run test:live" ] && [ -n "$STUB_LIVE_FAIL" ]; then exit 1; fi
if [ "$1 $2" = "run dmg" ] && [ -n "$STUB_DMG_FAIL" ]; then exit 1; fi
if [ "$1 $2" = "run app" ]; then echo "tag at app: here=$(git tag -l ${TAG}) origin=$(git ls-remote --tags origin refs/tags/${TAG} | cut -f1)" >> "${log}"; fi
if [ -n "$STUB_BUN_HANG" ] && [ "$1" = install ]; then exec sleep 60; fi
if [ -n "$STUB_BUN_GRANDCHILD" ] && [ "$1" = install ]; then sleep 60 & echo $! > "${base}/grandchild.pid"; wait; fi`,
	);
	// The signing identity this machine would have (scripts/signing-identity.ts); a test says when it is not there.
	stub(
		"security",
		`if [ -n "$STUB_NO_IDENTITY" ]; then printf 'Policy: Code Signing\\n     0 identities found\\n'
else printf 'Policy: Code Signing\\n  1) 441EEF68726ACE2993CD986CDA7B75C18A1C0E9C "omp-webui local signing" (CSSMERR_TP_NOT_TRUSTED)\\n'; fi`,
	);
	// The desktop session and Finder this machine would have; a test says what is not there.
	stub("launchctl", `echo "\${STUB_SESSION:-Aqua}"`);
	stub(
		"osascript",
		`if [ -n "$STUB_FINDER_FAIL" ]; then echo "execution error: Not authorized to send Apple events to Finder. (-1743)" >&2; exit 1; fi`,
	);
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

type ReleaseProcess = Bun.Subprocess<"ignore", "pipe", "pipe">;

function release(extra: string[] = [], env: Record<string, string> = {}, allTests = false): ReleaseProcess {
	return Bun.spawn([process.execPath, SCRIPT, TAG, ...(!allTests ? ["--skip-tests"] : []), ...extra], {
		cwd: repo,
		env: {
			...process.env,
			PATH: `${stubs}:${process.env.PATH}`,
			OMPW_RELEASE_ROOT: repo,
			TMPDIR: scratch,
			...env,
		},
		stdout: "pipe",
		stderr: "pipe",
	});
}

async function finish(proc: ReleaseProcess) {
	const [out, err, code] = await Promise.all([
		new Response(proc.stdout as ReadableStream).text(),
		new Response(proc.stderr as ReadableStream).text(),
		proc.exited,
	]);
	return { out: out + err, code };
}

const calls = () => (Bun.file(log).size ? readFileSync(log, "utf8") : "");
const leftovers = () => readdirSync(scratch);
const worktrees = () =>
	git("worktree", "list", "--porcelain")
		.split("\n")
		.filter((l) => l.startsWith("worktree "));

/** The commit the tag points at here, or "" without one. */
const localTag = () => git("tag", "-l", TAG) && git("rev-parse", `${TAG}^{commit}`);
/** The commit the tag points at on origin, or "" without one. */
function originTag(): string {
	const refs = git("ls-remote", "--tags", "origin", `refs/tags/${TAG}`, `refs/tags/${TAG}^{}`);
	if (!refs) return "";
	const lines = refs.split("\n").map((l) => l.split("\t"));
	return (lines.find(([, ref]) => ref.endsWith("^{}")) ?? lines[0])[0];
}
/** No tag yet, here or on origin: what a release now starts from. */
function untag(): void {
	git("tag", "-d", TAG);
	git("push", "-q", "origin", `:refs/tags/${TAG}`);
}

test("a public repository does not stop the release: the app's updater needs it public", async () => {
	const r = await finish(release(["--dry-run"], { STUB_REPO_VIS: "public" }));
	expect(r.code).toBe(0);
	expect(r.out).toContain("repo: public");
	expect(r.out).toContain("Dry run");
	expect(r.out).not.toContain("WARNING");
});

test("a repository that is still private releases too, and says that no installed app will see it", async () => {
	const r = await finish(release(["--dry-run"], { STUB_REPO_VIS: "private" }));
	expect(r.code).toBe(0);
	expect(r.out).toContain("WARNING: the repository is private");
	expect(r.out).toContain("until the repository is public");
	expect(r.out).toContain("Dry run");
});

test("the visibility is only read, never changed: no call writes to the repository", async () => {
	const r = await finish(release([], { STUB_REPO_VIS: "private" }));
	expect(r.code).toBe(0);
	const seen = calls();
	expect(seen).toContain("gh api repos/9s94ttyfct-bit/omp-webui");
	expect(seen).not.toMatch(/repo edit|--method|-X |--field|--raw-field|-f visibility|visibility=/);
});

test("a local tag that is not the commit on origin stops it, and neither tag is moved or deleted (#782)", async () => {
	const first = git("rev-parse", "HEAD");
	writeFileSync(join(repo, "later.txt"), "x");
	git("add", "-A");
	git("commit", "-q", "-m", "later");
	git("tag", "-f", TAG);
	const r = await finish(release());
	expect(r.code).toBe(1);
	expect(r.out).toMatch(/v9\.9\.9 is [0-9a-f]{40} here but [0-9a-f]{40} on origin/);
	expect(r.out).toContain("nothing was moved or deleted");
	expect(localTag()).toBe(git("rev-parse", "HEAD"));
	expect(originTag()).toBe(first);
	expect(calls()).toBe("");
	expect(leftovers()).toEqual([]);
});

test("an annotated tag is compared by the commit it points at", async () => {
	git("tag", "-f", "-a", "-m", "annotated", TAG);
	git("push", "-q", "-f", "origin", TAG);
	const r = await finish(release(["--dry-run"]));
	expect(r.out).toContain("Dry run");
	expect(r.code).toBe(0);
});

test("a tag that is not on origin stops it", async () => {
	git("tag", "v9.9.8");
	const proc = Bun.spawn([process.execPath, SCRIPT, "v9.9.8", "--skip-tests"], {
		cwd: repo,
		env: { ...process.env, PATH: `${stubs}:${process.env.PATH}`, OMPW_RELEASE_ROOT: repo, TMPDIR: scratch },
		stdout: "pipe",
		stderr: "pipe",
	});
	const r = await finish(proc);
	expect(r.code).toBe(1);
	expect(r.out).toContain("v9.9.8 is not pushed");
	expect(calls()).toBe("");
});

// ------------------------------------------------------------------ CI must have passed on the commit

test("a commit CI has not run on is refused before anything is built or tagged", async () => {
	untag();
	const r = await finish(release([], { STUB_CI: "none" }, true));
	expect(r.code).toBe(1);
	expect(r.out).toContain(`CI has not run on ${git("rev-parse", "HEAD")}`);
	expect(r.out).toContain("nothing was built or tagged");
	expect(calls()).not.toContain("bun ");
	expect(localTag()).toBe("");
	expect(originTag()).toBe("");
	expect(leftovers()).toEqual([]);
});

test("a commit CI is still running on, or failed on, is refused with the run's link", async () => {
	untag();
	const running = await finish(release([], { STUB_CI: "in_progress" }, true));
	expect(running.code).toBe(1);
	expect(running.out).toContain("CI has not finished on");
	expect(running.out).toContain("(in_progress, https://github.com/runs/3)");
	const failed = await finish(release([], { STUB_CI: "failure" }, true));
	expect(failed.code).toBe(1);
	expect(failed.out).toContain("CI did not pass on");
	expect(failed.out).toContain("(failure, https://github.com/runs/2)");
	expect(calls()).not.toContain("bun ");
	expect(localTag()).toBe("");
	expect(originTag()).toBe("");
});

test("only a success on exactly this commit counts: another commit's, or a pull request's, does not", async () => {
	untag();
	const r = await finish(release([], { STUB_CI: "elsewhere" }, true));
	expect(r.code).toBe(1);
	expect(r.out).toContain("CI has not run on");
	expect(calls()).not.toContain("bun ");
});

test("a run that failed and then passed by hand counts as passed", async () => {
	const r = await finish(release(["--dry-run"], { STUB_CI: "rerun" }));
	expect(r.code).toBe(0);
	expect(r.out).toContain("CI passed on");
	expect(r.out).toContain("https://github.com/runs/5");
});

test("a green push does not hide a pending or failed release run or suggest dispatching it again", async () => {
	untag();
	for (const [state, reason] of [
		["packaging", "(in_progress, https://github.com/runs/10)"],
		["packaging_failed", "(failure, https://github.com/runs/11)"],
	] as const) {
		const r = await finish(release([], { STUB_CI: state }, true));
		expect(r.code).toBe(1);
		expect(r.out).toContain(reason);
		expect(r.out).not.toContain("gh workflow run CI");
		expect(calls()).not.toContain("run download");
	}
});

test("a passing run that built no packages is refused with the remedy, before anything is built", async () => {
	untag();
	const main = git("rev-parse", "HEAD");
	const r = await finish(release([], { STUB_CI: "docs" }, true));
	expect(r.code).toBe(1);
	expect(r.out).toContain(`CI passed on ${main} but built no packages`);
	expect(r.out).toContain("https://github.com/runs/8");
	expect(r.out).toContain("gh workflow run CI");
	expect(r.out).toContain("nothing was built or tagged");
	expect(r.out).not.toContain("gh exited");
	expect(calls()).not.toContain("bun ");
	expect(calls()).not.toContain("run download");
	expect(localTag()).toBe("");
	expect(originTag()).toBe("");
});

test("of the runs that passed, the one that built the packages is the release's, however recent the other", async () => {
	const r = await finish(release(["--dry-run"], { STUB_CI: "docs_after_code" }));
	expect(r.code).toBe(0);
	expect(r.out).toContain("https://github.com/runs/9");
	expect(calls()).toContain("gh run download 9 -n omp-webui-windows-x64 ");
	expect(calls()).not.toContain("gh run download 8 ");
});

test("an existing tag is re-published only once CI passed on its commit, --skip-tests included", async () => {
	const tagged = git("rev-parse", "HEAD");
	const r = await finish(release([], { STUB_CI: "failure" }));
	expect(r.code).toBe(1);
	expect(r.out).toContain(`CI did not pass on ${tagged}`);
	expect(calls()).toContain(`head_sha=${tagged}`);
	expect(calls()).not.toContain("bun ");
});

// ------------------------------------------------------------------ the tag is made after everything passed (#782)

test("with no tag, CI's success on origin/main is required, then the macOS and the live tests, the app and the dmg, then the tag, then publishing", async () => {
	untag();
	const main = git("rev-parse", "HEAD");
	const r = await finish(release([], {}, true));
	expect(r.out).toContain(`Released ${TAG}`);
	expect(r.code).toBe(0);
	expect(r.out).toContain(`it is made on origin/main (${main}) once everything passed`);
	expect(r.out).toContain(`CI passed on ${main}: https://github.com/runs/1`);
	const seen = calls();
	const order = [
		`gh api repos/9s94ttyfct-bit/omp-webui/actions/workflows/ci.yml/runs?head_sha=${main}`,
		"bun install",
		"bun run test:mac",
		"bun run test:live",
		"bun run test:live:e2e",
		"bun run app",
		"bun run dmg",
		`gh release create ${TAG}`,
	].map((step) => seen.indexOf(step));
	expect(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1]))).toBe(true);
	// The app and the dmg were built with no tag anywhere; the release was created once it was made here and on origin.
	expect(seen).toContain("tag at app: here= origin=\n");
	expect(seen).toContain(`tag at release: here=${TAG} origin=`);
	expect(localTag()).toBe(main);
	expect(originTag()).toBe(main);
	expect(git("cat-file", "-t", TAG)).toBe("tag");
	// Made with the maintainer's identity, not this checkout's (t <t@example.test>): only it may be published.
	expect(git("cat-file", "-p", TAG)).toContain(`tagger ${ALLOWED_NAMES[0]} <${ALLOWED[0]}>`);
	expect(worktrees()).toHaveLength(1);
});

test("CI's gates are not run again here: no type check, lint, build, parity, unit, contract or end-to-end suite", async () => {
	const r = await finish(release(["--dry-run"], {}, true));
	expect(r.code).toBe(0);
	const seen = calls();
	for (const never of ["typecheck", "run lint", "run build", "run parity", "run test\n", "test:release", "test:e2e"]) {
		expect(seen).not.toContain(never);
	}
	expect(seen).toContain("bun run test:mac");
	expect(seen).toContain("bun run test:live");
});

test("the macOS and the live tests run on half this Mac's cores, at least 2, or on the count OMPW_TEST_WORKERS sets (#1)", async () => {
	const half = String(Math.max(2, Math.ceil(availableParallelism() / 2)));
	let r = await finish(release(["--dry-run"], { OMPW_TEST_WORKERS: "" }, true));
	expect(r.code).toBe(0);
	expect(r.out).toContain(`The tests run ${half} workers at a time (${availableParallelism()} cores`);
	expect(calls()).toContain(`test:mac workers: ${half}\n`);
	expect(calls()).toContain(`test:live workers: ${half}\n`);

	rmSync(log, { force: true });
	r = await finish(release(["--dry-run"], { OMPW_TEST_WORKERS: "3" }, true));
	expect(r.code).toBe(0);
	expect(calls()).toContain("test:mac workers: 3\n");
	expect(calls()).toContain("test:live workers: 3\n");

	rmSync(log, { force: true });
	r = await finish(release(["--dry-run"], { OMPW_TEST_WORKERS: "all" }, true));
	expect(r.code).not.toBe(0);
	expect(r.out).toContain('OMPW_TEST_WORKERS must be a whole number from 1, not "all"');
	expect(calls()).not.toContain("bun run test:mac");
});

test("with no tag, live tests that fail make no tag here or on origin, and build nothing", async () => {
	untag();
	const r = await finish(release([], { STUB_LIVE_FAIL: "1" }, true));
	expect(r.code).toBe(1);
	expect(localTag()).toBe("");
	expect(originTag()).toBe("");
	for (const never of ["bun run app", "npm publish", "gh release"]) expect(calls()).not.toContain(never);
	expect(leftovers()).toEqual([]);
	expect(worktrees()).toHaveLength(1);
});

test("with no tag, macOS tests that fail stop it before the live tests: no tag, nothing built", async () => {
	untag();
	const r = await finish(release([], { STUB_MAC_FAIL: "1" }, true));
	expect(r.code).toBe(1);
	expect(localTag()).toBe("");
	expect(originTag()).toBe("");
	for (const never of ["bun run test:live", "bun run app", "gh release"]) expect(calls()).not.toContain(never);
	expect(leftovers()).toEqual([]);
	expect(worktrees()).toHaveLength(1);
});

test("with no tag, a dmg that fails makes no tag either", async () => {
	untag();
	const r = await finish(release([], { STUB_DMG_FAIL: "1" }, true));
	expect(r.code).toBe(1);
	expect(calls()).toContain("bun run dmg");
	expect(localTag()).toBe("");
	expect(originTag()).toBe("");
	for (const never of ["npm publish", "gh release"]) expect(calls()).not.toContain(never);
});

test("with no tag, a checkout that is not at origin/main is refused before anything is built", async () => {
	untag();
	writeFileSync(join(repo, "later.txt"), "x");
	git("add", "-A");
	git("commit", "-q", "-m", "not pushed");
	const r = await finish(release([], {}, true));
	expect(r.code).toBe(1);
	expect(r.out).toMatch(/would be made on origin\/main \([0-9a-f]{40}\), but this checkout is at [0-9a-f]{40}/);
	expect(calls()).toBe("");
	expect(localTag()).toBe("");
	expect(originTag()).toBe("");
	expect(leftovers()).toEqual([]);
});

test("with no tag, a checkout with uncommitted changes is refused before anything is built", async () => {
	untag();
	writeFileSync(join(repo, "release-notes", `${TAG}.md`), "edited, not committed\n");
	const r = await finish(release([], {}, true));
	expect(r.code).toBe(1);
	expect(r.out).toContain("has changes that are not committed");
	expect(r.out).toContain(`release-notes/${TAG}.md`);
	expect(calls()).toBe("");
	expect(localTag()).toBe("");
	expect(originTag()).toBe("");
});

test("with no tag, --skip-tests is refused: a tag is only made after the live tests", async () => {
	untag();
	const r = await finish(release());
	expect(r.code).toBe(1);
	expect(r.out).toContain("a tag is only made after the live tests");
	expect(calls()).toBe("");
	expect(localTag()).toBe("");
});

test("--dry-run with no tag runs the macOS and the live tests, the app and the dmg on origin/main, says the commit it would tag, and makes no tag", async () => {
	untag();
	const main = git("rev-parse", "HEAD");
	const r = await finish(release(["--dry-run"], {}, true));
	expect(r.code).toBe(0);
	expect(r.out).toContain(
		`Dry run: CI, the macOS tests, the live tests, the app, the dmg, the Windows launcher and the Linux packages passed on ${main} (origin/main), the commit ${TAG} would be made on`,
	);
	const seen = calls();
	for (const step of ["bun run test:mac", "bun run test:live", "bun run app", "bun run dmg"])
		expect(seen).toContain(step);
	for (const never of ["npm ", "gh auth token", "gh release"]) expect(seen).not.toContain(never);
	expect(localTag()).toBe("");
	expect(originTag()).toBe("");
	expect(leftovers()).toEqual([]);
	expect(worktrees()).toHaveLength(1);
});

test("an existing tag, the same here and on origin, is released as it is, wherever the checkout is", async () => {
	const tagged = git("rev-parse", "HEAD");
	writeFileSync(join(repo, "later.txt"), "x");
	git("add", "-A");
	git("commit", "-q", "-m", "later, not pushed");
	writeFileSync(join(repo, "dirty.txt"), "x");
	const r = await finish(release());
	expect(r.out).toContain(`Released ${TAG}`);
	expect(r.code).toBe(0);
	expect(r.out).toContain(`${TAG} exists here and on origin at ${tagged}: it is released as it is`);
	expect(calls()).toContain(`tag at app: here=${TAG} origin=${tagged}\n`);
	expect(localTag()).toBe(tagged);
	expect(originTag()).toBe(tagged);
	// Still the lightweight tag it was: nothing made it again.
	expect(git("cat-file", "-t", TAG)).toBe("commit");
});

test("a tag on origin only, or here only, stops it, and nothing is moved, made or deleted", async () => {
	const tagged = git("rev-parse", "HEAD");
	git("tag", "-d", TAG);
	let r = await finish(release([], {}, true));
	expect(r.code).toBe(1);
	expect(r.out).toContain(`${TAG} does not exist here but is on origin`);
	expect(r.out).toContain("nothing was moved or deleted");
	expect(localTag()).toBe("");
	expect(originTag()).toBe(tagged);

	git("tag", TAG);
	git("push", "-q", "origin", `:refs/tags/${TAG}`);
	r = await finish(release([], {}, true));
	expect(r.code).toBe(1);
	expect(r.out).toContain(`${TAG} is not pushed`);
	expect(r.out).toContain("nothing was moved or deleted");
	expect(localTag()).toBe(tagged);
	expect(originTag()).toBe("");
	expect(calls()).toBe("");
});

test("--dry-run with an existing tag and --skip-tests builds the app and the dmg, runs no tests, publishes nothing, and takes no token", async () => {
	const r = await finish(release(["--dry-run"]));
	expect(r.out).toContain(`Dry run: ${TAG} is ready`);
	expect(r.out).toContain("nothing was published");
	expect(r.code).toBe(0);
	const seen = calls();
	expect(seen).toContain("bun run dmg");
	expect(seen).not.toContain("bun run test");
	for (const never of ["npm ", "gh auth token", "gh release"]) expect(seen).not.toContain(never);
	expect(leftovers()).toEqual([]);
	expect(worktrees()).toHaveLength(1);
});

test("a release is the signed dmg, the Windows launchers and the Linux packages of CI's passing run on a GitHub Release, and nothing is published to npm or GitHub Packages", async () => {
	const r = await finish(release());
	expect(r.out).toContain(`Released ${TAG}`);
	expect(r.code).toBe(0);
	const seen = calls();
	const tag = TAG.replaceAll(".", "\\.");
	for (const artifact of [
		"omp-webui-windows-x64",
		"omp-webui-windows-arm64",
		"omp-webui-linux-x64",
		"omp-webui-linux-arm64",
	]) {
		expect(seen).toContain(`gh run download 1 -n ${artifact} `);
	}
	expect(seen).toMatch(
		new RegExp(
			`gh release create ${tag} \\S+/dist/omp-webui-${tag}\\.dmg \\S+/omp-webui-${tag}-windows-x64\\.zip \\S+/omp-webui-${tag}-windows-arm64\\.zip \\S+/omp-webui-${tag}-linux-x64\\.tar\\.gz \\S+/omp-webui-${tag}-linux-arm64\\.tar\\.gz `,
		),
	);
	for (const never of ["npm ", "gh auth token", "packages", "NODE_AUTH_TOKEN"]) expect(seen).not.toContain(never);
	expect(leftovers()).toEqual([]);
	// Visibility was read before anything was built.
	expect(seen.indexOf("gh api repos")).toBeLessThan(seen.indexOf("bun install"));
});

test("a CI run without a Windows launcher's zip, or without a Linux package, stops the release before anything is built or tagged", async () => {
	untag();
	for (const missing of ["STUB_NO_WINDOWS", "STUB_NO_WINDOWS_ARM", "STUB_NO_LINUX"]) {
		const r = await finish(release([], { [missing]: "1" }, true));
		expect(r.code, missing).toBe(1);
		expect(calls()).not.toContain("bun run");
		expect(localTag()).toBe("");
		expect(originTag()).toBe("");
		expect(leftovers()).toEqual([]);
	}
});

test("SIGTERM in the middle removes the temporary directory and the worktree", async () => {
	const proc = release([], { STUB_BUN_HANG: "1" });
	const started = Date.now();
	while (!calls().includes("bun install")) {
		if (Date.now() - started > 20_000) throw new Error("never got to the build");
		// A child process's progress shows only in the log it writes: there is no event to await.
		await Bun.sleep(50);
	}
	expect(leftovers()).toHaveLength(1);
	expect(worktrees()).toHaveLength(2);
	proc.kill("SIGTERM");
	const r = await finish(proc);
	expect(r.code).toBe(143);
	expect(leftovers()).toEqual([]);
	expect(worktrees()).toHaveLength(1);
	expect(calls()).not.toContain("npm publish");
});

test("SIGTERM also stops what the command started, and the script ends only after they are gone", async () => {
	const proc = release([], { STUB_BUN_GRANDCHILD: "1" });
	const pidFile = join(base, "grandchild.pid");
	await pollUntil(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== "", "the build's own child");
	const grandchild = Number(readFileSync(pidFile, "utf8"));
	expect(processExists(grandchild)).toBe(true);
	proc.kill("SIGTERM");
	const r = await finish(proc);
	expect(r.code).toBe(143);
	// Not merely told to stop: gone by the time the script reports, with the tree it was writing to.
	expect(processExists(grandchild)).toBe(false);
	expect(leftovers()).toEqual([]);
	expect(worktrees()).toHaveLength(1);
});

test("without a desktop session the release stops before anything is built, naming it", async () => {
	const r = await finish(release(["--dry-run"], { STUB_SESSION: "Background" }));
	expect(r.code).toBe(1);
	expect(r.out).toContain("no logged-in desktop session (launchctl managername: Background)");
	expect(r.out).toContain("nothing was built");
	expect(calls()).not.toContain("bun install");
	expect(leftovers()).toEqual([]);
	expect(worktrees()).toHaveLength(1);
});

test("a Finder that cannot be scripted stops it with what to allow", async () => {
	const r = await finish(release(["--dry-run"], { STUB_FINDER_FAIL: "1" }));
	expect(r.code).toBe(1);
	expect(r.out).toContain("Finder cannot be scripted");
	expect(r.out).toContain("Automation");
	expect(calls()).not.toContain("bun install");
	expect(worktrees()).toHaveLength(1);
});

test("a gh token without repo stops a release that would publish, not a dry run", async () => {
	const publishing = await finish(release([], { STUB_SCOPES: "gist" }));
	expect(publishing.code).toBe(1);
	expect(publishing.out).toContain("the gh token lacks repo");
	const seen = calls();
	for (const never of ["bun ", "gh release"]) expect(seen).not.toContain(never);
	expect(leftovers()).toEqual([]);
	const dry = await finish(release(["--dry-run"], { STUB_SCOPES: "gist" }));
	expect(dry.code).toBe(0);
});

test("everything missing is reported together", async () => {
	const r = await finish(release([], { STUB_SESSION: "Background", STUB_SCOPES: "gist" }, true));
	expect(r.code).toBe(1);
	expect(r.out).toContain("no logged-in desktop session");
	expect(r.out).toContain("the gh token lacks repo:");
});

test("without the signing identity the release stops before anything is built, since every update would lose the app's permissions", async () => {
	const r = await finish(release(["--dry-run"], { STUB_NO_IDENTITY: "1" }));
	expect(r.code).toBe(1);
	expect(r.out).toContain('no code-signing identity named "omp-webui local signing"');
	expect(r.out).toContain("bun scripts/signing-identity.ts");
	expect(r.out).toContain("nothing was built");
	expect(calls()).not.toContain("bun install");
	expect(leftovers()).toEqual([]);
	expect(worktrees()).toHaveLength(1);
});

test("an existing release gets its body replaced by the notes and the install steps, and the dmg", async () => {
	const r = await finish(release([], { STUB_RELEASE_EXISTS: "1" }));
	expect(r.code).toBe(0);
	const seen = calls();
	expect(seen).not.toContain("gh release create");
	expect(seen).toContain(`gh release edit ${TAG}`);
	expect(seen).toContain(`gh release upload ${TAG}`);
	// The install steps (the quarantine step without which macOS refuses to open the app) are in the page again.
	expect(readFileSync(join(base, "edited-body"), "utf8")).toBe("notes\ninstall\n");
});

// ------------------------------------------------------------------ arguments

test("a flag it does not know, the quiet-machine wait's included (CI runs the timing-sensitive suites now), is refused before anything runs", async () => {
	for (const bad of [["--no-wait"], ["--max-load", "2"], ["--max-wait", "5"], ["--frobnicate"], ["v1.2.3"]]) {
		const r = await finish(release(["--dry-run", ...bad]));
		expect([r.code, r.out.includes("usage: bun scripts/release-local.ts vX.Y.Z [--skip-tests] [--dry-run]")]).toEqual([
			2,
			true,
		]);
		expect(calls()).toBe("");
	}
});

test("the end-to-end tests that skip without a login (as CI runs them) are the release's to run with it", () => {
	expect(liveE2e()).toEqual([
		"tests/e2e/approval.spec.ts",
		"tests/e2e/branch.spec.ts",
		"tests/e2e/browser-agent.spec.ts",
		"tests/e2e/controls.spec.ts",
		"tests/e2e/dialogs.spec.ts",
		"tests/e2e/favorites.spec.ts",
		"tests/e2e/ghost.spec.ts",
		"tests/e2e/goal.spec.ts",
		"tests/e2e/images.spec.ts",
		"tests/e2e/live.spec.ts",
		"tests/e2e/mentions.spec.ts",
		"tests/e2e/new-chat-picks.spec.ts",
		"tests/e2e/new-chat-retry.spec.ts",
		"tests/e2e/pause.spec.ts",
		"tests/e2e/queue.spec.ts",
		"tests/e2e/restart.spec.ts",
		"tests/e2e/settings-model-catalog.spec.ts",
		"tests/e2e/subagents-real.spec.ts",
	]);
	// A spec that needs the login in either spelling is in the list: none is left to run in no gate (#214).
	const dir = join(import.meta.dir, "..", "e2e");
	const needing = readdirSync(dir)
		.filter((name) => name.endsWith(".spec.ts"))
		.filter((name) => /process\.env\.OMPW_E2E_(?:OFFLINE|HAS_TOKEN)/.test(readFileSync(join(dir, name), "utf8")))
		.map((name) => `tests/e2e/${name}`);
	expect(liveE2e()).toEqual(needing.sort());
	const pkg = JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "package.json"), "utf8")) as {
		scripts: Record<string, string>;
	};
	expect(pkg.scripts["test:live:e2e"]).toContain("--require-login bun scripts/live-e2e.ts");
});
