import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, type Route } from "@playwright/test";
import { FIXTURE_BUCKET, FIXTURE_CWD } from "./fixtures.ts";

/**
 * Conversations for the specs of a long history: files of hundreds of turns, and forks of them made the way omp makes them
 * (the path from the root copied up to the fork point, entry ids kept, then the fork's own entries). No model is called.
 */

const at = (minute: number) => new Date(Date.UTC(2026, 0, 8, 0, minute)).toISOString();
const usage = { input: 5, output: 7, cacheRead: 100, cacheWrite: 10, totalTokens: 122, cost: { total: 0.0001 } };

export interface LongConversation {
	file: string;
	id: string;
	turns: number;
}

export const promptText = (t: number) => `Long history turn ${t}: what does item ${t} do?`;
export const answerText = (t: number) => `History answer ${t}: item ${t} is fine.`;

/** Turn `t`: a prompt, an assistant step that runs a tool, its result, and the answer. Entries are `u<t>`, `a<t>x`, `r<t>`, `a<t>y`. */
export function turnLines(
	t: number,
	parent: string | null,
	prompt = promptText(t),
): { lines: Record<string, unknown>[]; last: string } {
	const m = t * 4;
	const lines = [
		{
			type: "message",
			id: `u${t}`,
			parentId: parent,
			timestamp: at(m),
			message: {
				role: "user",
				content: [{ type: "text", text: prompt }],
				attribution: "user",
				timestamp: Date.parse(at(m)),
			},
		},
		{
			type: "message",
			id: `a${t}x`,
			parentId: `u${t}`,
			timestamp: at(m + 1),
			message: {
				role: "assistant",
				content: [
					{ type: "thinking", thinking: `Looking at item ${t}.` },
					{ type: "toolCall", id: `call${t}`, name: "bash", arguments: { command: `echo item ${t}`, i: `Check ${t}` } },
				],
				api: "anthropic-messages",
				provider: "anthropic",
				model: "claude-haiku-5-5",
				usage,
				stopReason: "toolUse",
				timestamp: Date.parse(at(m + 1)),
			},
		},
		{
			type: "message",
			id: `r${t}`,
			parentId: `a${t}x`,
			timestamp: at(m + 2),
			message: {
				role: "toolResult",
				toolCallId: `call${t}`,
				toolName: "bash",
				content: [{ type: "text", text: `item ${t}\n` }],
				isError: false,
				timestamp: Date.parse(at(m + 2)),
			},
		},
		{
			type: "message",
			id: `a${t}y`,
			parentId: `r${t}`,
			timestamp: at(m + 3),
			message: {
				role: "assistant",
				content: [{ type: "text", text: `${answerText(t)}\n\n- first point about ${t}\n- second point about ${t}\n` }],
				api: "anthropic-messages",
				provider: "anthropic",
				model: "claude-haiku-5-5",
				usage,
				stopReason: "stop",
				timestamp: Date.parse(at(m + 3)),
			},
		},
	];
	return { lines, last: `a${t}y` };
}

const write = (file: string, lines: Record<string, unknown>[]) => {
	mkdirSync(join(file, ".."), { recursive: true });
	writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
};

/** A conversation of `turns` turns (four entries each) in the fixture project of `agentDir`. `id` makes its file name. */
export function writeLongConversation(
	agentDir: string,
	opts: { id: string; turns: number; prompt?: (t: number) => string; title?: string },
): LongConversation {
	const file = join(agentDir, "sessions", FIXTURE_BUCKET, `2026-01-08T00-00-00-000Z_${opts.id}.jsonl`);
	const lines: Record<string, unknown>[] = [
		{
			type: "session",
			version: 3,
			id: opts.id,
			timestamp: at(0),
			cwd: FIXTURE_CWD,
			...(opts.title ? { title: opts.title } : {}),
		},
	];
	let parent: string | null = null;
	for (let t = 0; t < opts.turns; t++) {
		const made = turnLines(t, parent, opts.prompt?.(t));
		lines.push(...made.lines);
		parent = made.last;
	}
	write(file, lines);
	return { file, id: opts.id, turns: opts.turns };
}

/** A conversation of agent turns that run long (`writeLongTurns`), with the ids of its entries in the order of its path. */
export interface LongTurns extends LongConversation {
	path: string[];
}

/** The prompt, the answer and the ids of a conversation of agent turns that run long (`writeLongTurns`). */
export const longPrompt = (t: number) => `Long run ${t}: keep going until it is done`;
export const longAnswer = (t: number) => `Long run ${t} is done.`;
/** The id of step `k` of turn `t`: the assistant message that calls a tool, and (with an `r`) its result. */
export const stepId = (t: number, k: number, kind: "s" | "r" = "s") => `${kind}${t}_${k}`;

/**
 * A conversation of agent turns that run long, as a goal run or a long autonomous task writes them: each turn has a prompt,
 * `steps` assistant steps that each run a tool (`stepId`), and an answer. `steps[t]` is the number of steps of turn `t`; a
 * turn of hundreds of steps is longer than the window the server answers, so a window cuts it (before an assistant message).
 * Entry ids are `u<t>`, `s<t>_<k>`, `r<t>_<k>`, `f<t>`; the path is returned in order.
 */
