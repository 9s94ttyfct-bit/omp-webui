import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isRecord } from "../../shared/guards.ts";
import type { InstalledSkill, SkillSwitchScope, SkillsData } from "../../shared/plugins.ts";
import { extensionsOff, runJson } from "./loaded.ts";
import { type ListedSkill, parseSkillList } from "./plugin-skills.ts";
import { globalDisabled, serialized, setGlobalDisabled, switched } from "./toggles.ts";

/**
 * The Skills section's switches. A skill is off where `skill:<name>` is in omp's `disabledExtensions`: the global
 * list (`~/.omp/agent/config.yml`, written with `omp config set`, as the terminal's Extension Control Center does), or
 * a project folder's own list in `<folder>/.omp/config.yml`. omp's CLI writes only the global layer, so a project's
 * lists are edited here, in place, keeping the rest of the file as it is.
 *
 * How the project's list counts depends on the omp. Up to 19.4.10 it replaces the global one in that folder. From 19.4.11
 * (which has `enabledExtensions`, and so lists it in `omp config list`) a list that is not empty adds to the global one,
 * an empty one still clears it, and the folder's `enabledExtensions` keeps on what it names whatever a list says (omp's
 * `extensibility/settings.ts`): a skill off everywhere is turned on for the project there, and what the project shows
 * is what omp has off in the folder (`extensionsOff`).
 *
 * `omp skill list` leaves out what the list in force turns off. To show those too, omp is also asked in a folder of
 * this app's own whose `.omp/config.yml` sets an empty list: there every skill but the folder's own project skills is
 * listed.
 */

export interface SkillSwitchDeps {
	bin: string;
	home: string;
	/** A folder with no `.omp` of its own (this app's data folder): the global value of a setting is read there. */
	neutral: string;
}

const SKILL = "skill:";
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const skillNames = (list: string[]): string[] =>
	list.filter((id) => id.startsWith(SKILL)).map((id) => id.slice(SKILL.length));

/** The folder where omp lists every skill: its project layer turns none off. Made on first use. */
function probeFolder(neutral: string): string {
	const dir = join(neutral, "skill-probe");
	const file = join(dir, ".omp", "config.yml");
	let current = "";
	try {
		current = readFileSync(file, "utf8");
	} catch {}
	const want = "# omp-webui: lists every skill, the ones the global list turns off too\ndisabledExtensions: []\n";
	if (current !== want) {
		mkdirSync(join(dir, ".omp"), { recursive: true });
		writeFileSync(file, want);
	}
	return dir;
}

/** The two settings a project's switches write, in the order they are written. */
const KEYS = ["disabledExtensions", "enabledExtensions"] as const;
type ListKey = (typeof KEYS)[number];

/** A layer's own `disabledExtensions` and `enabledExtensions`: null where it sets none. */
export interface ExtensionLists {
	disabled: string[] | null;
	enabled: string[] | null;
}

/** The global layer: its lists, and `enabled` null for an omp without `enabledExtensions` (older than 19.4.11). */
export interface GlobalLists {
	disabled: string[];
	enabled: string[] | null;
}

/** The value of `key` in what `omp config list --json` printed, or null where it has none. */
function listIn(doc: unknown, key: ListKey): string[] | null {
	const entry = isRecord(doc) ? doc[key] : undefined;
	return isRecord(entry) && Array.isArray(entry.value) ? ids(entry.value) : null;
}

/** The global lists, read in `neutral` with `omp config list`, which names every setting this omp has. */
async function globalLists(d: SkillSwitchDeps): Promise<GlobalLists> {
	const doc = await runJson(d.bin, ["config", "list", "--json"], d.neutral, {});
	const layered = isRecord(doc) && Object.hasOwn(doc, "enabledExtensions");
	return {
		disabled: listIn(doc, "disabledExtensions") ?? [],
		enabled: layered ? (listIn(doc, "enabledExtensions") ?? []) : null,
	};
}

