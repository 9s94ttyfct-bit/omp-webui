import * as Popover from "@radix-ui/react-popover";
import { Lock, Paperclip, X, Zap } from "lucide-react";
import { lazy, Suspense, useMemo, useRef, useState } from "react";
import "../i18n/later.ts";
import { useT } from "../i18n/index.ts";
import { userParts } from "../lib/user-message.ts";
import type { CompletionSource } from "./Completion.tsx";
import { cx, Tip } from "./ui.tsx";

export type QueueKind = "steering" | "followUp";

// Only editing a queued message needs the editor and its `/` and `@` menu.
const QueueEdit = lazy(() => import("./QueueEdit.tsx"));

interface Props {
	kind: QueueKind;
	text: string;
	/** How many messages are queued after this one in its queue: saving an edit puts it behind them. */
	after: number;
	/** omp already sent it into the running response: it can no longer withdraw it, so it can't be edited or removed. */
	locked: boolean;
	/** omp can only withdraw/promote the first matching text. Later copies may have different pictures. */
	duplicate: boolean;
	liveId?: string | null;
	pictures?: string[] | null;
	onPromote?: () => void;
	onRemove?: () => void;
	/** Queue the edited text in its place; resolves once that is done (the editor closes then). */
	onEdit?: (text: string) => Promise<void>;
	/**
	 * What the open editor holds while it differs from the message (null when nothing would be lost by closing it).
	 * The queue can drop this chip, with its editor, at any moment (omp took the message): the parent keeps this to
	 * give the text back.
	 */
	onEditing?: (text: string | null) => void;
	/** What the editor's `/` and `@` menu completes from. */
	source?: CompletionSource;
}

/** One message waiting in omp's queue: its kind, a click opens an editor, and the buttons that send it now or drop it. */
export function QueueChip({
	kind,
	text,
	after,
	locked,
	duplicate,
	liveId,
	pictures,
	onPromote,
	onRemove,
	onEdit,
	onEditing,
	source,
}: Props) {
	const t = useT();
	const { typed, files } = useMemo(() => userParts(text), [text]);
	const count = files.length + (pictures?.length ?? 0);
	const summary = typed || files[0]?.name || t("chat.userAttachment");
	const reason = locked ? t("chat.queueEditLocked") : duplicate ? t("chat.queueEditDuplicate") : undefined;
	const edit = reason ? undefined : onEdit;
	const action = edit ? t("chat.composerEditQueued") : t("chat.queueAttachments");
	const [open, setOpen] = useState(false);
	// The editor is saving: it cannot be closed until that settles.
	const busy = useRef(false);
	// The editor's menu is open: Esc closes it, not the editor.
	const menu = useRef(false);
	const close = () => {
		setOpen(false);
		menu.current = false;
		onEditing?.(null);
	};

	const label = (
		<span className={cx("font-medium", kind === "steering" ? "text-accent" : "text-muted")}>
			{kind === "steering" ? t("chat.composerChipSteer") : t("chat.composerChipQueued")}
		</span>
	);
	const chip =
		"inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-surface py-0.5 pr-1 pl-2.5 text-xs";

	return (
		<span
			className={chip}
			data-testid="queue-chip"
			data-kind={kind}
			data-locked={reason ? "true" : undefined}
			title={reason}
		>
			{label}
			{edit || count ? (
				<Popover.Root
					open={open}
					onOpenChange={(o) => {
						if (busy.current) return;
						if (o) setOpen(true);
						else close();
					}}
				>
					<Tip label={action}>
						<Popover.Trigger asChild>
							<button
								type="button"
								aria-label={`${action}: ${summary}`}
								className="inline-flex min-w-0 max-w-64 items-center gap-1 rounded text-left hover:underline"
								data-testid="queue-edit-open"
							>
								<span className="truncate">{summary}</span>
								{count ? (
									<span
										className="inline-flex shrink-0 items-center gap-0.5 text-accent"
										data-testid="queue-attachments"
									>
										<Paperclip size={12} aria-hidden />
										{count}
									</span>
								) : null}
							</button>
						</Popover.Trigger>
					</Tip>
					<Popover.Portal>
						<Popover.Content
							side="top"
							align="start"
							sideOffset={8}
							collisionPadding={8}
							aria-label={
								edit ? (kind === "steering" ? t("chat.queueEditSteer") : t("chat.queueEditFollowUp")) : action
							}
							className={cx(
								"z-40 w-96 max-w-[calc(100vw-1rem)] rounded-2xl border border-border bg-surface p-3 shadow-2xl outline-none",
								count && "max-h-[calc(100dvh-1rem)] overflow-y-auto",
							)}
							data-testid="queue-edit"
							data-kind={kind}
							onEscapeKeyDown={(e) => {
								if (menu.current) e.preventDefault();
							}}
						>
							<Suspense fallback={null}>
								<QueueEdit
									kind={kind}
									text={typed}
									files={files}
									liveId={liveId}
									pictures={pictures}
									reason={reason}
									after={after}
									source={source}
									onEdit={edit}
									onClose={close}
									onBusy={(b) => {
										busy.current = b;
									}}
									onEditing={onEditing}
									onMenu={(m) => {
										menu.current = m;
									}}
								/>
							</Suspense>
						</Popover.Content>
					</Popover.Portal>
				</Popover.Root>
			) : (
				<span className="max-w-64 truncate">{summary}</span>
			)}
			{reason ? (
				<>
					<Lock size={11} className="mr-1.5 text-muted" aria-hidden />
					<span className="sr-only">{reason}</span>
				</>
			) : null}
			{!reason && kind === "followUp" && onPromote ? (
				<Tip label={t("chat.composerSendNowSteer")}>
					<button
						type="button"
						aria-label={t("chat.composerSteerNow")}
						className="rounded-full p-0.5 text-muted hover:bg-hover hover:text-fg"
						onClick={onPromote}
					>
						<Zap size={12} />
					</button>
				</Tip>
			) : null}
			{!reason && onRemove ? (
				<button
					type="button"
					aria-label={t("chat.composerRemoveQueued")}
					className="rounded-full p-0.5 text-muted hover:bg-hover hover:text-fg"
					onClick={onRemove}
				>
					<X size={12} />
				</button>
			) : null}
		</span>
	);
}
