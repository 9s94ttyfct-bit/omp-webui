/**
 * Refresh the optional weights for `scripts/e2e-shard.ts` from Playwright reports on comparable machines.
 * A test keeps the median of its samples, or its previous weight if it did not run. Removed tests drop out.
 *
 *   OMPW_E2E_JSON=report.json bun run test:e2e
 *   bun scripts/e2e-timings.ts report.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { listedTests, listSuite, readReport, readTimings, TIMINGS } from "./e2e-shard.ts";

/** The seconds each test of a report took, to a tenth. */
export function reportTimings(text: string): Record<string, number> {
	const out: Record<string, number> = {};
	for (const t of listedTests(readReport(text).suites))
		if (typeof t.ms === "number") out[t.key] = Math.round(t.ms / 100) / 10;
	return out;
}

/** Each key's median over the timings given (the mean of the middle two of an even count), to a tenth. */
export function medianTimings(all: readonly Record<string, number>[]): Record<string, number> {
	const seen = new Map<string, number[]>();
	for (const timings of all)
		for (const [key, seconds] of Object.entries(timings)) seen.set(key, [...(seen.get(key) ?? []), seconds]);
	const out: Record<string, number> = {};
	for (const [key, times] of seen) {
		times.sort((a, b) => a - b);
		const mid = times.length >> 1;
		const median = times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2;
		out[key] = Math.round(median * 10) / 10;
	}
	return out;
}

if (import.meta.main) {
	const reports = process.argv.slice(2);
	if (!reports.length) throw new Error("name the JSON reports of one run or more");
	let kept: Record<string, number> = {};
	try {
		kept = readTimings(readFileSync(TIMINGS, "utf8"));
	} catch {
		// No timings yet: every test is timed afresh.
	}
	Object.assign(kept, medianTimings(reports.map((report) => reportTimings(readFileSync(report, "utf8")))));
	const now = new Set(listedTests(listSuite().suites).map((t) => t.key));
	const stale = Object.keys(kept).filter((key) => !now.has(key));
	for (const key of stale) delete kept[key];
	const tests = Object.fromEntries(Object.entries(kept).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
	writeFileSync(TIMINGS, `${JSON.stringify({ version: 1, tests }, null, "\t")}\n`);
	console.log(
		`${Object.keys(tests).length} tests timed, from ${reports.length} report(s); ${stale.length} gone dropped`,
	);
	for (const key of now) if (!(key in tests)) console.log(`no time yet: ${key}`);
}
