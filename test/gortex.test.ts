// What the `gortex` program answers, read; and the watcher over it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { it } from "node:test";
import type { Now } from "../contract.ts";
import { amount, dollars, percent, tokens } from "../format.ts";
import { daemonOf, worktreesOf } from "../gortex.ts";
import { connectionOf } from "../ledger.ts";
import { Watcher } from "../watcher.ts";

const NOW = 1_800_000_000_000;
const STATUS = {
	version: "v0.64.14+9c9e5c224",
	ready: true,
	uptime_seconds: 60,
	mcp_dispatch: { limit: 16, lanes: { fast: { in_flight: 1, queue_depth: 2, refusals: 0 }, slow: { in_flight: 1 } } },
	runtime: { rss: 4e9, rss_peak: 11e9 },
	storage: { db_bytes: 2e9 },
	tracked_repos: [{ prefix: "shop", path: "/src/shop", files: 5, nodes: 50, last_index_unix: 1_799_999_000 }],
	mcp_sessions: [
		{ id: "sess#aaaa", cwd: "/work/one", client_name: "pi", connected_secs: 10 },
		{ id: "sess#bbbb", client_name: "cli" },
	],
};
const REPOS = [{ path: "/src/shop", branch: "main", stale: true, head_commit: "127a230" }];

it("reads the daemon, and leaves the command line's connections out", () => {
	const { daemon, folders, repos } = daemonOf(STATUS, REPOS, NOW);
	assert.deepEqual([...folders], [["aaaa", "/work/one"]]);
	assert.deepEqual([...repos], [["/src/shop", "shop"]]);
	assert.deepEqual(daemon.connections, [{ folder: "/work/one", since: NOW - 10_000 }]);
	assert.deepEqual([daemon.version, daemon.running, daemon.queued, daemon.limit], ["v0.64.14", 2, 2, 16]);
	assert.deepEqual(daemon.repos, [
		{
			name: "shop",
			path: "/src/shop",
			branch: "main",
			stale: true,
			files: 5,
			symbols: 50,
			indexed: 1_799_999_000_000,
			worktrees: [],
		},
	]);
});

it("calls no folder outside git stale: Gortex can't tell there", () => {
	const { daemon } = daemonOf(STATUS, [{ path: "/src/shop", stale: true, head_commit: "" }], NOW);
	assert.equal(daemon.repos[0]?.stale, false);
});

it("reads an answer of another shape as nothing", () => {
	const { daemon } = daemonOf({ tracked_repos: "?" }, null, NOW);
	assert.deepEqual([daemon.ready, daemon.repos, daemon.memory], [false, [], 0]);
});

it("shows savings as tokens or as money, and no money where no model is known", () => {
	const sums = { saved: 11_462_970, sent: 1, calls: 2, money: 45.852, unpriced: 1 };
	assert.equal(amount(sums, "tokens", "–"), "11.5M");
	assert.equal(amount(sums, "money", "–"), "$45.85");
	assert.equal(amount({ ...sums, money: 0, unpriced: 2 }, "money", "–"), "–");
	assert.deepEqual([tokens(999), tokens(1_500), tokens(999_900)], ["999", "2k", "1.0M"]);
	assert.deepEqual([dollars(0), dollars(0.001), dollars(5_000)], ["$0.00", "<$0.01", "$5,000"]);
	assert.equal(percent({ saved: 0, sent: 0 }), 0);
});

/** The first state `watcher` tells that `fits`. */
function told(watcher: Watcher, fits: (now: Now) => boolean, kept: object[] = []) {
	const { promise, resolve } = Promise.withResolvers<Now>();
	const stop = watcher.watch((now) => fits(now) && resolve(now), {
		folders: async () => [],
		keepFolders: async (rows) => kept.push(...rows),
		calls: async () => ({ calls: [], conversations: [] }),
	});
	return promise.finally(stop);
}

const answer = async (_program: string, args: readonly string[]) => (args[0] === "daemon" ? STATUS : REPOS);

it("tells the daemon, and keeps the folders it learns", async () => {
	const kept: object[] = [];
	const watcher = new Watcher("/nowhere", { find: () => "gortex", ask: answer });
	const now = await told(watcher, ({ daemon }) => daemon !== null, kept);
	assert.deepEqual([now.state, now.savings, now.daemon?.repos.length], ["running", null, 1]);
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(kept, [{ connection: "aaaa", folder: "/work/one" }]);
});

const route = { graph_id: "g", commit_generation_id: 2, dirty_generation_id: 3, ready: true };
const linked = {
	effective_mode: "automatic",
	state: "checkout_ready",
	root_path: "/work/one",
	head_ref: "refs/heads/a/b",
};
const familiesOf = (...checkouts: object[]) => ({ families: [{ checkouts }] });

