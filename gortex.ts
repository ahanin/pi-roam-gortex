// The `gortex` program on the machine Pi runs on: its daemon's status and its repositories. Nothing here starts
// the daemon.
import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { Daemon, Worktree } from "./contract.ts";

const TIMEOUT_MS = 15_000;
const OUTPUT_MAX = 64 * 1024 * 1024;

/** Where `gortex` is: on the `PATH`, or where its installer puts it, which a service's `PATH` often lacks. */
export function findGortex(path = process.env.PATH ?? "", home = homedir()): string | undefined {
	return [...path.split(delimiter).filter(Boolean), join(home, ".local", "bin"), "/usr/local/bin", "/opt/homebrew/bin"]
		.map((folder) => join(folder, "gortex"))
		.find((file) => {
			try {
				accessSync(file, constants.X_OK);
				return true;
			} catch {
				return false;
			}
		});
}

/** What `gortex <args>` prints, as JSON. */
export function ask(program: string, args: readonly string[]): Promise<unknown> {
	return new Promise((resolve, reject) => {
		execFile(
			program,
			[...args, "--no-progress"],
			{ timeout: TIMEOUT_MS, maxBuffer: OUTPUT_MAX, encoding: "utf8" },
			(error, stdout) => {
				if (error !== null) return reject(error);
				try {
					resolve(JSON.parse(stdout));
				} catch (cause) {
					reject(cause);
				}
			},
		);
	});
}

type Json = { readonly [key: string]: unknown };
const rec = (value: unknown): Json => (typeof value === "object" && value !== null ? (value as Json) : {});
const list = (value: unknown): readonly Json[] => (Array.isArray(value) ? value.map(rec) : []);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const count = (value: unknown): number =>
	typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;

/**
 * The daemon as `daemon status` and `repos` tell it, the folder of each connection, and the repositories' names by their paths. A
 * field Gortex drops reads 0.
 */
export function daemonOf(
	statusRead: unknown,
	reposRead: unknown,
	now: number,
): {
	readonly daemon: Daemon;
	readonly folders: ReadonlyMap<string, string>;
	readonly repos: ReadonlyMap<string, string>;
} {
	const status = rec(statusRead);
	const dispatch = rec(status.mcp_dispatch);
	const lanes = Object.values(rec(dispatch.lanes)).map(rec);
	const lane = (field: string) => lanes.reduce((sum, each) => sum + count(each[field]), 0);
	const runtime = rec(status.runtime);
	const known = new Map(list(reposRead).map((repo) => [text(repo.path), repo]));
	const folders = new Map<string, string>();
	const connections: { folder: string; since: number }[] = [];
	for (const session of list(status.mcp_sessions)) {
		const folder = text(session.cwd);
		// The command line's own connection, this look's among them, works in no folder.
		if (folder === "" || text(session.client_name) === "cli") continue;
		folders.set(text(session.id).replace(/^sess#/, ""), folder);
		connections.push({ folder, since: now - count(session.connected_secs) * 1_000 });
	}
	return {
		folders,
		repos: new Map(
			list(status.tracked_repos)
				.map((repo) => [text(repo.path), text(repo.prefix)] as const)
				.filter(([path, name]) => path !== "" && name !== ""),
		),
		daemon: {
			version: text(status.version).replace(/\+.*$/, ""),
			ready: status.ready === true,
			started: now - count(status.uptime_seconds) * 1_000,
			memory: count(runtime.rss),
			memoryPeak: count(runtime.rss_peak),
			disk: count(rec(status.storage).db_bytes),
			running: lane("in_flight"),
			limit: count(dispatch.limit),
			queued: lane("queue_depth"),
			refused: lane("refusals"),
			// Gortex tells them in another order each time.
			repos: list(status.tracked_repos)
				.map((repo) => {
					const more = known.get(text(repo.path));
					return {
						name: text(repo.prefix),
						path: text(repo.path),
						branch: text(more?.branch),
						// Gortex tells by the commit it indexed: outside git there is none, and it calls such a folder stale forever.
						stale: more?.stale === true && text(more.head_commit) !== "",
						files: count(repo.files),
						symbols: count(repo.nodes),
						indexed: count(repo.last_index_unix) * 1_000,
						worktrees: [],
					};
				})
				.sort((a, b) => (a.name < b.name ? -1 : 1)),
			connections,
		},
	};
}

/** A worktree as Gortex lists it; `version` changes with what Gortex serves of it. */
export type ListedWorktree = Omit<Worktree, "files"> & { readonly version: string };

/** The worktrees `repos families` tells of that are served through their repository, those being removed left out. */
export function worktreesOf(familiesRead: unknown): readonly ListedWorktree[] {
	return list(rec(familiesRead).families)
		.flatMap((family) => list(family.checkouts))
		.filter((each) => each.effective_mode === "automatic" && !text(each.state).startsWith("remov"))
		.map((each) => {
			const route = rec(each.route);
			return {
				path: text(each.root_path),
				branch: text(each.head_ref).replace(/^refs\/heads\//, ""),
				ready: each.state === "checkout_ready" && route.ready === true,
				version: [route.graph_id, route.commit_generation_id, route.dirty_generation_id].join(),
			};
		})
		.filter(({ path }) => path !== "")
		.sort((a, b) => (a.path < b.path ? -1 : 1));
}
