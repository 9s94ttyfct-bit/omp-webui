/**
 * Fails when the JavaScript of the first page load is over budget. Run after `vite build` (`bun run build` does).
 *
 * The first load is what `dist/web/index.html` has the browser fetch before the page runs: its module script and its
 * modulepreload links. Its size is the sum of those files' gzip (`Bun.gzipSync`), the number the benchmark's
 * `load.cold.jsTransfer_kb` follows. Over budget, it lists the modules those files are made of, biggest first.
 *
 *   bun scripts/check-entry-size.ts [--dist <dir>] [--budget <KiB>]
 */
import { join } from "node:path";
import { entryModules, measureEntry, readChunkModules, report } from "./lib/entry-size.ts";

/**
 * The most gzip KiB of JS the first page load may carry. v0.11.7 carried 221.3; the benchmark allows its
 * `load.cold.jsTransfer_kb` 5% over v0.11.7's 223.0 (234), and that number also counts the fetch overhead this sum
 * does not. 228 was 3% over v0.11.7; 229 since the sidebar's search lists semantic search's Related group (its
 * state and grouping are in the sidebar, the rest behind `import()`), which left 228 a few bytes short; 230 since the
 * first load says when a page is older than its server (an update the tab was open across, #273), reads Return as a
 * new line on a phone's keyboard (#370) and runs `!!` commands (#305), each a few hundred bytes the first paint
 * cannot leave out (the notice itself is behind `import()`); 231 since the composer shows a chosen command as a chip in
 * front of its arguments and opens the command menu at a `/` typed anywhere (v0.30.0, about 0.6 KiB in the composer,
 * whose first paint has them; the swipe gestures and the download list are behind `import()`). Raise it only with a
 * reason a release note could give: the usual fix is to put what the first paint does not need behind `import()`.
 */
export const ENTRY_BUDGET_KIB = 231;

function option(name: string): string | undefined {
	const at = process.argv.indexOf(`--${name}`);
	return at < 0 ? undefined : process.argv[at + 1];
}

if (import.meta.main) {
	const dist = option("dist") ?? join(import.meta.dir, "..", "dist");
	const budget = Number(option("budget") ?? ENTRY_BUDGET_KIB);
	if (!Number.isFinite(budget) || budget <= 0)
		throw new Error(`--budget wants a number of KiB, not "${option("budget")}"`);
	const files = measureEntry(join(dist, "web"));
	const { ok, text } = report(files, entryModules(files, readChunkModules(dist)), budget);
	console.log(text);
	if (!ok) process.exit(1);
}
