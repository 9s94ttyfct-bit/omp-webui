import { remotePath } from "./remote-path.ts";
import { inRemoteShell } from "./shell-notify.ts";

/** The native bar belongs to this web view. An open socket alone doesn't mean the reads on it (or HTTP) are current. */
const priority = ["locked", "offline", "reconnecting", "connecting", "delayed", "syncing", "connected"] as const;
type State = (typeof priority)[number];
type Source = "access" | "socket" | "lives" | "sessions" | "history";
const states = new Map<Source, State>();
let sent: State | undefined;

interface Quality {
	rtt?: number;
	synced?: number;
	pending: number;
	up?: number;
	down?: number;
	reason?: "closed" | "timeout" | "gap";
}
const quality: Quality = { pending: 0 };

/** This is a fixed vocabulary. Never include errors, addresses, file names or conversation data. */
function publish(state: State): void {
	try {
		void Promise.resolve(
			window.webkit?.messageHandlers?.ompwView?.postMessage({
				type: "connection",
				state,
				quality: { path: remotePath().kind, ...quality },
			}),
		).catch(() => {});
	} catch {
		// The window went away. Its bridge must never interrupt a socket or a read.
	}
}

export function remoteSample(values: Partial<Quality>): void {
	if (!inRemoteShell()) return;
	let changed = false;
	for (const key of Object.keys(values) as (keyof Quality)[]) if (quality[key] !== values[key]) changed = true;
	if (!changed) return;
	Object.assign(quality, values);
	if (sent) publish(sent);
}

const uploads = new Map<object, number>();
export function remoteUpload(source: object, rate: number | null): void {
	if (!inRemoteShell()) return;
	if (rate === null) {
		if (!uploads.delete(source)) return;
	} else uploads.set(source, rate);
	let up = 0;
	for (const value of uploads.values()) up += value;
	remoteSample({ up: Math.round(up) });
}

/** Older viewing bridges ignore messages other than `viewing`. Only complete rounds advance the watermark. */
export function remoteState(source: Source, state: State): void {
	if (!inRemoteShell() || states.get(source) === state) return;
	states.set(source, state);
	let next = state;
	for (const value of states.values()) if (priority.indexOf(value) < priority.indexOf(next)) next = value;
	if (next === sent) return;
	sent = next;
	if (next === "connected" && states.has("lives") && states.has("sessions")) quality.synced = Date.now();
	publish(next);
}
