// `FolderLink` on the server: looks at a folder while a page holds it, and does one thing to it at a time. What was begun goes on
// when the page leaves.
import { setTimeout as delay } from "node:timers/promises";
import { type FacetHost, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { admitOwner, OneThing } from "@earendil-works/pi-roam/v1/server";
import { FolderLink, type FolderNow } from "./contract.ts";
import { connect, disconnect, lookAt, run } from "./folder.ts";
import { findGortex } from "./gortex.ts";
import { messages } from "./messages.ts";

const LOOK_MS = 20_000;

type Doing = Pick<FolderNow, "busy" | "failed">;

export function serveFolderLinks(host: FacetHost<PiRoamPrincipal>): void {
	/** What is done to each folder, for every page: it outlives the object that began it. */
	const doing = new Map<string, Doing>();
	const told = new Set<() => void>();
	host.serve(
		FolderLink,
		({ machine, folder }, _principal, _admitted, self) => {
			const device = self.get(OneThing, { kind: ThisDevice.name });
			const now = self.writable<FolderNow>({ state: { kind: "looking" }, busy: null, failed: null });
			const here = () => device.thing.value === machine;
			const show = () => {
				const { busy, failed } = doing.get(folder) ?? { busy: null, failed: null };
				now.set({ ...now.value, busy, failed });
			};
			const look = async () => {
				const state = here() ? await lookAt(findGortex(), folder, run) : ({ kind: "elsewhere" } as const);
				if (JSON.stringify(state) !== JSON.stringify(now.value.state)) now.set({ ...now.value, state });
			};
			const begin = (busy: "connect" | "disconnect", act: (gortex: string) => Promise<string | null>) => {
				const gortex = findGortex();
				if (gortex === undefined || !here())
					throw invalid("args", "gortex: not here", { message: messages.message("stateMissing") });
				if (doing.get(folder)?.busy) return;
				const set = (next: Doing) => {
					doing.set(folder, next);
					for (const tell of told) tell();
				};
				set({ busy, failed: null });
				void act(gortex)
					.catch((error: unknown) => String(error).slice(0, 500))
					.then((failed) => set({ busy: null, failed }));
			};
			self.onLive(async (ctx) => {
				let wake = Promise.withResolvers<void>();
				const tell = () => {
					// Looks before it says it is done, so no page shows what was before.
					if (doing.get(folder)?.busy) show();
					wake.resolve();
				};
				told.add(tell);
				try {
					while (!ctx.abortSignal?.aborted) {
						wake = Promise.withResolvers();
						await look();
						if (ctx.abortSignal?.aborted) return;
						show();
						const pause = new AbortController();
						const left = () => pause.abort();
						ctx.abortSignal?.addEventListener("abort", left, { once: true });
						await Promise.race([
							wake.promise,
							delay(LOOK_MS, undefined, { signal: pause.signal }).catch(() => {}),
						]);
						ctx.abortSignal?.removeEventListener("abort", left);
						pause.abort();
					}
				} finally {
					told.delete(tell);
				}
			});
			return {
				now: self.derive([now], ([value]) => value),
				connect: async () => {
					begin("connect", (gortex) => connect(gortex, folder, run));
					return null;
				},
				disconnect: async ({ root }) => {
					begin("disconnect", (gortex) => disconnect(gortex, folder, root, run));
					return null;
				},
			};
		},
		{ admit: admitOwner },
	);
}
