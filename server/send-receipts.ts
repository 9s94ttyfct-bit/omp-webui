interface Receipt {
	who: string;
	liveId: string;
	/** The first hand-off or refusal; an explicit answer can subsequently supersede the hand-off. */
	result: Promise<boolean> | boolean | null;
}

/** Recent sends, never their text or attachments. A request number alone repeats on every page. */
export class SendReceipts {
	private readonly recent = new Map<string, Receipt>();

	private remember(id: string, receipt: Receipt): void {
		if (typeof id !== "string" || id.length !== 36 || typeof receipt.liveId !== "string" || receipt.liveId.length > 128)
			throw new Error("Invalid send receipt");
		if (this.recent.size >= 1024) this.recent.delete(this.recent.keys().next().value as string);
		this.recent.set(id, receipt);
	}

	/** Register before the first await: a reconnect can reach us while the original send is still being checked. */
	begin(id: string, liveId: string, who: string): (accepted: boolean) => void {
		if (this.recent.has(id)) throw new Error("Duplicate send");
		const { promise, resolve } = Promise.withResolvers<boolean>();
		const receipt: Receipt = { liveId, who, result: promise };
		this.remember(id, receipt);
		return (accepted) => {
			receipt.result = accepted;
			resolve(accepted);
		};
	}

	lookup(id: string, liveId: string, who: string): Receipt["result"] {
		const receipt = this.recent.get(id);
		if (receipt) return receipt.liveId === liveId && receipt.who === who ? receipt.result : null;
		// The old socket can still be draining a large upload. Don't let it run after we gave the draft back.
		this.remember(id, { liveId, who, result: null });
		return null;
	}
}
