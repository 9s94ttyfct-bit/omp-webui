import { forgetHistory } from "../lib/api.ts";
import type { Held } from "../lib/history.ts";
import type { Reading } from "../lib/reading.ts";
import { inRemoteShell } from "../lib/shell-notify.ts";
import { useApp } from "./app.ts";

/** One WKWebView, one remote host. Keep the immutable stretches themselves, not copies or rendered trees. */
const recent = new Map<string, { held: Held; reading: Reading }>();
const MAX_VISITS = 8;
const key = (file: string, leaf: string | null) => `${file}\0${leaf ?? ""}`;

export function lastVisit(file: string, leaf: string | null) {
	return recent.get(key(file, leaf));
}

/** Called just before navigating away, while the old transcript can still measure its reader. */
export function rememberVisit(held: Held, reading: Reading): void {
	const { locked, sessionsLoaded, sessions } = useApp.getState();
	if (locked || (sessionsLoaded && !sessions.some((row) => row.file === held.file))) return;
	const k = key(held.file, held.asked);
	recent.delete(k);
	recent.set(k, { held, reading });
	const oldest = recent.keys().next().value;
	if (recent.size > MAX_VISITS && oldest !== undefined) recent.delete(oldest);
}

export function forgetVisits(file: string): void {
	for (const [k, visit] of recent) if (visit.held.file === file) recent.delete(k);
	forgetHistory(file);
}

if (inRemoteShell()) {
	window.addEventListener("ompw-unauthorized", () => {
		recent.clear();
		forgetHistory();
		useApp.setState({ locked: true });
	});
	// Another window may have deleted a conversation. A failed list request is not evidence of removal.
	useApp.subscribe((s, prev) => {
		if (!recent.size || !s.sessionsLoaded || s.sessions === prev.sessions) return;
		for (const { held } of recent.values()) {
			if (!s.sessions.some((row) => row.file === held.file)) forgetVisits(held.file);
		}
	});
}
