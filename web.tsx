// The Gortex plugin on the page: its pane beside a conversation, and one line of it under a session's composer.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { BoltIcon, type Command, command, pageHold, useCommand } from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	SessionParts,
	type SideCommandsProps,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { GortexPane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { OverviewPane } from "./overview-pane.tsx";
import { gortexPlugin } from "./plugin.ts";
import { SessionChip } from "./session-chip.tsx";
import { SidebarBlock, sidebarCommands } from "./sidebar-block.tsx";

const ShowGortex: Command = { id: gortexPlugin.id("show"), title: messages.message("commandShow"), icon: BoltIcon };

function PaneCommands({ open }: SideCommandsProps<undefined>) {
	useCommand(ShowGortex, () => open());
	return null;
}

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: GortexPane,
			title: messages.message("title"),
			icon: BoltIcon,
			component: OverviewPane,
			commands: PaneCommands,
		}),
	]);
	composerPart(self, { slot: "below", part: gortexPlugin.id("session"), component: SessionChip });
	command(self, ShowGortex);
	sidebarCommands(self);
	pageHold(self, SidebarBlock);
	self.contribute(Translations, messages.translations);
});
