import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { show, startWorld } from "../support/two-pages.ts";
import { expect, type Page, test, webkit } from "./fixtures.ts";

/** Plain browsers can only see the host send; the Mac may still be choosing a location or writing to disk. */
test("a remote message link shows receiver speed and time left without opening Files or claiming an early save", async ({
	browser,
}) => {
	const world = await startWorld();
	const title = "Release files";
	const name = "Viewer-2.1.1-macOS-arm64.zip";
	const bytes = Buffer.alloc(1_000_000, 0x61);
	writeFileSync(join(world.server.work, name), bytes);
	const file = world.seed(0x62, title, [{ prompt: "Build the installer", reply: `- [macOS application](${name})` }]);
	const pages = await world.open(browser);
	const safari = await webkit.launch({ channel: undefined });
	const save = async (page: Page) => {
		const [download] = await Promise.all([
			page.waitForEvent("download"),
			page.getByTestId("msg-assistant").getByRole("button", { name: "macOS application" }).click(),
		]);
		expect(readFileSync(await download.path()).equals(bytes)).toBe(true);
		return new URL(download.url()).searchParams.get("progress");
	};
	try {
		await show(pages.remote, title);
		await save(pages.remote);
		await expect(pages.remote.getByTestId("download-notice")).toContainText("Sent by host");

		const mac = await safari.newPage({ storageState: await pages.remote.context().storageState() });
		// The bridge is the boundary here. The Swift harness separately pauses a real WKDownload between two chunks.
		const readings = new Map<string, { sent: number; state: string }>();
		await mac.exposeFunction("readDownloads", (ids: string[]) => ({
			downloads: ids.filter((id) => readings.has(id)).map((id) => ({ id, ...readings.get(id) })),
		}));
		await mac.addInitScript(() => {
			localStorage.setItem("ompw.lang", "zh-CN");
			const ompwDownloads = {
				postMessage: (ids: string[]) =>
					(window as unknown as { readDownloads(ids: string[]): Promise<unknown> }).readDownloads(ids),
			};
			Object.assign(window, { webkit: { messageHandlers: { ompwDownloads } } });
		});
		await mac.goto(`${world.tunnel.url}/#/s/${encodeURIComponent(file)}`);
		await mac.getByTestId("composer").fill("Keep this draft");
		const id = await save(mac);
		if (!id) throw new Error("download has no progress id");
		const notice = mac.getByTestId("download-notice");
		readings.set(id, { sent: 0, state: "choosing" });
		await expect(notice).toContainText("请选择保存位置");
		readings.set(id, { sent: 400_000, state: "running" });
		await expect(notice.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "40");
		await expect(notice).toContainText(name);
		await expect(notice).toContainText("400 KB / 1 MB");
		await expect(notice).toContainText(/\d+(?:\.\d+)? [KM]?B\/s · 预计还需 \d+秒/);
		await expect(mac.getByTestId("composer")).toHaveValue("Keep this draft");
		readings.set(id, { sent: bytes.length, state: "running" });
		await expect(notice).toContainText("即将完成");
		await expect(notice).not.toContainText("已保存");
		readings.set(id, { sent: bytes.length, state: "ok" });
		await expect(notice).toContainText("下载完成，已保存");
		await expect(notice.getByRole("progressbar")).toHaveCount(0);
		// A second download of the same name may be declined or fail. It must not reuse the first one's result.
		const second = await save(mac);
		if (!second) throw new Error("second download has no progress id");
		readings.set(second, { sent: 0, state: "aborted" });
		await expect(notice.last()).toContainText("已取消");
		const third = await save(mac);
		if (!third) throw new Error("third download has no progress id");
		readings.set(third, { sent: 174, state: "failed" });
		await expect(notice.last()).toContainText("下载中断");
	} finally {
		await safari.close();
		await pages.close();
		await world.stop();
	}
});
