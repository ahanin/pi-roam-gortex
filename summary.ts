// The ledger's calls summed into what the pane shows: by period, and in it by agent, tool and model.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { attribute, type Caller, type CallIndex, type CallOf, callerKey } from "./calls.ts";
import {
	AGENTS_MAX,
	type AgentUse,
	BARS,
	type ModelUse,
	type Period,
	type Periods,
	type Savings,
	type Sums,
	type TodayUse,
} from "./contract.ts";
import type { Use } from "./ledger.ts";

const HOUR = 3_600_000;

/** What is known of a conversation that called Gortex. */
export type About = Caller & {
	readonly main: boolean;
	readonly name: string;
	readonly about: string;
	readonly folder: string;
};

export type Known = {
	/** By `callerKey`. */
	readonly conversations: ReadonlyMap<string, About>;
	/** The folder of a connection the daemon told of. */
	readonly folders: ReadonlyMap<string, string>;
};

export type Owned = Use & { readonly call: CallOf | undefined };
type Summing = { -readonly [Key in keyof Sums]: Sums[Key] };

const none = (): Summing => ({ saved: 0, sent: 0, calls: 0, money: 0, unpriced: 0 });

function add(sums: Summing, { saved, sent, call }: Owned): void {
	sums.saved += saved;
	sums.sent += sent;
	sums.calls++;
	if (call === undefined) sums.unpriced++;
	else sums.money += (saved / 1e6) * call.price;
}

/** The value of `key` in `map`, made where there is none. */
function at<K, V>(map: Map<K, V>, key: K, make: () => V): V {
	const had = map.get(key);
	if (had !== undefined) return had;
	const made = make();
	map.set(key, made);
	return made;
}

/** The ledger's calls, each with the agents' call behind it where that is known. */
export function own(uses: readonly Use[], index: CallIndex): readonly Owned[] {
	const calls = attribute(uses, index);
	return uses.map((use, at) => ({ ...use, call: calls[at] }));
}

const midnightOf = (now: number) => new Date(now).setHours(0, 0, 0, 0);

export function periodsOf(uses: readonly Owned[], now: number, known: Known): Periods {
	return {
		quarter: period(uses, now - HOUR / 4, now, known),
		hour: period(uses, now - HOUR, now, known),
		hours: period(uses, now - 4 * HOUR, now, known),
		today: period(uses, midnightOf(now), now, known),
		week: period(uses, now - 7 * 24 * HOUR, now, known),
		all: period(uses, 0, now, known),
	};
}

export const ofSession = (uses: readonly Owned[], session: string): readonly Owned[] =>
	uses.filter((use) => use.call?.session === session);

/**
 * The calls about repository `name`; `homes`: the repository of a connection, for its calls whose own Gortex didn't keep.
 */
export const ofRepo = (uses: readonly Owned[], name: string, homes: ReadonlyMap<string, string>): readonly Owned[] =>
	uses.filter((use) => (use.repo || homes.get(use.connection)) === name);

/** The repository each connection's calls name, where they name only one. */
export function onlyRepos(uses: readonly Use[]): Map<string, string> {
	const named = new Map<string, Set<string>>();
	for (const { connection, repo } of uses) if (repo !== "") at(named, connection, () => new Set<string>()).add(repo);
	return new Map(
		[...named].flatMap(([connection, [repo, ...more]]) => (more.length > 0 ? [] : [[connection, repo!]])),
	);
}

/**
 * The repository Gortex indexes, of `repos` (names by path), that `folder` belongs to: the one at `root`, its main checkout,
 * else the nearest around it.
 */
export function repoAt(
	folder: string,
	root: string,
	repos: ReadonlyMap<string, string>,
): { readonly root: string; readonly name: string } | undefined {
	const around = [...repos.keys()].filter((path) => folder === path || folder.startsWith(`${path}/`));
	const path = repos.has(root) ? root : around.sort((a, b) => b.length - a.length)[0];
	return path === undefined ? undefined : { root: path, name: repos.get(path)! };
}

export const todayOf = (uses: readonly Owned[], now: number): TodayUse =>
	todayUse(
		uses.filter((use) => use.time >= midnightOf(now)),
		now,
	);

