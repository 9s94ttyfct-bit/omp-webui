import { realpathSync, rmSync } from "node:fs";
import {
	delayPrepends,
	expectSamePlace,
	type LongTurns,
	longAnswer,
	readingPlace,
	showMore,
	writeLongTurns,
} from "../support/long-history.ts";
import { expect, test } from "./fixtures.ts";

// The motion of Home itself must be over before the delayed response arrives.
test.use({ launchOptions: { args: ["--disable-smooth-scrolling"] } });

const SHORT_TURNS = 240;
let conversation: LongTurns;

test.beforeAll(() => {
	conversation = writeLongTurns(process.env.OMPW_E2E_AGENT_DIR as string, {
		id: "01a00000-0000-7000-8000-00000000fe50",
		steps: Array.from({ length: SHORT_TURNS }, () => 1),
		title: "History keeps place",
	});
});
test.afterAll(() => {
	rmSync(conversation.file, { force: true });
});

const address = () => `/#/s/${encodeURIComponent(realpathSync(conversation.file))}`;

for (const how of ["wheel", "keyboard"] as const) {
	test(`going up by the ${how} through delayed earlier pages keeps the visible message in place`, async ({ page }) => {
		const nextPage = await delayPrepends(page);
		await page.goto(address());
		const view = page.getByTestId("transcript");
		await expect(view.getByText(longAnswer(SHORT_TURNS - 1))).toBeInViewport();
		await view.hover();
		if (how === "keyboard") await view.getByTestId("msg-user").last().click();
		const up = () => (how === "wheel" ? page.mouse.wheel(0, -100_000) : page.keyboard.press("Home"));
		let previous = SHORT_TURNS;
		for (let i = 0; i < 3; i++) {
			const pending = await nextPage(up);
			const place = await readingPlace(view);
			const turn = Number(place.id.slice(1));
			expect(turn, place.id).toBeLessThan(previous);
			previous = turn;
			// A fetch may finish before the remaining local messages above are revealed.
			await pending.release();
			await expectSamePlace(view, place);
		}
	});
}

test("a mounted row changing height above the reader does not move the message being read", async ({ page }) => {
	await page.goto(address());
	const view = page.getByTestId("transcript");
	await expect(view.getByText(longAnswer(SHORT_TURNS - 1))).toBeInViewport();
	await showMore(page, "earlier");
	const place = await readingPlace(view);
	// A late image or highlighted block resizes a measured row, not the list's outer spacer.
	const before = await view.evaluate((el) => {
		const top = el.getBoundingClientRect().top;
		const above = Array.from(el.querySelectorAll<HTMLElement>("[data-segment]")).findLast(
			(row) => row.getBoundingClientRect().bottom <= top,
		);
		if (!above) throw new Error("No mounted row above the reader");
		const height = el.scrollHeight;
		above.style.paddingBottom = "90px";
		return height;
	});
	await expect.poll(() => view.evaluate((el) => el.scrollHeight)).toBeGreaterThan(before + 40);
	await expectSamePlace(view, place);
});
