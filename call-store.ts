// The agents' Gortex calls and their conversations, kept: a session's transcript may be gone when its savings are looked at.
// Server code of this plugin only: it checks nobody.
import {
	arr,
	bool,
	eq,
	type FacetHost,
	int,
	json,
	method,
	num,
	obj,
	type PiRoamPrincipal,
	query,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { CALL, type CallOf } from "./calls.ts";
import { Report } from "./feed.ts";
import { gortexPlugin } from "./plugin.ts";

const Conversation = obj({
	session: str(),
	conversation: str(),
	main: bool(),
	name: str(),
	about: str(),
	folder: str(),
	through: int(),
});
const KeptCall = obj({ session: str(), conversation: str(), ...CALL });

export const CallStore = gortexPlugin.local("call-store", {
	version: 1,
	params: {},
	members: {
		load: method(obj({}), obj({ calls: arr(KeptCall), conversations: arr(Conversation) })),
		conversations: method(obj({ session: str() }), arr(Conversation)),
		report: method(obj({ session: str(), report: Report }), Conversation),
	},
});

const Calls = gortexPlugin.table("calls", {
	version: 1,
	columns: {
		session: str(),
		conversation: str(),
		entry: int(),
		from: int(),
		to: int(),
		provider: str(),
		model: str(),
		price: num(),
	},
	key: ["session", "conversation", "entry"],
});

const Facts = obj({ main: bool(), name: str(), about: str(), folder: str() });
const Conversations = gortexPlugin.table("conversations", {
	version: 1,
	columns: { session: str(), conversation: str(), through: int(), facts: json(Facts, { version: 1 }) },
	key: ["session", "conversation"],
});

type Row = Pick<Static<typeof Conversation>, "session" | "conversation" | "through"> & { facts: Static<typeof Facts> };
const flat = ({ session, conversation, through, facts }: Row) => ({ session, conversation, through, ...facts });

export function serveCalls(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(CallStore, (_params, self) => {
		const calls = self.table(Calls);
		const conversations = self.table(Conversations);
		return {
			load: (_args, ctx) =>
				self.tx(async (tx) => {
					const kept: CallOf[] = [];
					for await (const row of tx.rows(calls, query(Calls))) kept.push(row);
					const known: Static<typeof Conversation>[] = [];
					for await (const row of tx.rows(conversations, query(Conversations))) known.push(flat(row));
					return { calls: kept, conversations: known };
				}, ctx),
			conversations: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const known: Static<typeof Conversation>[] = [];
					const own = query(Conversations).where((row) => eq(row.session, session));
					for await (const row of tx.rows(conversations, own)) known.push(flat(row));
					return known;
				}, ctx),
			report: ({ session, report }, ctx) =>
				self.tx(async (tx) => {
					const { conversation, through, calls: added, about, main, name, folder } = report;
					const had = await tx.get(conversations, { session, conversation });
					for (const call of added) tx.put(calls, { session, conversation, ...call });
					const row = {
						session,
						conversation,
						through: Math.max(through, had?.through ?? 0),
						facts: { main, name, folder, about: about ?? had?.facts.about ?? "" },
					};
					tx.put(conversations, row);
					return flat(row);
				}, ctx),
		};
	});
}
