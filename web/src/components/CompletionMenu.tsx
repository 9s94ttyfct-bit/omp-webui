import "../i18n/later.ts";
import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useT } from "../i18n/index.ts";
import type { LiveState } from "../store/live.ts";
import type { Completion, Suggestion } from "./Completion.tsx";
import { cx } from "./ui.tsx";

/**
 * Escape the scrolling composer footer. A phone keyboard can pan the visual viewport without resizing the page.
 * Measure from the fixed layer's origin so a client rectangle relative to the visible screen works too.
 */
function useMenuPosition(anchor?: HTMLElement) {
	const ref = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const menu = ref.current;
		const layer = menu?.parentElement;
		if (!anchor || !menu || !layer) return;
		const vv = window.visualViewport;
		const place = () => {
			const box = anchor.getBoundingClientRect();
			const origin = layer.getBoundingClientRect();
			const top = origin.top + (vv?.offsetTop ?? 0);
			const bottom = top + (vv?.height ?? origin.height);
			const above = box.top - top;
			const below = bottom - box.bottom;
			const up = above >= below;
			const gap = 8;
			menu.hidden = box.top >= bottom || box.bottom <= top;
			menu.style.left = `${box.left - origin.left}px`;
			menu.style.width = `${box.width}px`;
			menu.style.top = `${(up ? box.top - gap : box.bottom + gap) - origin.top}px`;
			menu.style.transform = up ? "translateY(-100%)" : "";
			menu.style.setProperty("--menu-room", `${Math.max(0, Math.max(above, below) - 2 * gap)}px`);
		};
		const scrolled = (e: Event) => {
			if (e.target instanceof Element && e.target.contains(anchor)) place();
		};
		place();
		const observer = new ResizeObserver(place);
		observer.observe(anchor);
		observer.observe(layer);
		document.addEventListener("scroll", scrolled, true);
		vv?.addEventListener("resize", place);
		vv?.addEventListener("scroll", place);
		return () => {
			observer.disconnect();
			document.removeEventListener("scroll", scrolled, true);
			vv?.removeEventListener("resize", place);
			vv?.removeEventListener("scroll", place);
		};
	}, [anchor]);
	return ref;
}

/** The menu over a message field: a press takes an entry without taking the keyboard from the field. */
export default function CompletionMenu({
	completion,
	onChoose,
	className,
	anchor,
	commandLoad,
	onLoadCommands,
}: {
	completion: Completion;
	onChoose: (s: Suggestion) => void;
	/** Where it sits: above its field unless told otherwise. */
	className?: string;
	/** The main composer can live inside a scrolling footer that clips anything above it. */
	anchor?: HTMLElement;
	commandLoad?: LiveState["commandLoad"];
	onLoadCommands?: () => void;
}) {
	const t = useT();
	const menu = useMenuPosition(anchor);
	const { suggestions, mention, sel, listId } = completion;
	const surface = "overflow-y-auto overscroll-contain rounded-xl border border-border bg-surface p-1 shadow-xl";
	const list = suggestions.length ? (
		<div
			id={listId}
			role="listbox"
			aria-label={mention !== null ? t("chat.composerFiles") : t("chat.composerCommands")}
			className={
				anchor ? undefined : cx(surface, "absolute z-30 max-h-72 w-full", className ?? "bottom-full left-0 mb-2")
			}
			data-no-swipe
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
						"flex w-full items-baseline gap-3 rounded-lg px-2.5 py-1.5 text-left text-sm pointer-coarse:min-h-11 pointer-coarse:items-center",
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
	) : null;
	if (!anchor) return list;
	return createPortal(
		<div className="pointer-events-none fixed inset-0 z-25">
			<div
				ref={menu}
				data-no-swipe
				className={cx(surface, "pointer-events-auto absolute max-h-[min(18rem,var(--menu-room))]")}
			>
				{list}
				{commandLoad === "loading" ? (
					<div role="status" className="px-2.5 py-2 text-sm text-muted">
						{t("chat.composerCommandsLoading")}
					</div>
				) : onLoadCommands ? (
					<button
						type="button"
						className="w-full rounded-lg px-2.5 py-2 text-left text-sm font-medium text-accent hover:bg-hover pointer-coarse:min-h-11"
						onMouseDown={(e) => e.preventDefault()}
						onClick={onLoadCommands}
					>
						{t(commandLoad === "failed" ? "chat.composerCommandsRetry" : "chat.composerCommandsLoad")}
					</button>
				) : null}
			</div>
		</div>,
		document.body,
	);
}