/** The project folder's own lists (its `.omp` layer, as omp reads it); none for the home folder. */
async function projectLists(d: SkillSwitchDeps, cwd: string): Promise<ExtensionLists> {
	if (resolve(cwd) === resolve(d.home)) return { disabled: null, enabled: null };
	const doc = await runJson(d.bin, ["config", "list", "--scope", "project", "--json"], cwd, {});
	return { disabled: listIn(doc, "disabledExtensions"), enabled: listIn(doc, "enabledExtensions") };
}

/**
 * omp 19.4.11 and later: whether `id` is off in a folder with these lists. A list of the folder's own that is not empty
 * is added to the global one, an empty one takes its place, and what `enabledExtensions` names is on.
 */
export function offIn(global: { disabled: string[]; enabled: string[] }, own: ExtensionLists, id: string): boolean {
	const merged = (base: string[], list: string[] | null) =>
		list === null ? base : list.length === 0 ? [] : [...base, ...list];
	return merged(global.disabled, own.disabled).includes(id) && !merged(global.enabled, own.enabled).includes(id);
}

/**
 * omp 19.4.11 and later: the project's own lists with `names` turned on or off there, and nothing else changing in the
 * folder. A skill turned on leaves the project's `disabledExtensions` and, where the global list still has it off, goes
 * into its `enabledExtensions`; one turned off leaves `enabledExtensions` and, where it is still on, goes into
 * `disabledExtensions`. A list emptied this way is taken out: an empty one would clear the global list there. A project
 * whose `disabledExtensions: []` clears the global list (what a project the web UI gave a copy of an empty global list
 * has) gets what the global list has off kept on with `enabledExtensions` before that key is taken out, so that the
 * global list counts there again without turning those off. Throws where it cannot be done in the project alone.
 */
export function projectSwitched(
	global: { disabled: string[]; enabled: string[] },
	own: ExtensionLists,
	names: string[],
	enabled: boolean,
): ExtensionLists {
	const switching = names.map((n) => `${SKILL}${n}`);
	let lists = own;
	const without = (list: string[] | null, id: string) => {
		if (!list?.includes(id)) return list;
		const left = list.filter((x) => x !== id);
		return left.length > 0 ? left : null;
	};
	for (const id of switching) {
		if (enabled) {
			lists = { ...lists, disabled: without(lists.disabled, id) };
			if (!offIn(global, lists, id)) continue;
			// `enabledExtensions: []` sets the global one aside, which adding to it would bring back.
			if (lists.enabled?.length === 0 && global.enabled.length > 0)
				throw new ProjectConfigError(
					"its enabledExtensions: [] sets the global one aside, which adding to it would undo",
				);
			lists = { ...lists, enabled: [...(lists.enabled ?? []), id] };
		} else {
			lists = { ...lists, enabled: without(lists.enabled, id) };
			if (offIn(global, lists, id)) continue;
			if (lists.disabled?.length === 0) {
				const before = lists.enabled ?? [];
				const keep = global.disabled.filter((x) => !switching.includes(x) && !before.includes(x));
				lists = { disabled: null, enabled: keep.length > 0 ? [...before, ...keep] : lists.enabled };
			}
			if (!offIn(global, lists, id)) lists = { ...lists, disabled: [...(lists.disabled ?? []), id] };
			if (!offIn(global, lists, id))
				throw new ProjectConfigError(`the global enabledExtensions keeps ${id} on, which no project can turn off`);
		}
	}
	return lists;
}

/**
 * Every skill: those omp lists in the folder (`here`, what is on there, project skills included), then those it lists
 * where no list turns any off (`all`), then those a list turns off that omp no longer finds, known by name only.
 */
export function mergeSkills(
	here: ListedSkill[],
	all: ListedSkill[],
	globalOff: string[],
	projectOff: string[] | null,
): InstalledSkill[] {
	const g = new Set(skillNames(globalOff));
	const p = projectOff ? new Set(skillNames(projectOff)) : null;
	const seen = new Set<string>();
	const out: InstalledSkill[] = [];
	const add = (s: ListedSkill, nameOnly = false) => {
		if (seen.has(s.name)) return;
		seen.add(s.name);
		out.push({ ...s, offGlobally: g.has(s.name), offInProject: p ? p.has(s.name) : null, nameOnly });
	};
	for (const s of here) add(s);
	for (const s of all) add(s);
	const unknown = [...new Set([...g, ...(p ?? [])])].filter((n) => !seen.has(n)).sort((a, b) => a.localeCompare(b));
	for (const name of unknown)
		add({ name, description: null, provider: "", level: "", path: null, hidden: false, registry: null }, true);
	return out;
}

