import "../i18n/later.ts";
import { useT } from "../i18n/index.ts";
import type { Completion, Suggestion } from "./Completion.tsx";
import { cx } from "./ui.tsx";

/** The menu over a message field: a press takes an entry without taking the keyboard from the field. */
export default function CompletionMenu({
	completion,
	onChoose,
	className,
}: {
	completion: Completion;
	onChoose: (s: Suggestion) => void;
	/** Where it sits: above its field unless told otherwise. */
	className?: string;
}) {
	const t = useT();
	const { suggestions, mention, sel, listId } = completion;
	if (!suggestions.length) return null;
	return (
		<div
			id={listId}
			role="listbox"
			aria-label={mention !== null ? t("chat.composerFiles") : t("chat.composerCommands")}
			className={cx(
				"absolute z-30 max-h-72 w-full overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-xl",
				className ?? "bottom-full left-0 mb-2",
			)}
			data-testid="slash-menu"
		>
			{suggestions.map((s, i) => (
				<button
					type="button"
					role="option"
					id={`${listId}-${i}`}
					tabIndex={-1}
					aria-selected={i === sel}
					key={s.value}
					className={cx(
						"flex w-full items-baseline gap-3 rounded-lg px-2.5 py-1.5 text-left text-sm",
						i === sel ? "bg-hover" : "hover:bg-hover",
					)}
					// The message box keeps the keyboard: a press does not take focus from it.
					onMouseDown={(e) => e.preventDefault()}
					onClick={() => onChoose(s)}
				>
					<span className="shrink-0 font-mono text-xs text-accent">{s.label}</span>
					{/* A long argument list gives way (with an ellipsis) before the description does, up to half the row. */}
					{s.hint ? (
						<span className="min-w-0 max-w-[50%] truncate font-mono text-xs text-faint" title={s.hint}>
							{s.hint}
						</span>
					) : null}
					<span className="min-w-0 flex-1 truncate text-xs text-muted">{s.description}</span>
				</button>
			))}
		</div>
	);
}
