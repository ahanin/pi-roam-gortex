// Gortex at the bottom of the sidebar: what it saved today in the session the page shows or in all of them, as the
// person chose. A press opens the figures in full. It can be folded, or put away by a command and from the pane.
import { Text } from "@earendil-works/elanor-react";
import type { EpochMs, FacetSelf, SessionId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BoltIcon,
	type Command,
	command,
	Popover,
	useCommand,
	useHeld,
	useLinks,
	useMe,
	useMessages,
	usePopup,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { type Scope, useSidebar, useSidebarScope, useUnit } from "./choices.ts";
import { Connect } from "./connect-view.tsx";
import { Overview, RepositorySavings, type TodayUse } from "./contract.ts";
import { GortexPane } from "./contract.web.ts";
import { amount, percent, tokens } from "./format.ts";
import { messages } from "./messages.ts";
import { gortexPlugin } from "./plugin.ts";
import { useRailSlots } from "./rail-slot.ts";
import styles from "./sidebar-block.module.css";
import { type InRepository, NO_REPOSITORY, shownScope, useRepository } from "./use-repository.ts";

const NOW = ["now"] as const;
const INFO = ["info"] as const;
const TODAY = ["today"] as const;
const SCOPES = [
	["session", "inSessionShort"],
	["repository", "inRepository"],
	["all", "inAll"],
] as const satisfies readonly (readonly [Scope, string])[];

const ShowBlock: Command = {
	id: gortexPlugin.id("show-sidebar"),
	title: messages.message("showSidebar"),
	icon: BoltIcon,
};
const HideBlock: Command = {
	id: gortexPlugin.id("hide-sidebar"),
	title: messages.message("hideSidebar"),
	icon: BoltIcon,
};

export function sidebarCommands(self: FacetSelf): void {
	command(self, ShowBlock);
	command(self, HideBlock);
}

export function SidebarBlock() {
	const me = useMe();
	return me?.kind === "person" && me.owner ? <Switched /> : null;
}

function Switched() {
	const [sidebar, setSidebar] = useSidebar();
	useCommand(ShowBlock, sidebar === "off" ? () => setSidebar("open") : undefined);
	useCommand(HideBlock, sidebar === "off" ? undefined : () => setSidebar("off"));
	return sidebar === "off" ? null : <Docked />;
}

function Docked() {
	const slots = useRailSlots();
	return slots.map((slot, at) => createPortal(<Block />, slot, String(at)));
}

/** The session the page shows; none at any other place. */
function useShownSession(): SessionId | undefined {
	const route = useRoute();
	const workspace = route.kind === "target" || route.kind === "at" ? route.target.workspace : undefined;
	const hold = useWorkspace(workspace, INFO);
	const kind = hold.kind === "ready" ? hold.held.data.info.kind : undefined;
	return kind === SessionWorkspace.name ? (workspace as SessionId) : undefined;
}

const NOTHING: TodayUse = {
	saved: 0,
	sent: 0,
	calls: 0,
	money: 0,
	unpriced: 0,
	agents: 0,
	models: [],
	from: 0,
	last: 0,
	savedBars: [],
	sentBars: [],
};

function Block() {
	const session = useShownSession();
	return session === undefined ? <Figures {...NO_REPOSITORY} session={undefined} /> : <InSession session={session} />;
}

function InSession({ session }: { readonly session: SessionId }) {
	return <Figures {...useRepository(session)} session={session} />;
}

function Figures({ session, at, repository, hint }: InRepository & { readonly session: SessionId | undefined }) {
	const { t } = useMessages(messages);
	const [sidebar, setSidebar] = useSidebar();
	const [chosen, setScope] = useSidebarScope();
	const [unit] = useUnit();
	const popup = usePopup();
	// Where the page shows no session there is only all of them; the choice comes back with the next session.
	const scope: Scope = session === undefined ? "all" : shownScope(chosen, repository);
	const shared = useHeld(RepositorySavings, scope === "repository" ? at : undefined, TODAY);
	const hold = useHeld(Overview, {}, NOW);
	const savings = hold.kind === "ready" ? hold.held.data.now.savings : null;
	if (savings === null) return null;
	const uses = {
		session: () => savings.sessions.find((each) => each.session === session),
		repository: () => (shared.kind === "ready" ? shared.held.data.today : undefined),
		all: () => savings.everyone,
	};
	const use = uses[scope]() ?? NOTHING;
	const waits = scope === "repository" && (repository.kind === "looking" || shared.kind === "loading");
	const title = {
		session: () => t("scopeSession"),
		repository: () => t("scopeRepository", repository.kind === "found" ? repository.name : ""),
		all: () => t("scopeAll"),
	}[scope]();
	const saved = amount(use, unit, t("noPrice"));
	const folded = sidebar === "folded";
	return (
		<section aria-label={t("title")} className={styles.block} data-gortex-block={scope}>
			<div className={styles.top}>
				<button
					aria-expanded={!folded}
					className={styles.head}
					data-gortex-fold=""
					onClick={() => setSidebar(folded ? "open" : "folded")}
					type="button"
				>
					<span aria-hidden="true" className={styles.chevron} />
					<span>{t("title")}</span>
					{folded ? <span className={styles.short}>{`${saved} · ${percent(use)}%`}</span> : null}
				</button>
				{folded ? null : (
					<fieldset aria-label={t("scope")} className={styles.scopes}>
						{SCOPES.map(([each, name]) => (
							<button
								aria-pressed={scope === each}
								data-gortex-block-scope={each}
								disabled={
									each !== "all" &&
									(session === undefined || (each === "repository" && repository.kind !== "found"))
								}
								key={each}
								onClick={() => setScope(each)}
								title={each === "repository" && session !== undefined ? hint : undefined}
								type="button"
							>
								{t(name)}
							</button>
						))}
					</fieldset>
				)}
			</div>
			{folded || scope === "all" || session === undefined ? null : <Connect brief session={session} />}
			{folded ? null : use.calls === 0 ? (
				<Text className={styles.none}>{t(waits ? "loading" : "noCallsToday")}</Text>
			) : (
				<Popover.Root {...popup}>
					<Popover.Trigger
						render={
							<button aria-label={t("details")} className={styles.meters} data-gortex-meters="" type="button" />
						}
					>
						<Meter bars={use.savedBars} is="saved" name={t("meterSaved")} value={saved} />
						<Meter bars={use.sentBars} is="sent" name={t("meterSent")} value={tokens(use.sent)} />
						<Share name={t("meterRate")} value={percent(use)} />
					</Popover.Trigger>
					<Popover.Portal>
						<Popover.Positioner align="end" side="right" sideOffset={8}>
							<Popover.Popup>
								<Details scope={title} session={session} use={use} />
							</Popover.Popup>
						</Popover.Positioner>
					</Popover.Portal>
				</Popover.Root>
			)}
		</section>
	);
}

const WIDTH = 100;
const HEIGHT = 14;

/** A figure with its course over the day. */
function Meter({
	name,
	value,
	bars,
	is,
}: {
	readonly name: string;
	readonly value: string;
	readonly bars: readonly number[];
	readonly is: "saved" | "sent";
}) {
	const most = Math.max(1, ...bars);
	const step = WIDTH / bars.length;
	return (
		<span className={styles.meter}>
			<span>{name}</span>
			<svg aria-hidden="true" data-is={is} preserveAspectRatio="none" viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
				{bars.map((bar, at) => {
					const height = bar === 0 ? 0 : Math.max(1, (HEIGHT * bar) / most);
					return (
						<rect
							height={height}
							// biome-ignore lint/suspicious/noArrayIndexKey: a part of the timeline is its place in it.
							key={at}
							width={step * 0.75}
							x={at * step}
							y={HEIGHT - height}
						/>
					);
				})}
			</svg>
			<span>{value}</span>
		</span>
	);
}

/** A share of the whole. */
function Share({ name, value }: { readonly name: string; readonly value: number }) {
	return (
		<span className={styles.meter}>
			<span>{name}</span>
			<span aria-hidden="true" className={styles.share}>
				<span style={{ inlineSize: `${value}%` }} />
			</span>
			<span>{value}%</span>
		</span>
	);
}

function Details({
	use,
	scope,
	session,
}: {
	readonly use: TodayUse;
	readonly scope: string;
	readonly session: SessionId | undefined;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const rows: readonly (readonly [string, ReactNode])[] = [
		[t("tokensSavedRow"), tokens(use.saved)],
		[t("moneySavedRow"), amount(use, "money", t("noPrice"))],
		[t("tokensSentRow"), tokens(use.sent)],
		[t("rateRow"), `${percent(use)}%`],
		[t("callsRow"), use.calls.toLocaleString("en-US")],
		[t("agentsRow"), use.agents],
		...(use.models.length === 0 ? [] : [[t("modelsRow"), use.models.join(", ")] as const]),
		[t("lastRow"), <TimeAgo at={use.last as EpochMs} key="last" />],
	];
	return (
		<div className={styles.details} data-gortex-details="">
			<strong>{scope}</strong>
			<dl>
				{rows.map(([name, value]) => (
					<div key={name}>
						<dt>{name}</dt>
						<dd>{value}</dd>
					</div>
				))}
			</dl>
			{use.unpriced === 0 ? null : (
				<Text className={styles.none}>{t("unpriced", use.unpriced.toLocaleString("en-US"))}</Text>
			)}
			{session === undefined ? null : (
				<a
					data-gortex-open-pane=""
					href={links.href(
						{ kind: "workspace", workspace: session },
						{ kind: "app", app: CodingApp, piece: ["~side", GortexPane.part] },
					)}
				>
					{t("openPane")}
				</a>
			)}
		</div>
	);
}