export async function readSkills(d: SkillSwitchDeps, cwd: string): Promise<SkillsData> {
	const project = resolve(cwd) !== resolve(d.home);
	const [here, all, global, own, offHere] = await Promise.all([
		runJson(d.bin, ["skill", "list", "--json"], cwd, {}).then(parseSkillList),
		runJson(d.bin, ["skill", "list", "--json"], probeFolder(d.neutral), {}).then(parseSkillList),
		globalLists(d),
		projectLists(d, cwd),
		// What omp has off in the project folder, which is what its switches show from omp 19.4.11.
		project ? extensionsOff(d.bin, cwd, {}) : null,
	]);
	if (global.enabled === null)
		return {
			installed: mergeSkills(here, all, global.disabled, own.disabled),
			project,
			projectList: own.disabled !== null,
			layered: false,
		};
	const keptOn = new Set(global.enabled);
	return {
		installed: mergeSkills(
			here,
			all,
			global.disabled.filter((id) => !keptOn.has(id)),
			offHere,
		),
		project,
		projectList: own.disabled !== null || own.enabled !== null,
		layered: true,
	};
}

/** Why a project's config file is not changed: it is not what this can edit safely. */
export class ProjectConfigError extends Error {}

/**
 * `text` (a `config.yml`) with its top-level `key` replaced by `list`, or taken out (`null`), every other line as it
 * was. Checked by parsing both: anything else changing, or the key not reading back as `list`, throws.
 */
export function withListSetting(text: string, key: ListKey, list: string[] | null): string {
	const before = text.trim() === "" ? {} : Bun.YAML.parse(text);
	if (!isRecord(before)) throw new ProjectConfigError("its top level is not a mapping");
	const lines = text.split("\n");
	const start = lines.findIndex((l) => new RegExp(`^${key}\\s*:`).test(l));
	const block =
		list === null
			? []
			: list.length === 0
				? [`${key}: []`]
				: [`${key}:`, ...list.map((id) => `  - ${JSON.stringify(id)}`)];
	let next: string[];
	if (start >= 0) {
		let end = start + 1;
		// The key's value: its indented lines and list items, up to the next key, blank line or top-level comment.
		while (end < lines.length && /^(\s+\S|-)/.test(lines[end])) end++;
		next = [...lines.slice(0, start), ...block, ...lines.slice(end)];
	} else {
		if (list === null) return text;
		const body = text === "" || text.endsWith("\n") ? lines.slice(0, -1) : lines;
		next = [...(text === "" ? [] : body), ...block, ""];
	}
	const out = next.join("\n");
	const after = out.trim() === "" ? {} : Bun.YAML.parse(out);
	// Every other key as it was (JSON leaves an undefined key out), and the list reading back as written.
	const others = (doc: Record<string, unknown>) => JSON.stringify({ ...doc, [key]: undefined });
	if (
		!isRecord(after) ||
		others(before) !== others(after) ||
		JSON.stringify(after[key] ?? null) !== JSON.stringify(list)
	)
		throw new ProjectConfigError(`its ${key} is not written in a form this can change`);
	return out;
}

/**
 * Write the project folder's own lists named in `lists` (`null`: take that key out), the others as they are. Taking
 * both out is the global list applying there again.
 */
