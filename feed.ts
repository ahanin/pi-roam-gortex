// How a session's worker tells the server of the agents' Gortex calls. Between this plugin's own facets only.
import {
	arr,
	bool,
	int,
	method,
	nul,
	obj,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { Call } from "./calls.ts";
import { gortexPlugin } from "./plugin.ts";

/** The longest a name or an opening text is kept. */
export const TEXT_MAX = 300;
/** The most calls one report holds. */
export const REPORT_MAX = 200;

const Text = str({ max: TEXT_MAX });

/**
 * A conversation and its calls since the last report. `through`: the entry to read on from; `about`: how it was asked to
 * start (`null`: not read this time); `folder`: where it works, `""` for nowhere.
 */
export const Report = obj({
	conversation: ConversationKey,
	main: bool(),
	name: Text,
	about: union([Text, nul()]),
	folder: str({ max: 4_000 }),
	through: int({ min: 0 }),
	calls: arr(Call, { max: REPORT_MAX }),
});
export type Report = Static<typeof Report>;

/** A session worker's access to what the server keeps of its calls. The session comes from its identity. */
export const CallFeed = gortexPlugin.remote("call-feed", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: {
		/** The entry each conversation was read through. */
		through: method(obj({}), arr(obj({ conversation: ConversationKey, through: int({ min: 0 }) }))),
		report: method(Report),
	},
});
