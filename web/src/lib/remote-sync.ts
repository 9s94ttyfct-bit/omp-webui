import { inRemoteShell } from "./shell-notify.ts";

/** The native bar belongs to this web view. An open socket alone doesn't mean the reads on it (or HTTP) are current. */
const priority = ["locked", "offline", "reconnecting", "connecting", "syncing", "delayed", "connected"] as const;
type State = (typeof priority)[number];
type Source = "access" | "socket" | "lives" | "sessions" | "history";
const states = new Map<Source, State>();
let sent: State | undefined;

/** Older versions of the viewing bridge ignore messages other than `viewing`. No conversation data crosses here. */
export function remoteState(source: Source, state: State): void {
	if (!inRemoteShell() || states.get(source) === state) return;
	states.set(source, state);
	let next = state;
	for (const value of states.values()) if (priority.indexOf(value) < priority.indexOf(next)) next = value;
	if (next === sent) return;
	sent = next;
	try {
		void Promise.resolve(
			window.webkit?.messageHandlers?.ompwView?.postMessage({ type: "connection", state: next }),
		).catch(() => {});
	} catch {
		// The window went away. Its bridge must never interrupt a socket or a read.
	}
}