export function summarize(uses: readonly Owned[], now: number, known: Known): Savings {
	const today = uses.filter((use) => use.time >= midnightOf(now));
	const sessions = new Map<string, Owned[]>();
	for (const use of today) if (use.call !== undefined) at(sessions, use.call.session, () => []).push(use);
	return {
		...periodsOf(uses, now, known),
		sessions: [...sessions].map(([session, own]) => ({ session: session as SessionId, ...todayUse(own, now) })),
		everyone: todayUse(today, now),
	};
}

function todayUse(uses: readonly Owned[], now: number): TodayUse {
	const from = uses.reduce((first, use) => Math.min(first, use.time), now);
	const partOf = parts(from, now);
	const sums = none();
	const agents = new Set<string>();
	const models = new Map<string, number>();
	const savedBars = new Array<number>(BARS).fill(0);
	const sentBars = new Array<number>(BARS).fill(0);
	let last = 0;
	for (const use of uses) {
		add(sums, use);
		agents.add(agentOf(use));
		if (use.call !== undefined) models.set(use.call.model, use.time);
		last = Math.max(last, use.time);
		savedBars[partOf(use.time)]! += use.saved;
		sentBars[partOf(use.time)]! += use.sent;
	}
	return { ...sums, agents: agents.size, models: lastFirst(models), from, last, savedBars, sentBars };
}

/** Which part of the timeline from `from` to `now` a time lies in; a call written since `now` was taken in the last. */
function parts(from: number, now: number): (time: number) => number {
	const width = Math.max(1, (now - from + 1) / BARS);
	return (time) => Math.min(BARS - 1, Math.floor((time - from) / width));
}

/** The agent of a call: its conversation, or its connection where that isn't known. */
const agentOf = ({ call, connection }: Owned): string => (call === undefined ? connection : callerKey(call));

const lastFirst = (times: ReadonlyMap<string, number>): string[] =>
	[...times].sort(([, a], [, b]) => b - a).map(([name]) => name);

type Agent = Summing & { last: number; bars: number[]; models: Map<string, number>; first: Owned };

function period(all: readonly Owned[], since: number, now: number, known: Known): Period {
	const uses = all.filter((use) => use.time >= since);
	// The timeline starts with the first call, not with hours before it that hold nothing.
	const from = uses.reduce((first, use) => Math.min(first, use.time), now);
	const partOf = parts(from, now);
	const total = none();
	let reads = 0;
	let wholeReads = 0;
	const agents = new Map<string, Agent>();
	const tools = new Map<string, Summing>();
	const models = new Map<string, { model: ModelUse["model"]; sums: Summing }>();
	for (const use of uses) {
		const { call, time, tool, saved } = use;
		add(total, use);
		if (tool === "read_file") {
			reads++;
			if (saved === 0) wholeReads++;
		}
		add(at(tools, tool, none), use);
		const name = call === undefined ? "" : `${call.provider}/${call.model}`;
		const model = at(models, name, () => ({ model: null, sums: none() }));
		if (call !== undefined) model.model = { provider: call.provider, model: call.model, price: call.price };
		add(model.sums, use);
		const agent = at(agents, agentOf(use), () => ({
			...none(),
			last: 0,
			bars: new Array<number>(BARS).fill(0),
			models: new Map(),
			first: use,
		}));
		add(agent, use);
		agent.last = Math.max(agent.last, time);
		agent.bars[partOf(time)]! += saved;
		if (call !== undefined) agent.models.set(call.model, time);
	}
	return {
		from,
		to: now,
		...total,
		reads,
		wholeReads,
		agentCount: agents.size,
		agents: [...agents]
			.sort(([, a], [, b]) => b.last - a.last)
			.slice(0, AGENTS_MAX)
			.map(([id, agent]) => agentUse(id, agent, known)),
		tools: [...tools].map(([tool, sums]) => ({ tool, ...sums })).sort((a, b) => b.saved - a.saved),
		models: [...models.values()].map(({ model, sums }) => ({ model, ...sums })).sort((a, b) => b.saved - a.saved),
	};
}

function agentUse(id: string, { first, models, ...rest }: Agent, known: Known): AgentUse {
	const { call, connection } = first;
	const about = call === undefined ? undefined : known.conversations.get(callerKey(call));
	return {
		id,
		who:
			call === undefined
				? null
				: {
						session: call.session as SessionId,
						conversation: call.conversation as ConversationKey,
						main: about?.main ?? false,
						name: about?.name ?? "",
						about: about?.about ?? "",
					},
		folder: about?.folder || known.folders.get(connection) || null,
		models: lastFirst(models),
		...rest,
	};
}
