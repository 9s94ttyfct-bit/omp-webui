/**
 * Whether the page is an iPhone or iPad Home Screen app. A download there is not saved: iOS shows the file in place of the
 * whole app (its name, size, *Open in…*), with no way back to the app but closing it. A file is offered through the share
 * sheet instead (`save-share.ts`), over the app. `navigator.standalone` is Safari's flag for a Home Screen app; a touch
 * screen tells an iPad from a Mac's web app.
 */
export const homeScreenApp = (): boolean =>
	(navigator as { standalone?: boolean }).standalone === true && navigator.maxTouchPoints > 0;

/**
 * Hand an address to the browser to save: a link with `download`, clicked. The macOS app's window turns this into its
 * own save panel (a `fetch` and a `Blob` would hold the whole file in memory and give it no panel at all). In an iPhone or
 * iPad Home Screen app the page fetches it and offers it on the share sheet (`homeScreenApp`).
 */
export function startSave(url: string, name: string): void {
	if (homeScreenApp()) {
		void import("./save-share.ts").then((m) => m.shareDownload(url, name));
		return;
	}
	const link = document.createElement("a");
	link.href = url;
	link.download = name;
	link.rel = "noopener";
	link.style.display = "none";
	document.body.append(link);
	link.click();
	link.remove();
}

/**
 * Save what the page made (`blob`) as `name`, through `startSave`. Its address is revoked at once: the download the
 * click started keeps the blob (checked in Chromium, Playwright's WebKit, and a standalone WKWebView harness that answers
 * downloads as the macOS app's window does and picks the destination 3 s later, with a 30 MB blob; #99).
 */
export function saveBlob(blob: Blob, name: string): void {
	if (homeScreenApp()) {
		void import("./save-share.ts").then((m) => m.shareFile(blob, name));
		return;
	}
	const url = URL.createObjectURL(blob);
	startSave(url, name);
	URL.revokeObjectURL(url);
}