it("reads the worktrees served through a repository, and leaves out what is none or being removed", () => {
	const read = worktreesOf(
		familiesOf(
			{ effective_mode: "dedicated", state: "checkout_ready", root_path: "/src/shop" },
			{ ...linked, route },
			{ ...linked, root_path: "/work/new", head_ref: undefined },
			{ ...linked, root_path: "/work/gone", state: "removal_grace", route },
		),
	);
	assert.deepEqual(
		read.map(({ path, branch, ready }) => [path, branch, ready]),
		[
			["/work/new", "", false],
			["/work/one", "a/b", true],
		],
	);
	assert.deepEqual(worktreesOf(null), []);
});

it("tells each repository's worktrees, and counts their files again only once they changed", async (test) => {
	test.mock.timers.enable({ apis: ["Date"], now: NOW });
	let served: object = familiesOf({ ...linked, route }, { ...linked, root_path: "/src/shop", route });
	const counted: string[] = [];
	const watcher = new Watcher("/nowhere", {
		find: () => "gortex",
		ask: async (program, args) => {
			if (args[1] !== "families") return answer(program, args);
			assert.equal(args[args.indexOf("--index") + 1], "/src/shop");
			return served;
		},
		files: async (_program, folder) => counted.push(folder) + 5,
	});
	const look = async () => {
		test.mock.timers.tick(20_000);
		await watcher.look();
		return watcher.now.daemon?.repos[0]?.worktrees;
	};
	const shown = { path: "/work/one", branch: "a/b", ready: true, files: 6 };
	assert.deepEqual(await look(), [shown], "not the repository itself");
	assert.deepEqual(await look(), [shown]);
	assert.deepEqual(counted, ["/work/one"]);
	served = familiesOf({ ...linked, route: { ...route, dirty_generation_id: 4 } });
	assert.deepEqual(await look(), [{ ...shown, files: 7 }]);
	served = familiesOf();
	assert.deepEqual(await look(), []);
});

it("tells apart a Gortex that isn't there and one that doesn't answer", async () => {
	const settled = ({ state }: Now) => state !== "looking";
	const missing = new Watcher("/nowhere", { find: () => undefined });
	assert.equal((await told(missing, settled)).state, "missing");
	const stopped = new Watcher("/nowhere", { find: () => "gortex", ask: () => Promise.reject(new Error("no daemon")) });
	assert.equal((await told(stopped, settled)).state, "stopped");
});

it("finds the repository of a folder, a worktree's by its main checkout", async () => {
	const root = async (folder: string) => (folder === "/work/one" ? "/src/shop" : folder);
	const watcher = new Watcher("/nowhere", { find: () => "gortex", ask: answer, root });
	assert.equal(watcher.repositoryAt("/work/one").kind, "looking");
	await watcher.learn("/work/one");
	await watcher.learn("/work/other");
	assert.equal(watcher.repositoryAt("/work/other").kind, "looking", "the daemon wasn't asked yet");
	await told(watcher, ({ daemon }) => daemon !== null);
	assert.deepEqual(watcher.repositoryAt("/work/one"), { kind: "found", name: "shop", root: "/src/shop" });
	assert.equal(watcher.repositoryAt("/work/other").kind, "none");
	assert.equal(watcher.repositoryPeriods("/work/one"), null, "no ledger");
});

it("knows a removed worktree's repository by the calls made from it", async () => {
	const folder = mkdtempSync(join(tmpdir(), "pi-gortex-"));
	const path = join(folder, "sidecar.sqlite");
	const db = new DatabaseSync(path);
	db.exec(`create table savings_events (id integer primary key autoincrement, ts integer not null, session_id text not null,
		repo text not null, tool text not null, returned integer not null, saved integer not null)`);
	const add = db.prepare(
		"insert into savings_events (ts, session_id, repo, tool, returned, saved) values (1, ?, ?, 't', 1, 9)",
	);
	for (const [session, repo] of [
		["a", "shop"],
		["a", ""],
		["b", "shop"],
		["b", "search"],
	] as const)
		add.run(session, repo);
	db.close();
	const watcher = new Watcher(path, { find: () => "gortex", ask: answer, root: async () => null });
	await Promise.all([watcher.learn("/gone"), watcher.learn("/gone/both")]);
	const { promise, resolve } = Promise.withResolvers<void>();
	const stop = watcher.watch(() => watcher.repositoryAt("/gone").kind === "found" && resolve(), {
		folders: async () => [
			{ connection: connectionOf("a"), folder: "/gone" },
			{ connection: connectionOf("b"), folder: "/gone/both" },
		],
		keepFolders: async () => {},
		calls: async () => ({ calls: [], conversations: [] }),
	});
	await promise;
	assert.equal(watcher.repositoryPeriods("/gone")?.all.calls, 3, "with the call that names none");
	assert.equal(watcher.repositoryAt("/gone/both").kind, "none", "called for two");
	stop();
	rmSync(folder, { recursive: true, force: true });
});
