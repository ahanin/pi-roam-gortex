// Connecting a folder, over a `gortex` played by the test.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { type Answer, connect, disconnect, lookAt, type Run, reasonOf, rootOf, run } from "../folder.ts";

let base: string;
let repo: string;
let sub: string;
let tree: string;
let plain: string;
before(() => {
	base = realpathSync(mkdtempSync(join(tmpdir(), "pi-gortex-folder-")));
	[repo, sub, tree, plain] = [join(base, "repo"), join(base, "repo/src"), join(base, "tree"), join(base, "plain")];
	mkdirSync(sub, { recursive: true });
	mkdirSync(plain);
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@a", ...args], { cwd: repo, stdio: "pipe" });
	git("init", "-q");
	git("commit", "-q", "--allow-empty", "-m", "a");
	git("worktree", "add", "-q", tree);
});
after(() => rmSync(base, { recursive: true, force: true }));

const ok = (out = ""): Answer => ({ code: 0, out, err: "" });
const failed = (err: string): Answer => ({ code: 1, out: "", err });

/** Gortex tracking `roots`, and what it was asked to change. */
function played(roots: string[], refusal?: string) {
	const acts: string[] = [];
	const play: Run = async (program, args, cwd, timeout) => {
		if (program !== "gortex") return run(program, args, cwd, timeout);
		if (args[0] === "call")
			return roots.includes(await rootOf(cwd, run))
				? ok("{}")
				: failed(`Error: the gortex daemon does not track ${cwd} — add it with`);
		if (args[0] === "repos") return ok(JSON.stringify(roots.map((path) => ({ path }))));
		acts.push(args.join(" "));
		if (refusal !== undefined) return failed(`{"level":"info"}\nError: ${refusal}\nUsage:\n`);
		if (args[0] === "track") roots.push(args[1]!);
		else roots.splice(roots.indexOf(args[1]!), 1);
		return ok();
	};
	return { play, acts };
}

it("tracks a repository by its main checkout, and a folder outside git by itself", async () => {
	assert.deepEqual(await Promise.all([repo, sub, tree, plain].map((each) => rootOf(each, run))), [
		repo,
		repo,
		repo,
		plain,
	]);
});

it("connects a worktree through its repository, once, and lets it go", async () => {
	const { play, acts } = played([]);
	assert.deepEqual(await lookAt("gortex", tree, play), { kind: "apart", root: repo });
	assert.equal(await connect("gortex", tree, play), null);
	assert.deepEqual(await lookAt("gortex", sub, play), { kind: "connected", root: repo, own: true });
	assert.equal(await connect("gortex", tree, play), null);
	assert.equal(acts.length, 1, "connected already: nothing to do");
	assert.equal(await disconnect("gortex", tree, repo, play), null);
	assert.deepEqual(await lookAt("gortex", tree, play), { kind: "apart", root: repo });
	assert.match(acts[1]!, new RegExp(`^untrack ${repo} --confirm`));
});

it("never untracks what isn't tracked by exactly the path that was asked about", async () => {
	const { play, acts } = played([repo]);
	assert.notEqual(await disconnect("gortex", sub, sub, play), null);
	assert.notEqual(await disconnect("gortex", plain, plain, play), null);
	assert.deepEqual(acts, []);
});

it("says why it failed, without the log and the usage", async () => {
	const { play } = played([], "refusing to index the home directory");
	assert.equal(await connect("gortex", plain, play), "refusing to index the home directory");
	assert.equal(reasonOf({ code: null, out: "", err: "" }), "");
	const down: Run = async () => failed("Error: no gortex daemon is running");
	assert.deepEqual(await lookAt("gortex", plain, down), { kind: "unavailable", why: "no gortex daemon is running" });
	assert.deepEqual(await lookAt("gortex", join(base, "none"), down), { kind: "gone" });
});
