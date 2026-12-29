import { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync } from "node:fs";

interface Receipt {
	owner: string;
	live: string;
	fingerprint: string;
	result: number | null;
}

const lifetime = 7 * 86_400_000;
export const fingerprint = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Write intent before entering omp. A process loss between intent and outcome is NOT proof of refusal. */
export class SendReceipts {
	private readonly db: Database;
	private readonly salt: string;
	private readonly waiting = new Map<string, Promise<boolean | null>>();
	private sweep = 0;

	constructor(path = ":memory:") {
		this.db = new Database(path, { create: true, strict: true });
		if (path !== ":memory:") chmodSync(path, 0o600);
		this.db.run("PRAGMA journal_mode = WAL");
		this.db.run("CREATE TABLE IF NOT EXISTS namespace (id INTEGER PRIMARY KEY, salt TEXT NOT NULL)");
		this.db.run("INSERT OR IGNORE INTO namespace VALUES (1, ?)", [randomUUID()]);
		this.salt = (
			this.db.query<{ salt: string }, []>("SELECT salt FROM namespace WHERE id=1").get() as { salt: string }
		).salt;
		this.db.run(`CREATE TABLE IF NOT EXISTS receipts (
			id TEXT PRIMARY KEY, owner TEXT NOT NULL, live TEXT NOT NULL, fingerprint TEXT NOT NULL,
			result INTEGER, created INTEGER NOT NULL)`);
	}

	close(): void {
		this.db.close();
	}

	/** An opaque partition key for this origin's browser storage, not a credential. */
	scope(who: string): string {
		return fingerprint([this.salt, who]);
	}

	private find(id: string, live: string): Receipt | null {
		if (
			typeof id !== "string" ||
			!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id) ||
			typeof live !== "string" ||
			!live ||
			live.length > 128
		)
			throw new Error("Invalid send receipt");
		return this.db.query<Receipt, [string]>("SELECT owner,live,fingerprint,result FROM receipts WHERE id=?").get(id);
	}

	private insert(id: string, live: string, who: string, hash: string): void {
		const now = Date.now();
		if (this.sweep <= now) {
			this.db.query("DELETE FROM receipts WHERE created < ?").run(now - lifetime);
			this.sweep = now + 3600_000;
		}
		this.db.query("INSERT INTO receipts VALUES (?,?,?,?,NULL,?)").run(id, this.scope(who), live, hash, now);
	}

	/** Undefined alone allows admission. Null includes a previous process's unfinished write. */
	previous(id: string, live: string, who: string, hash: string): Promise<boolean | null> | boolean | null | undefined {
		const row = this.find(id, live);
		if (!row) return undefined;
		if (row.live !== live || row.owner !== this.scope(who) || row.fingerprint !== hash)
			throw new Error("Conflicting send identity");
		return this.waiting.get(id) ?? this.read(row);
	}

	begin(id: string, live: string, who: string, hash = ""): (accepted: boolean | "handed" | null) => void {
		if (this.find(id, live)) throw new Error("Duplicate send");
		this.insert(id, live, who, hash);
		const { promise, resolve } = Promise.withResolvers<boolean | null>();
		this.waiting.set(id, promise);
		let last: number | null = null;
		return (accepted) => {
			const result = accepted === "handed" ? 2 : accepted === null ? null : Number(accepted);
			try {
				if (last !== result) this.db.query("UPDATE receipts SET result=? WHERE id=?").run(result, id);
				last = result;
			} finally {
				this.waiting.delete(id);
				resolve(last === null ? null : last !== 0);
			}
		};
	}

	private read(row: Receipt): boolean | null {
		return row.result === null ? null : row.result !== 0;
	}

	/** Non-destructive observation while the original upload might still be in flight. */
	inspect(id: string, live: string, who: string): boolean | "handed" | null {
		const row = this.find(id, live);
		if (!row || row.live !== live || row.owner !== this.scope(who)) return null;
		return row.result === 2 ? "handed" : this.read(row);
	}

	lookup(id: string, live: string, who: string): Promise<boolean | null> | boolean | null {
		const row = this.find(id, live);
		if (row)
			return row.live === live && row.owner === this.scope(who) ? (this.waiting.get(id) ?? this.read(row)) : null;
		// A disconnected socket may still be draining. Fence that old send before the page can restore it.
		this.insert(id, live, who, "");
		return null;
	}
}
