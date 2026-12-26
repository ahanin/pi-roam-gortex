// Reading the ledger, over a ledger as Gortex writes it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, it } from "node:test";
import { connectionOf, Ledger } from "../ledger.ts";

const NOW = new Date(2026, 11, 26, 12, 0, 0).getTime();
const HOUR = 3_600_000;
let folder: string;
let path: string;
let db: DatabaseSync;
let ledger: Ledger;
beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), "pi-gortex-"));
	path = join(folder, "sidecar.sqlite");
	db = new DatabaseSync(path);
	db.exec(`create table savings_events (id integer primary key autoincrement, ts integer not null, session_id text not null,
		repo text not null, tool text not null, returned integer not null, saved integer not null)`);
	ledger = new Ledger(path);
});
afterEach(() => {
	ledger.close();
	db.close();
	rmSync(folder, { recursive: true, force: true });
});

function call(ago: number, session: string, tool: string, returned: number, saved: number) {
	db.prepare("insert into savings_events (ts, session_id, repo, tool, returned, saved) values (?, ?, ?, ?, ?, ?)").run(
		BigInt(NOW - ago) * 1_000_000n + 123n,
		session,
		"shop",
		tool,
		returned,
		saved,
	);
}

it("names a connection as the daemon does", () => {
	assert.equal(connectionOf("0123456789abcdef0123456789abcdef"), "3eb1bd4399");
});

it("reads what was added, and all of it anew after a wipe", () => {
	call(HOUR, "a", "read_file", 10, 90);
	const first = ledger.read()!;
	assert.deepEqual(first, [
		{ time: NOW - HOUR, connection: connectionOf("a"), repo: "shop", tool: "read_file", saved: 90, sent: 10 },
	]);
	assert.equal(ledger.read(), first, "nothing new: the same array");
	call(0, "b", "search_text", 1, 2);
	assert.deepEqual(
		ledger.read()!.map(({ saved }) => saved),
		[90, 2],
	);
	db.exec("delete from savings_events where id = 1");
	assert.deepEqual(
		ledger.read()!.map(({ saved }) => saved),
		[2],
	);
	db.exec("delete from savings_events");
	assert.deepEqual(ledger.read(), []);
	assert.equal(new Ledger(join(folder, "none.sqlite")).read(), undefined);
});
