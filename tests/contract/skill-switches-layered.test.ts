import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareVersions, parseVersion } from "../../shared/omp-install.ts";
import type { SkillsData } from "../../shared/plugins.ts";
import { startTestServer, type TestServer } from "../support/server.ts";

/**
 * The Plugins page's "This project" skill switches against the real omp from 19.4.11, where a project's own
 * `disabledExtensions` adds to the global list instead of replacing it and its `enabledExtensions` keeps on what it names:
 * a switch writes only what differs in the project, and the tab shows what omp has off there. An older omp's replacing
 * list is `plugins-discover.test.ts`'s. No model is called.
 */

const installed = Bun.spawnSync(["omp", "--version"]).stdout.toString().trim();
const layered = parseVersion(installed) !== null && compareVersions(installed, "19.4.11") >= 0;

let s: TestServer;
let project: string;
beforeAll(async () => {
	s = await startTestServer();
	for (const name of ["user-skill", "other-skill"]) {
		mkdirSync(join(s.agentDir, "skills", name), { recursive: true });
		writeFileSync(
			join(s.agentDir, "skills", name, "SKILL.md"),
			`---\nname: ${name}\ndescription: A skill of the user\n---\nSay hi.\n`,
		);
	}
	// Off everywhere: the global list has it.
	appendFileSync(join(s.agentDir, "config.yml"), "disabledExtensions:\n  - skill:user-skill\n");
	project = join(s.root, "layered-project");
	mkdirSync(join(project, ".omp"), { recursive: true });
}, 60_000);
afterAll(async () => {
	await s?.stop();
});

const headers = () => ({ "x-omp-webui-token": s.accessToken, "x-omp-webui": "1" });
const skills = async (): Promise<SkillsData> =>
	(await fetch(`${s.url}/api/plugins/skills?cwd=${encodeURIComponent(project)}`, { headers: headers() })).json();
const post = async (path: string, body: Record<string, unknown>): Promise<SkillsData> => {
	const res = await fetch(`${s.url}${path}`, {
		method: "POST",
		headers: { ...headers(), "content-type": "application/json" },
		body: JSON.stringify({ cwd: project, ...body }),
	});
	const answer = await res.json();
	// A refusal is shown with its reason.
	expect({ status: res.status, error: answer.error }).toEqual({ status: 200, error: undefined });
	return answer;
};
const switchHere = (name: string, enabled: boolean) =>
	post("/api/plugins/skills/enable", { names: [name], enabled, scope: "project" });
/** Each skill of the test: whether it is off everywhere, and whether it is off in the project. */
const state = (d: SkillsData) =>
	Object.fromEntries(
		d.installed.filter((k) => k.name.endsWith("-skill")).map((k) => [k.name, [k.offGlobally, k.offInProject]]),
	);
const config = () => readFileSync(join(project, ".omp", "config.yml"), "utf8");

test.skipIf(!layered)(
	"a project's switches write only what differs there, and the tab shows what omp has off there",
	async () => {
		writeFileSync(join(project, ".omp", "config.yml"), "# mine\ntheme: dark\n");
		const first = await skills();
		expect(first).toMatchObject({ project: true, projectList: false, layered: true });
		expect(state(first)).toEqual({ "user-skill": [true, true], "other-skill": [false, false] });

		// On here, though off everywhere: the project keeps it on, and the global list is left as it is.
		const on = await switchHere("user-skill", true);
		expect(on.projectList).toBe(true);
		expect(state(on)).toEqual({ "user-skill": [true, false], "other-skill": [false, false] });
		expect(config()).toBe('# mine\ntheme: dark\nenabledExtensions:\n  - "skill:user-skill"\n');
		expect(readFileSync(join(s.agentDir, "config.yml"), "utf8")).toContain("skill:user-skill");

		// Off here: added to the project's own list, with no copy of the global one.
		const off = await switchHere("other-skill", false);
		expect(state(off)).toEqual({ "user-skill": [true, false], "other-skill": [false, true] });
		expect(config()).toBe(
			'# mine\ntheme: dark\nenabledExtensions:\n  - "skill:user-skill"\ndisabledExtensions:\n  - "skill:other-skill"\n',
		);

		// Back as the global list has it: each entry goes, and with it the key.
		await switchHere("user-skill", false);
		const back = await switchHere("other-skill", true);
		expect(state(back)).toEqual({ "user-skill": [true, true], "other-skill": [false, false] });
		expect(back.projectList).toBe(false);
		expect(config()).toBe("# mine\ntheme: dark\n");

		// The page's older lists: an empty one clears the global list here. A skill turned off leaves the rest as it was.
		writeFileSync(join(project, ".omp", "config.yml"), "disabledExtensions: []\n");
		expect(state(await skills())).toEqual({ "user-skill": [true, false], "other-skill": [false, false] });
		const legacy = await switchHere("other-skill", false);
		expect(state(legacy)).toEqual({ "user-skill": [true, false], "other-skill": [false, true] });

		// Use the global list: both keys go.
		const global = await post("/api/plugins/skills/use-global", {});
		expect(global.projectList).toBe(false);
		expect(config()).toBe("");
		expect(state(global)).toEqual({ "user-skill": [true, true], "other-skill": [false, false] });
	},
	// Each step runs several of omp's `config` commands and lists the skills again: on Windows, where starting omp takes
	// seconds, the whole took 78 s with omp 19.6 and more than 120 s with 19.7.
	300_000,
);
