import { Bell } from "lucide-react";
import { useState } from "react";
import { useT } from "../i18n/index.ts";
import { errorText } from "../lib/error-text.ts";
import { isStandalone } from "../lib/offline-settings.ts";
import { dismissPushBanner, enablePush, isPushBannerDismissed, PushBlocked, pushSupport } from "../lib/push.ts";
import { usePushStrings } from "../lib/push-strings.ts";
import { inRemoteShell } from "../lib/shell-notify.ts";
import { Button } from "./ui.tsx";

/**
 * Lightweight, dismissible top bar prompting to enable Web Push notifications when permission is still `"default"`.
 * Clicking Enable calls `enablePush()` synchronously in the user gesture so Safari/iOS/Chrome permit `requestPermission()`.
 */
export default function PushPromptBanner({ sidebar = false }: { sidebar?: boolean }) {
	const t = useT();
	const ready = usePushStrings();
	const [busy, setBusy] = useState(false);
	const [done, setDone] = useState(false);
	const [error, setError] = useState<string | null>(null);

	if (
		done ||
		!ready ||
		(sidebar && isStandalone()) ||
		inRemoteShell() ||
		pushSupport() !== "ok" ||
		Notification.permission !== "default" ||
		isPushBannerDismissed()
	) {
		return null;
	}

	const onEnable = () => {
		setBusy(true);
		setError(null);
		void enablePush()
			.then(() => {
				setDone(true);
			})
			.catch((e) => {
				setBusy(false);
				if (e instanceof PushBlocked) {
					setDone(true);
					return;
				}
				setError(errorText(e));
			});
	};

	const onDismiss = () => {
		dismissPushBanner();
		setDone(true);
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
				<Button data-testid="push-banner-dismiss" disabled={busy} onClick={onDismiss} size="sm" variant="ghost">
					{t("push.bannerLater")}
				</Button>
			</div>
		</section>
	);
}
