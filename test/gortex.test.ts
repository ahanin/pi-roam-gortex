// What the `gortex` program answers, read; and the watcher over it.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { Now } from "../contract.ts";
import { amount, dollars, percent, tokens } from "../format.ts";
import { daemonOf } from "../gortex.ts";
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
	const { daemon, folders } = daemonOf(STATUS, REPOS, NOW);
	assert.deepEqual([...folders], [["aaaa", "/work/one"]]);
	assert.deepEqual(daemon.connections, [{ folder: "/work/one", since: NOW - 10_000 }]);
	assert.deepEqual([daemon.version, daemon.running, daemon.queued, daemon.limit], ["v0.64.14", 2, 2, 16]);
	assert.deepEqual(daemon.repos, [
		{ name: "shop", branch: "main", stale: true, files: 5, symbols: 50, indexed: 1_799_999_000_000 },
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

it("tells apart a Gortex that isn't there and one that doesn't answer", async () => {
	const settled = ({ state }: Now) => state !== "looking";
	const missing = new Watcher("/nowhere", { find: () => undefined });
	assert.equal((await told(missing, settled)).state, "missing");
	const stopped = new Watcher("/nowhere", { find: () => "gortex", ask: () => Promise.reject(new Error("no daemon")) });
	assert.equal((await told(stopped, settled)).state, "stopped");
});
