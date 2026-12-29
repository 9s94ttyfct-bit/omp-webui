import { CircleAlert, CircleCheck, Download, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useT } from "../../i18n/index.ts";
import { fmtElapsed } from "../../lib/clock.ts";
import { cancelDownload, type DownloadRow, useDownloadRows } from "../../lib/download-progress.ts";
import { fmtBytes } from "../../lib/files-rows.ts";
import { cx, IconButton } from "../ui.tsx";

/** A link in a message needs no open Files panel. Leave the result here briefly and in Transfer files until cleared. */
export function DownloadStrip({ chatKey }: { chatKey: string }) {
	const t = useT();
	const rows = useDownloadRows(chatKey);
	const [now, setNow] = useState(() => performance.now());
	let next = Infinity;
	const visible = rows.filter((r) => {
		if (r.state === "running") return true;
		const until = r.sampled + 8000;
		if (until <= now) return false;
		next = Math.min(next, until);
		return true;
	});
	useEffect(() => {
		if (!Number.isFinite(next)) return;
		const timer = setTimeout(() => setNow(performance.now()), Math.ceil(next - performance.now()));
		return () => clearTimeout(timer);
	}, [next]);
	if (!visible.length) return null;
	return (
		<ul
			aria-label={t("files.downloadsTitle")}
			className="max-h-[25dvh] shrink-0 divide-y divide-border overflow-y-auto border-b border-border bg-surface px-4"
			data-testid="download-strip"
		>
			{visible.map((row) => (
				<DownloadItem key={row.id} row={row} strip />
			))}
		</ul>
	);
}

export function DownloadItem({ row, strip = false }: { row: DownloadRow; strip?: boolean }) {
	const t = useT();
	const running = row.state === "running";
	const ok = row.state === "ok";
	const failed = row.state === "failed" || row.state === "expired";
	const Icon = ok ? CircleCheck : failed ? CircleAlert : Download;
	const pct = row.total ? Math.min(99, Math.floor((100 * row.sent) / row.total)) : null;
	const amount =
		row.total === null
			? row.source === "server"
				? t("files.downloadSent", { sent: fmtBytes(row.sent) })
				: fmtBytes(row.sent)
			: t("files.downloadSentOf", { sent: fmtBytes(row.sent), size: fmtBytes(row.total) });
	const left = row.total === null ? null : row.total - row.sent;
	const status = () => {
		if (failed) return t("files.downloadFailed");
		if (row.state === "aborted") return t("files.downloadCancelled");
		if (ok) {
			const done =
				row.source === "mac"
					? t("files.downloadSaved")
					: row.source === "share"
						? t("files.downloadReceived")
						: t("files.downloadDone");
			return `${done} · ${fmtBytes(row.sent)}`;
		}
		if (row.choosing) return t("files.downloadChoosing");
		if (left !== null && left <= 0) return t("files.downloadFinishing");
		if (row.speed === 0) return t("files.downloadWaiting");
		if (row.speed === null) return t("files.downloadStarting");
		const speed = `${fmtBytes(Math.max(1, Math.round(row.speed)))}/s`;
		if (left === null) return speed;
		const time = fmtElapsed(Math.ceil(left / row.speed) * 1000);
		return `${speed} · ${t("files.downloadRemaining", { time })}`;
	};
	return (
		<li
			className={cx("@container py-2 text-xs", strip ? "mx-auto max-w-3xl" : "rounded-lg border border-border px-2")}
			data-testid={strip ? "download-notice" : "download-row"}
			data-state={row.state}
			data-name={row.name}
		>
			<div className="flex items-center gap-2">
				<Icon size={15} className={cx("shrink-0", ok ? "text-success" : failed ? "text-danger" : "text-accent")} />
				<div className="flex min-w-0 flex-1 flex-col gap-0.5 @lg:flex-row @lg:items-center @lg:gap-3">
					<div className="flex min-w-0 flex-1 items-center gap-2">
						<span className="min-w-0 flex-1 truncate font-medium" title={row.name} dir="auto">
							{row.name}
						</span>
						{running && pct !== null && !row.choosing ? <span className="font-medium tabular-nums">{pct}%</span> : null}
					</div>
					<div className="flex flex-wrap items-center justify-between gap-x-3 tabular-nums text-muted">
						{running && !row.choosing ? <span>{amount}</span> : null}
						<span
							className={cx(ok && "text-success", failed && "text-danger")}
							data-testid={strip ? "download-notice-state" : "download-row-state"}
							aria-live={running ? "off" : "polite"}
						>
							{status()}
						</span>
					</div>
				</div>
				{!strip && running && !row.choosing ? (
					<IconButton
						label={t("files.downloadCancel", { name: row.name })}
						size="sm"
						data-testid="download-row-cancel"
						onClick={() => void cancelDownload(row.id)}
					>
						<X size={12} />
					</IconButton>
				) : null}
			</div>
			{running && !row.choosing ? (
				<div
					role="progressbar"
					aria-label={`${t("files.downloadsTitle")}: ${row.name}`}
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={pct ?? undefined}
					aria-valuetext={amount}
					className="mt-1.5 h-1 overflow-hidden rounded-full bg-hover"
					data-testid={strip ? "download-notice-bar" : "download-row-bar"}
				>
					{pct === null ? (
						<div className="h-full w-1/3 animate-[live-progress_1.2s_ease-in-out_infinite] rounded-full bg-accent motion-reduce:animate-none" />
					) : (
						<div
							className="h-full rounded-full bg-accent motion-safe:transition-[width]"
							style={{ width: `${pct}%` }}
						/>
					)}
				</div>
			) : null}
		</li>
	);
}
