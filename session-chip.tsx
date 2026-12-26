// One line under a session's composer: what Gortex saved today in the session, its subagents included. A press opens the
// pane. Nothing where the session has no part in Gortex, or for anyone but an owner.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { BoltIcon, useHeld, useMe, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerButtonProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useUnit } from "./choices.ts";
import { Overview } from "./contract.ts";
import { GortexPane } from "./contract.web.ts";
import { amount, percent } from "./format.ts";
import styles from "./gortex.module.css";
import { messages } from "./messages.ts";

const NOW = ["now"] as const;

export function SessionChip({ where: { session, conversation } }: ComposerButtonProps) {
	const me = useMe();
	if (session === undefined || conversation === undefined || me?.kind !== "person" || !me.owner) return null;
	return <Chip conversation={conversation} session={session} />;
}

function Chip({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const where = useConversationLocation(session, conversation);
	const hold = useHeld(Overview, {}, NOW);
	const now = hold.kind === "ready" ? hold.held.data.now : undefined;
	const [unit] = useUnit();
	const folder = where.kind === "ready" ? where.chosen?.folder : undefined;
	if (now === undefined) return null;
	const use = now.savings?.sessions.find((each) => each.session === session);
	const connected = now.daemon?.connections.some((each) => each.folder === folder) ?? false;
	if (use === undefined && !connected) return null;
	return (
		<button
			className={styles.chip}
			data-gortex-chip=""
			disabled={side === undefined}
			onClick={() => side?.open(GortexPane)}
			type="button"
		>
			<BoltIcon />
			{use === undefined ? t("chipIdle") : t("chip", amount(use, unit, t("noPrice")), percent(use))}
		</button>
	);
}
