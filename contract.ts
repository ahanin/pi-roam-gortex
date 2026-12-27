// The plugin's contract: what Gortex does on the machine Pi runs on, as one live value. Owners only: it names the folders
// of every session. Data only: every facet imports it.
import {
	arr,
	bool,
	FolderPath,
	int,
	lit,
	method,
	nul,
	num,
	obj,
	oneOf,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { gortexPlugin } from "./plugin.ts";

/** The most agents a period lists; `agentCount` counts them all. */
export const AGENTS_MAX = 30;
/** How many equal parts an agent's timeline has. */
export const BARS = 24;

const Count = int({ min: 0 });
const Folder = str({ max: 4_000 });
/** Milliseconds since 1970. */
const Time = int({ min: 0 });

/**
 * Tokens kept out of context (Gortex's estimate), tokens sent to agents, and the calls that did it. `money`: what the saved
 * tokens would have cost, each call's at the price of the model that made it, in dollars; `unpriced`: the calls whose model
 * isn't known, which `money` leaves out.
 */
const SUMS = { saved: Count, sent: Count, calls: Count, money: num(), unpriced: Count };
export const Sums = obj(SUMS);
export type Sums = Static<typeof Sums>;

/**
 * One agent's use. `who`: its conversation in Pi with its name (a subagent's; `""` for a session's main conversation, named
 * as the session) and how it was asked to start; `null`: a connection no transcript here tells of. `folder`: where it works,
 * `null` where that isn't known. `models`: those it used, the last first. `bars`: the tokens saved in each part of the period.
 */
export const AgentUse = obj({
	id: str({ max: 200 }),
	who: union([
		obj({
			session: SessionId,
			conversation: ConversationKey,
			main: bool(),
			name: str({ max: 500 }),
			about: str({ max: 500 }),
		}),
		nul(),
	]),
	folder: union([Folder, nul()]),
	models: arr(str({ max: 200 })),
	last: Time,
	...SUMS,
	bars: arr(Count, { max: BARS }),
});
export type AgentUse = Static<typeof AgentUse>;

export const ToolUse = obj({ tool: str({ max: 200 }), ...SUMS });
export type ToolUse = Static<typeof ToolUse>;

/** One model's use, at its last price in dollars per million tokens of uncached input; `null`: calls of an unknown model. */
export const ModelUse = obj({
	model: union([obj({ provider: str({ max: 200 }), model: str({ max: 200 }), price: num() }), nul()]),
	...SUMS,
});
export type ModelUse = Static<typeof ModelUse>;

/**
 * A period: its timeline runs from `from` to `to`. `agents`: the last used first. `reads`: file reads, `wholeReads`: those that
 * returned the whole file and saved nothing.
 */
export const Period = obj({
	from: Time,
	to: Time,
	...SUMS,
	reads: Count,
	wholeReads: Count,
	agentCount: Count,
	agents: arr(AgentUse, { max: AGENTS_MAX }),
	tools: arr(ToolUse),
	models: arr(ModelUse),
});
export type Period = Static<typeof Period>;

export const PeriodName = oneOf("quarter", "hour", "hours", "today", "week", "all");
export type PeriodName = Static<typeof PeriodName>;

/**
 * What agents did today: `agents` of them, `last` at. Its timeline runs from the first call, at `from`, to now: the tokens saved
 * and sent in each part.
 */
const TODAY = {
	...SUMS,
	agents: Count,
	models: arr(str({ max: 200 })),
	from: Time,
	last: Time,
	savedBars: arr(Count, { max: BARS }),
	sentBars: arr(Count, { max: BARS }),
};
export const TodayUse = obj(TODAY);
export type TodayUse = Static<typeof TodayUse>;

/** What a session's agents did today, its subagents included. */
export const SessionUse = obj({ session: SessionId, ...TODAY });
export type SessionUse = Static<typeof SessionUse>;

const PERIODS = { quarter: Period, hour: Period, hours: Period, today: Period, week: Period, all: Period };
/** Savings by period. */
export const Periods = obj(PERIODS);
export type Periods = Static<typeof Periods>;

/** Everybody's savings by period, and today's by session and of `everyone`. */
export const Savings = obj({ ...PERIODS, sessions: arr(SessionUse), everyone: TodayUse });
export type Savings = Static<typeof Savings>;

/**
 * A linked worktree Gortex serves through its repository's index, with its own files. `ready`: its own state is served, not yet the
 * main checkout's; `files`: `null` until they were counted.
 */
export const Worktree = obj({
	path: Folder,
	branch: str({ max: 500 }),
	ready: bool(),
	files: union([Count, nul()]),
});
export type Worktree = Static<typeof Worktree>;

/** A repository Gortex indexes. `stale`: its files moved on since. A worktree indexed by itself is one of its own. */
export const Repo = obj({
	name: str({ max: 500 }),
	path: Folder,
	branch: str({ max: 500 }),
	stale: bool(),
	files: Count,
	symbols: Count,
	indexed: Time,
	worktrees: arr(Worktree),
});

/** An agent connected now, by the folder it works in. */
export const Connection = obj({ folder: Folder, since: Time });

/** The daemon and what it holds. Sizes in bytes. */
export const Daemon = obj({
	version: str({ max: 200 }),
	ready: bool(),
	started: Time,
	memory: Count,
	memoryPeak: Count,
	disk: Count,
	running: Count,
	limit: Count,
	queued: Count,
	refused: Count,
	repos: arr(Repo),
	connections: arr(Connection),
});
export type Daemon = Static<typeof Daemon>;

/**
 * Gortex now. `state`: not looked at yet, not installed, its daemon not answering, or answering; `daemon` its last answer
 * (`null`: none).
 */
export const Now = obj({
	state: oneOf("looking", "missing", "stopped", "running"),
	daemon: union([Daemon, nul()]),
	savings: union([Savings, nul()]),
});
export type Now = Static<typeof Now>;

/** Gortex on the machine Pi runs on, live, for an owner. */
export const Overview = gortexPlugin.remote("overview", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { now: Now },
	methods: {},
});

