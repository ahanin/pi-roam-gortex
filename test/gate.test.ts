// Gortex first, on a real server with a real session worker and a model played by the test: in a folder Gortex indexes a plain read is
// refused until Gortex was tried for it; with the switch off, or in a folder it doesn't index, it goes through at once.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { GuardSwitch } from "../guard-contract.ts";
import { demoGortex } from "./demo.ts";
import { pluginCopy } from "./plugin-copy.ts";

const { HOME, PATH } = process.env;
let home: string;
let folder: string;
let plugin: { readonly path: string; remove(): void };
let t: TestServer;
let owner: PagePerson;
/** A project in the folder Gortex indexes, and one in another. */
let indexed: WorkspaceId;
let other: WorkspaceId;

before(async () => {
	home = realpathSync(mkdtempSync(join(tmpdir(), "pi-gortex-gate-")));
	demoGortex(home, Date.now());
	folder = join(home, "code", "notes");
	const apart = join(home, "code", "apart");
	for (const each of [folder, apart]) {
		mkdirSync(each, { recursive: true });
		writeFileSync(join(each, "notes.md"), "the words of the file\n");
	}
	writeFileSync(join(home, "tracked"), folder);
	process.env.HOME = home;
	process.env.PATH = [join(home, ".local", "bin"), PATH].join(delimiter);
	plugin = pluginCopy();
	t = await testServer({ plugins: [plugin.path, TEST_MODEL_PROVIDER] }, context);
	const config = join(home, ".config", "pi");
	mkdirSync(config, { recursive: true });
	const server = { command: process.execPath, args: [fileURLToPath(new URL("./fake-mcp.ts", import.meta.url))] };
	writeFileSync(join(config, "mcp.json"), JSON.stringify({ mcpServers: { gortex: server } }));
	owner = await machineOwner(t, context);
	const projectIn = (name: string, path: string) =>
		t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const by = { kind: "person", person: owner.person } as const;
			const pi = await things.pi({}, ctx);
			const input = { folder: ids.folder(path) };
			return (await makeWorkspace(things, Project, { workspace: pi, name, input, by }, ctx)).workspace;
		}, context);
	indexed = await projectIn("Notes", folder);
	other = await projectIn("Apart", apart);
});
after(async () => {
	await t?.close(context);
	process.env.HOME = HOME;
	process.env.PATH = PATH;
	plugin?.remove();
	rmSync(home, { recursive: true, force: true });
});

const READ = callAnswer("read", { path: "notes.md" });

it("reads as ever in a folder Gortex doesn't index", async () => {
	const [read] = await answersOf(other, [READ, "Done."]);
	assert.match(read!, /the words of the file/);
});

it("refuses a plain read of what Gortex indexes, a script's too, until Gortex was tried for it", async () => {
	const file = join(folder, "notes.md");
	const [, refused, inScript, tried, read, listed] = await answersOf(indexed, [
		// The model answers at once; the session's MCP server takes a moment to start.
		callAnswer("bash", { command: "sleep 4" }),
		READ,
		callAnswer("codemode", {
			code: `return await tools.bash({ command: "cat notes.md" }).catch((e) => "threw " + e)`,
		}),
		callAnswer("codemode", {
			code: `const r = await tools.mcp__gortex__read({ operation: "file", target: { file: ${JSON.stringify(file)} } }); return r.content[0].text`,
		}),
		READ,
		callAnswer("bash", { command: "ls" }),
		"Done.",
	]);
	assert.match(refused!, /read through Gortex.*Nothing of it ran.*mcp__gortex__read/s);
	assert.doesNotMatch(refused!, /the words/);
	assert.match(inScript!, /read through Gortex/);
	assert.doesNotMatch(inScript!, /the words/);
	assert.match(tried!, /gortex read/);
	assert.match(read!, /the words of the file/);
	assert.match(listed!, /notes\.md/);
});

it("reads as ever once the owner turned it off", async () => {
	await asOwner(async (ctx) => (await ctx.get(GuardSwitch, {})).set({ on: false }, ctx));
	const [read] = await answersOf(indexed, [READ, "Done."]);
	assert.match(read!, /the words of the file/);
});

/** What the tool calls of a new session in `project` answered, its model saying `script`. */
async function answersOf(project: WorkspaceId, script: readonly string[]): Promise<string[]> {
	const provider = await testModelProvider(t, { workspace: project, by: owner, script }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const session = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: project, name: "Errands", input: { model }, by },
			ctx,
		);
		return sessionOf(made.workspace);
	}, context);
	return asOwner(async (ctx) => {
		const main = await mainOf(session, ctx);
		await withTicks(main, "send")!.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
		const read = withTicks(main, "read")!;
		const view = (await until(
			read.view,
			(now) => JSON.stringify((now as ConversationView | null)?.entries ?? []).includes("Done."),
			within("the answer", ctx),
		)) as ConversationView;
		return view.entries.flatMap((entry) =>
			entry.kind === "pi.tool-result" ? [JSON.stringify(entry.model?.[0]?.content)] : [],
		);
	});
}

async function asOwner<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(owner, context)).root(fn, context);
}

async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}
