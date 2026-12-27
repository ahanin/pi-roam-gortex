// The Gortex pane: how much its answers kept out of the agents' context, by session and by tool, and how its daemon does.
import { Button, SegmentedControl, Tabs, Text, Tooltip } from "@earendil-works/elanor-react";
import { type EpochMs, formatTime, type SessionId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	ErrorLine,
	NotAvailable,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { SubagentPane } from "@earendil-works/pi-roam/v1/web/subagents";
import { type SidePartProps, useOpenConversation } from "@earendil-works/pi-roam/v1/web/transcript";
import { Fragment, type MouseEvent, type ReactNode } from "react";
import { type Breakdown, type Scope, useBreakdown, usePaneScope, usePeriod, useSidebar, useUnit } from "./choices.ts";
import { Connect } from "./connect-view.tsx";
import {
	type AgentUse,
	type Daemon,
	type Now,
	Overview,
	type Period,
	type PeriodName,
	RepositorySavings,
	type Savings,
	SessionSavings,
	type Sums,
} from "./contract.ts";
import { amount, gigabytes, nameOf, percent, tokens, type Unit } from "./format.ts";
import styles from "./gortex.module.css";
import { GuardSwitch } from "./guard-contract.ts";
import { messages } from "./messages.ts";
import { shownScope, useRepository } from "./use-repository.ts";

const NOW = ["now"] as const;
const ON = ["on"] as const;
const PERIODS_READ = ["periods"] as const;
const PERIODS = ["quarter", "hour", "hours", "today", "week", "all"] as const satisfies readonly PeriodName[];
const UNITS = ["tokens", "money"] as const satisfies readonly Unit[];
/** The rows a list shows before its "more". */
const FIRST = 10;
const ACTIVE_MS = 10 * 60_000;
const NOTHING = {
	session: "nothingHere",
	repository: "nothingInRepository",
	all: "nothingYet",
} as const satisfies Record<Scope, string>;

const whole = (count: number) => count.toLocaleString("en-US");

export function OverviewPane({ session, conversation }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const hold = useHeld(Overview, {}, NOW);
	switch (hold.kind) {
		case "loading":
			return <Text className={styles.note}>{t("loading")}</Text>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			return <Shown conversation={conversation} now={hold.held.data.now} session={session} />;
	}
}

type Show = (sums: Sums) => string;

function Shown({
	now,
	session,
	conversation,
}: {
	readonly now: Now;
	readonly session: SessionId;
	readonly conversation: ConversationKey;
}) {
	const { t } = useMessages(messages);
	const [name, setName] = usePeriod();
	const [unit, setUnit] = useUnit();
	const [sidebar, setSidebar] = useSidebar();
	const [chosen, setScope] = usePaneScope();
	const { at, repository, hint } = useRepository(session, conversation);
	const scope = shownScope(chosen, repository);
	const own = useHeld(SessionSavings, scope === "session" ? { session } : undefined, PERIODS_READ);
	const shared = useHeld(RepositorySavings, scope === "repository" ? at : undefined, PERIODS_READ);
	const { daemon, savings } = now;
	const part = scope === "repository" ? shared : own;
	// Until the repository is known there is nothing to tell of it.
	const looking = scope === "repository" && repository.kind === "looking";
	const periods = scope === "all" ? savings : part.kind === "ready" && !looking ? part.held.data.periods : undefined;
	const period = periods?.[name];
	const show: Show = (sums) => amount(sums, unit, t("noPrice"));
	return (
		<div className={styles.pane} data-gortex-pane="">
			<div className={styles.top}>
				<Status now={now} />
				<Connect conversation={conversation} session={session} />
			</div>
			<div className={styles.controls}>
				<SegmentedControl.Root<PeriodName>
					aria-label={t("period")}
					density="compact"
					onValueChange={([next]) => {
						if (next !== undefined) setName(next);
					}}
					value={[name]}
				>
					{PERIODS.map((each) => (
						<SegmentedControl.Item data-gortex-period={each} key={each} value={each}>
							{t(each)}
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
				<SegmentedControl.Root<Scope>
					aria-label={t("scope")}
					density="compact"
					onValueChange={([next]) => {
						if (next !== undefined) setScope(next);
					}}
					value={[scope]}
				>
					<SegmentedControl.Item data-gortex-scope="session" value="session">
						{t("inThisSession")}
					</SegmentedControl.Item>
					<SegmentedControl.Item
						data-gortex-scope="repository"
						disabled={repository.kind !== "found"}
						title={hint}
						value="repository"
					>
						{t("inRepository")}
					</SegmentedControl.Item>
					<SegmentedControl.Item data-gortex-scope="all" value="all">
						{t("inAll")}
					</SegmentedControl.Item>
				</SegmentedControl.Root>
				<SegmentedControl.Root<Unit>
					aria-label={t("unit")}
					density="compact"
					onValueChange={([next]) => {
						if (next !== undefined) setUnit(next);
					}}
					value={[unit]}
				>
					{UNITS.map((each) => (
						<SegmentedControl.Item data-gortex-unit={each} key={each} value={each}>
							{t(each)}
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
			</div>
			{period === undefined ? (
				part.kind === "failed" ? (
					<ErrorLine text={part.error} />
				) : (
					<Text className={styles.note}>{t(periods === undefined ? "loading" : "noLedger")}</Text>
				)
			) : (
				<>
					<Total none={t(NOTHING[scope])} period={period} show={show} unit={unit} />
					{savings === null || scope === "session" ? null : (
						<Here savings={savings} session={session} show={show} />
					)}
					{period.calls === 0 ? null : (
						<>
							<Agents period={period} scope={scope} session={session} show={show} />
							<Breakdowns period={period} show={show} unit={unit} />
						</>
					)}
				</>
			)}
			{daemon === null ? null : (
				<>
					{scope === "all" ? <Connections daemon={daemon} /> : null}
					<Engine daemon={daemon} folder={at?.folder} />
				</>
			)}
			<Text className={styles.small}>{t("estimate")}</Text>
			<div className={styles.switches}>
				<GuardButton />
				<Button
					data-gortex-sidebar-switch=""
					hierarchy="tertiary"
					onClick={() => setSidebar(sidebar === "off" ? "open" : "off")}
				>
					{t(sidebar === "off" ? "showSidebar" : "hideSidebar")}
				</Button>
			</div>
		</div>
	);
}

/** Whether agents have to use Gortex first, turned on and off. */
function GuardButton() {
	const { t } = useMessages(messages);
	const hold = useHeld(GuardSwitch, {}, ON);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	if (held === undefined) return null;
	const { on } = held.data;
	return (
		<>
			<Button
				data-gortex-guard={on ? "on" : "off"}
				hierarchy="tertiary"
				onClick={() => action.run((ctx) => held.plain.set({ on: !on }, ctx))}
				pending={action.pending}
			>
				{t(on ? "guardOff" : "guardOn")}
			</Button>
			<ErrorLine text={action.error} />
		</>
	);
}

const STATES = {
	looking: "stateLooking",
	missing: "stateMissing",
	stopped: "stateStopped",
	running: "stateRunning",
} as const satisfies Record<Now["state"], string>;

function Status({ now: { state, daemon } }: { readonly now: Now }) {
	const { t } = useMessages(messages);
	const stale = daemon?.repos.filter((repo) => repo.stale).length ?? 0;
	const well = state === "running" && daemon?.ready === true;
	return (
		<div className={styles.status} data-gortex-state={state}>
			<strong>
				<span className={styles.dot} data-is={well ? "on" : state === "looking" ? "off" : "bad"} />
				{t(state === "running" && !well ? "stateWarming" : STATES[state])}
			</strong>
			{daemon === null ? null : (
				<>
					<span>{stale === 0 ? t("indexCurrent") : t("indexStale", stale)}</span>
					<span>{t("connected", daemon.connections.length)}</span>
				</>
			)}
		</div>
	);
}

function Total({
	period,
	show,
	unit,
	none,
}: {
	readonly period: Period;
	readonly show: Show;
	readonly unit: Unit;
	readonly none: string;
}) {
	const { t } = useMessages(messages);
	if (period.calls === 0) return <Text className={styles.note}>{none}</Text>;
	const saved = show(period);
	return (
		<div data-gortex-total="">
			<div className={styles.total}>{unit === "money" ? t("moneySaved", saved) : t("tokensSaved", saved)}</div>
			<div aria-hidden="true" className={styles.split}>
				<span style={{ flexGrow: period.saved }} />
				<span style={{ flexGrow: period.sent }} />
			</div>
			<div className={styles.key}>
				<span data-is="saved">{t("kept", percent(period))}</span>
				<span data-is="sent">{t("sent", tokens(period.sent), whole(period.calls))}</span>
			</div>
			{unit === "money" && period.unpriced > 0 ? (
				<Text className={styles.small}>{t("unpriced", whole(period.unpriced))}</Text>
			) : null}
		</div>
	);
}

/** What the session's agents saved today, whatever the period. */
function Here({
	session,
	savings,
	show,
}: {
	readonly session: SessionId;
	readonly savings: Savings;
	readonly show: Show;
}) {
	const { t } = useMessages(messages);
	const use = savings.sessions.find((each) => each.session === session);
	return (
		<div className={styles.row} data-gortex-here="">
			<span>{t("thisSession")}</span>
			<span>
				{use === undefined
					? t("thisSessionNothing")
					: t("thisSessionUse", show(use), percent(use), whole(use.calls))}
			</span>
		</div>
	);
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
	return (
		<section className={styles.section}>
			<h3 className={styles.heading}>{title}</h3>
			{children}
		</section>
	);
}

/** The first rows, the others behind a press. */
function Rows({ rows }: { readonly rows: readonly ReactNode[] }) {
	const { t } = useMessages(messages);
	return (
		<>
			{rows.slice(0, FIRST)}
			{rows.length > FIRST ? (
				<details className={styles.more}>
					<summary>{t("more", rows.length - FIRST)}</summary>
					{rows.slice(FIRST)}
				</details>
			) : null}
		</>
	);
}

const DAY_MS = 86_400_000;

function Agents({
	period,
	session,
	scope,
	show,
}: {
	readonly period: Period;
	readonly session: SessionId;
	readonly scope: Scope;
	readonly show: Show;
}) {
	const { t } = useMessages(messages);
	const most = Math.max(1, ...period.agents.flatMap((each) => each.bars));
	const start = formatTime(
		period.from,
		period.to - period.from > DAY_MS ? { month: "short", day: "numeric" } : { timeStyle: "short" },
	);
	return (
		<Section title={t("agents", period.agentCount)}>
			<div aria-hidden="true" className={styles.lane}>
				<span />
				<span className={styles.axis}>
					<span>{start}</span>
					<span>{t("now")}</span>
				</span>
				<span>{t("saved")}</span>
				<span>{t("rate")}</span>
			</div>
			<Rows
				rows={period.agents.map((each) => (
					<Lane
						active={period.to - each.last < ACTIVE_MS}
						here={session}
						marked={scope !== "session" && each.who?.session === session}
						key={each.id}
						most={most}
						show={show}
						use={each}
					/>
				))}
			/>
			{period.agentCount > period.agents.length ? (
				<Text className={styles.small}>{t("onlyLatest", period.agents.length)}</Text>
			) : null}
		</Section>
	);
}

function Lane({
	use,
	most,
	active,
	here,
	marked,
	show,
}: {
	readonly use: AgentUse;
	readonly most: number;
	readonly active: boolean;
	/** The session the pane is in. */
	readonly here: SessionId;
	/** Stands out, as that session's among others. */
	readonly marked: boolean;
	readonly show: Show;
}) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.lane} data-gortex-agent={use.id} data-here={marked ? "" : undefined}>
			<span className={styles.name}>
				{active ? (
					<span aria-label={t("active")} className={styles.dot} data-is="on" role="img" />
				) : (
					<span className={styles.dot} data-is="off" />
				)}
				{use.who === null ? <Named use={use} /> : <NamedInPi here={here} use={use} who={use.who} />}
			</span>
			<span aria-hidden="true" className={styles.track}>
				{use.bars.map((saved, part) => (
					<span
						// biome-ignore lint/suspicious/noArrayIndexKey: a part of the timeline is its place in it.
						key={part}
						style={{ opacity: saved === 0 ? 0 : 0.2 + 0.8 * Math.sqrt(saved / most) }}
					/>
				))}
			</span>
			<span>{show(use)}</span>
			<span className={styles.rate}>{percent(use)}%</span>
		</div>
	);
}

const INFO = ["info"] as const;

/** An agent by its name, a link to its conversation: a subagent's beside its session. */
function NamedInPi({
	use,
	who,
	here,
}: {
	readonly use: AgentUse;
	readonly who: NonNullable<AgentUse["who"]>;
	readonly here: SessionId;
}) {
	const links = useLinks();
	const openHere = useOpenConversation();
	const hold = useWorkspace(who.session, INFO);
	const session = hold.kind === "ready" ? hold.held.data.info.name : undefined;
	const target = { kind: "workspace", workspace: who.session } as const;
	// A session that is gone, or not to be seen, has no page to go to.
	const href =
		hold.kind === "unavailable"
			? undefined
			: links.href(target, {
					kind: "app",
					app: CodingApp,
					piece: who.main ? [] : ["~side", SubagentPane.part, who.conversation],
				});
	const stays = who.session === here && openHere !== undefined;
	return (
		<Named
			href={href}
			name={who.main ? session : who.name}
			onOpen={stays ? () => openHere(who.conversation) : undefined}
			session={who.main ? undefined : session}
			use={use}
		/>
	);
}

/** A row's name, and on hover or focus what else is known of the agent. */
function Named({
	use,
	name,
	session,
	href,
	onOpen,
}: {
	readonly use: AgentUse;
	readonly name?: string | undefined;
	/** The session of a subagent. */
	readonly session?: string | undefined;
	readonly href?: string | undefined;
	/** Opens it in the session the pane is in, in place of following the link. */
	readonly onOpen?: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const about = use.who?.about ?? "";
	const folder = use.folder === null ? undefined : nameOf(use.folder);
	const label = name || about || folder || t("unknownAgent");
	const open = (event: MouseEvent) => {
		if (onOpen === undefined || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		event.preventDefault();
		onOpen();
	};
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					href === undefined ? (
						<span className={styles.label} />
					) : (
						// biome-ignore lint/a11y/useAnchorContent: the trigger gives it the label.
						<a className={styles.label} data-gortex-open="" href={href} onClick={open} />
					)
				}
			>
				{label}
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner>
					<Tooltip.Popup>
						<span className={styles.about} data-gortex-about="">
							<strong>{label}</strong>
							{session ? <span>{t("inSession", session)}</span> : null}
							{about !== "" && about !== label ? <span className={styles.opening}>{about}</span> : null}
							{use.models.length === 0 ? null : <span>{use.models.join(", ")}</span>}
							{use.folder === null ? null : <span>{use.folder}</span>}
							<span>{t("agentCalls", whole(use.calls), tokens(use.sent))}</span>
						</span>
					</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}

const BREAKDOWNS = ["models", "tools"] as const satisfies readonly Breakdown[];

type BreakdownProps = { readonly period: Period; readonly show: Show; readonly unit: Unit };

/** The period's savings by model or by tool, a tab each. */
function Breakdowns({ period, show, unit }: BreakdownProps) {
	const { t } = useMessages(messages);
	const [shown, setShown] = useBreakdown();
	return (
		<Tabs.Root className={styles.section} onValueChange={(next: Breakdown) => setShown(next)} value={shown}>
			<Tabs.List aria-label={t("breakdown")} className={styles.tabs}>
				{BREAKDOWNS.map((each) => (
					<Tabs.Tab data-gortex-breakdown={each} key={each} value={each}>
						{t(each)}
					</Tabs.Tab>
				))}
				<Tabs.Indicator />
			</Tabs.List>
			<Tabs.Panel value="models">
				<Models period={period} show={show} unit={unit} />
			</Tabs.Panel>
			<Tabs.Panel value="tools">
				<Tools period={period} show={show} unit={unit} />
			</Tabs.Panel>
		</Tabs.Root>
	);
}

/** A list of sums, the most saved first in the unit shown, each with its share of that. */
function Shares({
	rows,
	show,
	unit,
	children,
}: {
	readonly rows: readonly (Sums & { readonly name: string; readonly hint: string })[];
	readonly show: Show;
	readonly unit: Unit;
	readonly children?: ReactNode;
}) {
	const shown = (each: Sums) => (unit === "money" ? each.money : each.saved);
	const sorted = [...rows].sort((a, b) => shown(b) - shown(a) || b.saved - a.saved);
	const most = shown(sorted[0]!) || 1;
	return (
		<>
			<Rows
				rows={sorted.map((each) => (
					<div className={styles.lane} data-gortex-share={each.name} key={each.name} title={each.hint}>
						<span className={styles.name}>{each.name}</span>
						<span aria-hidden="true" className={styles.bar}>
							<span style={{ inlineSize: `${(100 * shown(each)) / most}%` }} />
						</span>
						<span>{show(each)}</span>
						<span className={styles.rate}>{percent(each)}%</span>
					</div>
				))}
			/>
			{children}
		</>
	);
}

function Models({ period, show, unit }: BreakdownProps) {
	const { t } = useMessages(messages);
	return (
		<Shares
			rows={period.models.map((each) => ({
				...each,
				name: each.model?.model ?? t("unknownModel"),
				hint:
					each.model === null
						? t("unknownModelHint", whole(each.calls))
						: t(
								"modelHint",
								`${each.model.provider}/${each.model.model}`,
								String(each.model.price),
								whole(each.calls),
							),
			}))}
			show={show}
			unit={unit}
		/>
	);
}

function Tools({ period, show, unit }: BreakdownProps) {
	const { t } = useMessages(messages);
	return (
		<Shares
			rows={period.tools.map((each) => ({
				...each,
				name: each.tool,
				hint: t("toolHint", each.tool, whole(each.calls)),
			}))}
			show={show}
			unit={unit}
		>
			{period.wholeReads === 0 ? null : (
				<Text className={styles.small}>
					{t(
						"whole",
						whole(period.wholeReads),
						whole(period.reads),
						Math.round((100 * period.wholeReads) / period.reads),
					)}
				</Text>
			)}
		</Shares>
	);
}

function Row({
	name,
	title,
	worktree,
	here = false,
	children,
}: {
	readonly name: ReactNode;
	readonly title?: string;
	/** Its folder, for a worktree: it stands under its repository. */
	readonly worktree?: string;
	/** Stands out, as where the session works. */
	readonly here?: boolean;
	readonly children: ReactNode;
}) {
	return (
		<div
			className={styles.row}
			data-gortex-worktree={worktree}
			data-here={here ? "" : undefined}
			title={title ?? worktree}
		>
			<span>{name}</span>
			<span>{children}</span>
		</div>
	);
}

function Connections({ daemon }: { readonly daemon: Daemon }) {
	const { t } = useMessages(messages);
	const folders = new Map<string, { count: number; since: number }>();
	for (const { folder, since } of daemon.connections) {
		const had = folders.get(folder);
		folders.set(folder, { count: (had?.count ?? 0) + 1, since: Math.max(had?.since ?? 0, since) });
	}
	if (folders.size === 0) return null;
	const latest = [...folders].sort(([, a], [, b]) => b.since - a.since);
	return (
		<Section title={t("connections", folders.size)}>
			<Rows
				rows={latest.map(([folder, { count, since }]) => (
					<Row key={folder} name={count > 1 ? `${nameOf(folder)} ×${count}` : nameOf(folder)} title={folder}>
						<TimeAgo at={since as EpochMs} />
					</Row>
				))}
			/>
		</Section>
	);
}

/** `folder`: where the session works. */
function Engine({ daemon, folder }: { readonly daemon: Daemon; readonly folder: string | undefined }) {
	const { t } = useMessages(messages);
	// The innermost: a worktree may lie inside its repository.
	const here = daemon.repos
		.flatMap((repo) => [repo.path, ...repo.worktrees.map(({ path }) => path)])
		.filter((path) => folder === path || folder?.startsWith(`${path}/`))
		.sort((a, b) => b.length - a.length)[0];
	return (
		<Section title={t("engine")}>
			{daemon.repos.map((repo) => (
				<Fragment key={repo.name}>
					<Row here={repo.path === here} name={t("repo", repo.name, repo.branch)} title={repo.path}>
						{t("repoHolds", whole(repo.files), whole(repo.symbols))} <TimeAgo at={repo.indexed as EpochMs} />
					</Row>
					<Rows
						rows={repo.worktrees.map(({ path, branch, ready, files }) => (
							<Row here={path === here} key={path} name={t("repo", nameOf(path), branch)} worktree={path}>
								{!ready
									? t("worktreeWaits")
									: files === null
										? t("worktreeReady")
										: t("worktreeHolds", whole(files))}
							</Row>
						))}
					/>
				</Fragment>
			))}
			<Row name={t("callsRunning")}>
				{t("callsNow", daemon.running, daemon.limit, daemon.queued, daemon.refused)}
			</Row>
			<Row name={t("memory")}>{t("memoryNow", gigabytes(daemon.memory), gigabytes(daemon.memoryPeak))}</Row>
			<Row name={t("disk")}>{gigabytes(daemon.disk)}</Row>
			<Row name={t("daemon")}>
				{t("daemonSince", daemon.version)} <TimeAgo at={daemon.started as EpochMs} />
			</Row>
		</Section>
	);
}
