// The plugin on a session's worker: reads the session's own transcripts for calls of Gortex, once from the start and then as
// entries are added, and tells the server when each ran and on which model. Nothing of what was said leaves but the start of
// a conversation's first message, by which people know it.
import { setTimeout as delay } from "node:timers/promises";
import {
	awaitWithContext,
	type Context,
	contribute,
	defineFacet,
	type Reference,
	reportError,
} from "@earendil-works/pi-roam/v1";
import { conversationKey, INPUT_ENTRY, saidParts } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	type ConversationRecord,
	type Cursor,
	type EntryId,
	type EntryRecord,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	type KnownSettings,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { type Call, CallReader } from "./calls.ts";
import { CallFeed, REPORT_MAX, TEXT_MAX } from "./feed.ts";
import { guardAgents } from "./guard-worker.ts";
import { gortexPlugin } from "./plugin.ts";

/** Entries come in bursts: they are read together. */
const GATHER_MS = 1_000;
const RETRY_MS = 15_000;
/** Durable makes whole records, images included, so few at a time. */
const READ_SIZE = 32;

/** How far a conversation was read, and what was told of it. */
type Progress = { through: number; readonly reader: CallReader; told: string | undefined };

export default defineFacet((host) => {
	guardAgents(host);
	contribute(host, gortexPlugin.id("calls"), (self) => {
		const runtime = self.registry(WorkerRuntime);
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const busy = self.writable(0);
		self.contribute(WorkerBusy, busy);
		self.onLive(async (ctx) => {
			const feed = runtime.value.host.hold(CallFeed, {}, ctx);
			let wake = Promise.withResolvers<void>();
			let observed: OpenHarness | undefined;
			let observation: { detach(): void } | undefined;
			/** The conversations with something new; all of them at first and after a change of settings. */
			let dirty = new Set<ConversationId>();
			let all = true;
			const again = () => {
				all = true;
				wake.resolve();
			};
			const observe = () => {
				if (harness.value === observed) return;
				observation?.detach();
				observed = harness.value;
				observation = observed?.durable.observeCommits({
					advance: ({ changes }) => {
						for (const change of changes) {
							if (change.type !== "entry") continue;
							dirty.add(change.value.conversationId);
							wake.resolve();
						}
					},
					end: () => {},
				});
				again();
			};
			const opened = await harness.watch(ctx);
			const chosen = await settings.watch(ctx);
			opened.start(async () => observe());
			chosen.start(async () => again());
			observe();
			let progress: Map<string, Progress> | undefined;
			try {
				for (;;) {
					await awaitWithContext(wake.promise, ctx);
					await delay(GATHER_MS, undefined, { signal: ctx.abortSignal });
					wake = Promise.withResolvers();
					const open = harness.value;
					const config = settings.value;
					if (open === undefined || open.closing || !config?.known || config.ended) continue;
					const some = all ? undefined : dirty;
					dirty = new Set();
					all = false;
					busy.set(1);
					try {
						progress ??= new Map(
							(await feed.through({}, ctx)).map(({ conversation, through }) => [conversation, begin(through)]),
						);
						await tellAll(feed, open, config, progress, some, ctx);
					} catch (error) {
						if (ctx.abortSignal?.aborted) return;
						// Whatever it was, what wasn't told is read again.
						reportError("gortex: reading a transcript failed", error, ctx);
						setTimeout(again, RETRY_MS).unref();
					} finally {
						if (!ctx.abortSignal?.aborted) busy.set(0);
					}
				}
			} catch (error) {
				if (!ctx.abortSignal?.aborted) throw error;
			} finally {
				observation?.detach();
				feed.release();
				await Promise.allSettled([opened.stop(), chosen.stop()]);
			}
		});
	});
});

const begin = (through: number): Progress => ({ through, reader: new CallReader(), told: undefined });

/** Tells of the conversations `some` (all of them: `undefined`). */
async function tellAll(
	feed: Reference<typeof CallFeed>,
	open: OpenHarness,
	config: KnownSettings,
	progress: Map<string, Progress>,
	some: ReadonlySet<ConversationId> | undefined,
	context: Context,
): Promise<void> {
	let cursor: Cursor | undefined;
	do {
		const page = await open.durable.commit((tx) => tx.scanConversations({}, 200, cursor), context);
		for (const record of page.items)
			if (some === undefined || some.has(record.id)) await tell(feed, open, config, progress, record, context);
		cursor = page.next;
	} while (cursor !== undefined);
}

async function tell(
	feed: Reference<typeof CallFeed>,
	open: OpenHarness,
	config: KnownSettings,
	progress: Map<string, Progress>,
	record: ConversationRecord,
	context: Context,
): Promise<void> {
	const conversation = conversationKey(record.id);
	const transcript = await open.durable.conversation(record.id, context);
	if (transcript === undefined) return;
	const at = progress.get(conversation) ?? begin(0);
	progress.set(conversation, at);
	const choices = config.conversations.get(conversation);
	const facts = {
		conversation,
		main: conversation === config.main,
		name: (choices?.name ?? "").slice(0, TEXT_MAX),
		folder: (await open.location(conversation, context))?.folder ?? "",
	};
	// A fork's transcript begins with its parent's, whose calls are the parent's.
	const start = record.parent?.at ?? 0;
	let about: string | null = null;
	let calls: Call[] = [];
	/** The last reply read: the calls after it need its model, so a later worker reads on from it. */
	let reply = at.through;
	let through = Math.max(at.through, start);
	const report = async () => {
		const told = JSON.stringify(facts);
		if (calls.length === 0 && about === null && told === at.told) return;
		await feed.report({ ...facts, about, through: reply, calls }, context);
		at.told = told;
		about = null;
		calls = [];
	};
	// The entry read last is read again after a restart, for its model alone.
	let next = at.told === undefined && at.through > start ? at.through : through + 1;
	for (;;) {
		const page = await transcript.entries(
			{ minEntryId: next as EntryId, order: "ascending" },
			READ_SIZE,
			undefined,
			context,
		);
		for (const entry of page.items) {
			if (reply === 0 && about === null) about = openingOf(entry);
			for (const message of entry.model ?? []) {
				const call = at.reader.read(entry.id, message);
				if (call !== undefined) calls.push(call);
				if (message.role === "assistant") reply = entry.id;
			}
			through = entry.id;
			if (calls.length >= REPORT_MAX) await report();
		}
		if (page.items.length < READ_SIZE) break;
		next = through + 1;
	}
	await report();
	at.through = through;
}

/** The start of what a person or an agent asked in `entry`, in one line; `null` for any other entry. */
function openingOf(entry: EntryRecord): string | null {
	const message = entry.model?.[0];
	if (message?.role !== "user") return null;
	const content =
		typeof message.content === "string"
			? message.content
			: (entry.kind === INPUT_ENTRY ? saidParts(message.content, entry) : message.content)
					.flatMap((part) => (part.type === "text" ? [part.text] : []))
					.join(" ");
	const line = content.replace(/\s+/g, " ").trim();
	return line === "" ? null : line.length > TEXT_MAX ? `${line.slice(0, TEXT_MAX - 1)}…` : line;
}
