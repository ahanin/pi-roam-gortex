// The server's side of "Gortex first": the switch, kept, and what Gortex indexes of each folder, asked for at most every few
// seconds however many agents work there.
import { createHash } from "node:crypto";
import {
	allow,
	BACKGROUND_CONTEXT,
	bool,
	constant,
	deny,
	type FacetHost,
	type FollowObserver,
	method,
	obj,
	type PiRoamPrincipal,
	str,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { admitOwner, OneThing } from "@earendil-works/pi-roam/v1/server";
import { type Run, run } from "./folder.ts";
import { findGortex } from "./gortex.ts";
import { type Coverage, FILES_MAX, GuardFeed, GuardSwitch } from "./guard-contract.ts";
import { gortexPlugin } from "./plugin.ts";

const FRESH_MS = 20_000;
const ASK_MS = 10_000;

const SettingsStore = gortexPlugin.local("settings-store", {
	version: 1,
	params: {},
	members: { get: method(obj({}), bool()), set: method(obj({ on: bool() })) },
});
const Settings = gortexPlugin.table("settings", {
	version: 1,
	columns: { name: str(), on: bool() },
	key: ["name"],
});
const GUARD = "guard";

type Covered = Extract<Coverage, { kind: "covered" }>;

/** What Gortex indexes of `folder`; `undefined` where it isn't one of its, or Gortex doesn't answer. Never starts the daemon. */
export async function coveredAt(gortex: string, folder: string, run: Run): Promise<Covered | undefined> {
	const listed = await run(gortex, ["files", "--format", "flat", "--no-progress"], folder, ASK_MS);
	if (listed.code !== 0) return undefined;
	const files = listed.out
		.split("\n")
		.filter((line) => line !== "")
		.slice(0, FILES_MAX);
	if (files.length === 0) return undefined;
	const root = await rootFor(gortex, folder, run);
	const version = createHash("sha256")
		.update(`${root}\n${files.join("\n")}`)
		.digest("hex")
		.slice(0, 16);
	return { kind: "covered", version, root, files };
}

/** What the listed paths start from: the checkout `folder` is in, a worktree's own; outside git the tracked folder around it. */
async function rootFor(gortex: string, folder: string, run: Run): Promise<string> {
	const { code, out } = await run("git", ["rev-parse", "--show-toplevel"], folder, ASK_MS);
	if (code === 0) return out.trim();
	const repos = await run(gortex, ["repos", "--json", "--no-progress"], folder, ASK_MS);
	const paths = [...repos.out.matchAll(/"path":\s*("(?:[^"\\]|\\.)*")/g)].map(
		([, path]) => JSON.parse(path!) as string,
	);
	const around = paths.filter((path) => folder === path || folder.startsWith(`${path}/`));
	return around.sort((a, b) => b.length - a.length)[0] ?? folder;
}

export function serveGuard(host: FacetHost<PiRoamPrincipal>): void {
	let on: boolean | undefined;
	const told = new Set<(on: boolean) => void>();
	const folders = new Map<string, { at: number; covered: Promise<Covered | undefined> }>();
	const coveredIn = (folder: string): Promise<Covered | undefined> => {
		const had = folders.get(folder);
		if (had !== undefined && Date.now() - had.at < FRESH_MS) return had.covered;
		const gortex = findGortex();
		const covered = gortex === undefined ? Promise.resolve(undefined) : coveredAt(gortex, folder, run);
		folders.set(folder, { at: Date.now(), covered });
		return covered;
	};
	host.serve(SettingsStore, (_params, self) => {
		const rows = self.table(Settings);
		return {
			get: (_args, ctx) => self.tx(async (tx) => (await tx.get(rows, { name: GUARD }))?.on ?? true, ctx),
			set: ({ on }, ctx) =>
				self.tx((tx) => {
					tx.put(rows, { name: GUARD, on });
					return null;
				}, ctx),
		};
	});
	host.serve(
		GuardSwitch,
		(_params, _principal, _admitted, self) => {
			const store = self.get(SettingsStore, {});
			return {
				on: self.follow(async (observer: FollowObserver<boolean>, ctx) => {
					on ??= await store.get({}, BACKGROUND_CONTEXT);
					const tell = (value: boolean) =>
						observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, ctx);
					told.add(tell);
					return { value: on, detach: () => told.delete(tell) };
				}),
				set: async (args, ctx) => {
					await store.set(args, ctx);
					on = args.on;
					for (const tell of told) tell(args.on);
					return null;
				},
			};
		},
		{ admit: admitOwner },
	);
	host.serve(
		GuardFeed,
		(_params, _principal, _admitted, self) => {
			const store = self.get(SettingsStore, {});
			const device = self.get(OneThing, { kind: ThisDevice.name });
			return {
				coverage: async ({ machine, folder, known }, ctx) => {
					on ??= await store.get({}, ctx);
					if (!on || device.thing.value !== machine) return { kind: "none" };
					const covered = await coveredIn(folder);
					if (covered === undefined) return { kind: "none" };
					return covered.version === known ? { kind: "same" } : covered;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("gortex: a session's worker only"),
				),
		},
	);
}
