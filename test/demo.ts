// A home with a Gortex of its own for the browser test: a ledger of invented calls, and a `gortex` that answers as the real one does
// and remembers what it tracks. Nothing of the machine's own Gortex is read or changed.
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Call, Model } from "../calls.ts";
import { connectionOf } from "../ledger.ts";

const MINUTE = 60_000;
const OPUS: Model = { provider: "anthropic", model: "claude-opus-5-6", price: 4 };
const ASTRA: Model = { provider: "openai-codex", model: "gpt-6.2-astra", price: 8 };
const SONNET: Model = { provider: "anthropic", model: "claude-sonnet-5-6", price: 2 };

/** An agent: when it worked, in minutes before now, and its calls. A session's main one has no name. */
const AGENTS = [
	{
		session: "Checkout",
		name: "",
		about: "Make the checkout resumable",
		folder: "shop",
		model: OPUS,
		from: 230,
		to: 4,
		calls: 60,
	},
	{
		session: "Checkout",
		name: "impl-cart",
		about: "Keep the cart across devices",
		folder: "shop-cart",
		model: ASTRA,
		from: 205,
		to: 120,
		calls: 140,
	},
	{
		session: "Checkout",
		name: "impl-payments",
		about: "Retry failed payments",
		folder: "shop-payments",
		model: ASTRA,
		from: 150,
		to: 45,
		calls: 170,
	},
	{
		session: "Checkout",
		name: "review-cart",
		about: "Review the cart change",
		folder: "shop-cart",
		model: SONNET,
		from: 118,
		to: 90,
		calls: 45,
	},
	{
		session: "Checkout",
		name: "docs",
		about: "Describe the new checkout",
		folder: "shop",
		model: SONNET,
		from: 70,
		to: 38,
		calls: 25,
	},
	{
		session: "Search",
		name: "",
		about: "Find products by any word",
		folder: "shop-search",
		model: ASTRA,
		from: 60,
		to: 1,
		calls: 110,
	},
] as const;

const TOOLS = [
	["read_file", 900, 5_200],
	["read_file", 3_100, 0],
	["search_text", 1_100, 16_000],
	["read_file", 1_400, 7_400],
	["get_editing_context", 240, 9_000],
	["read_file", 700, 3_900],
	["get_file_summary", 500, 6_100],
	["search_symbols", 300, 11_000],
] as const;

export type DemoAgent = (typeof AGENTS)[number] & { readonly path: string; readonly ledgerCalls: readonly Call[] };

/** Writes it into `home`; answers its agents with their calls, as their sessions would tell of them. */
export function demoGortex(home: string, now: number): readonly DemoAgent[] {
	mkdirSync(join(home, ".gortex"), { recursive: true });
	mkdirSync(join(home, ".local", "bin"), { recursive: true });
	const db = new DatabaseSync(join(home, ".gortex", "sidecar.sqlite"));
	db.exec(`create table savings_events (id integer primary key autoincrement, ts integer not null, session_id text not null,
		repo text not null, tool text not null, returned integer not null, saved integer not null)`);
	const add = db.prepare(
		"insert into savings_events (ts, session_id, repo, tool, returned, saved) values (?, ?, ?, ?, ?, ?)",
	);
	const agents = AGENTS.map((agent, at) => {
		const step = ((agent.from - agent.to) * MINUTE) / agent.calls;
		const ledgerCalls = Array.from({ length: agent.calls }, (_, call) => {
			const time = Math.round(now - agent.from * MINUTE + call * step) + at;
			const [tool, sent, saved] = TOOLS[(call * 5 + at) % TOOLS.length]!;
			// The search's work is half in another repository; of some calls Gortex keeps none.
			const repo = agent.session === "Search" && call % 2 === 1 ? "search" : agent.name === "docs" ? "" : "shop";
			// Busier and quieter, the same at every run.
			const much = 1 + ((call * 7 + at * 3) % 11) / 4;
			add.run(
				BigInt(time) * 1_000_000n,
				`demo-${at}`,
				repo,
				tool,
				Math.round(sent * much),
				Math.round(saved * much),
			);
			return { entry: call + 1, from: time, to: time, ...agent.model };
		});
		return { ...agent, path: join(home, "code", agent.folder), ledgerCalls };
	});
	db.close();
	const status = {
		version: "v0.64.14",
		ready: true,
		uptime_seconds: 93_600,
		mcp_dispatch: { limit: 16, lanes: { fast: { in_flight: 1, queue_depth: 0, refusals: 0 } } },
		runtime: { rss: 1_300_000_000, rss_peak: 2_100_000_000 },
		storage: { db_bytes: 640_000_000 },
		tracked_repos: [
			{
				prefix: "shop",
				path: "/code/shop",
				files: 412,
				nodes: 18_240,
				last_index_unix: Math.floor(now / 1_000) - 240,
			},
		],
		mcp_sessions: agents.map(({ path, from }, at) => ({
			id: `sess#${connectionOf(`demo-${at}`)}`,
			cwd: path,
			client_name: "pi",
			connected_secs: from * 60,
		})),
	};
	const base = { path: "/code/shop", branch: "main", stale: false, head_commit: "1f0c9a2" };
	const tracked = join(home, "tracked");
	const program = join(home, ".local", "bin", "gortex");
	const worktree = (name: string, branch: string, ready: boolean) => ({
		effective_mode: "automatic",
		state: "checkout_ready",
		root_path: join(home, "code", name),
		head_ref: `refs/heads/${branch}`,
		...(ready ? { route: { graph_id: "shop", commit_generation_id: 1, dirty_generation_id: 1, ready } } : {}),
	});
	const checkouts = [
		worktree("shop-cart", "cart", true),
		worktree("shop-payments", "payments", true),
		worktree("shop-search", "search", false),
	];
	writeFileSync(join(home, "families.json"), JSON.stringify({ families: [{ checkouts }] }));
	writeFileSync(join(home, "status.json"), JSON.stringify(status));
	writeFileSync(
		program,
		`#!/bin/sh
case "$1" in
daemon)
	if [ -f "${tracked}" ]; then sed "s#/code/shop#$(cat "${tracked}")#" "${home}/status.json"
	else cat "${home}/status.json"; fi ;;
repos)
	if [ "$2" = families ]; then cat "${home}/families.json"
	elif [ -f "${tracked}" ]; then printf '[${JSON.stringify(base)},{"path":"%s"}]' "$(cat "${tracked}")"
	else printf '[${JSON.stringify(base)}]'; fi ;;
call) [ -f "${tracked}" ] || { echo "Error: the gortex daemon does not track $PWD" >&2; exit 1; } ;;
files)
	case "$PWD" in */shop-*) seq 415; exit ;; esac
	[ "$(cat "${tracked}" 2>/dev/null)" = "$PWD" ] || { echo "Error: the gortex daemon does not track $PWD" >&2; exit 1; }; ls ;;
track) printf '%s' "$2" > "${tracked}" ;;
untrack) rm "${tracked}" ;;
*) exit 2 ;;
esac
`,
	);
	chmodSync(program, 0o755);
	return agents;
}
