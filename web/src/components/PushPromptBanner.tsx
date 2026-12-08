import { Bell } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { useT } from "../i18n/index.ts";
import { errorText } from "../lib/error-text.ts";
import { isStandalone } from "../lib/offline-settings.ts";
import {
	dismissPushBanner,
	enablePush,
	isPushBannerDismissed,
	onPushStateChange,
	PushBlocked,
	pushSupport,
} from "../lib/push.ts";
import { pushDevice } from "../lib/push-presence.ts";
import { usePushStrings } from "../lib/push-strings.ts";
import { inRemoteShell } from "../lib/shell-notify.ts";
import { Button } from "./ui.tsx";

/**
 * What can change whether the banner is wanted while it is on screen: push turned on or off on this page (the banner, Settings),
 * "Not now", another tab of this browser doing either (`storage`), and the browser's own permission changing (its site settings).
 */
function subscribe(changed: () => void): () => void {
	const stop = onPushStateChange(changed);
	window.addEventListener("storage", changed);
	let status: PermissionStatus | null = null;
	let live = true;
	void navigator.permissions
		?.query({ name: "notifications" })
		.then((s) => {
			if (!live) return;
			status = s;
			s.addEventListener("change", changed);
		})
		.catch(() => {});
	return () => {
		live = false;
		stop();
		window.removeEventListener("storage", changed);
		status?.removeEventListener("change", changed);
	};
}

/**
 * Lightweight, dismissible bar offering Web Push while this browser could have it and has not been asked: the permission is still
 * `"default"`, push is not on here, and "Not now" was not said in the last 30 days. Clicking Enable calls `enablePush()` in the
 * click itself, so that Safari/iOS/Chrome permit `requestPermission()`.
 */
export default function PushPromptBanner({ sidebar = false }: { sidebar?: boolean }) {
	const t = useT();
	const ready = usePushStrings();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const wanted = useSyncExternalStore(
		subscribe,
		() =>
			!(sidebar && isStandalone()) &&
			!inRemoteShell() &&
			pushSupport() === "ok" &&
			Notification.permission === "default" &&
			pushDevice() === null &&
			!isPushBannerDismissed(),
	);

	if (!ready || !wanted) return null;

	const onEnable = () => {
		setBusy(true);
		setError(null);
		void enablePush()
			.catch((e) => {
				// A "no" (or a prompt closed without an answer) is the same as "Not now": asking again at once would be a nag.
				if (e instanceof PushBlocked) dismissPushBanner();
				else setError(errorText(e));
			})
			.finally(() => setBusy(false));
	};

	return (
		<section
			aria-label={t("push.title")}
			className={
				sidebar
					? "mx-2 mt-2 rounded-xl border border-border bg-bg-soft p-3 text-xs text-fg"
					: "flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-4 py-2 text-xs text-fg"
			}
			data-testid="push-prompt-banner"
		>
			<div className="flex min-w-0 items-center gap-2">
				<Bell className="shrink-0 text-muted" size={14} />
				<span className="min-w-0">{error ? t("push.bannerFailed", { error }) : t("push.bannerTitle")}</span>
			</div>
			<div className={sidebar ? "mt-2 flex items-center gap-1.5" : "flex shrink-0 items-center gap-1.5"}>
				<Button data-testid="push-banner-enable" disabled={busy} onClick={onEnable} size="sm" variant="primary">
					{t("push.bannerEnable")}
				</Button>
				<Button data-testid="push-banner-dismiss" disabled={busy} onClick={dismissPushBanner} size="sm" variant="ghost">
					{t("push.bannerLater")}
				</Button>
			</div>
		</section>
	);
}
