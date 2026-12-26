// Whose a ledger's event is: calls read from a transcript, found by their time, and summed.
import assert from "node:assert/strict";
import { it } from "node:test";
import { attribute, CallIndex, type CallOf, CallReader } from "../calls.ts";
import type { Use } from "../ledger.ts";
import { ofRepo, ofSession, onlyRepos, own, periodsOf, repoAt, summarize, todayOf } from "../summary.ts";

const NOW = new Date(2026, 11, 26, 12, 0, 0).getTime();
const HOUR = 3_600_000;

const reply = (model: string, input: number, paid: number) => ({
	role: "assistant",
	provider: "p",
	model,
	usage: { input, cost: { input: paid } },
});
const result = (toolName: string, timestamp: number, calls?: object[]) => ({
	role: "toolResult",
	toolName,
	timestamp,
	durationMs: 100,
	details: calls === undefined ? undefined : { calls },
});

it("reads the calls that reached Gortex, on the model of the reply before them", () => {
	const reader = new CallReader();
	const read = [
		reply("big", 1_000_000, 8),
		result("codemode", 1_000, [{ name: "mcp__gortex__read" }]),
		result("codemode", 2_000, [{ name: "bash" }]),
		reply("small", 500_000, 1),
		result("mcp__gortex__search", 3_000),
		// Counted no input: at the price seen before.
		reply("big", 0, 0),
		result("mcp__gortex__search", 4_000),
		reply("never seen", 0, 0),
		result("mcp__gortex__search", 5_000),
	].flatMap((message, entry) => reader.read(entry, message) ?? []);
	assert.deepEqual(
		read.map(({ entry, from, to, model, price }) => [entry, from, to, model, price]),
		[
			[1, 900, 1_000, "big", 8],
			[4, 2_900, 3_000, "small", 2],
			[6, 3_900, 4_000, "big", 8],
		],
	);
});

const call = (conversation: string, from: number, to: number, model = "big", price = 8): CallOf => ({
	session: "s",
	conversation,
	entry: from,
	from,
	to,
	provider: "p",
	model,
	price,
});

it("tells calls at one moment apart by the connection, and guesses nothing", () => {
	const index = new CallIndex([
		call("1", 0, 100),
		call("1", 200, 300),
		call("2", 250, 400, "small", 2),
		call("3", 500, 600),
		call("3", 700, 800, "small", 2),
	]);
	const whose = (...events: [number, string][]) =>
		attribute(
			events.map(([time, connection]) => ({ time, connection })),
			index,
		).map((found) => found && `${found.conversation} ${found.model}`);
	assert.deepEqual(whose([50, "a"], [275, "a"], [275, "b"], [350, "b"]), ["1 big", "1 big", "2 small", "2 small"]);
	assert.deepEqual(whose([275, "c"]), [undefined], "two called, and nothing says which");
	assert.deepEqual(whose([50, "a"], [450, "a"]), ["1 big", "1 big"], "its connection's only agent, on one model");
	assert.deepEqual(whose([550, "a"], [750, "a"], [900, "a"]), ["3 big", "3 small", undefined], "on two models");
});

it("knows a folder's repository by its main checkout, else by the nearest around it", () => {
	const repos = new Map([
		["/src/shop", "shop"],
		["/src/shop/packages/a", "a"],
	]);
	assert.deepEqual(repoAt("/work/tree", "/src/shop", repos), { root: "/src/shop", name: "shop" });
	assert.equal(repoAt("/src/other/packages/a/x", "/src/other/packages/a", repos), undefined);
	const plain = new Map([
		["/src", "src"],
		["/src/mono/a", "a"],
	]);
	assert.equal(repoAt("/src/mono/a/x", "/src/mono", plain)?.name, "a", "a tracked part of its repository");
	assert.equal(repoAt("/src-old", "/src-old", plain), undefined, "beside it, not in it");
});

it("sums a repository's calls, whoever made them, those that name none by their connection's", () => {
	const use = (connection: string, repo: string, time = NOW): Use => ({
		time,
		connection,
		repo,
		tool: "read_file",
		sent: 1,
		saved: 10,
	});
	const uses = [
		use("a", "shop", NOW - 24 * HOUR),
		use("a", ""),
		use("b", "shop"),
		use("b", "search"),
		use("b", ""),
		use("c", ""),
	];
	const homes = onlyRepos(uses);
	assert.deepEqual([...homes], [["a", "shop"]], "two repositories tell nothing");
	const owned = own(uses, new CallIndex([]));
	assert.equal(ofRepo(owned, "shop", homes).length, 3);
	assert.equal(ofRepo(owned, "shop", homes.set("c", "shop")).length, 4);
	assert.equal(todayOf(ofRepo(owned, "shop", homes), NOW).calls, 3);
});

it("sums each period by agent, tool and model, each call at its own price", () => {
	const use = (ago: number, connection: string, tool: string, sent: number, saved: number, repo = "shop"): Use => ({
		time: NOW - ago,
		connection,
		repo,
		tool,
		sent,
		saved,
	});
	const uses = [
		use(3 * 24 * HOUR, "old", "read_file", 10, 90),
		use(6 * HOUR, "a", "search_text", 5, 1_000_000),
		use(HOUR, "a", "read_file", 100, 0),
		use(0, "a", "read_file", 20, 500_000),
	];
	const known = {
		conversations: new Map([
			["s 2", { session: "s", conversation: "2", main: false, name: "helper", about: "Help", folder: "/work/a" }],
		]),
		folders: new Map([["old", "/work/old"]]),
	};
	const owned = own(
		uses,
		new CallIndex([
			call("1", NOW - 6 * HOUR, NOW - 6 * HOUR),
			call("1", NOW - HOUR, NOW - HOUR),
			call("2", NOW, NOW, "small", 2),
		]),
	);
	const { quarter, hour, hours, today, week, sessions, everyone } = summarize(owned, NOW, known);
	const other = periodsOf(ofSession(owned, "s"), NOW, known);
	assert.deepEqual([other.week.calls, other.week.unpriced, other.week.agentCount], [3, 0, 2], "one session alone");
	assert.equal(periodsOf(ofSession(owned, "none"), NOW, known).all.calls, 0);
	assert.deepEqual([quarter.calls, hour.calls, hours.calls, today.calls, week.calls], [1, 2, 2, 3, 4]);
	assert.deepEqual([today.saved, today.money, today.unpriced], [1_500_000, 9, 0]);
	assert.deepEqual([week.money, week.unpriced], [9, 1]);
	assert.deepEqual([today.reads, today.wholeReads], [2, 1]);
	assert.deepEqual(
		week.models.map(({ model, money }) => [model?.model, money]),
		[
			["big", 8],
			["small", 1],
			[undefined, 0],
		],
	);
	assert.deepEqual(
		week.agents.map(({ who, folder, models }) => [who?.name, folder, models]),
		[
			["helper", "/work/a", ["small"]],
			["", null, ["big"]],
			[undefined, "/work/old", []],
		],
	);
	assert.equal(today.from, NOW - 6 * HOUR);
	assert.equal(today.agents[1]?.bars[0], 1_000_000);
	assert.deepEqual(
		sessions.map(({ session, money, calls, agents, models }) => [session, money, calls, agents, models]),
		[["s", 9, 3, 2, ["small", "big"]]],
	);
	const [mine] = sessions;
	assert.deepEqual([mine?.savedBars[0], mine?.savedBars.at(-1), mine?.sentBars.at(-1)], [1_000_000, 500_000, 20]);
	assert.deepEqual([everyone.calls, everyone.last], [3, NOW]);
});
