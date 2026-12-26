// Whether Gortex answers for a folder, and making it do so or stop: `gortex track` and `untrack`. A connection to Gortex is every
// session's; what differs is whether the folder it works in is one that Gortex indexes.
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import type { FolderState } from "./contract.ts";

/** What a program answered; `code` is `null` where it didn't run or was stopped. */
export type Answer = { readonly code: number | null; readonly out: string; readonly err: string };
export type Run = (program: string, args: readonly string[], cwd: string, timeout: number) => Promise<Answer>;

const LOOK_MS = 15_000;
/** Tracking a large repository indexes it before it answers. */
const ACT_MS = 15 * 60_000;

export const run: Run = (program, args, cwd, timeout) =>
	new Promise((resolve) => {
		execFile(
			program,
			args,
			{
				cwd,
				timeout,
				maxBuffer: 16 * 1024 * 1024,
				encoding: "utf8",
				env: { ...process.env, LC_ALL: "C", NO_COLOR: "1" },
			},
			(error, out, err) => {
				const code = error === null ? 0 : typeof error.code === "number" ? error.code : null;
				resolve({ code, out, err: err === "" && code === null ? String(error?.message) : err });
			},
		);
	});

/** Why it failed, in the program's own words: its log lines and its usage left out. */
export function reasonOf({ err }: Answer): string {
	const lines = err.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("{"));
	const said = lines.find((line) => line.startsWith("Error: ")) ?? lines.at(-1) ?? "";
	return said.replace(/^Error: /, "").slice(0, 500);
}

/**
 * What to track for `folder`: its repository's main checkout, which serves the linked worktrees too, and not a folder
 * inside it, which would be indexed twice; the folder itself outside git.
 */
export async function rootOf(folder: string, run: Run): Promise<string> {
	const { code, out } = await run("git", ["worktree", "list", "--porcelain"], folder, LOOK_MS);
	if (code !== 0) return folder;
	const [main = ""] = out.split("\n\n");
	const path = /^worktree (.+)$/m.exec(main)?.[1];
	if (path !== undefined && !/^bare$/m.test(main)) return path;
	const top = await run("git", ["rev-parse", "--show-toplevel"], folder, LOOK_MS);
	return top.code === 0 ? top.out.trim() : folder;
}

/** The folders tracked by themselves. */
async function tracked(gortex: string, folder: string, run: Run): Promise<readonly string[]> {
	const { code, out } = await run(gortex, ["repos", "--json", "--no-progress"], folder, LOOK_MS);
	if (code !== 0) return [];
	try {
		const repos: unknown = JSON.parse(out);
		return Array.isArray(repos) ? repos.flatMap((repo) => (typeof repo?.path === "string" ? [repo.path] : [])) : [];
	} catch {
		return [];
	}
}

/** How things stand with `folder`. Never starts the daemon. */
export async function lookAt(gortex: string | undefined, folder: string, run: Run): Promise<FolderState> {
	if (gortex === undefined) return { kind: "unavailable", why: "" };
	if (!(await isFolder(folder))) return { kind: "gone" };
	const root = await rootOf(folder, run);
	const args = ["call", "workspace", "--arg", "operation=info", "--no-progress"];
	const answer = await run(gortex, args, folder, LOOK_MS);
	if (answer.code === 0) {
		const roots = await tracked(gortex, folder, run);
		return { kind: "connected", root, own: roots.includes(root) };
	}
	if (/does not track/.test(answer.err)) return { kind: "apart", root };
	return { kind: "unavailable", why: reasonOf(answer) };
}

/** Tracks the repository of `folder`; answers why it failed, `null` if it didn't. */
export async function connect(gortex: string, folder: string, run: Run): Promise<string | null> {
	const state = await lookAt(gortex, folder, run);
	if (state.kind !== "apart") return state.kind === "unavailable" ? state.why : null;
	const answer = await run(gortex, ["track", state.root, "--no-progress", "--loading-wait", "30s"], folder, ACT_MS);
	return answer.code === 0 ? null : reasonOf(answer);
}

/**
 * Stops tracking `root`, the repository of `folder` that the person was asked about. `untrack` takes a path inside a tracked
 * repository for the repository itself, so it runs only for one that is tracked by exactly this path, and once.
 */
export async function disconnect(gortex: string, folder: string, root: string, run: Run): Promise<string | null> {
	const state = await lookAt(gortex, folder, run);
	if (state.kind !== "connected" || !state.own || state.root !== root) return "it changed meanwhile; look again";
	const answer = await run(gortex, ["untrack", root, "--confirm", "--no-progress"], folder, ACT_MS);
	return answer.code === 0 ? null : reasonOf(answer);
}

export const isFolder = (path: string) =>
	stat(path).then(
		(found) => found.isDirectory(),
		() => false,
	);
