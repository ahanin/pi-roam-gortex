// Looks at Gortex while somebody watches, and only then: the ledger every few seconds (a cheap count unless something was
// added), the daemon less often. What it learns of which connection works in which folder is kept, since the daemon forgets
// a connection when it ends and the ledger never knew.
import { CallIndex, type CallOf, callerKey } from "./calls.ts";
import type { Daemon, Now, Periods, RepositoryState, TodayUse, Worktree } from "./contract.ts";
import { isFolder, rootOf, run } from "./folder.ts";
import { ask, daemonOf, findGortex, worktreesOf } from "./gortex.ts";
import { Ledger, type Use } from "./ledger.ts";
import {
	type About,
	type Known,
	type Owned,
	ofRepo,
	ofSession,
	onlyRepos,
	own,
	periodsOf,
	repoAt,
	summarize,
	todayOf,
} from "./summary.ts";

const LEDGER_MS = 3_000;
const DAEMON_MS = 15_000;
/** Without a call the periods move on all the same, and yesterday ends. */
const PERIODS_MS = 60_000;
const FILES_MS = 15_000;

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
	/** The main checkout of a folder's repository; the folder itself outside git; `null` where it is gone. */
	readonly root: (folder: string) => Promise<string | null>;
	/** How many files Gortex serves at a folder; `null` where it doesn't say. */
	readonly files: (program: string, folder: string) => Promise<number | null>;
};

const root = async (folder: string) => ((await isFolder(folder)) ? rootOf(folder, run) : null);

const files = async (program: string, folder: string) => {
	const { code, out } = await run(program, ["files", "--format", "flat", "--no-progress"], folder, FILES_MS);
	return code === 0 ? out.split("\n").filter((line) => line !== "").length : null;
};

