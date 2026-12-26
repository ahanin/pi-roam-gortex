// Gortex first, in a folder it indexes: whether a plain read or search goes through, and what the agent is told where it doesn't.
// The fallback is part of the rule: what was tried through Gortex, or what Gortex failed at, goes through.
import { extname, relative, resolve, sep } from "node:path";
import { type Read, readsIn } from "./shell.ts";

/** What Gortex indexes: the paths of its files from `root`. */
export type Covered = { readonly root: string; readonly files: ReadonlySet<string> };

/** The tools an agent has: those it calls itself, and those its scripts call. */
export type Reach = { readonly own: ReadonlySet<string>; readonly scripts: ReadonlySet<string> };

const READ = "mcp__gortex__read";
const SEARCH = "mcp__gortex__search";

/** How long having tried counts. */
const TRIED_MS = 15 * 60_000;
/** An agent refused this often in a row without a word to Gortex can't use it, whatever its tools say. */
const STUCK = 3;

/** Read as pictures, or not at all: Gortex lists them, and has nothing to show of them. */
const NOT_TEXT = new Set(
	".png .jpg .jpeg .gif .webp .bmp .ico .pdf .svg .zip .gz .woff .woff2 .ttf .mp3 .mp4 .wasm .sqlite .db".split(" "),
);

export const isGortex = (tool: string): boolean => /^mcp__gortex__/.test(tool);
const looks = (tool: string) => /__(read|search|explore|relations|trace|ask|analyze)$/.test(tool);

/** Whether the agent can read and search through Gortex at all. */
export const canUse = ({ own, scripts }: Reach): boolean =>
	[READ, SEARCH].every((tool) => own.has(tool) || scripts.has(tool));

/** What a native call reads. */
export function readsOf(tool: string, args: Readonly<Record<string, unknown>>, cwd: string): Read[] {
	if (tool === "read" && typeof args.path === "string") return [{ kind: "file", path: resolve(cwd, args.path) }];
	if (tool === "bash" && typeof args.command === "string") return readsIn(args.command, cwd);
	return [];
}

type Tried = { readonly at: number; readonly tool: string; readonly args: string; readonly failed: boolean };
type State = { tried: Tried[]; readonly refused: Map<string, number>; inRow: number };

export class Guard {
	readonly #states = new Map<string, State>();

	#of(conversation: string): State {
		const state = this.#states.get(conversation) ?? { tried: [], refused: new Map(), inRow: 0 };
		this.#states.set(conversation, state);
		return state;
	}

	/** A call of Gortex ended in `conversation`. */
	called(conversation: string, tool: string, args: unknown, failed: boolean, now: number): void {
		const state = this.#of(conversation);
		state.inRow = 0;
		state.tried = [
			...state.tried.filter(({ at }) => now - at < TRIED_MS),
			{ at: now, tool, args: JSON.stringify(args ?? null), failed },
		].slice(-200);
	}

	/** Why `reads` don't go through, with what to call instead; `undefined`: they do. */
	refusal(
		conversation: string,
		reads: readonly Read[],
		covered: Covered,
		reach: Reach,
		now: number,
	): string | undefined {
		if (!canUse(reach)) return undefined;
		const state = this.#of(conversation);
		const refused = reads.flatMap((read) => {
			const inside = insideOf(read, covered);
			return inside === undefined || wasTried(state, read, now) ? [] : [{ read, inside }];
		});
		if (refused.length === 0) return undefined;
		if (state.inRow >= STUCK) {
			state.inRow = 0;
			return undefined;
		}
		state.inRow++;
		for (const { read } of refused) state.refused.set(keyOf(read), now);
		const calls = refused.slice(0, 5).map(({ read, inside }) => `- ${callFor(read, inside, reach)}`);
		return [
			"This project is read through Gortex, which indexes what this call reads. Nothing of it ran. Call instead, and run the rest of a longer command without that part:",
			...calls,
			"If Gortex fails, or its answer isn't enough, make this same call again: it goes through then.",
		].join("\n");
	}
}

const keyOf = (read: Read) => (read.kind === "file" ? read.path : `${read.pattern}\n${read.paths.join("\n")}`);

function wasTried(state: State, read: Read, now: number): boolean {
	const refusedAt = state.refused.get(keyOf(read));
	return state.tried.some(({ at, tool, args, failed }) => {
		if (now - at >= TRIED_MS || !looks(tool)) return false;
		const since = refusedAt !== undefined && at >= refusedAt;
		if (failed) return since;
		if (read.kind === "file") return args.includes(JSON.stringify(baseOf(read.path)).slice(1, -1));
		return since && !tool.endsWith("__read");
	});
}

const baseOf = (path: string) => path.slice(path.lastIndexOf(sep) + 1);

/** What of `read` Gortex indexes, by absolute paths; `undefined`: nothing. */
function insideOf(read: Read, { root, files }: Covered): readonly string[] | undefined {
	const paths = (read.kind === "file" ? [read.path] : read.paths).filter((path) => {
		const inside = relative(root, path);
		if (inside.startsWith("..") || resolve(root, inside) !== path) return false;
		const name = inside.split(sep).join("/");
		// Instructions an agent is told to load as they are.
		if (baseOf(path) === "SKILL.md") return false;
		if (NOT_TEXT.has(extname(name).toLowerCase())) return false;
		if (files.has(name)) return true;
		if (name.includes("*")) {
			const like = new RegExp(`^${name.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*+/g, "[^/]*")}$`);
			return [...files].some((file) => like.test(file));
		}
		return read.kind === "search" && (name === "" || [...files].some((file) => file.startsWith(`${name}/`)));
	});
	return paths.length === 0 ? undefined : paths;
}

/** The call of Gortex that does what `read` would. */
function callFor(read: Read, inside: readonly string[], reach: Reach): string {
	const call = (tool: string, args: object) =>
		reach.own.has(tool)
			? `${tool} with ${JSON.stringify(args)}`
			: `in a script: await tools.${tool}(${JSON.stringify(args)})`;
	if (read.kind === "file") {
		// Gortex takes one file at a time, by its name.
		if (read.path.includes("*"))
			return `${call(READ, { operation: "file", target: { file: "<path>" } })}, for each file`;
		return call(READ, { operation: "file", target: { file: read.path } });
	}
	const regexp = /[\\^$.|?*+()[\]{}]/.test(read.pattern) ? { regexp: true } : {};
	const where =
		inside.length === 1 ? ` (only under ${inside[0]}: options.path takes it from the repository's root)` : "";
	return `${call(SEARCH, { operation: "text", query: read.pattern, ...(regexp.regexp ? { options: regexp } : {}) })}${where}`;
}

/** What an agent working in a covered folder is told from the start. */
export function rule(root: string, reach: Reach): string {
	const how = reach.own.has(READ) ? "Call" : "In a script, call";
	return (
		`Gortex indexes ${root}, and the files there are read and searched through it first. ${how} ` +
		`\`${READ}\` ({ operation: "file", target: { file } }; "source" for one symbol, "summary" for what a file holds), ` +
		`\`${SEARCH}\` ({ operation: "text" | "symbols" | "files", query }), or \`mcp__gortex__explore\` ` +
		`({ operation: "task", task }) to start on a task. A plain \`read\`, \`cat\`, \`sed -n\`, \`grep\` or \`rg\` of an ` +
		"indexed file is refused until Gortex was tried for it; if Gortex fails or its answer isn't enough, the same call goes " +
		"through then. Files it doesn't index, pictures, edits, git, builds and tests are used as ever."
	);
}
