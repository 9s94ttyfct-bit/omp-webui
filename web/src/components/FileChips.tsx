import { ChevronDown, FileText } from "lucide-react";
import { useId, useState } from "react";
import "../i18n/later.ts";
import { useT } from "../i18n/index.ts";
import { fmtBytes } from "../lib/files-rows.ts";
import { cx } from "./ui.tsx";

type FilePart = { name: string; bytes: number; text: string };

/** The attached text of a sent or queued message. Folded by default: it can be much longer than the message. */
export function FileChips({ files, spaced }: { files: FilePart[]; spaced?: boolean }) {
	return (
		<div className={cx("flex flex-col gap-1.5 whitespace-normal", spaced && "mt-2")} data-testid="file-chips">
			{files.map((f, i) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: the files of a message have no ids, and the list never changes
				<FileChip key={i} file={f} />
			))}
		</div>
	);
}

function FileChip({ file }: { file: FilePart }) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const id = useId();
	return (
		<div className="min-w-0 text-sm" data-testid="file-chip">
			<button
				type="button"
				className="flex w-full items-center gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-left hover:border-accent"
				aria-label={`${open ? t("chat.fileChipHide") : t("chat.fileChipShow")}: ${file.name}`}
				aria-expanded={open}
				aria-controls={open ? id : undefined}
				data-testid="file-chip-toggle"
				onClick={() => setOpen(!open)}
			>
				<FileText size={15} className="shrink-0 text-muted" />
				<span className="min-w-0 flex-1 truncate font-medium" title={file.name} data-testid="file-chip-name">
					{file.name}
				</span>
				<span className="shrink-0 text-xs text-muted tabular-nums" data-testid="file-chip-size">
					{fmtBytes(file.bytes)}
				</span>
				<ChevronDown size={14} className={cx("shrink-0 text-muted transition-transform", open && "rotate-180")} />
			</button>
			{open ? (
				<pre
					id={id}
					className="mt-1 max-h-72 overflow-auto rounded-lg bg-code px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre text-fg"
					data-testid="file-chip-text"
				>
					{file.text}
				</pre>
			) : null}
		</div>
	);
}
