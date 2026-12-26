// Releases the plugin: `npm run release -- 0.2.0`. It checks everything that can be checked first, then writes the version, commits,
// tags, pushes and publishes. Each step looks whether it is done already, so after a failure the same command goes on where it stopped.
// `--dry-run` checks and tests, and changes nothing.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const version = args.find((each) => !each.startsWith("--")) ?? "";

/** What a program printed; `undefined` where it failed. */
function ask(program: string, ...words: string[]): string | undefined {
	const { status, stdout } = spawnSync(program, words, { cwd: ROOT, encoding: "utf8" });
	return status === 0 ? stdout.trim() : undefined;
}

/** Runs a program with the terminal as its own: npm asks for a sign-in there. */
function run(program: string, ...words: string[]): void {
	console.log(`\n> ${program} ${words.join(" ")}`);
	execFileSync(program, words, { cwd: ROOT, stdio: "inherit" });
}

function stop(why: string): never {
	console.error(`Not released: ${why}`);
	process.exit(1);
}

const read = (file: string) => readFileSync(`${ROOT}${file}`, "utf8");
const versionIn = (file: string): string => JSON.parse(read(file)).version;

/** Whether version `a` comes after `b`; a release only, no `-beta`. */
function after(a: string, b: string): boolean {
	const [left, right] = [a, b].map((each) => each.split(".").map(Number));
	const at = [0, 1, 2].find((part) => left![part] !== right![part]);
	return at !== undefined && left![at]! > right![at]!;
}

if (!/^\d+\.\d+\.\d+$/.test(version)) stop("say which version: npm run release -- 0.2.0 [--dry-run]");
const tag = `v${version}`;
const { name } = JSON.parse(read("package.json"));
const old = versionIn("package.json");
const written = old === version && versionIn("plugin.json") === version;

// What must be true before anything changes.
if (ask("git", "branch", "--show-current") !== "main") stop("the branch isn't main");
if (ask("git", "status", "--porcelain") !== "") stop("there are changes that aren't committed");
if (ask("git", "fetch", "origin", "main") === undefined) stop("origin can't be reached: is its deploy key set up?");
if (ask("git", "merge-base", "--is-ancestor", "origin/main", "HEAD") === undefined)
	stop("origin/main has commits that aren't here: pull first");
if (!written && !after(version, old)) stop(`${version} doesn't come after ${old}`);
const notes = read("CHANGELOG.md")
	.split(/^## /m)
	.find((each) => each.startsWith(`[${version}]`));
if (notes === undefined || notes.split("\n").slice(1).join("").trim() === "")
	stop(`CHANGELOG.md says nothing under "## [${version}]"`);
const published = ask("npm", "view", `${name}@${version}`, "version") === version;
const tagged = ask("git", "rev-list", "-n", "1", tag);
if (tagged !== undefined && tagged !== ask("git", "rev-parse", "HEAD")) stop(`${tag} is another commit's`);
if (published && tagged === undefined) stop(`${name}@${version} is on npm already`);
if (!published && !dry && ask("npm", "whoami") === undefined) stop("npm doesn't know you: npm login");

run("npm", "run", "check");
if (process.env.CHROMIUM_BIN === undefined)
	console.log("\nWithout CHROMIUM_BIN the browser test skips itself. Set it to a Chromium to run that too.");
else process.env.PI_ROAM_BROWSER_TESTS = "1";
run("npm", "test");
run("npm", "pack", "--dry-run");

if (dry) {
	console.log(`\n${name} ${version} is ready to release. Nothing was changed.`);
	process.exit(0);
}

if (!written) {
	run("npm", "version", version, "--no-git-tag-version", "--ignore-scripts");
	writeFileSync(`${ROOT}plugin.json`, read("plugin.json").replace(/("version": ")[^"]+/, `$1${version}`));
	// The README's address of a fixed version, and what it says of it.
	writeFileSync(
		`${ROOT}README.md`,
		read("README.md").replaceAll(`v${old}`, tag).replace(`stays on ${old}.`, `stays on ${version}.`),
	);
	run("git", "commit", "--quiet", "--all", "--message", `Release ${version}`);
}
if (tagged === undefined) run("git", "tag", tag);
run("git", "push", "--atomic", "origin", "main", tag);
// Last, as it can't be taken back. Checked and tested above.
if (published) console.log(`\n${name}@${version} is on npm already.`);
else run("npm", "publish", "--ignore-scripts");
console.log(`\nReleased ${name} ${version}.`);
