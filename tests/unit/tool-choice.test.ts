import { expect, test } from "bun:test";
import { MAX_CHOICES, RowChoices } from "../../web/src/lib/tool-choice.ts";

/** A card's hand-made open or fold outlives the card being drawn anew; the memory is bounded to the latest choices. */

test("the same control in two rows or two transcripts has independent manual and automatic states", () => {
	const choices = new RowChoices();
	choices.remember("one", "tool", true);
	choices.remember("one", "thinking", false);
	expect(choices.get("one", "tool")).toBe(true);
	expect(choices.get("one", "thinking")).toBe(false);
	expect(choices.get("two", "tool")).toBeNull();
	expect(new RowChoices().get("one", "tool")).toBeNull();
	choices.remember("one", "tool", false);
	expect(choices.get("one", "tool")).toBe(false);
});

test("only the latest choices are kept; one made again counts as the newest", () => {
	const choices = new RowChoices();
	choices.remember("keep-fresh", "tool", true);
	for (let i = 0; i < MAX_CHOICES - 1; i++) choices.remember(`fill-${i}`, "tool", true);
	choices.remember("keep-fresh", "tool", true);
	for (let i = 0; i < 50; i++) choices.remember(`more-${i}`, "thinking", false);
	expect(choices.get("keep-fresh", "tool")).toBe(true);
	expect(choices.get("fill-0", "tool")).toBeNull();
	expect(choices.get("more-49", "thinking")).toBe(false);
});
