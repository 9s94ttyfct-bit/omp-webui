import type { MessageFile } from "@shared/attachment.ts";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import "../i18n/later.ts";
import { useT } from "../i18n/index.ts";
import { useImeGuard } from "../lib/ime.ts";
import { unknownSlash } from "../lib/slash.ts";
import { editedMessage } from "../lib/user-message.ts";
import { CompletingField } from "./CompletingField.tsx";
import type { CompletionSource } from "./Completion.tsx";
import { FileChips } from "./FileChips.tsx";
import type { QueueKind } from "./QueueChip.tsx";
import { SlashNotice } from "./SlashNotice.tsx";
import { Button, cx, Modal } from "./ui.tsx";

function QueuePictures({ liveId, ids }: { liveId: string; ids: string[] }) {
	const t = useT();
	const [viewing, setViewing] = useState<string | null>(null);
	const src = (id: string) => `/api/queue-image?live=${encodeURIComponent(liveId)}&id=${encodeURIComponent(id)}`;
	return (
		<div className="flex flex-wrap gap-2">
			{ids.map((id, i) => (
				<button
					key={id}
					type="button"
					aria-label={t("chat.toolImageOpen", { n: i + 1 })}
					className="cursor-zoom-in overflow-hidden rounded-lg border border-border bg-bg hover:border-accent"
					onClick={() => setViewing(id)}
					data-testid="queue-image"
				>
					<img src={src(id)} alt={t("chat.userAttachment")} className="h-16 w-16 object-cover" />
				</button>
			))}
			<Modal
				open={viewing !== null}
				onOpenChange={(open) => !open && setViewing(null)}
				title={t("chat.userAttachment")}
				wide
			>
				{viewing ? (
					<img
						src={src(viewing)}
						alt={t("chat.userAttachment")}
						className="mx-auto block max-h-[60vh] max-w-full object-contain"
						data-testid="queue-image-full"
					/>
				) : null}
			</Modal>
		</div>
	);
}

/**
 * What the editor of a queued message holds (`QueueChip` draws its box, which Esc closes even before this has loaded):
 * it loads when the editor opens and starts from the message's text.
 * Its field completes omp's commands and files; a `/name` omp would not run is held back as the composer holds it.
 */
export default function QueueEdit({
	kind,
	text,
	files,
	liveId,
	pictures,
	reason,
	after,
	source,
	onEdit,
	onClose,
	onBusy,
	onEditing,
	onMenu,
}: {
	kind: QueueKind;
	text: string;
	files: MessageFile[];
	liveId?: string | null;
	pictures?: string[] | null;
	reason?: string;
	after: number;
	source?: CompletionSource;
	onEdit?: (text: string) => Promise<void>;
	onClose: () => void;
	/** Saving is under way: the editor cannot be closed until it has settled. */
	onBusy: (busy: boolean) => void;
	onEditing?: (text: string | null) => void;
	/** The field's menu is open (Esc closes it, not the editor). */
	onMenu: (open: boolean) => void;
}) {
	const t = useT();
	const ime = useImeGuard();
	const [value, setValue] = useState(text);
	const [saving, setSaving] = useState(false);
	// A `/name` omp would not run, held back for this text only.
	const [held, setHeld] = useState<{ name: string; text: string } | null>(null);
	const notice = held && held.text === value.trim() ? held : null;
	const report = useRef(onEditing);
	report.current = onEditing;
	// Saving takes the text over (and tells by itself if omp was too late), so only an unsaved edit is reported. Closing
	// the editor says nothing is left (`QueueChip`); the chip going with its message keeps what was reported, to give back.
	const attached = files.length > 0 || Boolean(pictures?.length);
	const empty = !attached && !value.trim();
	const unsaved = !saving && value !== text && value.trim() ? value : null;
	useEffect(() => report.current?.(unsaved), [unsaved]);

	const save = async (force = false) => {
		if (saving || !onEdit) return;
		if (value === text || empty) {
			onClose();
			return;
		}
		const unknown = force || attached ? null : unknownSlash(value.trim(), source?.commands ?? []);
		if (unknown) {
			setHeld({ name: unknown, text: value.trim() });
			return;
		}
		setHeld(null);
		setSaving(true);
		onBusy(true);
		try {
			await onEdit(editedMessage(value, files));
		} finally {
			onBusy(false);
			onClose();
		}
	};
	const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
		// Enter that confirms an IME composition must not save a half-typed word (WebKit delivers it after compositionend).
		if (e.key !== "Enter" || e.shiftKey || ime.imeKey(e)) return;
		e.preventDefault();
		void save();
	};
	const title = kind === "steering" ? t("chat.queueEditSteer") : t("chat.queueEditFollowUp");
	const attachments = attached ? (
		<div className="mt-2 flex max-h-[min(32vh,16rem)] flex-col gap-2 overflow-y-auto" data-testid="queue-preview">
			{liveId && pictures?.length ? <QueuePictures liveId={liveId} ids={pictures} /> : null}
			{files.length ? <FileChips files={files} /> : null}
		</div>
	) : null;
	if (!onEdit)
		return (
			<>
				<div className="text-xs font-medium">{t("chat.queueAttachments")}</div>
				{text ? <p className="mt-2 max-h-32 overflow-y-auto text-sm whitespace-pre-wrap break-words">{text}</p> : null}
				{attachments}
				{reason ? <p className="mt-2 text-xs text-muted">{reason}</p> : null}
			</>
		);

	return (
		<>
			<div className={cx("mb-2 text-xs font-medium", kind === "steering" ? "text-accent" : "text-muted")}>{title}</div>
			{notice ? (
				<SlashNotice name={notice.name} onSendAnyway={() => void save(true)} onDismiss={() => setHeld(null)} />
			) : null}
			<CompletingField
				autoFocus
				aria-label={t("chat.queueEditLabel")}
				rows={5}
				value={value}
				readOnly={saving}
				source={source ?? { commands: [] }}
				onChange={setValue}
				onMenu={onMenu}
				onKeyDown={onKeyDown}
				onCompositionEnd={ime.onCompositionEnd}
				onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
				className="max-h-72 min-h-24 w-full resize-y rounded-lg border border-border bg-bg px-3 py-2 text-sm leading-relaxed outline-none focus:border-accent"
				data-testid="queue-edit-text"
			/>
			{attachments}
			{after > 0 ? (
				<p className="mt-2 text-xs text-muted" data-testid="queue-edit-end">
					{after === 1 ? t("chat.queueEditEndOne") : t("chat.queueEditEndMany", { n: after })}
				</p>
			) : null}
			<div className="mt-2 flex items-center justify-between gap-2">
				<span className="text-xs text-muted">{t("chat.queueEditHint")}</span>
				<div className="flex shrink-0 gap-1.5">
					<Button size="sm" variant="ghost" onClick={onClose} data-testid="queue-edit-cancel">
						{t("common.cancel")}
					</Button>
					<Button
						size="sm"
						variant="primary"
						disabled={saving || empty}
						onClick={() => void save()}
						data-testid="queue-edit-save"
					>
						{t("common.save")}
					</Button>
				</div>
			</div>
		</>
	);
}
