// Gortex's savings ledger (`~/.gortex/sidecar.sqlite`), read only: one row per call of one of its tools. It is read once and
// then only what was added; `summary.ts` sums it. Its session ids stay in this file; the daemon names a
// connection by the start of the id's SHA-256, and so does this plugin.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { Event } from "./calls.ts";

/** The daemon's name for the connection of ledger session `id` (`sess#<this>` in its status). */
export const connectionOf = (id: string): string => createHash("sha256").update(id).digest("hex").slice(0, 10);

/** One call of a Gortex tool, as the ledger keeps it. */
export type Use = Event & {
	/** The repository it was about, by Gortex's name for it; `""` where Gortex kept none. */
	readonly repo: string;
	readonly tool: string;
	readonly saved: number;
	readonly sent: number;
};

export class Ledger {
	readonly #path: string;
	readonly #connections = new Map<string, string>();
	#db: DatabaseSync | undefined;
	#uses: Use[] = [];
	#last = 0;

	constructor(path: string) {
		this.#path = path;
	}

	/** Every call so far: the same array until one is added or the ledger was wiped. `undefined`: there is no ledger. */
	read(): readonly Use[] | undefined {
		if (this.#db === undefined && existsSync(this.#path))
			this.#db = new DatabaseSync(this.#path, { readOnly: true, timeout: 200 });
		if (this.#db === undefined) return undefined;
		const state = this.#db.prepare("select count(*) n, coalesce(max(id), 0) id from savings_events").get() as {
			n: number;
			id: number;
		};
		if (state.id === this.#last && state.n === this.#uses.length) return this.#uses;
		// Fewer than were read: it was wiped, or its oldest rows dropped.
		const added = this.#db.prepare("select count(*) n from savings_events where id > ?").get(this.#last) as {
			n: number;
		};
		const kept = state.n - added.n === this.#uses.length ? this.#uses : [];
		const after = kept.length === 0 ? 0 : this.#last;
		// Nanoseconds are past what a JavaScript number holds exactly: they are divided in SQL.
		const rows = this.#db
			.prepare(
				`select id, ts / 1000000 time, session_id session, repo, tool, saved, returned sent from savings_events
				where id > ? order by id`,
			)
			.all(after) as (Omit<Use, "connection"> & { id: number; session: string })[];
		this.#uses = [
			...kept,
			...rows.map(({ time, session, repo, tool, saved, sent }) => ({
				time,
				connection: this.#connection(session),
				repo,
				tool,
				saved,
				sent,
			})),
		];
		this.#last = rows.at(-1)?.id ?? after;
		return this.#uses;
	}

	close(): void {
		this.#db?.close();
		this.#db = undefined;
	}

	#connection(session: string): string {
		const known = this.#connections.get(session);
		if (known !== undefined) return known;
		const connection = connectionOf(session);
		this.#connections.set(session, connection);
		return connection;
	}
}