async function writeProjectLists(
	d: SkillSwitchDeps,
	cwd: string,
	lists: Partial<Record<ListKey, string[] | null>>,
): Promise<void> {
	const dir = join(cwd, ".omp");
	const file = join(dir, "config.yml");
	const keys = KEYS.filter((k) => lists[k] !== undefined);
	let text = "";
	try {
		text = readFileSync(file, "utf8");
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
		if (keys.every((k) => lists[k] === null)) return;
	}
	let out = text;
	try {
		for (const k of keys) out = withListSetting(out, k, lists[k] ?? null);
	} catch (e) {
		throw new ProjectConfigError(`${file} was not changed: ${e instanceof Error ? e.message : String(e)}`);
	}
	if (out === text) return;
	mkdirSync(dir, { recursive: true });
	const tmp = `${file}.omp-webui-${process.pid}.tmp`;
	writeFileSync(tmp, out);
	renameSync(tmp, file);
	// omp may read the project layer from somewhere else as well: what it reads now must be what was written.
	const read = await projectLists(d, cwd);
	const readOf: Record<ListKey, string[] | null> = {
		disabledExtensions: read.disabled,
		enabledExtensions: read.enabled,
	};
	if (keys.some((k) => JSON.stringify(readOf[k]) !== JSON.stringify(lists[k])))
		throw new ProjectConfigError(`${file} was written, but omp reads another list there (another config file sets it)`);
}

/**
 * Turn skills on or off in every folder without a list of its own (`global`), or in one project folder (`project`).
 * Up to omp 19.4.10 a project with no list of its own starts from a copy of the global list, which it then replaces:
 * what is off everywhere stays off there. From 19.4.11 the project's lists say only what differs there
 * (`projectSwitched`), and omp is asked afterwards whether the folder now has the skills as asked.
 */
export async function switchSkills(
	d: SkillSwitchDeps,
	cwd: string,
	names: string[],
	enabled: boolean,
	scope: SkillSwitchScope,
): Promise<void> {
	if (scope === "project" && resolve(cwd) === resolve(d.home))
		throw new ProjectConfigError("The home folder has no project list");
	await serialized(async () => {
		if (scope === "global") {
			const current = await globalDisabled(d.bin, d.neutral, {});
			const next = switched(current, names, enabled);
			if (JSON.stringify(next) === JSON.stringify(current)) return;
			await setGlobalDisabled(d.bin, d.neutral, {}, next);
			return;
		}
		const [global, own] = await Promise.all([globalLists(d), projectLists(d, cwd)]);
		if (global.enabled === null) {
			await writeProjectLists(d, cwd, {
				disabledExtensions: switched(own.disabled ?? global.disabled, names, enabled),
			});
			return;
		}
		const file = join(cwd, ".omp", "config.yml");
		let next: ExtensionLists;
		try {
			next = projectSwitched({ disabled: global.disabled, enabled: global.enabled }, own, names, enabled);
		} catch (e) {
			throw new ProjectConfigError(`${file} was not changed: ${e instanceof Error ? e.message : String(e)}`);
		}
		await writeProjectLists(d, cwd, { disabledExtensions: next.disabled, enabledExtensions: next.enabled });
		const off = new Set(await extensionsOff(d.bin, cwd, {}));
		const wrong = names.filter((n) => off.has(`${SKILL}${n}`) === enabled);
		if (wrong.length > 0)
			throw new ProjectConfigError(
				`${file} was written, but omp still has ${wrong.join(", ")} ${enabled ? "off" : "on"} there (another config file decides)`,
			);
	});
}

/** Take the project folder's own lists out: the global list applies there again. */
export function followGlobalList(d: SkillSwitchDeps, cwd: string): Promise<void> {
	return serialized(async () => {
		const layered = (await globalLists(d)).enabled !== null;
		await writeProjectLists(
			d,
			cwd,
			layered ? { disabledExtensions: null, enabledExtensions: null } : { disabledExtensions: null },
		);
	});
}

/** At most this much of a `SKILL.md` is shown. */
const SKILL_FILE_MAX = 256 * 1024;

/**
 * A skill's `SKILL.md`, read for the page: only the file omp names for a skill it lists (never a path the page sends),
 * cut at 256 KiB.
 */
export async function readSkillFile(
	d: SkillSwitchDeps,
	cwd: string,
	name: string,
): Promise<{ path: string; text: string; cut: boolean } | null> {
	const skill = (await readSkills(d, cwd)).installed.find((s) => s.name === name && s.path);
	if (!skill?.path) return null;
	const file = Bun.file(skill.path);
	const size = file.size;
	const text = await file.slice(0, SKILL_FILE_MAX).text();
	return { path: skill.path, text, cut: size > SKILL_FILE_MAX };
}
