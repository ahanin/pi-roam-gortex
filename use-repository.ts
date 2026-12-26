// The repository the session on the page works in, by its folder, and whose savings show for what the person chose.
import type { FolderPath, SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { Scope } from "./choices.ts";
import { RepositorySavings, type RepositoryState } from "./contract.ts";
import { messages } from "./messages.ts";

const REPOSITORY = ["repository"] as const;
const LOOKING: RepositoryState = { kind: "looking" };
const NONE: RepositoryState = { kind: "none" };

/** Where no session shows. */
export const NO_REPOSITORY: InRepository = { at: undefined, repository: NONE, hint: undefined };

export type InRepository = {
	readonly at: { readonly machine: MachineId; readonly folder: FolderPath } | undefined;
	readonly repository: RepositoryState;
	readonly hint: string | undefined;
};

/** `at`: what `RepositorySavings` is held by; `undefined` where the session's folder isn't known. */
export function useRepository(session: SessionId, conversation?: ConversationKey): InRepository {
	const { t } = useMessages(messages);
	const where = useConversationLocation(session, conversation);
	const chosen = where.kind === "ready" ? where.chosen : undefined;
	const at = chosen ? { machine: chosen.machine, folder: chosen.folder } : undefined;
	const hold = useHeld(RepositorySavings, at, REPOSITORY);
	const waits = where.kind === "loading" || (at !== undefined && hold.kind === "loading");
	const repository = hold.kind === "ready" ? hold.held.data.repository : waits ? LOOKING : NONE;
	const hint = {
		looking: () => undefined,
		none: () => t("repositoryNone"),
		found: () => (repository.kind === "found" ? t("repositoryIs", repository.name, repository.root) : undefined),
	}[repository.kind]();
	return { at, repository, hint };
}

/** What shows for `chosen`: the session where it works in no repository Gortex indexes. The choice itself stays. */
export const shownScope = (chosen: Scope, repository: RepositoryState): Scope =>
	chosen === "repository" && repository.kind === "none" ? "session" : chosen;
