import { describe, expect, test } from "bun:test";
import { mergeSkills, offIn, projectSwitched, withListSetting } from "../../server/omp/skill-switches.ts";
import { switched } from "../../server/omp/toggles.ts";

const listed = (name: string) => ({
	name,
	description: null,
	provider: "custom",
	level: "user",
	path: `/skills/${name}/SKILL.md`,
	hidden: false,
	registry: null,
});

describe("a project's disabledExtensions, edited in place", () => {
	test("a block list is replaced up to the next key; comments and the other keys stay", () => {
		const text = "# top\ndisabledExtensions:\n  - skill:a\n  - skill:b\nmodel: x # keep\n\n# end\n";
		expect(withListSetting(text, "disabledExtensions", ["skill:c"])).toBe(
			'# top\ndisabledExtensions:\n  - "skill:c"\nmodel: x # keep\n\n# end\n',
		);
	});

	test("a flow list is replaced; taking it out leaves the rest", () => {
		const text = "disabledExtensions: [skill:a]\ntheme: dark\n";
		expect(withListSetting(text, "disabledExtensions", [])).toBe("disabledExtensions: []\ntheme: dark\n");
		expect(withListSetting(text, "disabledExtensions", null)).toBe("theme: dark\n");
	});

	test("added to a file without a final newline, and to an empty one", () => {
		expect(withListSetting("theme: dark", "disabledExtensions", ["skill:a"])).toBe(
			'theme: dark\ndisabledExtensions:\n  - "skill:a"\n',
		);
		expect(withListSetting("", "disabledExtensions", [])).toBe("disabledExtensions: []\n");
	});

	test("what it cannot rewrite safely throws, leaving the decision to the caller", () => {
		// A file whose top level is not a mapping; an anchor whose removal would change what another key reads.
		expect(() => withListSetting("- a\n", "disabledExtensions", ["skill:a"])).toThrow();
		expect(() => withListSetting("disabledExtensions: &x [skill:a]\nother: *x\n", "disabledExtensions", [])).toThrow();
	});
});

test("switched: several names on or off, the list's order and other ids kept", () => {
	expect(switched(["plugin:p", "skill:a"], ["b", "a"], false)).toEqual(["plugin:p", "skill:a", "skill:b"]);
	expect(switched(["skill:a", "plugin:p", "skill:b"], ["a", "b"], true)).toEqual(["plugin:p"]);
});

test("mergeSkills: listed here first, then everywhere, then off and not found, each list's state", () => {
	const merged = mergeSkills([listed("a")], [listed("a"), listed("b")], ["skill:b", "skill:gone"], ["skill:a"]);
	expect(merged.map((s) => [s.name, s.offGlobally, s.offInProject, s.nameOnly])).toEqual([
		["a", false, true, false],
		["b", true, false, false],
		["gone", true, false, true],
	]);
});

describe("omp 19.4.11 and later: a project's switches write only what differs there", () => {
	const global = { disabled: ["rule:r", "skill:a"], enabled: [] };
	const none = { disabled: null, enabled: null };
	const states = (own: { disabled: string[] | null; enabled: string[] | null }) =>
		["rule:r", "skill:a", "skill:b"].map((id) => offIn(global, own, id));

	test("on where the global list has it off: kept on with enabledExtensions; off: added to disabledExtensions", () => {
		expect(projectSwitched(global, none, ["a"], true)).toEqual({ disabled: null, enabled: ["skill:a"] });
		expect(projectSwitched(global, none, ["b"], false)).toEqual({ disabled: ["skill:b"], enabled: null });
	});

	test("switched back, the project's entry goes, and a list it empties is taken out (an empty one would clear the global list)", () => {
		expect(projectSwitched(global, { disabled: null, enabled: ["skill:a"] }, ["a"], false)).toEqual(none);
		expect(projectSwitched(global, { disabled: ["skill:b"], enabled: null }, ["b"], true)).toEqual(none);
		expect(projectSwitched(global, { disabled: ["skill:b", "rule:x"], enabled: null }, ["b"], true)).toEqual({
			disabled: ["rule:x"],
			enabled: null,
		});
	});

	test("a project whose empty list clears the global one: a skill turned off there leaves everything else as it was", () => {
		const legacy = { disabled: [], enabled: null };
		expect(states(legacy)).toEqual([false, false, false]);
		const next = projectSwitched(global, legacy, ["b"], false);
		expect(next).toEqual({ disabled: ["skill:b"], enabled: ["rule:r", "skill:a"] });
		expect(states(next)).toEqual([false, false, true]);
	});

	test("what no project can change is refused", () => {
		expect(() => projectSwitched({ disabled: [], enabled: ["skill:c"] }, none, ["c"], false)).toThrow(
			/keeps skill:c on/,
		);
		expect(() =>
			projectSwitched({ disabled: ["skill:a"], enabled: ["rule:r"] }, { disabled: null, enabled: [] }, ["a"], true),
		).toThrow(/enabledExtensions: \[\]/);
	});
});

test("the project's enabledExtensions is written next to its disabledExtensions, which stays as it was", () => {
	const text = "disabledExtensions:\n  - skill:b\ntheme: dark\n";
	expect(withListSetting(text, "enabledExtensions", ["skill:a"])).toBe(
		'disabledExtensions:\n  - skill:b\ntheme: dark\nenabledExtensions:\n  - "skill:a"\n',
	);
	expect(withListSetting(text, "enabledExtensions", null)).toBe(text);
});
