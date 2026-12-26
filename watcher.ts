// Looks at Gortex while somebody watches, and only then: the ledger every few seconds (a cheap count unless something was
// added), the daemon less often. What it learns of which connection works in which folder is kept, since the daemon forgets
// a connection when it ends and the ledger never knew.
import { CallIndex, type CallOf, callerKey } from "./calls.ts";
import type { Now, Periods } from "./contract.ts";
import { ask, daemonOf, findGortex } from "./gortex.ts";
import { Ledger, type Use } from "./ledger.ts";
import { type About, type Known, type Owned, ofSession, own, periodsOf, summarize } from "./summary.ts";

const LEDGER_MS = 3_000;
const DAEMON_MS = 15_000;
/** Without a call the periods move on all the same, and yesterday ends. */
const PERIODS_MS = 60_000;

type Folder = { readonly connection: string; readonly folder: string };

/** What is kept: the folders of connections, and the agents' calls as their sessions told of them. */
export type Kept = {
	folders(): Promise<readonly Folder[]>;
	keepFolders(rows: readonly Folder[]): Promise<unknown>;
	calls(): Promise<{ readonly calls: readonly CallOf[]; readonly conversations: readonly About[] }>;
};

/** Where the watcher looks: other places in tests. */
export type Sources = {
	readonly ledger: string;
	readonly find: () => string | undefined;
	readonly ask: (program: string, args: readonly string[]) => Promise<unknown>;
};

export class Watcher {
	readonly #ledger: Ledger;
	readonly #sources: Sources;
	readonly #folders = new Map<string, string>();
	readonly #watchers = new Set<(now: Now) => void>();
	#kept: Kept | undefined;
	#loaded = false;
	#now: Now = { state: "looking", daemon: null, savings: null };
	#timer: ReturnType<typeof setInterval> | undefined;
	#busy = false;
	readonly #calls = new Map<string, CallOf>();
	readonly #conversations = new Map<string, About>();
	#index = new CallIndex([]);
	/** What the sums shown were made of. */
	#seen: readonly Use[] | undefined;
	#summed = 0;
	#owned: readonly Owned[] | undefined;
	#asked = 0;

	constructor(ledger: string, sources: Partial<Omit<Sources, "ledger">> = {}) {
		this.#sources = { ledger, find: findGortex, ask, ...sources };
		this.#ledger = new Ledger(ledger);
	}

	get now(): Now {
		return this.#now;
	}

	get #known(): Known {
		return { conversations: this.#conversations, folders: this.#folders };
	}

	/** The savings of `session` alone, as of the last sums. */
	periodsOf(session: string): Periods | null {
		if (this.#owned === undefined) return null;
		return periodsOf(ofSession(this.#owned, session), this.#summed || Date.now(), this.#known);
	}

	/** Tells `watcher` each new state until the answer is called; the last one to go stops the looking. */
	watch(watcher: (now: Now) => void, kept: Kept): () => void {
		this.#kept = kept;
		this.#watchers.add(watcher);
		if (this.#timer === undefined) {
			this.#timer = setInterval(() => void this.look(), LEDGER_MS);
			void this.look();
		}
		return () => {
			this.#watchers.delete(watcher);
			if (this.#watchers.size > 0) return;
			clearInterval(this.#timer);
			this.#timer = undefined;
			this.#asked = 0;
			this.#ledger.close();
		};
	}

	/** One look; none while another is under way. */
	async look(): Promise<void> {
		if (this.#busy) return;
		this.#busy = true;
		try {
			if (!this.#loaded && this.#kept !== undefined) {
				const [folders, { calls, conversations }] = await Promise.all([this.#kept.folders(), this.#kept.calls()]);
				for (const { connection, folder } of folders) this.#folders.set(connection, folder);
				// What was heard meanwhile is newer than what was kept.
				for (const each of conversations) {
					const key = callerKey(each);
					if (!this.#conversations.has(key)) this.#conversations.set(key, each);
				}
				this.#hear(calls);
				this.#loaded = true;
			}
			// What the ledger has shows at once; the daemon takes a moment to answer.
			this.#sum();
			if (Date.now() - this.#asked >= DAEMON_MS) {
				await this.#askDaemon();
				this.#asked = Date.now();
			}
		} catch (error) {
			// The next look may do better; until then what was seen stays.
			console.error("gortex: a look failed", error);
		} finally {
			this.#busy = false;
			// The last watcher left meanwhile.
			if (this.#timer === undefined) this.#ledger.close();
		}
	}

	/** A session told of its `calls` in `conversation`. */
	heard(conversation: About, calls: readonly CallOf[]): void {
		this.#conversations.set(callerKey(conversation), conversation);
		this.#hear(calls);
	}

	#hear(calls: readonly CallOf[]): void {
		for (const call of calls) this.#calls.set(`${callerKey(call)} ${call.entry}`, call);
		if (calls.length > 0) this.#index = new CallIndex(this.#calls.values());
		this.#summed = 0;
	}

	#sum(): void {
		const uses = this.#ledger.read();
		const now = Date.now();
		if (uses === this.#seen && now - this.#summed < PERIODS_MS) return;
		this.#owned = uses === undefined ? undefined : own(uses, this.#index);
		const savings = this.#owned === undefined ? null : summarize(this.#owned, now, this.#known);
		this.#seen = uses;
		this.#summed = now;
		this.#tell({ savings });
	}

	async #askDaemon(): Promise<void> {
		const program = this.#sources.find();
		if (program === undefined) return this.#tell({ state: "missing", daemon: null });
		let read: readonly [unknown, unknown];
		try {
			read = await Promise.all([
				this.#sources.ask(program, ["daemon", "status", "--format", "json"]),
				this.#sources.ask(program, ["repos", "--json"]),
			]);
		} catch {
			return this.#tell({ state: "stopped", daemon: null });
		}
		const { daemon, folders } = daemonOf(...read, Date.now());
		this.#tell({ state: "running", daemon });
		const learned = [...folders]
			.filter(([connection, folder]) => this.#folders.get(connection) !== folder)
			.map(([connection, folder]) => ({ connection, folder }));
		if (learned.length > 0) {
			for (const { connection, folder } of learned) this.#folders.set(connection, folder);
			this.#summed = 0;
			this.#sum();
			await this.#kept?.keepFolders(learned);
		}
	}

	#tell(part: Partial<Now>): void {
		this.#now = { ...this.#now, ...part };
		for (const watcher of this.#watchers) watcher(this.#now);
	}
}
