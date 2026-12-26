// Gortex first, between the plugin's facets: what a session's worker asks about a folder, and the owner's switch.
import { arr, bool, lit, method, obj, Server, SessionId, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { gortexPlugin } from "./plugin.ts";

/** The most files told of a folder; those past it are read as ever. */
export const FILES_MAX = 50_000;

const Version = str({ max: 100 });

/** What Gortex indexes of a folder: nothing that is to be read through it, what the asker has (`same`), or its files from `root`. */
export const Coverage = union([
	obj({ kind: lit("none") }),
	obj({ kind: lit("same") }),
	obj({
		kind: lit("covered"),
		version: Version,
		root: str({ max: 4_000 }),
		files: arr(str({ max: 4_000 }), { max: FILES_MAX }),
	}),
]);
export type Coverage = Static<typeof Coverage>;

/** For a session's worker. `known`: the version it has, `""` for none. */
export const GuardFeed = gortexPlugin.remote("guard-feed", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: {
		coverage: method(obj({ machine: str({ max: 200 }), folder: str({ max: 4_000 }), known: Version }), Coverage),
	},
});

/** Whether agents in connected folders have to use Gortex first, for an owner; on at first. */
export const GuardSwitch = gortexPlugin.remote("guard-switch", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { on: bool() },
	methods: { set: method(obj({ on: bool() })) },
});
