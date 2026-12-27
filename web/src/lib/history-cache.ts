/** Most visits hold only the latest page. Allow more of those without retaining dozens of long transcripts.
 * Charge for entries actually held (including other branches), not the size of the whole file on the server.
 * Each web view owns its caches. Replacing a visit moves it to the front without copying any entries. */
export class HistoryCache<T> {
	private readonly items = new Map<string, { value: T; weight: number }>();
	private weight = 0;

	get(key: string): T | undefined {
		return this.items.get(key)?.value;
	}

	keep(key: string, value: T, entries: number, limit = 24): void {
		this.remove(key);
		this.items.set(key, { value, weight: entries });
		this.weight += entries;
		// A single very long turn may exceed the budget. Keep at least that one visit.
		for (const oldest of this.items.keys()) {
			if (this.items.size === 1 || (this.items.size <= limit && this.weight <= 3600)) break;
			this.remove(oldest);
		}
	}

	remove(key: string): void {
		const item = this.items.get(key);
		if (!item) return;
		this.weight -= item.weight;
		this.items.delete(key);
	}

	forget(matches: (value: T) => boolean): void {
		for (const [key, item] of this.items) if (matches(item.value)) this.remove(key);
	}
}
