// The pane in a real browser on a real server, over a Gortex of the test's own (`demo.ts`). Runs with
// PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BROWSER_SKIP, DESKTOP, ids, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationId } from "@earendil-works/pi-roam/v1/worker";
import { CallStore } from "../call-store.ts";
import { demoGortex } from "./demo.ts";
import { pluginCopy } from "./plugin-copy.ts";

/** The README's pictures are made anew here, when asked for. */
const shots = process.env.GORTEX_SHOTS;

const { HOME, PATH } = process.env;
let plugin: { readonly path: string; remove(): void };
let home: string;
let page: OpenedPage | undefined;
before(() => {
	home = realpathSync(mkdtempSync(join(tmpdir(), "pi-gortex-home-")));
	plugin = pluginCopy();
	// Both, so that nothing here can reach the machine's own Gortex.
	process.env.HOME = home;
	process.env.PATH = [join(home, ".local", "bin"), PATH].join(delimiter);
});
after(async () => {
	await page?.close(context);
	process.env.HOME = HOME;
	process.env.PATH = PATH;
	rmSync(home, { recursive: true, force: true });
	plugin.remove();
});

it("shows what Gortex saved, and connects a folder to it", { skip: BROWSER_SKIP, timeout: 120_000 }, async () => {
	const agents = demoGortex(home, Date.now());
	for (const { path } of agents) mkdirSync(path, { recursive: true });
	page = await openPage({ plugins: [plugin.path], as: owner, viewport: DESKTOP }, context);
	const { browser, server } = page;
	const by = { kind: "person", person: page.as.person } as const;
	const { path, session } = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const project = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "Shop", input: { folder: ids.folder(agents[0]!.path) }, by },
			ctx,
		);
		// As the sessions' workers would tell.
		const store = await ctx.get(CallStore, {});
		const sessions = new Map<string, string>();
		for (const [at, agent] of agents.entries()) {
			const made =
				sessions.get(agent.session) ??
				(
					await makeWorkspace(
						things,
						SessionWorkspace,
						{ workspace: project.workspace, name: agent.session, input: {}, by },
						ctx,
					)
				).workspace;
			sessions.set(agent.session, made);
			const { name, about, path: folder, ledgerCalls } = agent;
			const conversation = conversationKey((at + 1) as ConversationId);
			const facts = { conversation, main: name === "", name, about, folder, through: 1 };
			await store.report({ session: made, report: { ...facts, calls: [...ledgerCalls] } }, ctx);
		}
		const session = sessions.get("Checkout")!;
		return {
			path: `/w/${pi}/${project.workspace}/${session}/-/~side/ahanin.gortex.overview?app=pi.coding.app`,
			session,
		};
	}, context);
	const has = (selector: string) => `document.querySelector(${JSON.stringify(selector)}) !== null`;
	const count = (selector: string) => `document.querySelectorAll(${JSON.stringify(selector)}).length`;
	/** The first element's picture, at twice its size. */
	const picture = async (name: string, clip: { x: number; y: number; width: number; height: number }) => {
		if (shots === undefined) return;
		await new Promise((resolve) => setTimeout(resolve, 500));
		const { data } = (await browser.call("Page.captureScreenshot", { clip: { ...clip, scale: 2 } })) as {
			data: string;
		};
		writeFileSync(join(shots, name), Buffer.from(data, "base64"));
	};

	await page.open(path);
	await browser.settled("[data-gortex-state=running]");
	await browser.click("[data-gortex-period=all]");
	await browser.settled("[data-gortex-total]");
	assert.match(await browser.text("[data-gortex-total]"), /M tokens saved/);
	await browser.click("[data-gortex-unit=money]");
	assert.match(await browser.text("[data-gortex-total]"), /^\s*\$[\d,.]+ saved/);

	// All sessions: each agent by its name, the session's own a link to it.
	await browser.wait(`${count("[data-gortex-agent]")} === 6`);
	const main = "[data-gortex-agent][data-here] a[data-gortex-open]";
	await browser.wait(
		`[...document.querySelectorAll(${JSON.stringify(main)})].some((e) => e.textContent === "Checkout")`,
	);
	assert.match(
		await browser.evaluate<string>(`document.querySelector(${JSON.stringify(main)}).getAttribute("href")`),
		new RegExp(session),
	);
	await browser.wait(has('[data-gortex-share="gpt-6.2-astra"]'));
	// The most first in what is shown: Opus saved fewer tokens than Sonnet, worth more.
	const models = await browser.evaluate<string[]>(
		`[...document.querySelectorAll("[data-gortex-share]")].map((e) => e.dataset.gortexShare)`,
	);
	assert.deepEqual(models, ["gpt-6.2-astra", "claude-opus-5-6", "claude-sonnet-5-6"]);
	const cart = '[data-gortex-agent$=" 2"] [data-gortex-open]';
	const { x, y, width, height } = await browser.box(cart);
	for (const by of [0, 2])
		await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + width / 2 + by, y: y + height / 2 });
	await browser.settled("[data-gortex-about]");
	assert.match(await browser.text("[data-gortex-about]"), /impl-cart.*Checkout.*Keep the cart.*gpt-6\.2-astra/s);
	await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 500, y: 300 });
	await browser.wait(`!(${has("[data-gortex-about]")})`);

	// By tool call, then the session alone: without the other session's agent.
	await browser.click("[data-gortex-breakdown=tools]");
	await browser.wait(has('[data-gortex-share="read_file"]'));
	await browser.wait(`!(${has('[data-gortex-share="gpt-6.2-astra"]')})`);
	await browser.click("[data-gortex-breakdown=models]");
	await browser.click("[data-gortex-scope=session]");
	await browser.wait(`${count("[data-gortex-agent]")} === 5`);
	await browser.settled("[data-gortex-chip]");

	// The sidebar's block, by itself between the session and all; its press shows the figures in full.
	await browser.settled("[data-gortex-block=session] [data-gortex-meters]");
	const own = await browser.text("[data-gortex-meters]");
	assert.match(own, /Saved\$.*Sent.*Rate/s);
	await browser.click("[data-gortex-block-scope=all]");
	await browser.settled("[data-gortex-block=all]");
	assert.notEqual(await browser.text("[data-gortex-meters]"), own);
	await browser.click("[data-gortex-block-scope=session]");

	// Neither the pane nor the block has it connected; the pane's press does, for both, and lets it go after asking.
	await browser.settled("[data-gortex-block] [data-gortex-link=apart] [data-gortex-connect]");
	const linked = "[data-gortex-pane] [data-gortex-link]";
	assert.match(await browser.text(linked), /^Not indexed$/);
	const [status, link] = [await browser.box("[data-gortex-state]"), await browser.box(linked)];
	assert.ok(link.y === status.y && link.x >= status.x + status.width, "beside the engine's state");
	await browser.click("[data-gortex-pane] [data-gortex-connect]");
	await browser.settled("[data-gortex-pane] [data-gortex-link=connected] [data-gortex-disconnect]");
	assert.match(await browser.text(linked), /^Indexed$/);
	await browser.wait(`!(${has("[data-gortex-block] [data-gortex-link]")})`);

	// The engine lists the repository and its worktrees, the session's own place marked.
	await browser.wait(`${count("[data-gortex-worktree]")} === 3`);
	assert.match(await browser.text('[data-gortex-worktree$="/shop-cart"]'), /shop-cart on cart.*415 files, ready/s);
	assert.match(await browser.text('[data-gortex-worktree$="/shop-search"]'), /shop-search on search.*getting ready/s);
	await browser.wait(`[...document.querySelectorAll("[title$='/code/shop'][data-here]")].length === 1`);
	if (shots !== undefined) {
		await browser.evaluate(`document.querySelector("[data-gortex-worktree]").scrollIntoView({ block: "center" })`);
		await picture("worktrees.png", { x: 640, y: 41, width: 640, height: 827 });
		await browser.evaluate(`document.querySelector("[data-gortex-pane]").scrollTo(0, 0)`);
	}

	// Connected, its repository can be chosen in both: every session's agents there, less than all of them did.
	await browser.settled("[data-gortex-scope=repository]:not([data-disabled]):not(:disabled)");
	await browser.click("[data-gortex-block-scope=repository]");
	await browser.settled("[data-gortex-block=repository] [data-gortex-meters]");
	await browser.click("[data-gortex-unit=tokens]");
	const totals: string[] = [];
	for (const scope of ["session", "repository", "all"]) {
		await browser.click(`[data-gortex-scope=${scope}]`);
		await browser.wait(`${count("[data-gortex-agent]")} === ${scope === "session" ? 5 : 6}`);
		totals.push(await browser.text("[data-gortex-total]"));
	}
	assert.equal(new Set(totals).size, 3, totals.join());
	await browser.click("[data-gortex-unit=money]");
	await browser.click("[data-gortex-block-scope=session]");
	const pane = await browser.box("[data-gortex-pane]");
	await picture("pane.png", { x: pane.x - 16, y: 41, width: 1280 - pane.x + 16, height: 827 });
	await browser.click("[data-gortex-meters]");
	await browser.settled("[data-gortex-details] [data-gortex-open-pane]");
	assert.match(
		await browser.text("[data-gortex-details]"),
		/This session, today.*Tokens saved.*Money saved.*gpt-6\.2-astra/s,
	);
	const [block, details] = [await browser.box("[data-gortex-block]"), await browser.box("[data-gortex-details]")];
	const top = details.y - 16;
	await picture("sidebar.png", {
		x: 0,
		y: top,
		width: details.x + details.width + 8,
		height: Math.max(block.y + block.height, details.y + details.height) + 4 - top,
	});
	await browser.escape();

	await browser.click("[data-gortex-disconnect]");
	await browser.settled("[data-gortex-disconnect-ask]");
	await browser.wait(`[...document.querySelectorAll("button")].some((e) => e.textContent === "Cancel")`);
	assert.match(await browser.text(linked), /^Indexed$/, "not before the person agreed");
	await browser.evaluate(
		`[...document.querySelectorAll("button")].findLast((e) => e.textContent === "Stop indexing").setAttribute("data-agree", "")`,
	);
	await browser.click("[data-agree]");
	await browser.settled("[data-gortex-pane] [data-gortex-link=apart]");

	// The owner's switch: whether agents have to use Gortex first.
	await browser.click("[data-gortex-guard=on]");
	await browser.settled("[data-gortex-guard=off]");
	await browser.click("[data-gortex-guard=off]");
	await browser.settled("[data-gortex-guard=on]");

	// Folded, put away and back.
	await browser.click("[data-gortex-fold]");
	await browser.wait(`!(${has("[data-gortex-meters]")})`);
	assert.match(await browser.text("[data-gortex-fold]"), /\$.*%/);
	await browser.click("[data-gortex-sidebar-switch]");
	await browser.wait(`!(${has("[data-gortex-block]")})`);
	await browser.click("[data-gortex-sidebar-switch]");
	await browser.settled("[data-gortex-block]");

	// Where the page shows no session there is only all of them.
	await page.open(`${path.slice(0, path.indexOf(`/${session}`))}/-?app=pi.coding.app`);
	await browser.wait(has("[data-gortex-block=all] [data-gortex-block-scope=repository]:disabled"));
});
