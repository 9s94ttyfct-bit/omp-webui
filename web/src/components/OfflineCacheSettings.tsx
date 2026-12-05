import { useEffect, useState } from "react";
import { useT } from "../i18n/index.ts";
import { clearOfflineCache, type OfflineCacheStats, offlineCacheStats } from "../lib/offline-cache.ts";
import { isStandalone, setOfflineCacheEnabled, useOfflineCacheEnabled } from "../lib/offline-settings.ts";
import { useOfflineStrings } from "../lib/offline-strings.ts";
import { inShell } from "../lib/shell-notify.ts";
import { clearSwCache } from "../lib/sw-register.ts";
import { Switch } from "./Switch.tsx";
import { Button, CardHeader } from "./ui.tsx";

export function OfflineCacheSettings() {
	const t = useT();
	const ready = useOfflineStrings();
	const enabled = useOfflineCacheEnabled();
	const [stats, setStats] = useState<OfflineCacheStats | null>(null);
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);

	useEffect(() => {
		let live = true;
		void offlineCacheStats().then((s) => {
			if (live) setStats(s);
		});
		return () => {
			live = false;
		};
	}, []);

	if (inShell() || !ready) return null;

	const standalone = isStandalone();
	const onToggle = (next: boolean) => {
		setNotice(null);
		setOfflineCacheEnabled(next);
		if (!next) setStats((prev) => (prev ? { ...prev, conversations: 0, hasSessions: false } : null));
	};

	const onClear = async () => {
		setBusy(true);
		setNotice(null);
		try {
			await Promise.all([clearOfflineCache(), clearSwCache()]);
			setStats(await offlineCacheStats());
			setNotice(t("offline.cleared"));
		} finally {
			setBusy(false);
		}
	};

	return (
		<section
			className="rounded-2xl border border-border bg-surface p-4"
			data-index-title={t("offline.indexTitle")}
			data-setting="offline-cache"
			data-testid="offline-cache-settings"
		>
			<CardHeader title={t("offline.title")} hint={t("offline.hint")} />
			<div className="flex items-start gap-3">
				<Switch
					checked={enabled}
					data-testid="offline-cache-toggle"
					label={t("offline.toggle")}
					onCheckedChange={onToggle}
				/>
				<div className="min-w-0 flex-1">
					<div className="text-sm font-medium text-fg">{t("offline.toggle")}</div>
					<p className="mt-0.5 text-xs text-muted">
						{t(standalone ? "offline.toggleStandaloneHint" : "offline.toggleBrowserHint")}
					</p>
				</div>
			</div>
			<div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
				<span className="text-xs text-muted" data-testid="offline-cache-count">
					{stats ? t("offline.cachedCount", { n: stats.conversations, limit: stats.limit }) : ""}
				</span>
				<Button
					data-testid="offline-cache-clear"
					disabled={busy}
					onClick={() => void onClear()}
					size="sm"
					variant="ghost"
				>
					{t("offline.clear")}
				</Button>
			</div>
			{notice ? (
				<p className="mt-2 text-xs text-fg" data-testid="offline-cache-notice" role="status">
					{notice}
				</p>
			) : null}
		</section>
	);
}
