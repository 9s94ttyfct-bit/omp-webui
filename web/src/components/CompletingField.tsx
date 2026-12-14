import {
	createContext,
	type KeyboardEvent,
	type TextareaHTMLAttributes,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { useImeGuard } from "../lib/ime.ts";
import { commandPrefix } from "../lib/slash.ts";
import { type CompletionSource, type Suggestion, useCompletion } from "./Completion.tsx";
import CompletionMenu from "./CompletionMenu.tsx";

/**
 * The fields that edit a message already written, kept out of the first page's code: the queue's editor loads this when
 * it opens. What the menu offers is `useCompletion` (`Completion.tsx`), the composer's too.
 */

/** The conversation's commands and folder, for the fields that edit a message already sent (`UserMessage`). */
export const CompletionContext = createContext<CompletionSource>({ commands: [] });

type FieldProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange" | "onKeyDown" | "onSelect">;

/** The list's most height (`max-h-72`) and its margin: less room than this above a field puts it below. */
const MENU_ROOM_PX = 296;

/**
 * A text box for a message already written (an earlier prompt being edited, a queued message), with the composer's menu:
 * omp's commands for `/`, files for `@`. Picking puts the entry in as the composer does, the caret after it. `onKeyDown`
 * gets the keys the menu did not take; `onMenu` is told whether the menu is open (Esc closes it before anything else).
 */
export function CompletingField({
	value,
	onChange,
	source,
	onKeyDown,
	onMenu,
	menuClassName,
	...field
}: FieldProps & {
	value: string;
	onChange: (value: string) => void;
	source: CompletionSource;
	onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
	onMenu?: (open: boolean) => void;
	menuClassName?: string;
}) {
	const ime = useImeGuard();
	const ta = useRef<HTMLTextAreaElement>(null);
	const [caretOf, setCaretOf] = useState({ at: value.length, of: value });
	const caret = caretOf.of === value ? caretOf.at : value.length;
	const completion = useCompletion(
		value,
		caret,
		source.commands,
		source.cwd,
		commandPrefix(value, source.commands) !== null,
	);
	const open = completion.suggestions.length > 0;
	const report = useRef(onMenu);
	report.current = onMenu;
	useEffect(() => report.current?.(open), [open]);
	// Above the field where the room above it holds the list, below it where not (an earlier prompt at the top of the
	// transcript): the room is what the nearest scrolling box shows above the field.
	const [below, setBelow] = useState(false);
	useLayoutEffect(() => {
		const el = ta.current;
		if (!open || !el || menuClassName) return;
		let box: HTMLElement | null = el.parentElement;
		while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
		const top = box ? box.getBoundingClientRect().top : 0;
		setBelow(el.getBoundingClientRect().top - top < MENU_ROOM_PX);
	}, [open, menuClassName]);
	const choose = (s: Suggestion) => {
		onChange(s.value);
		const el = ta.current;
		if (!el) return;
		el.focus();
		// After the value is in: the field is controlled, and the caret goes to the end of what was put in.
		requestAnimationFrame(() => el.setSelectionRange(s.value.length, s.value.length));
	};
	return (
		<div className="relative">
			<CompletionMenu
				completion={completion}
				onChoose={choose}
				className={menuClassName ?? (below ? "top-full left-0 mt-1" : undefined)}
			/>
			<textarea
				{...field}
				ref={ta}
				value={value}
				aria-autocomplete="list"
				aria-controls={open ? completion.listId : undefined}
				aria-activedescendant={
					completion.suggestions[completion.sel] ? `${completion.listId}-${completion.sel}` : undefined
				}
				onChange={(e) => {
					onChange(e.target.value);
					setCaretOf({ at: e.target.selectionStart, of: e.target.value });
				}}
				onSelect={(e) => setCaretOf({ at: e.currentTarget.selectionStart, of: e.currentTarget.value })}
				onCompositionEnd={(e) => {
					ime.onCompositionEnd(e);
					field.onCompositionEnd?.(e);
				}}
				onKeyDown={(e) => {
					if (ime.imeKey(e)) return;
					const r = completion.menuKey(e);
					if (r === "handled") return;
					if (r) {
						choose(r);
						return;
					}
					onKeyDown?.(e);
				}}
			/>
		</div>
	);
}

/** The commands and folder the conversation's message fields complete from (see `CompletionContext`). */
export function useCompletionSource(): CompletionSource {
	return useContext(CompletionContext);
}