export function writeLongTurns(agentDir: string, opts: { id: string; steps: number[]; title?: string }): LongTurns {
	const file = join(agentDir, "sessions", FIXTURE_BUCKET, `2026-01-08T00-00-00-000Z_${opts.id}.jsonl`);
	const lines: Record<string, unknown>[] = [
		{
			type: "session",
			version: 3,
			id: opts.id,
			timestamp: at(0),
			cwd: FIXTURE_CWD,
			...(opts.title ? { title: opts.title } : {}),
		},
	];
	const path: string[] = [];
	let parent: string | null = null;
	let n = 0;
	const add = (id: string, message: Record<string, unknown>) => {
		n++;
		lines.push({
			type: "message",
			id,
			parentId: parent,
			timestamp: at(n),
			message: { ...message, timestamp: Date.parse(at(n)) },
		});
		path.push(id);
		parent = id;
	};
	const assistant = (content: unknown[], stopReason: string) => ({
		role: "assistant",
		content,
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-haiku-5-5",
		usage,
		stopReason,
	});
	for (const [t, steps] of opts.steps.entries()) {
		add(`u${t}`, { role: "user", content: [{ type: "text", text: longPrompt(t) }], attribution: "user" });
		for (let k = 0; k < steps; k++) {
			const call = `call${t}_${k}`;
			add(
				stepId(t, k),
				assistant(
					[{ type: "toolCall", id: call, name: "bash", arguments: { command: `echo ${t} ${k}`, i: `Step ${k}` } }],
					"toolUse",
				),
			);
			add(stepId(t, k, "r"), {
				role: "toolResult",
				toolCallId: call,
				toolName: "bash",
				content: [{ type: "text", text: `${t} ${k}\n` }],
				isError: false,
			});
		}
		add(`f${t}`, assistant([{ type: "text", text: longAnswer(t) }], "stop"));
	}
	write(file, lines);
	return { file, id: opts.id, turns: opts.steps.length, path };
}

/**
 * What omp's "edit a prompt" writes: a new file whose header names `source` as its parent, the path to the entry before turn
 * `atTurn`'s prompt copied, and a prompt of its own (`v<atTurn>`, another version of `u<atTurn>`) with an answer (`b<atTurn>`).
 */
export function writeFork(
	agentDir: string,
	source: LongConversation,
	opts: { id: string; atTurn: number; text: string; reply: string; title: string },
): LongConversation {
	const lines = readFileSync(source.file, "utf8")
		.trimEnd()
		.split("\n")
		.map((l) => JSON.parse(l) as Record<string, unknown>);
	const cut = lines.findIndex((l) => l.id === `u${opts.atTurn}`);
	if (cut < 0) throw new Error(`no turn ${opts.atTurn} in ${source.file}`);
	const parent = lines[cut - 1]?.id as string;
	const copied = lines.slice(0, cut);
	// The fork is written after everything the source holds: its entries are the newest of the family.
	const m = source.turns * 4 + 5;
	copied[0] = { ...copied[0], id: opts.id, parentSession: source.file, timestamp: at(m), title: opts.title };
	const prompt = {
		type: "message",
		id: `v${opts.atTurn}`,
		parentId: parent,
		timestamp: at(m),
		message: {
			role: "user",
			content: [{ type: "text", text: opts.text }],
			attribution: "user",
			timestamp: Date.parse(at(m)),
		},
	};
	const reply = {
		type: "message",
		id: `b${opts.atTurn}`,
		parentId: `v${opts.atTurn}`,
		timestamp: at(m + 1),
		message: {
			role: "assistant",
			content: [{ type: "text", text: opts.reply }],
			api: "anthropic-messages",
			provider: "anthropic",
			model: "claude-haiku-5-5",
			usage,
			stopReason: "stop",
			timestamp: Date.parse(at(m + 1)),
		},
	};
	const file = join(agentDir, "sessions", FIXTURE_BUCKET, `2026-01-08T00-30-00-000Z_${opts.id}.jsonl`);
	write(file, [...copied, prompt, reply]);
	return { file, id: opts.id, turns: opts.atTurn + 1 };
}

/** Wait for scrolling and row measurements, not a fixed delay. Call after the response or reveal has arrived. */
export const settleTranscript = (view: Locator) =>
	view.evaluate(async (el) => {
		let top = el.scrollTop;
		let height = el.scrollHeight;
		let still = 0;
		for (let frame = 0; frame < 120; frame++) {
			const next = Promise.withResolvers<number>();
			requestAnimationFrame(next.resolve);
			await next.promise;
			if (top === el.scrollTop && height === el.scrollHeight) {
				if (++still === 3) return;
			} else {
				top = el.scrollTop;
				height = el.scrollHeight;
				still = 0;
			}
		}
		throw new Error("Transcript did not settle");
	});

