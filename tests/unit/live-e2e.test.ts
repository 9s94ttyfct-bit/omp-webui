import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { liveE2e } from "../../scripts/live-e2e.ts";

test("the live run includes every spec that skips without a login, in either spelling (#214)", () => {
	const dir = join(import.meta.dir, "..", "e2e");
	const needing = readdirSync(dir)
		.filter((name) => name.endsWith(".spec.ts"))
		.filter((name) => /process\.env\.OMPW_E2E_(?:OFFLINE|HAS_TOKEN)/.test(readFileSync(join(dir, name), "utf8")))
		.map((name) => `tests/e2e/${name}`);
	expect(liveE2e()).toEqual(needing.sort());
});
