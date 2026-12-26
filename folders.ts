// Which folder each connection worked in, kept for the sessions that ended. Server code of this plugin only: it checks
// nobody.
import {
	arr,
	type FacetHost,
	method,
	obj,
	type PiRoamPrincipal,
	query,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { gortexPlugin } from "./plugin.ts";

const Row = obj({ connection: str(), folder: str() });

/** The most connections remembered at a start. */
const ROWS_MAX = 5_000;

export const FoldersStore = gortexPlugin.local("folders-store", {
	version: 1,
	params: {},
	members: {
		load: method(obj({}), arr(Row)),
		keep: method(obj({ rows: arr(Row) })),
	},
});

const Rows = gortexPlugin.table("folders", {
	version: 1,
	columns: { connection: str(), folder: str() },
	key: ["connection"],
});

export function serveFolders(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(FoldersStore, (_params, self) => {
		const rows = self.table(Rows);
		return {
			load: (_args, ctx) =>
				self.tx(async (tx) => {
					const all: Static<typeof Row>[] = [];
					for await (const row of tx.rows(rows, query(Rows))) {
						all.push(row);
						if (all.length === ROWS_MAX) break;
					}
					return all;
				}, ctx),
			keep: ({ rows: learned }, ctx) =>
				self.tx((tx) => {
					for (const row of learned) tx.put(rows, row);
					return null;
				}, ctx),
		};
	});
}
