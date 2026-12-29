import { splitMessage } from "@shared/attachment.ts";
import { parseInterviewPrompt } from "@shared/guided-goal.ts";
import { X } from "lucide-react";
import { useMemo } from "react";
import { useT } from "../i18n/index.ts";
import { formatBytes } from "../lib/app-update.ts";
import { checkDelivery, type Row, removeDelivery, useDeliveries } from "../lib/delivery.ts";
import { randomId } from "../lib/random-id.ts";
import type { UploadScope } from "../lib/upload.ts";
import type { ComposerDraft } from "./Composer.tsx";

type Restore = (draft: ComposerDraft) => void;

function Pending({ row, restore }: { row: Row; restore: Restore }) {
	const t = useT();
	const { text, files } = useMemo(() => splitMessage(parseInterviewPrompt(row.text)?.rough ?? row.text), [row.text]);
	const held = row.phase === "unknown" || row.phase === "refused";
	const { upload } = row;
	const labels = {
		unknown: "common.sendUnconfirmed",
		refused: "common.sendRejected",
		checking: "common.checkingDelivery",
		handed: "common.handed",
		sending: "common.sending",
	} as const;
	return (
		<div data-testid="pending-send" className="mb-2 rounded-lg border border-border bg-surface px-3 py-2 text-xs">
			<div className="flex min-w-0 items-center gap-2">
				{row.images.slice(0, 3).map((image, index) => (
					<img
						// biome-ignore lint/suspicious/noArrayIndexKey: The submitted attachment order is immutable.
						key={index}
						className="size-8 rounded object-cover"
						alt=""
						src={`data:${image.mimeType};base64,${image.data}`}
					/>
				))}
				{row.images.length > 3 && <span>+{row.images.length - 3}</span>}
				<span className="min-w-0 flex-1 truncate">
					{[text, ...files.map((f) => f.name)].filter(Boolean).join(" · ")}
				</span>
				{held && (
					<button
						type="button"
						className="p-1 text-muted hover:text-fg"
						aria-label={t("common.removeDelivery")}
						onClick={() => removeDelivery(row.id)}
					>
						<X size={14} />
					</button>
				)}
			</div>
			<div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
				{upload ? (
					<>
						<progress
							className="h-1.5 min-w-16 flex-1 accent-accent"
							value={upload.sent}
							max={upload.total}
							aria-label={t("common.sending")}
						/>
						<span className="tabular-nums">
							{Math.floor((upload.sent / upload.total) * 100)}%
							{upload.rate > 0 &&
								` · ${formatBytes(upload.rate)}/s · ${t("common.uploadLeft", { s: Math.ceil((upload.total - upload.sent) / upload.rate) })}`}
						</span>
						<button type="button" className="underline" onClick={upload.cancel}>
							{t("common.cancel")}
						</button>
					</>
				) : (
					<span role="status" className={held ? "text-warning" : "text-muted"}>
						{t(labels[row.phase])}
					</span>
				)}
				{held && (
					<>
						{row.phase === "unknown" && (
							<button type="button" className="underline" onClick={() => void checkDelivery(row)}>
								{t("common.checkDelivery")}
							</button>
						)}
						<button
							type="button"
							className="underline"
							onClick={() => {
								restore({
									text,
									nonce: Date.now(),
									images: row.images.map((img) => ({ ...img, id: randomId(), name: "image" })),
									files: files.map((file) => ({ ...file, type: "text", id: randomId() })),
								});
								removeDelivery(row.id);
							}}
						>
							{t("common.restoreDelivery")}
						</button>
					</>
				)}
			</div>
		</div>
	);
}

export default function PendingSends({
	target,
	restore,
	creating,
}: {
	target?: UploadScope | null;
	restore: Restore;
	creating: boolean;
}) {
	const rows = useDeliveries();
	if (!rows.length) return null;
	return (
		<div className="max-h-48 overflow-y-auto">
			{rows.map(
				(row) =>
					(row.liveId === target?.live || (row.file && row.file === target?.file) || (creating && !row.file)) && (
						<Pending key={row.id} row={row} restore={restore} />
					),
			)}
		</div>
	);
}
