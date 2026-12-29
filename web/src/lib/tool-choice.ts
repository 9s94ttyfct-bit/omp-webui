/** Only explicit choices survive recycling, never the automatic state of a running tool or thinking block. */
export const MAX_CHOICES = 200;

// Entry ids can contain separators, including the ones in a nested control's name.
const keyOf = (row: string, control: string) => `${row.length}:${row}${control}`;

/** A bounded memory of the controls a reader touched, owned by one transcript. */
export class RowChoices {
	private readonly choices = new Map<string, boolean>();

	get(row: string, control: string): boolean | null {
		if (!this.choices.size) return null;
		return this.choices.get(keyOf(row, control)) ?? null;
	}

	remember(row: string, control: string, open: boolean): void {
		const key = keyOf(row, control);
		// Re-inserted, so a card chosen again counts as the newest.
		this.choices.delete(key);
		this.choices.set(key, open);
		if (this.choices.size > MAX_CHOICES) {
			const oldest = this.choices.keys().next();
			if (!oldest.done) this.choices.delete(oldest.value);
		}
	}
}