/** A real message intersecting the scroller, not an overscanned row, a spacer, or a work summary. */
export async function readingPlace(view: Locator, selector = "[data-entry-id]") {
	await settleTranscript(view);
	return view.evaluate((el, query) => {
		const clip = el.getBoundingClientRect();
		for (const message of el.querySelectorAll<HTMLElement>(query)) {
			const box = message.getBoundingClientRect();
			if (message.dataset.entryId && box.height && box.bottom > clip.top + 1 && box.top < clip.bottom - 1) {
				return { id: message.dataset.entryId, top: box.top - clip.top };
			}
		}
		throw new Error(`No message in the viewport matching ${query}`);
	}, selector);
}

/** A recycled DOM node is fine; losing the message being read, or moving it out of view, is not. */
export async function expectSamePlace(view: Locator, place: { id: string; top: number }) {
	const after = await readingPlace(view, `[data-entry-id="${place.id}"]`);
	expect(Math.abs(after.top - place.top), `${place.id}: ${place.top}px → ${after.top}px`).toBeLessThanOrEqual(4);
}

/** Within the revealed history, scroll by overlapping screens until the target actually mounts. */
export async function scrollToEntry(view: Locator, id: string, direction: "earlier" | "later") {
	const target = view.locator(`[data-entry-id="${id}"]`);
	await expect
		.poll(
			async () => {
				if (await target.count()) return true;
				await view.evaluate(
					async (el, sign) => {
						el.scrollTop += sign * el.clientHeight * 0.8;
						const painted = Promise.withResolvers<number>();
						requestAnimationFrame(() => requestAnimationFrame(painted.resolve));
						await painted.promise;
					},
					direction === "earlier" ? -1 : 1,
				);
				return (await target.count()) > 0;
			},
			{ message: `Scrolling ${direction} to ${id}`, intervals: [0], timeout: 10_000 },
		)
		.toBe(true);
	await target.scrollIntoViewIfNeeded();
	await expect(target).toBeInViewport();
}

/** One boundary press can reveal held messages or fetch more. Mounted row count need not change in either case. */
export async function showMore(page: Page, side: "earlier" | "later", keyboard = false) {
	const view = page.getByTestId("transcript");
	const button = page.getByTestId(`show-${side}`);
	await button.scrollIntoViewIfNeeded();
	await settleTranscript(view);
	// The first scroll measures the estimated rows around the destination.
	await button.scrollIntoViewIfNeeded();
	await expect(button).toBeInViewport();
	const height = await view.evaluate((el) => el.scrollHeight);
	if (keyboard) {
		await expect(button).toBeFocused();
		await page.keyboard.press("Enter");
	} else {
		await button.click();
	}
	await expect
		.poll(
			async () => !(await button.count()) || Math.abs((await view.evaluate((el) => el.scrollHeight)) - height) > 20,
			{
				message: `Show ${side} messages did not extend the transcript`,
				intervals: [20, 50, 100],
			},
		)
		.toBe(true);
}

/** Hold each actual page fetch. A gesture may first reveal several locally held pages without any request. */
export async function delayPrepends(page: Page) {
	const held: Route[] = [];
	await page.route(/\/api\/family\?.*view=before/, (route) => {
		held.push(route);
	});
	return async (up: () => Promise<void>) => {
		await expect
			.poll(
				async () => {
					if (!held.length) await up();
					return held.length;
				},
				{ message: "Waiting for the next earlier history page", intervals: [100, 150], timeout: 10_000 },
			)
			.toBeGreaterThan(0);
		const route = held.shift();
		if (!route) throw new Error("No earlier request held");
		const request = route.request();
		return {
			at: new URL(request.url()).searchParams.get("at"),
			async release() {
				const response = page.waitForResponse((r) => r.request() === request);
				await route.continue();
				await (await response).finished();
			},
		};
	};
}

/** Read every prompt through `last`, including page seams, without ever requiring two far-away prompts to coexist. */
export async function readThrough(page: Page, first: number, last: number) {
	const view = page.getByTestId("transcript");
	let next = first;
	while (next <= last) {
		await settleTranscript(view);
		const sample = await view.evaluate((el) => {
			const prompts = el.querySelectorAll<HTMLElement>('[data-entry-id^="u"]');
			const edge = el.scrollHeight - el.clientHeight - el.scrollTop < 2;
			const lastPrompt = prompts[prompts.length - 1];
			// Keep overlap with the next sample. A far-away selected row must not skip the intervening screens.
			if (!edge && lastPrompt) {
				const distance = lastPrompt.getBoundingClientRect().top - el.getBoundingClientRect().top;
				el.scrollTop += Math.max(el.clientHeight * 0.75, Math.min(distance, el.clientHeight * 2));
			}
			return {
				turns: Array.from(prompts, (p) => Number(p.dataset.entryId?.slice(1))),
				mounted: el.querySelectorAll("[data-segment]").length,
				edge,
			};
		});
		expect(sample.mounted, `rows mounted near turn ${next}`).toBeLessThan(80);
		expect(sample.turns.length, `no prompts near turn ${next}`).toBeGreaterThan(0);
		for (const turn of sample.turns) {
			if (turn < next) continue;
			expect(turn, "gap between consecutive prompts").toBe(next);
			next++;
		}
		if (sample.edge && next <= last) await showMore(page, "later");
	}
	await scrollToEntry(view, `a${last}y`, "later");
}
