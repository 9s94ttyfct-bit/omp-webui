// needs: appShell
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { capabilities } from "../../server/platform/capabilities.ts";

const mac =
	capabilities.appShell &&
	Bun.which("clang++") !== null &&
	// platform-allow: AppKit needs a window server, even for a window that is never shown.
	Bun.spawnSync(["launchctl", "managername"]).stdout.toString().trim() === "Aqua";

test.skipIf(!mac)(
	"a remote answer removes the browser sheet without a second reply; a moved prompt keeps its edit and answers once",
	() => {
		const dir = mkdtempSync(join(tmpdir(), "ompw-page-dialog-"));
		try {
			const harness = join(dir, "page-dialog");
			const built = Bun.spawnSync(
				[
					"clang++",
					"-std=c++20",
					"-fobjc-arc",
					"-framework",
					"Cocoa",
					"-Imacos/cef",
					"macos/cef/PageDialog.mm",
					"tests/support/page-dialog.mm",
					"-o",
					harness,
				],
				{ cwd: join(import.meta.dir, "../..") },
			);
			if (built.exitCode !== 0) throw new Error(built.stderr.toString());
			const run = Bun.spawnSync([harness]);
			if (run.exitCode !== 0) throw new Error(run.stderr.toString());
			expect(JSON.parse(run.stdout.toString())).toEqual([
				["prompt", true, "edited"],
				["confirm", false, ""],
			]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	},
	// On a fresh hosted Mac, clang plus the first NSAlert's IconServices lookup can take over a minute.
	// Each sheet transition still has its own three-second bound in page-dialog.mm.
	180_000,
);
