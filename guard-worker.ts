// "Gortex first" at the agents: a gate before `read` and `bash`, called by the model or by its scripts, and the rule in the prompt
// of those it holds for. Whatever goes wrong here, the call goes through.
import {
	type Context,
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
	type Reference,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	defineExtension,
	hook,
	section,
	ToolTask,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness, shownText } from "@earendil-works/pi-roam/v1/worker/harness";
import { type Covered, canUse, Guard, isGortex, type Reach, readsOf, rule } from "./guard.ts";
import { GuardFeed } from "./guard-contract.ts";
import { gortexPlugin } from "./plugin.ts";

const FRESH_MS = 10_000;
/** A call isn't held up for longer than this. */
const WAIT_MS = 3_000;
const SECTION = "gortex";

/** What is known of a folder: covered, not (`null`), or nothing yet (`undefined`). */
type Known = Covered | null | undefined;

const names = (tools: readonly { readonly name: string }[]) => new Set(tools.map(({ name }) => name));

export function guardAgents(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, gortexPlugin.id("guard"), (self) => {
		const runtime = self.registry(WorkerRuntime);
		const harness = self.registry(SessionHarness);
		const guard = new Guard();
		const folders = new Map<
			string,
			{ at: number; version: string; covered: Covered | null; asked?: Promise<Known> }
		>();
		let feed: Reference<typeof GuardFeed> | undefined;

		const ask = async (machine: string, folder: string, context: Context): Promise<Known> => {
			const key = `${machine}\n${folder}`;
			const had = folders.get(key);
			if (had !== undefined && Date.now() - had.at < FRESH_MS) return had.covered;
			if (had?.asked !== undefined) return had.asked;
			if (feed === undefined) return had?.covered;
			const asked = feed.coverage({ machine, folder, known: had?.version ?? "" }, context).then(
				(answer): Known => {
					const covered =
						answer.kind === "same"
							? (had?.covered ?? null)
							: answer.kind === "covered"
								? { root: answer.root, files: new Set(answer.files) }
								: null;
					const version =
						answer.kind === "covered" ? answer.version : answer.kind === "same" ? (had?.version ?? "") : "";
					folders.set(key, { at: Date.now(), version, covered });
					return covered;
				},
				(): Known => {
					if (had !== undefined) delete had.asked;
					return had?.covered;
				},
			);
			if (had !== undefined) had.asked = asked;
			return asked;
		};

		/** What Gortex indexes where `conversation` works, and that folder; within the time a call may wait. */
		const covering = async (conversation: ConversationId, context: Context) => {
			const location = await harness.value?.location(conversationKey(conversation), context);
			if (location === undefined) return { folder: "", covered: null };
			let timer: ReturnType<typeof setTimeout> | undefined;
			const late = new Promise<undefined>((resolve) => {
				timer = setTimeout(resolve, WAIT_MS, undefined);
			});
			const covered = await Promise.race([ask(location.machine, location.folder, context), late]);
			clearTimeout(timer);
			return { folder: location.folder, covered };
		};

		self.contribute(HarnessPlugins, [
			defineExtension({
				name: gortexPlugin.id("guard"),
				sections: [
					section(SECTION, async ({ agent, conversationId, shown }, context) => {
						const reach: Reach = { own: names(agent.tools), scripts: names(agent.callable) };
						if (!canUse(reach)) return undefined;
						const known = await covering(conversationId, context).catch(() => undefined);
						// Not known yet: what it showed stays, or the whole prompt would be sent anew.
						if (known === undefined || known.covered === undefined) return shownText(shown, SECTION);
						return known.covered === null ? undefined : rule(known.covered.root, reach);
					}),
				],
				hooks: [
					hook(ToolTask, {
						beforeTool: async (call, api, context) => {
							if (call.name !== "read" && call.name !== "bash") return undefined;
							try {
								const { folder, covered } = await covering(api.conversationId, context);
								if (!covered) return undefined;
								const reads = readsOf(call.name, call.arguments, folder);
								if (reads.length === 0) return undefined;
								const agent = await api.agent(context);
								const reach = { own: names(agent.tools), scripts: names(agent.callable) };
								const why = guard.refusal(String(api.conversationId), reads, covered, reach, Date.now());
								return why === undefined ? undefined : { block: why };
							} catch {
								context.abortSignal?.throwIfAborted();
								return undefined;
							}
						},
						afterTool: (call, result, api) => {
							if (isGortex(call.name))
								guard.called(
									String(api.conversationId),
									call.name,
									call.arguments,
									result.isError === true,
									Date.now(),
								);
							return undefined;
						},
					}),
				],
			}),
		]);
		self.onLive(async (ctx) => {
			feed = runtime.value.host.hold(GuardFeed, {}, ctx);
			const held = feed;
			await new Promise<void>((resolve) => {
				if (ctx.abortSignal?.aborted) return resolve();
				ctx.abortSignal?.addEventListener("abort", () => resolve(), { once: true });
			});
			feed = undefined;
			held.release();
		});
	});
}
