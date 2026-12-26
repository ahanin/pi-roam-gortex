// The agents' calls of Gortex as their transcripts hold them: when each ran, and the model and price of the reply that made
// it. Gortex's ledger knows neither, only the time of each call, so the time is what joins the two.
import { int, num, obj, type Static, str } from "@earendil-works/pi-roam/v1";

/** A model with its price for uncached input, in dollars per million tokens, as Pi counted it on the reply. */
const MODEL = { provider: str({ max: 200 }), model: str({ max: 200 }), price: num() };
export const Model = obj(MODEL);
export type Model = Static<typeof Model>;

/** One tool call that reached Gortex: `from` and `to` in milliseconds, `entry` its result's id in its conversation. */
export const CALL = { entry: int({ min: 0 }), from: int({ min: 0 }), to: int({ min: 0 }), ...MODEL };
export const Call = obj(CALL);
export type Call = Static<typeof Call>;

type Json = { readonly [key: string]: unknown };
const rec = (value: unknown): Json => (typeof value === "object" && value !== null ? (value as Json) : {});

/** The model of an assistant's `message`; `undefined` for a reply that counted no input, whose price can't be told. */
export function modelOf(message: unknown): Model | undefined {
	const { provider, model, usage } = rec(message);
	const { input, cost } = rec(usage);
	const paid = rec(cost).input;
	if (typeof provider !== "string" || typeof model !== "string") return undefined;
	if (typeof input !== "number" || typeof paid !== "number" || input <= 0) return undefined;
	return { provider, model, price: Math.round((paid / input) * 1e9) / 1e3 };
}

/** Whether a tool result's `message` is of a call to Gortex, its own or one a script made. */
export function reachedGortex(message: unknown): boolean {
	const { toolName, details } = rec(message);
	const { calls } = rec(details);
	const names = [toolName, ...(Array.isArray(calls) ? calls.map((call) => rec(call).name ?? call) : [])];
	return names.some((name) => typeof name === "string" && name.includes("gortex"));
}

/** Reads one conversation's messages in order, keeping the model that the next tool results belong to. */
export class CallReader {
	#model: Model | undefined;
	/** The latest price seen for each model, for its replies that counted no input. */
	readonly #prices = new Map<string, number>();

	/** The call `message`, entry `entry`, ended; `undefined` for any other message. */
	read(entry: number, message: unknown): Call | undefined {
		const { role, provider, model, timestamp, durationMs } = rec(message);
		if (role === "assistant") {
			const known = modelOf(message);
			if (known !== undefined) this.#prices.set(`${known.provider}/${known.model}`, known.price);
			const price = this.#prices.get(`${provider}/${model}`);
			this.#model =
				known ?? (price === undefined ? undefined : { provider: `${provider}`, model: `${model}`, price });
			return undefined;
		}
		if (role !== "toolResult" || this.#model === undefined || typeof timestamp !== "number") return undefined;
		if (!reachedGortex(message)) return undefined;
		const took = typeof durationMs === "number" ? durationMs : 0;
		return { entry, from: Math.floor(timestamp - took), to: Math.ceil(timestamp), ...this.#model };
	}
}

/** A conversation of a session. */
export type Caller = { readonly session: string; readonly conversation: string };

/** A call with whose it is. */
export type CallOf = Caller & Call;

export const callerKey = ({ session, conversation }: Caller): string => `${session} ${conversation}`;

/** Finds who was calling Gortex at a time. */
export class CallIndex {
	/** By `from`; `reach`: the latest `to` up to each. */
	readonly #calls: readonly CallOf[];
	readonly #reach: readonly number[];

	constructor(calls: Iterable<CallOf>) {
		this.#calls = [...calls].sort((a, b) => a.from - b.from);
		let latest = 0;
		this.#reach = this.#calls.map((call) => {
			latest = Math.max(latest, call.to);
			return latest;
		});
	}

	/** The calls running at `time`, one for each conversation, the last begun first. */
	at(time: number): CallOf[] {
		let low = 0;
		let high = this.#calls.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (this.#calls[middle]!.from <= time) low = middle + 1;
			else high = middle;
		}
		const found = new Map<string, CallOf>();
		for (let at = low - 1; at >= 0 && this.#reach[at]! >= time; at--) {
			const call = this.#calls[at]!;
			const key = callerKey(call);
			if (call.to >= time && !found.has(key)) found.set(key, call);
		}
		return [...found.values()];
	}
}

/** What the ledger tells of an event that says whose it is. */
export type Event = { readonly time: number; readonly connection: string };

/**
 * The call behind each of `events`. Where conversations called at the same moment, the one that the connection's other
 * events belong to; an event outside every call goes to its connection's conversation, if it had only one, and to its
 * model, if that conversation used only one. Else `undefined`: it isn't guessed.
 */
export function attribute(events: readonly Event[], index: CallIndex): (CallOf | undefined)[] {
	const candidates = events.map((event) => index.at(event.time));
	const owners = new Map<string, Map<string, { count: number; call: CallOf; models: Set<string> }>>();
	candidates.forEach(([call, second], at) => {
		if (call === undefined || second !== undefined) return;
		const { connection } = events[at]!;
		const callers = owners.get(connection) ?? new Map();
		owners.set(connection, callers);
		const had = callers.get(callerKey(call)) ?? { count: 0, call, models: new Set<string>() };
		callers.set(callerKey(call), had);
		had.count++;
		had.models.add(`${call.provider}/${call.model}`);
	});
	return candidates.map((calls, at) => {
		const callers = owners.get(events[at]!.connection);
		if (calls.length === 1) return calls[0];
		if (calls.length > 1) {
			const known = calls.filter((call) => callers?.has(callerKey(call)));
			return known.length === 1 ? known[0] : undefined;
		}
		const [only, other] = callers === undefined ? [] : [...callers.values()];
		return only !== undefined && other === undefined && only.models.size === 1 ? only.call : undefined;
	});
}
