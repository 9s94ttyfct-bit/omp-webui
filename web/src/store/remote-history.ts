import { forgetHistory } from "../lib/api.ts";
import type { Held } from "../lib/history.ts";
import { HistoryCache } from "../lib/history-cache.ts";
import type { Reading } from "../lib/reading.ts";
import { inRemoteShell } from "../lib/shell-notify.ts";
import { useApp } from "./app.ts";

/** One WKWebView, one remote host. Keep the immutable stretches themselves, not copies or rendered trees. */
const recent = new HistoryCache<{ held: Held; reading: Reading }>();
const key = (file: string, leaf: string | null) => `${file}\0${leaf ?? ""}`;

export function lastVisit(file: string, leaf: string | null) {
	return recent.get(key(file, leaf));
}

/** Called just before navigating away, while the old transcript can still measure its reader. */
export function rememberVisit(held: Held, reading: Reading): void {
	const { locked, sessionsLoaded, sessions } = useApp.getState();
	if (locked || (sessionsLoaded && !sessions.some((row) => row.file === held.file))) return;
	let entries = held.entries.length + held.above.carry.length;
	for (const member of held.members) if (member.file !== held.file) entries += member.entries.length;
	for (const group of held.versions) entries += group.entries.length;
	// A visit may also have a detached end for the same leaf. Charge it to the same cache budget and lifetime.
	if (held.latest) {
		entries += held.latest.entries.length + held.latest.above.carry.length;
		for (const group of held.latest.versions) entries += group.entries.length;
	}
	recent.keep(key(held.file, held.asked), { held, reading }, entries);
}

export function forgetVisits(file: string): void {
	recent.forget(({ held }) => held.file === file);
	forgetHistory(file);
}

if (inRemoteShell()) {
	window.addEventListener("ompw-unauthorized", () => {
		recent.forget(() => true);
		forgetHistory();
	});
	// Another window may have deleted a conversation. A failed list request is not evidence of removal.
	useApp.subscribe((s, prev) => {
		if (!s.sessionsLoaded || s.sessions === prev.sessions) return;
		recent.forget(({ held }) => {
			if (s.sessions.some((row) => row.file === held.file)) return false;
			forgetHistory(held.file);
			return true;
		});
	});
}
