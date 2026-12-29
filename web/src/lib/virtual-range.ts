import { defaultRangeExtractor, type Range } from "@tanstack/react-virtual";

/** Short transcripts stay entirely searchable. An edit, focus or selection retains only the rows it owns. */
export const WHOLE_TRANSCRIPT = 40;

export function visibleRange(range: Range, pinned: number[], selection: [number, number] | null): number[] {
	if (range.count <= WHOLE_TRANSCRIPT) return Array.from({ length: range.count }, (_, i) => i);
	const visible = defaultRangeExtractor(range);
	if (!pinned.length && !selection) return visible;
	const shown = new Set(visible);
	for (const i of pinned) if (i >= 0 && i < range.count) shown.add(i);
	if (selection) {
		const [a, b] = selection;
		for (let i = Math.min(a, b); i <= Math.max(a, b); i++) shown.add(i);
	}
	return Array.from(shown).sort((a, b) => a - b);
}
