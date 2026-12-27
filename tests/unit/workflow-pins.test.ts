import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * CI builds, signs and publishes the installers. A movable action tag would let other code run in those jobs.
 */
const github = join(import.meta.dir, "..", "..", ".github");

test("every action a workflow or a composite action uses is pinned to a commit", () => {
	const unpinned: string[] = [];
	for (const name of readdirSync(github, { recursive: true, encoding: "utf8" })) {
		if (!/\.ya?ml$/.test(name)) continue;
		for (const [i, line] of readFileSync(join(github, name), "utf8").split("\n").entries()) {
			const uses = /^\s*(?:-\s*)?uses:\s*(\S+)/.exec(line)?.[1];
			if (uses && !uses.startsWith("./") && !/@[0-9a-f]{40}$/.test(uses)) unpinned.push(`${name}:${i + 1} ${uses}`);
		}
	}
	expect(unpinned).toEqual([]);
});
