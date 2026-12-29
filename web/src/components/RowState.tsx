import { createContext, type ReactNode, useContext, useLayoutEffect, useState } from "react";
import { RowChoices } from "../lib/tool-choice.ts";

type Pin = (id: string, pinned: boolean) => void;
const Choices = createContext<RowChoices | null>(null);
const Drafts = createContext<Map<string, string> | null>(null);
const PinRow = createContext<Pin | undefined>(undefined);
const RowId = createContext<string | null>(null);
const Part = createContext("");

/** One per transcript, outside its moving window. A click redraws only its control, not every row in the window. */
export function RowStateProvider({ children, onPin }: { children: ReactNode; onPin?: Pin }) {
	const [choices] = useState(() => new RowChoices());
	const [drafts] = useState(() => new Map<string, string>());
	return (
		<Choices.Provider value={choices}>
			<Drafts.Provider value={drafts}>
				<PinRow.Provider value={onPin}>{children}</PinRow.Provider>
			</Drafts.Provider>
		</Choices.Provider>
	);
}

/** The message's stable key, including when its streamed form gives way to its saved form. */
export function RowScope({ id, children }: { id: string; children: ReactNode }) {
	return (
		<RowId.Provider key={id} value={id}>
			{children}
		</RowId.Provider>
	);
}

/** A group of controls repeated in one row, e.g. the assignments inside one of several tool calls. */
export function RowPart({ id, children }: { id: string; children: ReactNode }) {
	const parent = useContext(Part);
	return <Part.Provider value={`${parent}${id}/`}>{children}</Part.Provider>;
}

// The non-virtual subagent view has no row scopes. Its tool cards still remember their header by call id across a save.
const standaloneTools = new RowChoices();

/** The local choice is authoritative while mounted. The table only seeds a new mount and records clicks. */
export function useRowChoice(control: string, standaloneTool?: string): [boolean | null, (next: boolean) => void] {
	const choices = useContext(Choices);
	const row = useContext(RowId);
	const part = useContext(Part);
	const memory = choices ?? standaloneTools;
	const owner = choices ? row : (standaloneTool ?? null);
	const prefix = choices ? part : "";
	const [chosen, setChosen] = useState(() => (owner === null ? null : memory.get(owner, prefix + control)));
	return [
		chosen,
		(next) => {
			if (owner !== null) memory.remember(owner, prefix + control, next);
			setChosen(next);
		},
	];
}

/** A disclosure with no automatic open state. */
export function useRowToggle(control: string): [boolean, () => void] {
	const [chosen, choose] = useRowChoice(control);
	return [chosen ?? false, () => choose(!chosen)];
}

/** An entire page may leave the retained history, even if the editor was pinned. Keep only unsent edits. */
export function useRowDraft(): [string | null, (text: string | null) => void] {
	const drafts = useContext(Drafts);
	const row = useContext(RowId);
	const [draft, setDraft] = useState(() => (row && drafts?.get(row)) ?? null);
	return [
		draft,
		(text) => {
			if (row && drafts) {
				if (text === null) drafts.delete(row);
				else drafts.set(row, text);
			}
			setDraft(text);
		},
	];
}

/** Keep the owner of a draft or a portaled dialog mounted; neither belongs in the choices table. */
export function useRowPin(active: boolean): void {
	const pin = useContext(PinRow);
	const id = useContext(RowId);
	useLayoutEffect(() => {
		if (!active || !pin || id === null) return;
		pin(id, true);
		return () => pin(id, false);
	}, [active, pin, id]);
}
