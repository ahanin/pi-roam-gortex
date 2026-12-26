// Whether Gortex answers in the folder a session works in, with the press that makes it so or ends it: a dot, a word and a chain
// link, whole or broken; what they stand for shows on hover.
import { IconButton } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	ConfirmPopover,
	ErrorLine,
	LinkIcon,
	useAction,
	useHeld,
	useMe,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { FolderLink } from "./contract.ts";
import styles from "./gortex.module.css";
import { GuardSwitch } from "./guard-contract.ts";
import { LinkOffIcon } from "./link-off-icon.tsx";
import { messages } from "./messages.ts";

const NOW = ["now"] as const;
const ON = ["on"] as const;

/** `brief`: in the sidebar, only while there is something to connect. */
export function Connect({
	session,
	conversation,
	brief = false,
}: {
	readonly session: SessionId;
	readonly conversation?: ConversationKey | undefined;
	readonly brief?: boolean;
}) {
	const { t } = useMessages(messages);
	const me = useMe();
	const where = useConversationLocation(session, conversation);
	const chosen = where.kind === "ready" ? where.chosen : null;
	const owner = me?.kind === "person" && me.owner;
	const hold = useHeld(
		FolderLink,
		owner && chosen !== null ? { machine: chosen.machine, folder: chosen.folder } : undefined,
		NOW,
	);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const guard = useHeld(GuardSwitch, owner ? {} : undefined, ON);
	const guarded = guard.kind === "ready" && guard.held.data.on;
	const action = useAction(held);
	if (!owner || chosen === null || held === undefined) return null;
	const { state, busy, failed } = held.data.now;
	const link = held.plain;
	const error = action.error ?? (failed === null ? undefined : t("connectFailed", failed));
	if (brief && state.kind !== "apart" && busy === null) return null;
	const connected = state.kind === "connected";
	const hint = {
		looking: () => t("folderLooking"),
		connected: () => (connected ? `${t("folderConnected", state.root)}${guarded ? `. ${t("guardIs")}` : ""}` : ""),
		apart: () => t("folderApart", chosen.folder),
		gone: () => t("folderGone", chosen.folder),
		elsewhere: () => t("folderElsewhere"),
		unavailable: () => t("folderUnavailable"),
	}[state.kind]();
	const label =
		busy === "connect" ? "connecting" : busy === "disconnect" ? "disconnecting" : connected ? "linked" : "unlinked";
	return (
		<>
			<div className={styles.connect} data-gortex-link={busy ?? state.kind}>
				<span title={hint}>
					<span className={styles.dot} data-is={connected ? "on" : "off"} />
					{t(label)}
				</span>
				{state.kind === "apart" ? (
					<IconButton
						aria-label={t("connect")}
						data-gortex-connect=""
						density="compact"
						hierarchy="tertiary"
						onClick={() => action.run((ctx) => link.connect(ctx))}
						disabled={busy !== null || action.pending}
						title={t("connectHint", state.root)}
					>
						<LinkOffIcon />
					</IconButton>
				) : connected && state.own ? (
					<ConfirmPopover
						act={t("disconnect")}
						data={{ "data-gortex-disconnect-ask": "" }}
						onConfirm={async (ctx) => {
							await link.disconnect({ root: state.root }, ctx);
						}}
						text={t("disconnectText")}
						title={t("disconnectTitle", state.root)}
						trigger={
							<IconButton
								aria-label={t("disconnect")}
								data-gortex-disconnect=""
								density="compact"
								hierarchy="tertiary"
								disabled={busy !== null}
								title={t("disconnectHint", state.root)}
							>
								<LinkIcon />
							</IconButton>
						}
					/>
				) : null}
			</div>
			{error === undefined ? null : (
				<div className={styles.connectError}>
					<ErrorLine text={error} />
				</div>
			)}
		</>
	);
}