/** One session's savings, its subagents' included, live, for an owner; `null` where Gortex keeps no ledger yet. */
export const SessionSavings = gortexPlugin.remote("session-savings", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { periods: union([Periods, nul()]) },
	methods: {},
});

/**
 * The repository a folder belongs to: not known yet, `none` that Gortex indexes, or the one at `root`, by Gortex's name for it.
 */
export const RepositoryState = union([
	obj({ kind: lit("looking") }),
	obj({ kind: lit("none") }),
	obj({ kind: lit("found"), name: str({ max: 500 }), root: Folder }),
]);
export type RepositoryState = Static<typeof RepositoryState>;

/**
 * The savings in the repository of a folder, a worktree's being its main checkout's, whichever session made the calls; live, for an
 * owner. `periods` and `today` are `null` where there is no such repository or no ledger.
 */
export const RepositorySavings = gortexPlugin.remote("repository-savings", {
	version: 1,
	params: { machine: MachineId, folder: FolderPath },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { repository: RepositoryState, periods: union([Periods, nul()]), today: union([TodayUse, nul()]) },
	methods: {},
});

/**
 * How Gortex stands to a folder: `connected`: it answers there, from the repository at `root`, which is tracked by itself (`own`) and
 * so can be let go; `apart`: it doesn't, and would by tracking `root`; `gone`: there is no such folder; `elsewhere`: the
 * folder is on another machine; `unavailable`: Gortex isn't there or doesn't answer, and `why`.
 */
export const FolderState = union([
	obj({ kind: lit("looking") }),
	obj({ kind: lit("connected"), root: Folder, own: bool() }),
	obj({ kind: lit("apart"), root: Folder }),
	obj({ kind: lit("gone") }),
	obj({ kind: lit("elsewhere") }),
	obj({ kind: lit("unavailable"), why: str({ max: 500 }) }),
]);
export type FolderState = Static<typeof FolderState>;

/** A folder and what is being done to it: `busy` until it is done, whoever asked; `failed`: why the last one failed. */
export const FolderNow = obj({
	state: FolderState,
	busy: union([oneOf("connect", "disconnect"), nul()]),
	failed: union([str({ max: 500 }), nul()]),
});
export type FolderNow = Static<typeof FolderNow>;

/** Gortex at a folder a session works in, for an owner. Both methods answer once begun; `now` tells how it went. */
export const FolderLink = gortexPlugin.remote("folder-link", {
	version: 1,
	params: { machine: MachineId, folder: FolderPath },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { now: FolderNow },
	methods: {
		connect: method(),
		/** Lets `root` go, with its index, for every session: the one the person was asked about. */
		disconnect: method(obj({ root: Folder })),
	},
});
