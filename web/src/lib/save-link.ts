import { homeScreenApp, startSave } from "./save.ts";

/**
 * A link that saves a file (`<a download>`) calls this on click: in an iPhone or iPad Home Screen app it is not followed
 * (it would take the app's place) but saved through `startSave`. Apart from `save.ts` because only lazily loaded parts of
 * the page have such links.
 */
export function saveLinkClick(e: { preventDefault(): void; currentTarget: HTMLAnchorElement }): void {
	if (!homeScreenApp()) return;
	e.preventDefault();
	startSave(e.currentTarget.href, e.currentTarget.download);
}
