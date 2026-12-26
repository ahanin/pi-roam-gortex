// Gortex first: what a command reads, what is refused, and what goes through all the same.
import assert from "node:assert/strict";
import { it } from "node:test";
import { type Covered, Guard, type Reach, readsOf, rule } from "../guard.ts";
import { coveredAt } from "../guard-server.ts";
import { readsIn } from "../shell.ts";

const covered: Covered = {
	root: "/p",
	files: new Set(["src/a.ts", "src/b.ts", "README.md", "logo.png", ".agents/skills/x/SKILL.md"]),
};
const scripts: Reach = {
	own: new Set(["codemode"]),
	scripts: new Set(["mcp__gortex__read", "mcp__gortex__search", "bash"]),
};

const read = (command: string, cwd = "/p") =>
	readsIn(command, cwd).map((each) =>
		each.kind === "file" ? each.path : `${each.pattern} in ${each.paths.join(" ")}`,
	);

it("sees the files and searches of a command, wherever they stand in it", () => {
	assert.deepEqual(read("cat src/a.ts"), ["/p/src/a.ts"]);
	assert.deepEqual(read("cd src && sed -n 1,40p a.ts | head; git status; tail -n 5 'b.ts' 2>/dev/null"), [
		"/p/src/a.ts",
		"/p/src/5",
		"/p/src/b.ts",
	]);
	assert.deepEqual(read(`rg -n "a|b$" src -g '*.ts'`), ["a|b$ in /p/src"]);
	assert.deepEqual(read("rg needle"), ["needle in /p"]);
	assert.deepEqual(read("grep -rn needle ."), ["needle in /p"]);
	assert.deepEqual(read("grep -A3 -e needle src/a.ts"), ["needle in /p/src/a.ts"]);
	assert.deepEqual(read("git grep needle -- src"), ["needle in /p/src"]);
});

it("takes for no reading what writes, filters, looks elsewhere, or isn't plain", () => {
	for (const command of [
		"npm test 2>&1 | grep fail",
		"git log | head -5",
		"cat > src/a.ts <<'E'\nx\nE",
		"cat src/a.ts > /tmp/copy",
		"sed -i s/a/b/ src/a.ts",
		"for f in src/*; do cat $f; done",
		"cat $(git ls-files)",
		"rg --files",
		"rg -uu needle",
		"grep needle",
		"git grep needle HEAD~3 -- src",
		"echo 'cat src/a.ts'",
		"cat 'unclosed",
	])
		assert.deepEqual(read(command), [], command);
});

const refusal = (guard: Guard, tool: string, args: object, now = 0, reach = scripts) =>
	guard.refusal("c", readsOf(tool, args as Record<string, unknown>, "/p"), covered, reach, now);

it("refuses what Gortex indexes, and names the call to make instead", () => {
	const guard = new Guard();
	assert.match(
		refusal(guard, "read", { path: "src/a.ts" })!,
		/tools\.mcp__gortex__read\(\{"operation":"file","target":\{"file":"\/p\/src\/a\.ts"\}\}\)/,
	);
	assert.match(
		refusal(new Guard(), "bash", { command: "rg 'a|b' src" })!,
		/"query":"a\|b","options":\{"regexp":true\}.*\/p\/src/,
	);
	const own = { own: scripts.scripts, scripts: new Set<string>() };
	assert.match(refusal(new Guard(), "read", { path: "README.md" }, 0, own)!, /mcp__gortex__read with \{/);
	assert.match(refusal(new Guard(), "bash", { command: "cat src/*.ts" })!, /for each file/);
});

it("lets through what Gortex doesn't index, pictures, skills, and agents without Gortex", () => {
	const guard = new Guard();
	for (const path of ["src/new.ts", "/etc/hosts", "../other/src/a.ts", "logo.png", ".agents/skills/x/SKILL.md"])
		assert.equal(refusal(guard, "read", { path }), undefined, path);
	assert.equal(refusal(guard, "bash", { command: "rg needle node_modules/x" }), undefined);
	assert.equal(
		refusal(guard, "read", { path: "src/a.ts" }, 0, { own: new Set(["read"]), scripts: new Set() }),
		undefined,
	);
});

it("falls back once Gortex was tried for it, or failed", () => {
	const guard = new Guard();
	assert.ok(refusal(guard, "read", { path: "src/a.ts" }, 1));
	guard.called("c", "mcp__gortex__read", { target: { file: "src/b.ts" } }, false, 2);
	assert.ok(refusal(guard, "read", { path: "src/a.ts" }, 3), "another file was read");
	guard.called("c", "mcp__gortex__read", { target: { file: "/p/src/a.ts" } }, false, 4);
	assert.equal(refusal(guard, "read", { path: "src/a.ts" }, 5), undefined);
	assert.ok(refusal(guard, "read", { path: "src/a.ts" }, 5 + 16 * 60_000), "a while ago");

	const search = { command: "rg needle src" };
	const failing = new Guard();
	assert.ok(refusal(failing, "bash", search, 1));
	failing.called("c", "mcp__gortex__search", { query: "other" }, true, 2);
	assert.equal(refusal(failing, "bash", search, 3), undefined, "Gortex failed");
	assert.ok(refusal(failing, "read", { path: "README.md" }, 4), "it wasn't tried for this one");
});

it("doesn't leave an agent stuck that can't reach Gortex after all", () => {
	const guard = new Guard();
	const answers = [1, 2, 3, 4, 5].map((now) => refusal(guard, "read", { path: "src/a.ts" }, now) === undefined);
	assert.deepEqual(answers, [false, false, false, true, false]);
});

it("covers a worktree from its own root, and nothing where Gortex doesn't answer", async () => {
	const answers = {
		files: { code: 0, out: "src/a.ts\nREADME.md\n", err: "" },
		"rev-parse": { code: 0, out: "/tree\n", err: "" },
	};
	const found = await coveredAt(
		"gortex",
		"/tree/src",
		async (_program, [verb]) => answers[verb as keyof typeof answers],
	);
	assert.deepEqual([found?.root, found?.files], ["/tree", ["src/a.ts", "README.md"]]);
	assert.equal(
		await coveredAt("gortex", "/tree", async () => ({ code: 1, out: "", err: "Error: no daemon" })),
		undefined,
	);
	assert.match(rule("/tree", scripts), /^Gortex indexes \/tree/);
});
