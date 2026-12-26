// What a shell command reads of a project, where that is plain to see: `cat`, `sed -n`, `rg` and the like at the start of a pipeline.
// What isn't plain (a loop, a substitution, a here-document) is taken for no reading: a gate that guesses stops honest work.
import { resolve } from "node:path";

/** A file read whole or in part, or files searched for `pattern`; paths are absolute and may hold `*`. */
export type Read =
	| { readonly kind: "file"; readonly path: string }
	| { readonly kind: "search"; readonly pattern: string; readonly paths: readonly string[] };

type Token = { readonly text: string; readonly quoted: boolean };

const READERS = new Set(["cat", "head", "tail", "less", "more", "nl", "bat", "batcat", "sed", "awk"]);
/** These search the folder they run in unless told where. */
const TREE_SEARCHERS = new Set(["rg", "ag", "ack"]);
const LINE_SEARCHERS = new Set(["grep", "egrep", "fgrep"]);
/** Options of the searchers whose next word is a value. */
const VALUED = new Set(
	"-A -B -C -m -g -t -T -f -d -j -M --glob --iglob --type --type-not --max-count --context --after-context --before-context --max-depth --include --exclude --exclude-dir --color --sort".split(
		" ",
	),
);

/** The commands of `source`, each a pipeline's stages; `undefined` where it isn't plain. */
function pipelines(source: string): Token[][][] | undefined {
	const all: Token[][][] = [[[]]];
	let text = "";
	let quoted = false;
	let open = false;
	const word = () => {
		if (open) all.at(-1)!.at(-1)!.push({ text, quoted });
		text = "";
		quoted = false;
		open = false;
	};
	for (let at = 0; at < source.length; at++) {
		const char = source[at]!;
		const next = source[at + 1];
		if (char === "`" || (char === "$" && (next === "(" || next === "{" || /\w/.test(next ?? "")))) return undefined;
		if (char === "(" || char === ")" || (char === "<" && next === "<")) return undefined;
		if (char === "'" || char === '"') {
			let end = at + 1;
			for (; end < source.length && source[end] !== char; end++) {
				if (char === '"' && (source[end] === "`" || source[end] === "$")) {
					// A `$` that ends a regular expression is no variable.
					if (source[end] === "`" || /[\w({]/.test(source[end + 1] ?? "")) return undefined;
				}
				if (char === '"' && source[end] === "\\" && /["\\$`]/.test(source[end + 1] ?? "")) end++;
				text += source[end];
			}
			if (end >= source.length) return undefined;
			at = end;
			quoted = true;
			open = true;
		} else if (char === "\\") {
			if (next === undefined) return undefined;
			if (next !== "\n") {
				text += next;
				quoted = true;
				open = true;
			}
			at++;
		} else if (char === "#" && !open) {
			while (at + 1 < source.length && source[at + 1] !== "\n") at++;
		} else if (char === ">" || char === "<") {
			// `2>`, `>>`, `>&1`: one word with its operator, its target the next word.
			if (!/^\d$/.test(text)) word();
			text = "";
			open = false;
			let target = at + 1;
			while (source[target] === ">" || source[target] === "&") target++;
			while (source[target] === " ") target++;
			let end = target;
			while (end < source.length && !/[\s;|&]/.test(source[end]!)) end++;
			const to = source.slice(target, end);
			// Written to a file, it is a copy, no reading; put away or joined, it changes nothing.
			if (char === ">" && !/^(\/dev\/null|\d)$/.test(to)) all.at(-1)!.at(-1)!.push({ text: ">", quoted: false });
			at = end - 1;
		} else if (char === "&" || char === "|" || char === ";" || char === "\n") {
			word();
			if (char === "|" && next !== "|") all.at(-1)!.push([]);
			else all.push([[]]);
			if ((char === "&" && next === "&") || (char === "|" && next === "|")) at++;
		} else if (char === " " || char === "\t") word();
		else {
			text += char;
			open = true;
		}
	}
	word();
	return all;
}

const LOOPS = new Set(["for", "while", "until", "if", "case", "function", "{", "select"]);

/** What `command`, run in `cwd`, plainly reads. */
export function readsIn(command: string, cwd: string): Read[] {
	const all = pipelines(command);
	if (all === undefined) return [];
	const reads: Read[] = [];
	let at = cwd;
	for (const [words = []] of all) {
		while (words[0] !== undefined && !words[0].quoted && /^\w+=/.test(words[0].text)) words.shift();
		const verb = words[0]?.text.replace(/^.*\//, "");
		if (verb === undefined) continue;
		if (LOOPS.has(verb)) return [];
		const args = words.slice(1);
		if (verb === "cd") {
			const to = args[0]?.text;
			if (to === undefined || /^[~-]/.test(to)) return reads;
			at = resolve(at, to);
			continue;
		}
		if (args.some((word) => word.text === ">" && !word.quoted)) continue;
		if (verb === "git" && args[0]?.text === "grep") reads.push(...searched(args.slice(1), at, true, true));
		else if (TREE_SEARCHERS.has(verb)) reads.push(...searched(args, at, true));
		else if (LINE_SEARCHERS.has(verb)) reads.push(...searched(args, at, false));
		else if (READERS.has(verb)) reads.push(...shown(verb, args, at));
	}
	return reads;
}

const isOption = ({ text, quoted }: Token) => !quoted && /^-./.test(text);

function shown(verb: string, args: readonly Token[], cwd: string): Read[] {
	const script = verb === "sed" || verb === "awk";
	if (verb === "sed" && args.some((each) => isOption(each) && /^(-[a-zA-Z]*i|--in-place)/.test(each.text))) return [];
	const own = args.some((each) => isOption(each) && /^(-e|-f|--expression|--file)/.test(each.text));
	const words = args.filter((each) => !isOption(each));
	// The values of `-n 20` stay among them: no project has a file by that name.
	return words.slice(script && !own ? 1 : 0).map(({ text }) => ({ kind: "file", path: resolve(cwd, text) }));
}

function searched(args: readonly Token[], cwd: string, tree: boolean, git = false): Read[] {
	const words: string[] = [];
	let pattern: string | undefined;
	let recursive = tree;
	for (let at = 0; at < args.length; at++) {
		const each = args[at]!;
		if (!isOption(each)) {
			words.push(each.text);
			continue;
		}
		const { text } = each;
		// `git grep <pattern> <revision> -- <paths>` looks at what was, which no index of the files has.
		if (git && text === "--" && words.length > (pattern === undefined ? 1 : 0)) return [];
		// Listing files, or looking where an index doesn't: hidden and ignored files.
		if (/^--(files|no-ignore|hidden|version|help)/.test(text) || /^-u+$/.test(text)) return [];
		if (text === "-e" || text === "--regexp") pattern = args[++at]?.text;
		else if (VALUED.has(text)) at++;
		else if (/^(-[a-zA-Z]*[rR]|--(dereference-)?recursive)/.test(text)) recursive = true;
	}
	pattern ??= words.shift();
	if (pattern === undefined) return [];
	if (words.length > 0) return [{ kind: "search", pattern, paths: words.map((path) => resolve(cwd, path)) }];
	// `grep` without a file reads what is piped to it.
	return recursive ? [{ kind: "search", pattern, paths: [cwd] }] : [];
}
