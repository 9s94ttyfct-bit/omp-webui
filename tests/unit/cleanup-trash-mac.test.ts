import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { run } from "../../server/omp/run.ts";
import { platform } from "../../server/platform/index.ts";

/**
 * The Trash command the delete dialogs use on macOS (`/usr/bin/trash`, `platform.trash`): a folder given to it leaves its
 * place and is in the Trash, with what was in it. The test takes its folder out of the Trash again.
 */

test.skipIf(platform.id !== "darwin")("a folder given to the Trash command is in the Trash, whole", async () => {
	const command = platform.trash?.command();
	expect(command).toBe("/usr/bin/trash");
	// Trash is per volume. A home on an external SSD need not share a Trash with the system temporary directory.
	const folder = mkdtempSync(join(homedir(), "ompw-trash-probe-"));
	const trashed = join(homedir(), ".Trash", basename(folder));
	try {
		mkdirSync(join(folder, "node_modules"));
		writeFileSync(join(folder, "index.js"), "1");
		const r = await run([command as string, folder], { timeoutMs: 60_000 });
		expect(r.code).toBe(0);
		expect(existsSync(folder)).toBe(false);
		expect(existsSync(join(trashed, "index.js"))).toBe(true);
	} finally {
		rmSync(folder, { recursive: true, force: true });
		rmSync(trashed, { recursive: true, force: true });
	}
});
