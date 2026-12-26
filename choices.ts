// What a person chose to see, kept in their browser: one choice for every session.
import { oneOf } from "@earendil-works/pi-roam/v1";
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { PeriodName } from "./contract.ts";
import type { Unit } from "./format.ts";

const gortexWeb = plugin("ahanin.gortex");
const EVERYWHERE = "all";

const UnitSlot = gortexWeb.pageSlot<Unit>("unit", {
	initial: "tokens",
	stored: { version: 1, schema: oneOf("tokens", "money") },
});
const PeriodSlot = gortexWeb.pageSlot<PeriodName>("period", {
	initial: "today",
	stored: { version: 1, schema: PeriodName },
});

/** The block in the sidebar: shown, folded to its first line, or not there. */
export type Sidebar = "open" | "folded" | "off";
const SidebarSlot = gortexWeb.pageSlot<Sidebar>("sidebar", {
	initial: "open",
	stored: { version: 1, schema: oneOf("open", "folded", "off") },
});

export const useSidebar = () => usePageSlot(SidebarSlot, EVERYWHERE);

/** Whose savings show: of the session on the page, of the repository it works in, or of all. */
export type Scope = "session" | "repository" | "all";
const scope = oneOf("session", "repository", "all");
const PaneScopeSlot = gortexWeb.pageSlot<Scope>("pane-scope", {
	initial: "all",
	stored: { version: 1, schema: scope },
});
const SidebarScopeSlot = gortexWeb.pageSlot<Scope>("sidebar-scope", {
	initial: "session",
	stored: { version: 1, schema: scope },
});

export const usePaneScope = () => usePageSlot(PaneScopeSlot, EVERYWHERE);

export const useSidebarScope = () => usePageSlot(SidebarScopeSlot, EVERYWHERE);

/** What the savings are broken down by. */
export type Breakdown = "models" | "tools";
const BreakdownSlot = gortexWeb.pageSlot<Breakdown>("breakdown", {
	initial: "models",
	stored: { version: 1, schema: oneOf("models", "tools") },
});

export const useBreakdown = () => usePageSlot(BreakdownSlot, EVERYWHERE);

export const usePeriod = () => usePageSlot(PeriodSlot, EVERYWHERE);

export const useUnit = () => usePageSlot(UnitSlot, EVERYWHERE);
