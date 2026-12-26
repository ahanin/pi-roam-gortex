// The plugin on the server: `Overview`, one watcher of Gortex for every page, followed for as long as a page holds it; and
// `CallFeed`, by which the sessions' workers tell it which agent on which model made a call.
import { homedir } from "node:os";
import { join } from "node:path";
import {
	allow,
	BACKGROUND_CONTEXT,
	constant,
	defineFacet,
	deny,
	type FollowObserver,
	type PiRoamPrincipal,
	type Self,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { CallStore, serveCalls } from "./call-store.ts";
import { type Now, Overview, type Periods, SessionSavings } from "./contract.ts";
import { CallFeed } from "./feed.ts";
import { serveFolderLinks } from "./folder-link.ts";
import { FoldersStore, serveFolders } from "./folders.ts";
import { serveGuard } from "./guard-server.ts";
import { type Kept, Watcher } from "./watcher.ts";

export default defineFacet((host) => {
	const watcher = new Watcher(join(homedir(), ".gortex", "sidecar.sqlite"));
	serveFolders(host);
	serveCalls(host);
	serveFolderLinks(host);
	serveGuard(host);
	const keptBy = (self: Pick<Self, "get">): Kept => {
		const folders = self.get(FoldersStore, {});
		const calls = self.get(CallStore, {});
		return {
			folders: () => folders.load({}, BACKGROUND_CONTEXT),
			keepFolders: (rows) => folders.keep({ rows: [...rows] }, BACKGROUND_CONTEXT),
			calls: () => calls.load({}, BACKGROUND_CONTEXT),
		};
	};
	host.serve(
		Overview,
		(_params, _principal, _admitted, self) => {
			const kept = keptBy(self);
			return {
				now: self.follow(async (observer: FollowObserver<Now>, ctx) => {
					const detach = watcher.watch(
						(value) => observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, ctx),
						kept,
					);
					return { value: watcher.now, detach };
				}),
			};
		},
		{ admit: admitOwner },
	);
	host.serve(
		SessionSavings,
		({ session }, _principal, _admitted, self) => {
			const kept = keptBy(self);
			return {
				periods: self.follow(async (observer: FollowObserver<Periods | null>, ctx) => {
					let { savings } = watcher.now;
					const detach = watcher.watch((now) => {
						// The daemon's news change nothing here.
						if (now.savings === savings) return;
						savings = now.savings;
						const value = watcher.periodsOf(session);
						observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, ctx);
					}, kept);
					return { value: watcher.periodsOf(session), detach };
				}),
			};
		},
		{ admit: admitOwner },
	);
	host.serve(
		CallFeed,
		(_params, _principal, { session }, self) => {
			const store = self.get(CallStore, {});
			return {
				through: async (_args, ctx) =>
					(await store.conversations({ session }, ctx)).map(({ conversation, through }) => ({
						conversation: conversation as ConversationKey,
						through,
					})),
				report: async (report, ctx) => {
					const known = await store.report({ session, report }, ctx);
					const { conversation, calls } = report;
					watcher.heard(
						known,
						calls.map((call) => ({ session, conversation, ...call })),
					);
					return null;
				},
			};
		},
		{ admit: workerOnly },
	);
});

function workerOnly(_params: object, principal: PiRoamPrincipal) {
	return constant(
		principal.kind === "worker" ? allow({ session: principal.session }) : deny("gortex: a session's worker only"),
	);
}
