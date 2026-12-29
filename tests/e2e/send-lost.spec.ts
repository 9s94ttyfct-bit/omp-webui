import { attachPicked, PIXEL_PNG } from "../support/drop-files.ts";
import { ownSession, sessionRow } from "../support/live.ts";
import { expect, test } from "./fixtures.ts";

/**
 * A message the server has handed to omp is not "not sent" when the connection ends before omp answers (#361): omp may
 * hold a prompt for minutes (behind a compaction, a handoff), and the page must not give the draft back for a second send.
 * The server's acknowledgement is pushed by hand and the prompt itself never reaches omp, so no model is called.
 */

const TITLE = "Lost ack probe";

test("a prompt acknowledged by the server and then cut off by the connection ending is not reported as failed", async ({
	page,
}) => {
	ownSession(0xe1, TITLE);
	let connections = 0;
	let dropped = false;
	await page.routeWebSocket(/\/ws$/, (ws) => {
		connections++;
		const server = ws.connectToServer();
		ws.onMessage((raw) => {
			const msg = JSON.parse(String(raw));
			if (!dropped && msg.t === "rpc" && msg.command?.type === "prompt") {
				dropped = true;
				// The server took it to omp, and the connection ended before omp answered.
				ws.send(JSON.stringify({ t: "ack", req: msg.req }));
				void server.close();
				void ws.close();
				return;
			}
			server.send(raw);
		});
		server.onMessage((raw) => ws.send(raw));
	});
	await page.goto("/");
	await sessionRow(page, TITLE).click();
	const composer = page.getByTestId("composer");
	await composer.fill("held behind a compaction");
	await page.getByTestId("send").click();

	// The page came back on a second connection, and attached again.
	await expect.poll(() => connections).toBeGreaterThanOrEqual(2);
	await expect(page.getByTestId("send")).toBeVisible();
	// The message is omp's now: the draft is not put back in the composer for a second send, and nothing says it failed.
	await expect(composer).toHaveValue("");
	await expect(page.getByText("Send failed")).toHaveCount(0);
});

test("a lost upload keeps the attachment and both drafts without resubmitting or claiming delivery", async ({
	page,
}) => {
	const title = "Interrupted upload";
	ownSession(0xe2, title);
	let attempts = 0;
	const resume = Promise.withResolvers<void>();
	await page.routeWebSocket(/\/ws$/, (ws) => {
		const server = ws.connectToServer();
		ws.onMessage((raw) => {
			const msg = JSON.parse(String(raw));
			if (msg.t === "rpc" && msg.command?.type === "prompt") {
				attempts++;
				void server.close();
				void ws.close();
			} else if (msg.t === "send_status") {
				void resume.promise.then(() => server.send(raw));
			} else server.send(raw);
		});
		server.onMessage((raw) => ws.send(raw));
	});
	await page.goto("/");
	await sessionRow(page, title).click();
	await expect(page.getByTestId("chat-title")).toBeVisible();
	const composer = page.getByTestId("composer");
	await composer.fill("First draft");
	await attachPicked(page, { name: "kept.png", mimeType: "image/png", buffer: Buffer.from(PIXEL_PNG) });
	const thumb = page.getByRole("img", { name: "kept.png" });
	await expect(thumb).toBeVisible();
	await page.getByTestId("send").click();
	await expect.poll(() => attempts).toBe(1);
	await expect(thumb).toHaveCount(0);
	await composer.fill("Next draft");
	resume.resolve();
	await expect(page.getByTestId("toast").filter({ hasText: "Delivery could not be confirmed" })).toBeVisible();
	await expect(composer).toHaveValue("Next draft");
	const pending = page.getByTestId("pending-send");
	await expect(pending).toContainText("First draft");
	await expect(pending.locator("img")).toHaveCount(1);
	await expect(page.getByTestId("send")).toBeEnabled();
	await page.reload();
	await expect(pending).toContainText("First draft");
	await expect(composer).toHaveValue("Next draft");
	await pending.getByRole("button", { name: "Restore to draft" }).click();
	await expect(composer).toHaveValue("First draft\n\nNext draft");
	await expect(pending).toHaveCount(0);
	expect(attempts).toBe(1);
});
