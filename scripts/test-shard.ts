/**
 * Print the test files this platform supports, one per line, for `bun test <files>`. Only a requested split
 * needs the timings from `bun run test:timings`.
 *
 *   bun scripts/test-shard.ts [--shard <index>/<total>] [dir…]   (dirs: tests/unit tests/contract)
 *
 * The files are what is in the folders now, so a file added since the timings were taken runs too (it weighs as a
 * usual one).
 *
 * A file all of whose tests need something this machine lacks says so in a line of its own, `// needs: <name>` (several
 * by commas: a capability of `server/platform/capabilities.ts`, or what only tests need, `tests/support/needs.ts`):
 * where one is missing the file is left out, and stderr says which and why. A file of which only some tests need it
 * skips those itself.
 */
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { isRecord } from "../shared/guards.ts";
import { fileNeeds, has, whyMissing } from "../tests/support/needs.ts";
import { assignShards, parseShard, weigh } from "./lib/shards.ts";

const root = join(import.meta.dir, "..");

/** The milliseconds each file took, by its path from the checkout (`tests/unit/x.test.ts`), as Bun writes them. */
export function readBunTimings(text: string): Record<string, number> {
	const parsed: unknown = JSON.parse(text);
	if (!isRecord(parsed) || !isRecord(parsed.files)) throw new Error(".bun-test-timings.json has no files");
	const out: Record<string, number> = {};
	for (const [file, ms] of Object.entries(parsed.files)) if (typeof ms === "number") out[file] = ms;
	return out;
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const at = args.indexOf("--shard");
	const shard = at < 0 ? null : parseShard(args[at + 1]);
	const dirs = shard ? args.filter((_, i) => i !== at && i !== at + 1) : args;
	const files: string[] = [];
	for (const dir of dirs.length ? dirs : ["tests/unit", "tests/contract"])
		for (const file of new Bun.Glob("**/*.test.{ts,tsx}").scanSync({ cwd: join(root, dir), absolute: true })) {
			const name = relative(root, file).split("\\").join("/");
			const missing = fileNeeds(readFileSync(file, "utf8")).filter((need) => !has[need]);
			if (missing.length)
				console.error(`skipped here: ${name} (${missing.map((need) => `${need}: ${whyMissing(need)}`).join("; ")})`);
			else files.push(name);
		}
	files.sort();
	if (shard) {
		const timings = readBunTimings(readFileSync(join(root, ".bun-test-timings.json"), "utf8"));
		console.log(assignShards(weigh(files, timings), shard.total)[shard.index - 1].join("\n"));
	} else console.log(files.join("\n"));
}
