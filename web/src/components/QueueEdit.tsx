import * as Popover from "@radix-ui/react-popover";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import "../i18n/later.ts";
import { useT } from "../i18n/index.ts";
import { useImeGuard } from "../lib/ime.ts";
import { unknownSlash } from "../lib/slash.ts";
import { CompletingField } from "./CompletingField.tsx";
import type { CompletionSource } from "./Completion.tsx";
import type { QueueKind } from "./QueueChip.tsx";
import { SlashNotice } from "./SlashNotice.tsx";
import { Button, cx } from "./ui.tsx";

/**
 * The editor of a queued message (`QueueChip`), loaded when it opens: the queue is on the first page, its editor is not.
 * It is there while it is open, and starts from the message's text. Its field completes omp's commands and files; a
 * `/name` omp would not run is held back as the composer holds it.
 */
export default function QueueEdit({
	kind,
	text,
	after,
	source,
	onEdit,
	onClose,
	onBusy,
	onEditing,
}: {
	kind: QueueKind;
	text: string;
	after: number;
	source?: CompletionSource;
	onEdit: (text: string) => Promise<void>;
	onClose: () => void;
	/** Saving is under way: the editor cannot be closed until it has settled. */
	onBusy: (busy: boolean) => void;
	onEditing?: (text: string | null) => void;
}) {
	const t = useT();
	const ime = useImeGuard();
	const [value, setValue] = useState(text);
	const [saving, setSaving] = useState(false);
	// The field's menu is open: Esc closes it, not the editor.
	const [menu, setMenu] = useState(false);
	// A `/name` omp would not run, held back for this text only.
	const [held, setHeld] = useState<{ name: string; text: string } | null>(null);
	const notice = held && held.text === value.trim() ? held : null;
	const report = useRef(onEditing);
	report.current = onEditing;
	// Saving takes the text over (and tells by itself if omp was too late), so only an unsaved edit is reported. Closing
	// the editor says nothing is left (`QueueChip`); the chip going with its message keeps what was reported, to give back.
	const unsaved = !saving && value !== text && value.trim() ? value : null;
	useEffect(() => report.current?.(unsaved), [unsaved]);

	const save = async (force = false) => {
		if (saving) return;
		if (value === text || !value.trim()) {
			onClose();
			return;
		}
		const unknown = force ? null : unknownSlash(value.trim(), source?.commands ?? []);
		if (unknown) {
			setHeld({ name: unknown, text: value.trim() });
			return;
		}
		setHeld(null);
		setSaving(true);
		onBusy(true);
		try {
			await onEdit(value);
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

	return (
		<Popover.Content
			side="top"
			align="start"
			sideOffset={8}
			collisionPadding={8}
			aria-label={title}
			className="z-50 w-96 max-w-[calc(100vw-1rem)] rounded-2xl border border-border bg-surface p-3 shadow-2xl outline-none"
			data-testid="queue-edit"
			data-kind={kind}
			onEscapeKeyDown={(e) => {
				if (menu) e.preventDefault();
			}}
		>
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
				onMenu={setMenu}
				onKeyDown={onKeyDown}
				onCompositionEnd={ime.onCompositionEnd}
				onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
				className="max-h-72 min-h-24 w-full resize-y rounded-lg border border-border bg-bg px-3 py-2 text-sm leading-relaxed outline-none focus:border-accent"
				data-testid="queue-edit-text"
			/>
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
						disabled={saving || !value.trim()}
						onClick={() => void save()}
						data-testid="queue-edit-save"
					>
						{t("common.save")}
					</Button>
				</div>
			</div>
		</Popover.Content>
	);
}