const same = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>) =>
	a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);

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
	/** The repositories Gortex indexes, their names by path, as the daemon last told. */
	#repos: ReadonlyMap<string, string> = new Map();
	/** The worktrees of each repository by its path, as last told. */
	readonly #worktrees = new Map<string, readonly Worktree[]>();
	/** The files counted at each worktree, and at which version of it. */
	readonly #counted = new Map<string, { readonly version: string; readonly files: number }>();
	/** The main checkout of each folder asked about; `null`: the folder was gone. */
	readonly #roots = new Map<string, string | null>();
	/** The repository of each connection. */
	#homes: ReadonlyMap<string, string> = new Map();

	constructor(ledger: string, sources: Partial<Omit<Sources, "ledger">> = {}) {
		this.#sources = { ledger, find: findGortex, ask, root, files, ...sources };
		this.#ledger = new Ledger(ledger);
	}

	get now(): Now {
		return this.#now;
	}

	/** The repositories Gortex indexes, their names by path: the same map until they change. */
	get repos(): ReadonlyMap<string, string> {
		return this.#repos;
	}

	get #known(): Known {
		return { conversations: this.#conversations, folders: this.#folders };
	}

	/** The savings of `session` alone, as of the last sums. */
	periodsOf(session: string): Periods | null {
		if (this.#owned === undefined) return null;
		return periodsOf(ofSession(this.#owned, session), this.#summed || Date.now(), this.#known);
	}

	/** Learns which repository `folder` is of, for `repositoryAt`. */
	async learn(folder: string): Promise<void> {
		if (!this.#roots.has(folder)) this.#roots.set(folder, await this.#sources.root(folder));
	}

	/** The repository of `folder`, once learned. */
	repositoryAt(folder: string): RepositoryState {
		const root = this.#roots.get(folder);
		const found =
			root === undefined ? undefined : root === null ? this.#lastAt(folder) : repoAt(folder, root, this.#repos);
		if (found !== undefined) return { kind: "found", ...found };
		return { kind: root === undefined || this.#now.state === "looking" ? "looking" : "none" };
	}

	/** The repository of a folder that is gone, a removed worktree's: the only one its connections called for. */
	#lastAt(folder: string): { readonly root: string; readonly name: string } | undefined {
		const names = new Set<string>();
		for (const [connection, at] of this.#folders) {
			const name = at === folder ? this.#homes.get(connection) : undefined;
			if (name !== undefined) names.add(name);
		}
		const [found] = [...this.#repos].filter(([, name]) => names.has(name));
		return names.size === 1 && found !== undefined ? { root: found[0], name: found[1] } : undefined;
	}

	/** The savings in the repository of `folder`, as of the last sums. */
	repositoryPeriods(folder: string): Periods | null {
		const uses = this.#ofRepository(folder);
		return uses && periodsOf(uses, this.#summed || Date.now(), this.#known);
	}

	repositoryToday(folder: string): TodayUse | null {
		const uses = this.#ofRepository(folder);
		return uses && todayOf(uses, this.#summed || Date.now());
	}

	#ofRepository(folder: string): readonly Owned[] | null {
		const repository = this.repositoryAt(folder);
		if (this.#owned === undefined || repository.kind !== "found") return null;
		return ofRepo(this.#owned, repository.name, this.#homes);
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
			await this.#findHomes();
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

	/** Finds the repositories of the connections with calls that name none: by their folder, else by their other calls. */
	async #findHomes(): Promise<void> {
		const uses = this.#seen ?? [];
		const homes = onlyRepos(uses);
		for (const connection of new Set(uses.filter(({ repo }) => repo === "").map((use) => use.connection))) {
			const folder = this.#folders.get(connection);
			if (folder === undefined) continue;
			await this.learn(folder);
			const found = this.repositoryAt(folder);
			if (found.kind === "found") homes.set(connection, found.name);
		}
		if (same(homes, this.#homes)) return;
		this.#homes = homes;
		this.#summed = 0;
		this.#sum();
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
		const { daemon, folders, repos } = daemonOf(...read, Date.now());
		if (!same(repos, this.#repos)) this.#repos = repos;
		this.#tell({ state: "running", daemon: this.#withWorktrees(daemon) });
		const learned = [...folders]
			.filter(([connection, folder]) => this.#folders.get(connection) !== folder)
			.map(([connection, folder]) => ({ connection, folder }));
		if (learned.length > 0) {
			for (const { connection, folder } of learned) this.#folders.set(connection, folder);
			this.#summed = 0;
			this.#sum();
			await this.#kept?.keepFolders(learned);
		}
		// Last: it takes a question for each repository, and the rest shows meanwhile.
		await this.#findWorktrees(program, daemon);
		this.#tell({ daemon: this.#withWorktrees(daemon) });
	}

	#withWorktrees(daemon: Daemon): Daemon {
		const repos = daemon.repos.map((repo) => ({ ...repo, worktrees: [...(this.#worktrees.get(repo.path) ?? [])] }));
		return { ...daemon, repos };
	}

	async #findWorktrees(program: string, daemon: Daemon): Promise<void> {
		const own = new Set(daemon.repos.map(({ path }) => path));
		const seen = new Set<string>();
		for (const { path: repo, indexed } of daemon.repos) {
			// Gortex lists only those of the repository it is asked about.
			const args = ["repos", "families", "--index", repo, "--format", "json"];
			const listed = worktreesOf(await this.#sources.ask(program, args).catch(() => null));
			const found: Worktree[] = [];
			for (const { version: served, ...worktree } of listed) {
				if (own.has(worktree.path) || seen.has(worktree.path)) continue;
				seen.add(worktree.path);
				const version = `${served} ${indexed}`;
				const had = this.#counted.get(worktree.path);
				if (worktree.ready && had?.version !== version) {
					const files = await this.#sources.files(program, worktree.path);
					if (files !== null) this.#counted.set(worktree.path, { version, files });
				}
				found.push({ ...worktree, files: this.#counted.get(worktree.path)?.files ?? null });
			}
			this.#worktrees.set(repo, found);
		}
		for (const path of this.#counted.keys()) if (!seen.has(path)) this.#counted.delete(path);
	}

	#tell(part: Partial<Now>): void {
		this.#now = { ...this.#now, ...part };
		for (const watcher of this.#watchers) watcher(this.#now);
	}
}
